// Live and preview viewers can request the same page. Only the last reader
// leaving may cancel a PDF.js render, including during rapid page changes.
export function sharePdfTask(tasks, key, start, signal) {
    signal.throwIfAborted();
    let entry = tasks.get(key);
    if (!entry) {
        const controller = new AbortController();
        entry = { controller, readers: 0 };
        tasks.set(key, entry);
        entry.promise = Promise.resolve().then(() => {
            controller.signal.throwIfAborted();
            return start(controller.signal);
        }).finally(() => {
            if (tasks.get(key) === entry) tasks.delete(key);
        });
    }
    entry.readers++;
    const release = () => {
        if (--entry.readers === 0 && tasks.get(key) === entry) {
            tasks.delete(key);
            entry.controller.abort();
        }
    };
    signal.addEventListener('abort', release, { once: true });
    return entry.promise.finally(() => signal.removeEventListener('abort', release));
}

// CueEditor creates a fresh UUID for each upload. External URLs may be
// overwritten in place and still need freshness checks.
export function isUploadedDeck(url) {
    return /^https:\/\/[^/]+\/storage\/v1\/object\/public\/agenda-materials\/program\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\.pdf$/i.test(url);
}
