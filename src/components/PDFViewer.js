'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import { pdfErrorMessage } from '@/lib/pdfErrors';
import { isUploadedDeck, sharePdfTask } from '../lib/pdfTasks';

let pdfjsPromise = null;
let pdfSourceCacheDbPromise = null;
const pdfDocumentCache = new Map();
const renderedPageCache = new Map();
const renderingPages = new Map();
const activeSources = new Map();
const MAX_RENDERED_PAGE_CACHE = 24;
const MAX_RENDERED_PIXELS = 32 * 1024 * 1024;
const PDF_SOURCE_CACHE_DB = 'votecast-pdf-source-cache';
const PDF_SOURCE_CACHE_STORE = 'pdfs';
const PDF_SOURCE_CACHE_MAX_BYTES = 512 * 1024 * 1024;
const PDF_SOURCE_CACHE_MAX_ENTRIES = 24;

function normalizePageNumber(pageNumber) {
    return Math.max(1, parseInt(pageNumber, 10) || 1);
}

function getPersistentPdfCacheKey(url, cacheVersion = '') {
    if (!url) return '';

    const versionSuffix = cacheVersion ? `|version:${cacheVersion}` : '';

    try {
        const parsedUrl = new URL(url, typeof window !== 'undefined' ? window.location.href : 'http://localhost');
        const cacheVersionParam = (
            parsedUrl.searchParams.get('v')
            || parsedUrl.searchParams.get('version')
            || parsedUrl.searchParams.get('updated_at')
            || parsedUrl.searchParams.get('updatedAt')
        );
        parsedUrl.search = '';
        parsedUrl.hash = '';
        return `${parsedUrl.toString()}${cacheVersionParam ? `|queryVersion:${cacheVersionParam}` : ''}${versionSuffix}`;
    } catch {
        return `${String(url).split(/[?#]/)[0]}${versionSuffix}`;
    }
}

function canUsePersistentPdfCache(url) {
    if (typeof window === 'undefined' || !url) return false;
    try { if (!window.indexedDB) return false; }
    catch { return false; }
    // Authenticated projector documents must not survive sign-out in IndexedDB.
    if (new URL(url, window.location.href).pathname.startsWith('/projector/')) return false;
    return !String(url).startsWith('blob:') && !String(url).startsWith('data:');
}

function openPdfSourceCacheDb() {
    if (typeof window === 'undefined' || !window.indexedDB) return Promise.resolve(null);
    if (pdfSourceCacheDbPromise) return pdfSourceCacheDbPromise;

    pdfSourceCacheDbPromise = new Promise((resolve) => {
        const request = window.indexedDB.open(PDF_SOURCE_CACHE_DB, 1);

        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(PDF_SOURCE_CACHE_STORE)) {
                const store = db.createObjectStore(PDF_SOURCE_CACHE_STORE, { keyPath: 'key' });
                store.createIndex('lastAccessedAt', 'lastAccessedAt');
            }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
    });

    return pdfSourceCacheDbPromise;
}

function readPdfSourceRecord(db, key) {
    return new Promise((resolve) => {
        const transaction = db.transaction(PDF_SOURCE_CACHE_STORE, 'readonly');
        const request = transaction.objectStore(PDF_SOURCE_CACHE_STORE).get(key);

        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
    });
}

function writePdfSourceRecord(db, record) {
    return new Promise((resolve) => {
        const transaction = db.transaction(PDF_SOURCE_CACHE_STORE, 'readwrite');
        const request = transaction.objectStore(PDF_SOURCE_CACHE_STORE).put(record);

        request.onsuccess = () => resolve(true);
        request.onerror = () => resolve(false);
    });
}

