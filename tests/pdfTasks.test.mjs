import test from 'node:test';
import assert from 'node:assert/strict';
import { sharePdfTask, isUploadedDeck } from '../src/lib/pdfTasks.js';

test('preview and live share one render even when preview switches pages', async () => {
    const tasks = new Map();
    const preview = new AbortController();
    const live = new AbortController();
    const ready = Promise.withResolvers();
    let starts = 0;
    const render = async signal => {
        starts++;
        await ready.promise;
        signal.throwIfAborted();
        return 'page';
    };
    const first = sharePdfTask(tasks, 'doc1-page2', render, preview.signal);
    const second = sharePdfTask(tasks, 'doc1-page2', render, live.signal);
    preview.abort();
    ready.resolve();
    assert.deepEqual(await Promise.all([first, second]), ['page', 'page']);
    assert.equal(starts, 1);
    assert.equal(tasks.size, 0);
});

test('leaving a page cancels its render without losing a replacement request', async () => {
    const tasks = new Map();
    const reader = new AbortController();
    const stale = sharePdfTask(tasks, 'page', signal => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
    }), reader.signal);
    await Promise.resolve();
    reader.abort();
    const ready = Promise.withResolvers();
    const current = sharePdfTask(tasks, 'page', () => ready.promise, new AbortController().signal);
    await assert.rejects(stale, { name: 'AbortError' });
    assert.equal(tasks.size, 1);
    ready.resolve(42);
    assert.equal(await current, 42);
    assert.equal(tasks.size, 0);
});

test('failed PDF tasks can be retried', async () => {
    const tasks = new Map();
    const { signal } = new AbortController();
    await assert.rejects(sharePdfTask(tasks, 'page', () => { throw Error('failed'); }, signal));
    assert.equal(await sharePdfTask(tasks, 'page', () => 1, signal), 1);
});

test('only UUID uploads qualify for skipping the freshness request', () => {
    const base = 'https://example.org/storage/v1/object/public/agenda-materials/program/';
    const deck = base + crypto.randomUUID() + '.pdf';
    assert.ok(isUploadedDeck(deck));
    for (const url of [base + 'slides.pdf', deck + '?v=1', '/projector/member-requests', 'blob:test']) {
        assert.equal(isUploadedDeck(url), false);
    }
});
