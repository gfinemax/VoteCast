// A notification never carries file URLs or draft content. Fetch both the
// private cue list and its parent folders using the receiving admin's session.
export function createMaterialRefresh() {
    let running;
    let pending = false;
    async function drain(readSettings, readAgendas, report) {
        report({ busy: true });
        let ok;
        do {
            pending = false;
            try {
                const [settings, agendas] = await Promise.all([readSettings(), readAgendas()]);
                ok = !!settings && Array.isArray(agendas?.agendas);
            } catch {
                ok = false;
            }
            // A save during a fetch must be followed by a fresh read.
        } while (pending);
        running = null;
        report(ok ? { busy: false, failed: false, checkedAt: Date.now() } : { busy: false, failed: true });
        return ok;
    }
    return (readSettings, readAgendas, report) => {
        if (running) pending = true;
        else running = drain(readSettings, readAgendas, report);
        return running;
    };
}
