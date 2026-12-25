// Keep row identities for memoized cards. Edits replace attendance IDs, and
// the same ID may still acquire new fields when the desk API is upgraded.
export function reuseRows(previous, incoming) {
    if (previous === incoming || !previous?.length) return incoming;
    const byId = new Map(previous.map(row => [row.id,row]));
    return incoming.map(row => {
        const old = byId.get(row.id);
        if (!old || Object.keys(row).length !== Object.keys(old).length) return row;
        return Object.keys(row).every(key => row[key] === old[key]) ? old : row;
    });
}

export function mergeDeskSnapshot(previous, result) {
    const current = previous && previous.id === result.id && previous.mid === result.mid ? previous : null;
    const next = { ...result };
    for (const key of ['members','agendas','attendance','mailElectionVotes']) {
        if (Array.isArray(result[key])) {
            if (key === 'mailElectionVotes') next[key] = result[key].map(row => ({...row, recorded:true}));
            if (key === 'attendance' || key === 'members') next[key] = reuseRows(current?.[key], result[key]);
        } else if (current?.versions?.[key] && current.versions[key] === result.versions?.[key]) {
            next[key] = current[key];
        } else {
            throw new Error('접수 자료를 다시 확인합니다.');
        }
    }
    if (current && JSON.stringify(current.ballotWindow)===JSON.stringify(next.ballotWindow) && ['members','agendas','attendance','mailElectionVotes','label','assignment','meeting','currentAgendaId','expires']
        .every(key => next[key] === current[key])) return current;
    const admission=result.ballotWindow?.admission ?? 'open';
    return {
        ...next, role:'checkin', deskLabel:result.label, activeMeetingId:admission==='open'?result.mid:null,
        voteData: current?.voteData?.meetingAdmissionStatus[result.mid]===admission ? current.voteData :
            { meetingAdmissionStatus: { [result.mid]: admission } },
        writtenVotes: [], lastDataSyncAt: new Date().toISOString()
    };
}