function trimPdfSourceCache(db, protectedKey) {
    return new Promise((resolve) => {
        const transaction = db.transaction(PDF_SOURCE_CACHE_STORE, 'readwrite');
        const store = transaction.objectStore(PDF_SOURCE_CACHE_STORE);
        const request = store.getAll();

        request.onsuccess = () => {
            const records = (request.result || [])
                .map((record) => ({
                    key: record.key,
                    size: record.size || record.blob?.size || 0,
                    lastAccessedAt: record.lastAccessedAt || 0
                }))
                .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
            let totalSize = records.reduce((sum, record) => sum + record.size, 0);
            let entryCount = records.length;

            records.forEach((record) => {
                if (record.key === protectedKey) return;
                if (totalSize <= PDF_SOURCE_CACHE_MAX_BYTES && entryCount <= PDF_SOURCE_CACHE_MAX_ENTRIES) return;

                store.delete(record.key);
                totalSize -= record.size;
                entryCount -= 1;
            });
        };

        transaction.oncomplete = () => resolve();
        transaction.onerror = () => resolve();
        request.onerror = () => resolve();
    });
}

function getPdfSourceSignatureFromHeaders(headers) {
    const etag = headers.get('etag');
    const lastModified = headers.get('last-modified');
    const contentLength = headers.get('content-length');

    if (!etag && !lastModified && !contentLength) return null;

    return [
        etag || '',
        lastModified || '',
        contentLength || ''
    ].join('|');
}

async function getRemotePdfSourceSignature(url) {
    try {
        const response = await fetch(url, {
            method: 'HEAD',
            signal: AbortSignal.timeout?.(5000),
            cache: 'no-cache'
        });
        if (!response.ok) return null;
        return getPdfSourceSignatureFromHeaders(response.headers);
    } catch {
        return null;
    }
}

async function fetchPdfSourceBlob(url, reload) {
    const response = await fetch(url, { cache: reload ? 'reload' : 'no-cache', signal: AbortSignal.timeout?.(90000) });
    if (!response.ok) throw Object.assign(new Error('PDF fetch failed'), { status: response.status });

    return {
        blob: await response.blob(),
        sourceSignature: getPdfSourceSignatureFromHeaders(response.headers)
    };
}

async function saveSource(db, key, url, blob, sourceSignature) {
    const now = Date.now();
    const saved = await writePdfSourceRecord(db, {
        key, sourceUrl: url, sourceSignature, blob, size: blob.size,
        createdAt: now, lastAccessedAt: now
    });
    if (saved) await trimPdfSourceCache(db, key);
}

async function resolveSource(url, cacheVersion, reload) {
    if (!canUsePersistentPdfCache(url)) return { url };
    const key = getPersistentPdfCacheKey(url, cacheVersion);
    const db = await openPdfSourceCacheDb().catch(() => null);
    if (!db) return { url };

    const uploaded = !reload && isUploadedDeck(url);
    if (uploaded && pdfDocumentCache.has(url)) return { url };
    const record = !reload && await readPdfSourceRecord(db, key).catch(() => null);
    if (record?.blob) {
        const signature = uploaded ? null : await getRemotePdfSourceSignature(url);
        if (!signature || signature === record.sourceSignature) {
            writePdfSourceRecord(db, { ...record, lastAccessedAt: Date.now() }).catch(() => {});
            return { url: URL.createObjectURL(record.blob), revoke: true, cacheUrl: uploaded ? url : null };
        }
    }

    if (uploaded) {
        // Let PDF.js stream and range-load the original file. Persist the
        // worker's bytes after parsing without a second network download.
        return { url, persist: async doc => {
            const bytes = await doc.getData();
            await saveSource(db, key, url, new Blob([bytes], { type: 'application/pdf' }), null);
        }};
    }
    const { blob, sourceSignature } = await fetchPdfSourceBlob(url, reload);
    saveSource(db, key, url, blob, sourceSignature).catch(() => {});
    return { url: URL.createObjectURL(blob), revoke: true };
}

