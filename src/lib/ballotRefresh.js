import { usesPaperDesk } from './paperIssue.js';

// Keep the complete folder order for membership and quorum rules. The paper desk
// records participation from attendance and loads individual receipts on demand.
export function loadMeetingTable(key, scope, read) {
    if (usesPaperDesk(scope) && (key === 'writtenVotes' || key === 'mailElectionVotes')) return [];
    return read(key === 'agendas' ? null : scope);
}

const all = ['agendas', 'attendance', 'writtenVotes', 'mailElectionVotes'];

// The change is only a hint. Always read actual rows through the authorized client.
export function affectedTables(change) {
    switch (change) {
        case 'attendance': return ['attendance'];
        case 'written': return ['agendas', 'writtenVotes'];
        case 'election': return ['agendas', 'attendance', 'mailElectionVotes'];
        case 'agenda': return ['agendas'];
        default: return all;
    }
}

// One reader at a time. An event during a read must be observed *after* that
// read, even when it affects the same table. Full reads also serve edit dialogs.
export function createBallotRefresh(load, apply, fail) {
    const pending = new Set();
    let inFlight;
    let recover = true;
    let active = true;

    async function drain() {
        const result = {};
        try {
            while (pending.size) {
                const tables = recover ? all : [...pending];
                pending.clear();
                const rows = await Promise.all(tables.map(async key => {
                    try { return await load(key); }
                    catch { return null; }
                }));
                if (!active) return null;
                if (rows.some(value => !Array.isArray(value))) {
                    recover = true;
                    fail();
                    continue;
                }
                const batch = Object.fromEntries(tables.map((key,i) => [key, rows[i]]));
                recover = false;
                Object.assign(result, batch);
                apply(batch);
            }
            return recover ? null : result;
        } finally {
            inFlight = null;
        }
    }

    function refresh(changes = ['all']) {
        if (!active) return Promise.resolve(null);
        for (const change of changes) {
            for (const key of affectedTables(change)) pending.add(key);
        }
        if (!inFlight && pending.size) inFlight = drain();
        return inFlight;
    }

    // A slow response for the last meeting must never replace a new desk's rows.
    refresh.activate = () => {
        active = true;
        return () => {
            active = false;
            pending.clear();
        };
    };
    return refresh;
}
