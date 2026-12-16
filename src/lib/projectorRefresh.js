// A broadcast is a wake-up signal only. Fetch the filtered public feed after
// commits, and keep a watchdog for missed signals and disconnected channels.
export function createProjectorRefresh(read, apply, clock = globalThis) {
    let timer, wakeTimer, previous;
    let subscribed = false;
    let busy = false;
    let pending = false;
    let stopped = false;

    async function refresh() {
        if (stopped) return;
        clock.clearTimeout(timer);
        clock.clearTimeout(wakeTimer);
        wakeTimer = null;
        if (busy) {
            pending = true;
            return;
        }
        busy = true;
        let value;
        try {
            value = await read();
        } catch {
            value = null;
        }
        busy = false;
        if (stopped) return;
        const key = value && JSON.stringify(value);
        if (previous !== key) {
            previous = key;
            apply(value);
        }
        const sensitive = value?.program?.kind === 'result' || String(value?.program?.id).startsWith('correction:');
        const delay = subscribed && value && !sensitive ? 4000 : 1000;
        timer = clock.setTimeout(refresh, pending ? 0 : delay);
        pending = false;
    }

    function wake() {
        if (stopped || wakeTimer != null) return;
        wakeTimer = clock.setTimeout(refresh, 50);
    }

    return {
        refresh, wake,
        connection(connected) {
            if (subscribed === connected) return;
            subscribed = connected;
            wake();
        },
        stop() {
            stopped = true;
            clock.clearTimeout(timer);
            clock.clearTimeout(wakeTimer);
        }
    };
}