function acquireSource(url, version, attempt) {
    const key = JSON.stringify([url, version, attempt]);
    let entry = activeSources.get(key);
    if (!entry) {
        entry = { readers: 0, promise: resolveSource(url, version, attempt > 0) };
        activeSources.set(key, entry);
    }
    entry.readers++;
    return {
        promise: entry.promise,
        release() {
            if (--entry.readers) return;
            // React Strict Mode and switches between monitors can remount immediately.
            queueMicrotask(() => {
                if (entry.readers || activeSources.get(key) !== entry) return;
                activeSources.delete(key);
                entry.promise.then(source => {
                    if (source.revoke) URL.revokeObjectURL(source.url);
                }).catch(() => {});
            });
        }
    };
}

function loadPdfjs() {
    if (!pdfjsPromise) {
        pdfjsPromise = import(/* webpackIgnore: true */ '/pdfjs/pdf.min.mjs').then((pdfjs) => {
            pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
            return pdfjs;
        }).catch(error => { pdfjsPromise = null; throw error; });
    }

    return pdfjsPromise;
}

function getPdfDocument(url, persist, key = url) {
    if (!url) return null;

    let documentPromise = pdfDocumentCache.get(key);
    if (documentPromise) {
        pdfDocumentCache.delete(key);
        pdfDocumentCache.set(key, documentPromise);
    }
    if (!documentPromise) {
        documentPromise = loadPdfjs().then((pdfjs) => pdfjs.getDocument({
            url,
            disableAutoFetch: false,
            disableStream: false
        }).promise);
        if (persist) documentPromise.then(persist).catch(() => {});
        pdfDocumentCache.set(key, documentPromise);
        documentPromise.catch(() => {
            if (pdfDocumentCache.get(key) === documentPromise) pdfDocumentCache.delete(key);
        });
        while (pdfDocumentCache.size > 8) {
            const oldest = pdfDocumentCache.keys().next().value;
            const evicted = pdfDocumentCache.get(oldest);
            pdfDocumentCache.delete(oldest);
            evicted.then(doc => doc.destroy()).catch(() => {});
        }
    }

    return documentPromise;
}

export async function checkPdfEndPage(source, endPage) {
    let count;
    try {
        if (typeof source === 'string') {
            count = (await getPdfDocument(source)).numPages;
        } else {
            const pdfjs = await loadPdfjs();
            const task = pdfjs.getDocument({data:await source.arrayBuffer()});
            try { count = (await task.promise).numPages; }
            finally { await task.destroy(); }
        }
    } catch (error) {
        throw new Error(pdfErrorMessage(error));
    }
    if (endPage > count) throw new Error('전체 '+count+'쪽 이내로 종료 페이지를 지정하세요.');
}

function getRenderBucket(width, height) {
    return `${Math.round(width / 80) * 80}x${Math.round(height / 80) * 80}`;
}

function getCacheKey(url, pageNumber, width, height) {
    return `${url}|${pageNumber}|${getRenderBucket(width, height)}`;
}

function trimRenderedPageCache() {
    let pixels = 0;
    for (const page of renderedPageCache.values()) pixels += page.width * page.height;
    while (renderedPageCache.size > 1 && (renderedPageCache.size > MAX_RENDERED_PAGE_CACHE || pixels > MAX_RENDERED_PIXELS)) {
        const oldestKey = renderedPageCache.keys().next().value;
        const page = renderedPageCache.get(oldestKey);
        pixels -= page.width * page.height;
        renderedPageCache.delete(oldestKey);
    }
}

function getFittedViewport(page, width, height) {
    const baseViewport = page.getViewport({ scale: 1 });
    const cssScale = Math.min(width / baseViewport.width, height / baseViewport.height);
    // Keep a high-DPI projector frame within a 4K canvas budget.
    const pixels = baseViewport.width * baseViewport.height * cssScale * cssScale;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3840 * 2160 / pixels));
    const scale = Math.max(0.1, cssScale * pixelRatio);

    return {
        viewport: page.getViewport({ scale }),
        pixelRatio
    };
}

