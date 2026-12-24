// Both transports carry invalidations only. Never trust a message as a roster.
const topic = 'votecast:attendance';
const sender = Math.random().toString(36).slice(2);
let sequence = 0;

export function announceAttendance(channel, meetingId, change) {
    const payload = {meetingId, change, signal:sender + ':' + ++sequence};
    try {
        const local = new BroadcastChannel(topic);
        local.postMessage(payload);
        local.close();
    } catch { /* Some browsers disable cross-tab messages. */ }
    try {
        channel?.send({type:'broadcast',event:'changed',payload}).catch(()=>{});
    } catch { /* A disconnected channel cannot undo a committed admission. */ }
}

export function listenForAttendance(onChange) {
    const seen = new Set();
    function receive(payload) {
        const key = payload?.signal;
        if (typeof key==='string') {
            if (key.startsWith(sender+':') || seen.has(key)) return;
            seen.add(key);
            if (seen.size>128) seen.delete(seen.values().next().value);
        }
        onChange(payload);
    }
    let local;
    try {
        local = new BroadcastChannel(topic);
        local.onmessage = event=>receive(event.data);
    } catch { /* Realtime and fallback reads are still available. */ }
    return {receive,close:()=>local?.close()};
}

// Start the first read immediately. A burst during that read needs one more
// read after it completes, even if the original read was just a fallback.
export function createCountSync(read, clock=globalThis) {
    let timer, running=false, pending=null, stopped=false, connected=false;
    async function refresh(signal=false) {
        if (stopped) return;
        clock.clearTimeout(timer);
        if (running) {
            // A full resync (false) also covers a signal-only refresh (true).
            if (pending!==false) pending=signal;
            return;
        }
        running=true;
        try {
            await read(signal);
        } finally {
            running=false;
            if (!stopped && pending!==null) {
                const next=pending;
                pending=null;
                void refresh(next);
            } else if (!stopped) {
                timer=clock.setTimeout(()=>refresh(),connected?5000:1000);
            }
        }
    }
    return {
        refresh:()=>refresh(),
        wake:()=>refresh(true),
        connection(value) {
            if (stopped || connected===value) return;
            connected=value;
            // The store can report its initial status synchronously on mount.
            if (running || timer!=null) void refresh();
        },
        stop() {
            stopped=true;
            clock.clearTimeout(timer);
        }
    };
}
