import { getExcludedMemberIds } from './storeHelpers.js';
import { getAgendaIdsForMeeting, getMeetingAttendanceStats, getUniqueAttendanceRecords } from './voteCalculations.js';

export const writtenKey = (agendaId, memberId) => agendaId + ':' + memberId;

// Only prepare edits for one paper. Keep the original revisions for the regular save checks.
export function fillWrittenDraft(cells, memberId, draft, choice) {
    if (choice !== 'yes' && choice !== 'no') throw new Error('찬성 또는 반대를 선택하세요.');
    const next = { ...draft };
    let changed = 0, replaced = 0;
    for (const cell of cells) {
        if (cell.frozen || cell.entry.member_id !== memberId) continue;
        const current = draft[cell.key]?.choice ?? cell.choice;
        if (current === choice) continue;
        changed++;
        if (current) replaced++;
        if (cell.choice === choice) delete next[cell.key];
        else next[cell.key] = { version: cell.version, choice, entry: cell.entry };
    }
    return { next, changed, replaced };
}

export function writtenReport(state, meetingId) {
    const { agendas, members, voteData, attendance, writtenVotes } = state;
    const excluded = new Set(getExcludedMemberIds(voteData, meetingId, agendas));
    const roster = members.filter(m => m.is_active !== false && !excluded.has(m.id));
    const records = getUniqueAttendanceRecords(attendance, meetingId, new Set(roster.map(m => m.id)));
    const byMember = new Map(records.map(r => [r.member_id, r]));
    const registered = roster.filter(m => byMember.get(m.id)?.type === 'written');
    const stats = getMeetingAttendanceStats(records, meetingId);
    const ids = new Set(getAgendaIdsForMeeting(agendas, meetingId));
    const hasSecret = agendas.some(a => ids.has(a.id) && a.secret_ballot && a.type !== 'election');
    const aggregate = !!agendas.find(a=>a.id===meetingId)?.aggregate_written;
    const targets = agendas.filter(a => ids.has(a.id) && a.type !== 'election' && !a.secret_ballot);
    const items = aggregate ? [] : targets;
    const ballots = new Map();
    const open = new Set(items.filter(a => !a.vote_snapshot).map(a => a.id));
    const pending = new Map(registered.map(m => [m.id, open.size]));
    for (const vote of writtenVotes) {
        if (vote.meeting_id === meetingId && ['yes','no','abstain','invalid','hold'].includes(vote.choice)) {
            const key = writtenKey(vote.agenda_id, vote.member_id);
            if (vote.choice !== 'hold' && open.has(vote.agenda_id) && pending.has(vote.member_id) && !ballots.has(key)) {
                pending.set(vote.member_id, pending.get(vote.member_id) - 1);
            }
            ballots.set(key, vote);
        }
    }
    const remaining = [...pending.values()].reduce((sum, n) => sum + n, 0);
    const complete = items.length ? registered.filter(m => !pending.get(m.id)).length : 0;
    return { aggregate, acceptsWritten:hasSecret || targets.length>0, hasSecret, roster, registered, stats, byMember, items, ballots, pending, remaining, complete };
}

export function writtenCells(report, axis, id) {
    const cells = [];
    for (const a of report.items) {
        if (axis === 'agenda' && a.id !== id) continue;
        for (const m of report.registered) {
            if (axis === 'member' && m.id !== id) continue;
            const key = writtenKey(a.id, m.id);
            const vote = report.ballots.get(key);
            const member = [m.unit, m.name].filter(Boolean).join(' · ');
            const record = report.byMember.get(m.id);
            const entry = { agenda_id: a.id, agenda_title: a.title, member_id: m.id,
                attendance_id: String(record.id), expected_vote: vote?.id ?? null };
            const frozen = !!a.vote_snapshot;
            cells.push({ key, label: axis === 'agenda' ? member : a.title, frozen, entry,
                choice: vote?.choice, version: JSON.stringify([entry, member, frozen]) });
        }
    }
    return cells;
}