async function renderPageToCache(source, pageNumber, width, height, signal) {
    signal.throwIfAborted();
    const { url, persist } = source;
    const key = source.cacheUrl || url;
    const pdfDocument = await getPdfDocument(url, persist, key);
    signal.throwIfAborted();
    const safePageNumber = Math.min(normalizePageNumber(pageNumber), pdfDocument.numPages);
    const cacheKey = getCacheKey(key, safePageNumber, width, height);
    const cached = renderedPageCache.get(cacheKey);

    if (cached) {
        renderedPageCache.delete(cacheKey);
        renderedPageCache.set(cacheKey, cached);
        return cached;
    }
    return sharePdfTask(renderingPages, cacheKey, taskSignal =>
        renderPage(pdfDocument, safePageNumber, width, height, cacheKey, taskSignal), signal);
}

async function renderPage(pdfDocument, safePageNumber, width, height, cacheKey, signal) {
    const page = await pdfDocument.getPage(safePageNumber);
    signal.throwIfAborted();
    const { viewport, pixelRatio } = getFittedViewport(page, width, height);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    const task = page.render({ canvasContext: context, viewport });
    const cancel = () => task.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    try {
        await task.promise;
        signal.throwIfAborted();
    } finally {
        signal.removeEventListener('abort', cancel);
    }

    const renderedPage = {
        numPages: pdfDocument.numPages,
        canvas,
        width: canvas.width,
        height: canvas.height,
        cssWidth: canvas.width / pixelRatio,
        cssHeight: canvas.height / pixelRatio
    };

    renderedPageCache.set(cacheKey, renderedPage);
    trimRenderedPageCache();

    return renderedPage;
}

function paintRenderedPage(targetCanvas, renderedPage) {
    const context = targetCanvas.getContext('2d', { alpha: false });

    if (targetCanvas.width !== renderedPage.width) targetCanvas.width = renderedPage.width;
    if (targetCanvas.height !== renderedPage.height) targetCanvas.height = renderedPage.height;
    targetCanvas.style.width = `${renderedPage.cssWidth}px`;
    targetCanvas.style.height = `${renderedPage.cssHeight}px`;
    context.drawImage(renderedPage.canvas, 0, 0);
}

