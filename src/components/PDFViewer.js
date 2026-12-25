'use client';

import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { pdfErrorMessage } from '@/lib/pdfErrors';

let pdfjsPromise = null;
let pdfSourceCacheDbPromise = null;
const pdfDocumentCache = new Map();
const renderedPageCache = new Map();
const renderingPages = new Map();
const pendingPdfSourceFetches = new Map();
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
    if (String(url).startsWith('/projector/')) return false;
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

async function getCachedPdfObjectUrl(url, cacheVersion = '', reload = false) {
    if (!canUsePersistentPdfCache(url)) {
        return { objectUrl: url, shouldRevoke: false };
    }

    const cacheKey = getPersistentPdfCacheKey(url, cacheVersion);
    const db = await openPdfSourceCacheDb().catch(() => null);
    if (!db) return { objectUrl: url, shouldRevoke: false };

    const cachedRecord = !reload && await readPdfSourceRecord(db, cacheKey).catch(() => null);
    if (cachedRecord?.blob) {
        const remoteSignature = await getRemotePdfSourceSignature(url);
        const cachedSignature = cachedRecord.sourceSignature || null;
        const canUseCachedRecord = !remoteSignature || (cachedSignature && remoteSignature === cachedSignature);

        if (canUseCachedRecord) {
            writePdfSourceRecord(db, {
                ...cachedRecord,
                lastAccessedAt: Date.now()
            }).catch(() => {});

            return {
                objectUrl: URL.createObjectURL(cachedRecord.blob),
                shouldRevoke: true
            };
        }
    }

    let fetchPromise = pendingPdfSourceFetches.get(cacheKey);
    if (!fetchPromise) {
        fetchPromise = fetchPdfSourceBlob(url, reload)
            .then(async ({ blob, sourceSignature }) => {
                await writePdfSourceRecord(db, {
                    key: cacheKey,
                    sourceUrl: url,
                    sourceSignature,
                    blob,
                    size: blob.size,
                    createdAt: Date.now(),
                    lastAccessedAt: Date.now()
                }).catch(() => false);
                await trimPdfSourceCache(db, cacheKey).catch(() => {});
                return blob;
            })
            .finally(() => {
                pendingPdfSourceFetches.delete(cacheKey);
            });
        pendingPdfSourceFetches.set(cacheKey, fetchPromise);
    }

    const blob = await fetchPromise;
    return {
        objectUrl: URL.createObjectURL(blob),
        shouldRevoke: true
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

function getPdfDocument(url) {
    if (!url) return null;

    let documentPromise = pdfDocumentCache.get(url);
    if (!documentPromise) {
        documentPromise = loadPdfjs().then((pdfjs) => pdfjs.getDocument({
            url,
            disableAutoFetch: false,
            disableStream: false
        }).promise);
        pdfDocumentCache.set(url, documentPromise);
        documentPromise.catch(() => {
            if (pdfDocumentCache.get(url) === documentPromise) pdfDocumentCache.delete(url);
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
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.max(0.1, cssScale * pixelRatio);

    return {
        viewport: page.getViewport({ scale }),
        pixelRatio
    };
}

async function renderPageToCache(url, pageNumber, width, height) {
    const pdfDocument = await getPdfDocument(url);
    const safePageNumber = Math.min(normalizePageNumber(pageNumber), pdfDocument.numPages);
    const cacheKey = getCacheKey(url, safePageNumber, width, height);
    const cached = renderedPageCache.get(cacheKey);

    if (cached) {
        renderedPageCache.delete(cacheKey);
        renderedPageCache.set(cacheKey, cached);
        return cached;
    }
    if (!renderingPages.has(cacheKey)) {
        renderingPages.set(cacheKey, renderPage(pdfDocument, safePageNumber, width, height, cacheKey)
            .finally(() => renderingPages.delete(cacheKey)));
    }
    return renderingPages.get(cacheKey);
}

async function renderPage(pdfDocument, safePageNumber, width, height, cacheKey) {
    const page = await pdfDocument.getPage(safePageNumber);
    const { viewport, pixelRatio } = getFittedViewport(page, width, height);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    await page.render({
        canvasContext: context,
        viewport
    }).promise;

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

    targetCanvas.width = renderedPage.width;
    targetCanvas.height = renderedPage.height;
    targetCanvas.style.width = `${renderedPage.cssWidth}px`;
    targetCanvas.style.height = `${renderedPage.cssHeight}px`;
    context.drawImage(renderedPage.canvas, 0, 0);
}

export default function PDFViewer({ url, pageNumber, preloadPages = [], className, cacheVersion = '', onPageCount, compact, audience }) {
    const [attempt, retry] = useReducer(value => value + 1, 0);
    const containerRef = useRef(null);
    const canvasRef = useRef(null);
    const renderTokenRef = useRef(0);
    const hasPaintedRef = useRef(false);
    const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
    const targetPage = normalizePageNumber(pageNumber);
    const pdfSourceKey = useMemo(() => getPersistentPdfCacheKey(url, cacheVersion) + '|try:' + attempt, [cacheVersion, url, attempt]);
    const sourceKey = url ? `${pdfSourceKey}|${targetPage}` : '';
    const [resolvedSourceState, setResolvedSourceState] = useState({
        key: '',
        url: null,
        hasError: false
    });
    const [statusState, setStatusState] = useState({
        key: sourceKey,
        value: url ? 'loading' : 'empty'
    });
    const resolvedUrl = url
        && resolvedSourceState.key === pdfSourceKey
        && !resolvedSourceState.hasError
        ? resolvedSourceState.url
        : null;
    const effectiveStatus = !url
        ? 'empty'
        : resolvedSourceState.key !== pdfSourceKey || !resolvedUrl
            ? (resolvedSourceState.key === pdfSourceKey && resolvedSourceState.hasError ? 'error' : 'loading')
            : (statusState.key === sourceKey ? statusState.value : 'loading');
    const normalizedPreloadPages = useMemo(() => {
        const pages = new Set(preloadPages.map(normalizePageNumber));
        pages.delete(targetPage);
        return Array.from(pages).slice(0, 8);
    }, [preloadPages, targetPage]);
    const message = resolvedSourceState.hasError ? resolvedSourceState.message : statusState.message;

    useEffect(() => {
        if (effectiveStatus !== 'error') return;
        window.addEventListener('online', retry);
        return () => window.removeEventListener('online', retry);
    }, [effectiveStatus, retry]);

    useEffect(() => {
        if (effectiveStatus === 'error') onPageCount?.(resolvedUrl ? statusState.count || 0 : 0, message, retry);
        else if (effectiveStatus === 'loading') onPageCount?.(0);
    }, [effectiveStatus, message, resolvedUrl, statusState.count, onPageCount, retry]);

    useEffect(() => {
        const element = containerRef.current;
        if (!element) return undefined;

        const updateSize = () => {
            const rect = element.getBoundingClientRect();
            setContainerSize({
                width: Math.max(1, Math.floor(rect.width)),
                height: Math.max(1, Math.floor(rect.height))
            });
        };

        updateSize();

        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(element);

        return () => resizeObserver.disconnect();
    }, []);

    useEffect(() => {
        let isActive = true;

        if (!url) {
            hasPaintedRef.current = false;
            Promise.resolve().then(() => {
                if (isActive) {
                    setResolvedSourceState({
                        key: '',
                        url: null,
                        hasError: false
                    });
                }
            });
            return () => {
                isActive = false;
            };
        }

        let objectUrlToRevoke = null;
        hasPaintedRef.current = false;

        getCachedPdfObjectUrl(url, cacheVersion, attempt > 0)
            .then(({ objectUrl, shouldRevoke }) => {
                if (!isActive) {
                    if (shouldRevoke) URL.revokeObjectURL(objectUrl);
                    return;
                }

                objectUrlToRevoke = shouldRevoke ? objectUrl : null;
                setResolvedSourceState({
                    key: pdfSourceKey,
                    url: objectUrl,
                    hasError: false
                });
            })
            .catch((error) => {
                if (!isActive) return;
                setResolvedSourceState({
                    key: pdfSourceKey,
                    url: null,
                    message: pdfErrorMessage(error, navigator.onLine),
                    hasError: true
                });
            });

        return () => {
            isActive = false;
            if (objectUrlToRevoke) {
                URL.revokeObjectURL(objectUrlToRevoke);
            }
        };
    }, [cacheVersion, pdfSourceKey, url, attempt]);

    useEffect(() => {
        if (!resolvedUrl) {
            return undefined;
        }

        if (!containerSize.width || !containerSize.height) return undefined;

        const renderToken = renderTokenRef.current + 1;
        renderTokenRef.current = renderToken;

        const shouldShowLoading = !hasPaintedRef.current;
        if (shouldShowLoading) {
            Promise.resolve().then(() => {
                if (renderTokenRef.current === renderToken) {
                    setStatusState({
                        key: sourceKey,
                        value: 'loading'
                    });
                }
            });
        }

        const renderWithRetry = (attempt = 0) => renderPageToCache(resolvedUrl, targetPage, containerSize.width, containerSize.height)
            .catch((error) => {
                if (attempt >= 2 || renderTokenRef.current !== renderToken) throw error;
                return new Promise((resolve) => {
                    window.setTimeout(resolve, 250 * (attempt + 1));
                }).then(() => renderWithRetry(attempt + 1));
            });

        renderWithRetry()
            .then((renderedPage) => {
                if (renderTokenRef.current !== renderToken || !canvasRef.current) return;

                // Never paint a fallback page when the requested page no longer exists.
                if (targetPage > renderedPage.numPages) {
                    setStatusState({key:sourceKey,value:'error',count:renderedPage.numPages,
                        message:'전체 '+renderedPage.numPages+'쪽입니다. 지정한 페이지를 확인하세요.'});
                    return;
                }
                paintRenderedPage(canvasRef.current, renderedPage);
                onPageCount?.(renderedPage.numPages);
                hasPaintedRef.current = true;
                setStatusState({
                    key: sourceKey,
                    value: 'ready'
                });

                const runWhenIdle = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 50));
                runWhenIdle(async () => {
                    for (const page of normalizedPreloadPages) {
                        if (renderTokenRef.current !== renderToken) return;
                        await renderPageToCache(resolvedUrl, page, containerSize.width, containerSize.height).catch(() => {});
                    }
                }, { timeout: 1500 });
            })
            .catch((error) => {
                if (renderTokenRef.current !== renderToken) return;
                setStatusState({
                    key: sourceKey,
                    message: pdfErrorMessage(error, navigator.onLine),
                    value: 'error'
                });
            });

        return () => { renderTokenRef.current++; };
    }, [containerSize.height, containerSize.width, normalizedPreloadPages, resolvedUrl, sourceKey, targetPage, onPageCount]);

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
