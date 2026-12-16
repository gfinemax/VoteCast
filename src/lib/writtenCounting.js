import { getExcludedMemberIds } from './storeHelpers.js';
import { getAgendaIdsForMeeting, getMeetingAttendanceStats, getUniqueAttendanceRecords } from './voteCalculations.js';

export const writtenKey = (agendaId, memberId) => agendaId + ':' + memberId;

export function writtenReport(state, meetingId) {
    const { agendas, members, voteData, attendance, writtenVotes } = state;
    const excluded = new Set(getExcludedMemberIds(voteData, meetingId, agendas));
    const roster = members.filter(m => m.is_active !== false && !excluded.has(m.id));
    const records = getUniqueAttendanceRecords(attendance, meetingId, new Set(roster.map(m => m.id)));
    const byMember = new Map(records.map(r => [r.member_id, r]));
    const registered = roster.filter(m => byMember.get(m.id)?.type === 'written');
    const stats = getMeetingAttendanceStats(records, meetingId);
    const ids = new Set(getAgendaIdsForMeeting(agendas, meetingId));
    const items = agendas.filter(a => ids.has(a.id) && a.type !== 'election');
    const ballots = new Map();
    for (const vote of writtenVotes) {
        if (vote.meeting_id === meetingId && ['yes','no','abstain'].includes(vote.choice)) {
            ballots.set(writtenKey(vote.agenda_id, vote.member_id), vote);
        }
    }
    // A late admission cannot create a new obligation on a frozen decision.
    const pendingFor = member => items.filter(a => !a.vote_snapshot && !ballots.has(writtenKey(a.id, member.id))).length;
    const pending = new Map(registered.map(m => [m.id, pendingFor(m)]));
    const remaining = [...pending.values()].reduce((sum, n) => sum + n, 0);
    const complete = items.length ? registered.filter(m => !pending.get(m.id)).length : 0;
    return { roster, registered, stats, byMember, items, ballots, pending, remaining, complete };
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