export default function PDFViewer({ url, pageNumber, preloadPages = [], className, cacheVersion = '', onPageCount, compact, audience }) {
    const [attempt, retry] = useReducer(value => value + 1, 0);
    const containerRef = useRef(null);
    const canvasRef = useRef(null);
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
    const targetPage = normalizePageNumber(pageNumber);
    const pdfSourceKey = JSON.stringify([url, cacheVersion, attempt]);
    const sourceKey = pdfSourceKey + '|' + targetPage;
    const [resolved, setResolved] = useState(null);
    const [status, setStatus] = useState(null);
    const source = resolved?.key === pdfSourceKey ? resolved.source : null;
    const effectiveStatus = !url ? 'empty'
        : resolved?.key === pdfSourceKey && !source ? 'error'
        : status?.key === sourceKey && status.source === source ? status.value : 'loading';
    const preloadKey = [...new Set(preloadPages.map(normalizePageNumber))]
        .filter(page => page !== targetPage).slice(0, 2).join(',');

    const message = source ? status?.message : resolved?.message;

    useEffect(() => {
        if (effectiveStatus !== 'error') return;
        window.addEventListener('online', retry);
        return () => window.removeEventListener('online', retry);
    }, [effectiveStatus, retry]);

    useEffect(() => {
        if (effectiveStatus === 'error') onPageCount?.(source ? status?.count || 0 : 0, message, retry);
        else if (effectiveStatus === 'loading') onPageCount?.(0);
    }, [effectiveStatus, message, source, status?.count, onPageCount, retry]);

    useEffect(() => {
        const element = containerRef.current;
        if (!element) return undefined;

        const updateSize = () => {
            const rect = element.getBoundingClientRect();
            const width = Math.max(1, Math.floor(rect.width));
            const height = Math.max(1, Math.floor(rect.height));
            setContainerSize(old => old.width === width && old.height === height ? old : { width, height });
        };

        updateSize();
        let timer;
        const resizeObserver = new ResizeObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(updateSize, 100);
        });
        resizeObserver.observe(element);
        return () => {
            clearTimeout(timer);
            resizeObserver.disconnect();
        };
    }, []);

    useEffect(() => {
        if (!url) return;
        let active = true;
        loadPdfjs().catch(() => {});
        const handle = acquireSource(url, cacheVersion, attempt);
        handle.promise.then(source => {
            if (active) setResolved({ key: pdfSourceKey, source });
        }).catch(error => {
            if (active) setResolved({ key: pdfSourceKey, source: null, message: pdfErrorMessage(error, navigator.onLine) });
        });
        return () => {
            active = false;
            handle.release();
        };
    }, [cacheVersion, pdfSourceKey, url, attempt]);

    useEffect(() => {
        const { width, height } = containerSize;
        if (!source || !width || !height) return;
        const controller = new AbortController();
        const { signal } = controller;
        let cancelIdle;
        const render = page => renderPageToCache(source, page, width, height, signal);
        const renderWithRetry = (attempt = 0) => render(targetPage).catch(error => {
            if (attempt >= 2 || signal.aborted) throw error;
            return new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)))
                .then(() => renderWithRetry(attempt + 1));
        });

        renderWithRetry().then(rendered => {
            if (signal.aborted || !canvasRef.current) return;
            // Never paint a fallback page when the requested page no longer exists.
            if (targetPage > rendered.numPages) {
                setStatus({source,key:sourceKey,value:'error',count:rendered.numPages,
                    message:'전체 '+rendered.numPages+'쪽입니다. 지정한 페이지를 확인하세요.'});
                return;
            }
            paintRenderedPage(canvasRef.current, rendered);
            onPageCount?.(rendered.numPages);
            setStatus({ key: sourceKey, source, value: 'ready' });

            const queue = preloadKey.split(',').map(Number).filter(n => n > 0 && n <= rendered.numPages);
            function scheduleNext() {
                if (!queue.length || signal.aborted) return;
                const run = () => render(queue.shift()).catch(() => {}).then(scheduleNext);
                if (window.requestIdleCallback) {
                    const id = window.requestIdleCallback(run);
                    cancelIdle = () => window.cancelIdleCallback(id);
                } else {
                    const id = setTimeout(run, 100);
                    cancelIdle = () => clearTimeout(id);
                }
            }
            scheduleNext();
        }).catch(error => {
            if (signal.aborted) return;
            setStatus({ key: sourceKey, source, value: 'error', message: pdfErrorMessage(error, navigator.onLine) });
        });

        return () => {
            cancelIdle?.();
            controller.abort();
        };
    }, [containerSize, preloadKey, source, sourceKey, targetPage, onPageCount]);

    return (
        <div
            ref={containerRef}
            className={`relative flex h-full w-full items-center justify-center overflow-hidden bg-white ${className || ''}`}
        >
            <canvas
                ref={canvasRef}
                className={`block max-h-full max-w-full ${effectiveStatus === 'ready' ? 'opacity-100' : 'opacity-0'}`}
            />

            {effectiveStatus === 'loading' && (
                <div className="absolute inset-0 flex items-center justify-center bg-white text-sm font-semibold text-slate-400">
                    PDF 불러오는 중...
                </div>
            )}

            {effectiveStatus === 'error' && (
                <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white p-2 text-center text-sm font-semibold text-rose-700">
                    {audience ? '발표 자료를 불러올 수 없습니다.' : compact ? 'PDF 오류' : message}
                    {!audience && !compact && <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={retry}>다시 불러오기</button>}
                </div>
            )}

            {effectiveStatus === 'empty' && (
                <div className="absolute inset-0 flex items-center justify-center bg-white text-slate-400">
                    No PDF
                </div>
            )}
        </div>
    );
}
