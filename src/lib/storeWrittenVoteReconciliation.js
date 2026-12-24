import { electionGroups, mailProblem } from './electionManagement.js';
import { getExcludedMemberIds } from './storeHelpers.js';
import { getUniqueAttendanceRecords, withLegacyVoteTotals } from './voteCalculations.js';

// This read path never creates a ballot or writes an aggregate back to Supabase.
export function deriveBallots({ agendas, members, attendance, writtenVotes, mailElectionVotes, voteData }) {
    const choices = new Map();
    const invalid = new Map();
    const mail = [];
    const mailByAgenda = new Map();
    const attendanceByMeeting = new Map();
    for (const row of attendance) {
        if (!attendanceByMeeting.has(row.meeting_id)) attendanceByMeeting.set(row.meeting_id, []);
        attendanceByMeeting.get(row.meeting_id).push(row);
    }
    const errors = {};
    const meetingByAgenda = new Map();
    const eligible = new Map();
    let meetingId = null;
    for (const agenda of agendas) {
        if (agenda.type === 'folder') {
            meetingId = agenda.id;
            const excluded = new Set(getExcludedMemberIds(voteData, meetingId, agendas));
            const active = new Set(members.filter(m => m.is_active !== false && !excluded.has(m.id)).map(m => m.id));
            const records = getUniqueAttendanceRecords(attendanceByMeeting.get(meetingId), meetingId, active);
            eligible.set(meetingId, {
                active, elections: [], aggregate:!!agenda.aggregate_written,
                written: new Set(records.filter(r => r.type === 'written').map(r => r.member_id)),
                mail: new Set(records.filter(r => r.has_election && r.type !== 'direct').map(r => r.member_id))
            });
        } else {
            if (agenda.type === 'election') eligible.get(meetingId)?.elections.push(agenda);
            meetingByAgenda.set(agenda.id, { meetingId, secret: agenda.secret_ballot, election: agenda.type === 'election' });
        }
    }
    function collect(rows, election) {
        for (const row of rows) {
            const { agenda_id: id, member_id: member, choice } = row;
            const target = meetingByAgenda.get(id);
            if (!target) continue;
            const roster = eligible.get(target.meetingId);
            if (!roster || target.secret || target.meetingId !== row.meeting_id || target.election !== election) {
                errors[id] = '총회 또는 안건 유형이 일치하지 않는 표가 있습니다.';
                continue;
            }
            if (!roster.active.has(member)) continue;
            if (!choices.has(id)) choices.set(id, new Map());
            const votes = choices.get(id);
            if (votes.has(member) || !['yes', 'no', 'abstain'].includes(choice) && (election || !['hold','invalid'].includes(choice))
                || !(election ? roster.mail : roster.written).has(member)) {
                errors[id] = '중복표 또는 접수 내역과 일치하지 않는 표가 있습니다.';
                continue;
            }
            if (choice === 'invalid') invalid.set(id,(invalid.get(id) || 0)+1);
            if (choice === 'hold') errors[id] ??= '판독 보류된 서면 응답을 확인하세요.';
            votes.set(member, choice === 'invalid' ? 'abstain' : choice);
            if (election) {
                mail.push(row);
                if (!mailByAgenda.has(id)) mailByAgenda.set(id, []);
                mailByAgenda.get(id).push(row);
            }
        }
    }
    collect(writtenVotes, false);
    collect(mailElectionVotes, true);
    // Check ballots from every desk, including temporary desks without the meeting settings.
    for (const [id, roster] of eligible) {
        if (!roster.mail.size) continue;
        for (const group of electionGroups(roster.elections, voteData?.electionPositions?.[id])) {
            if (group.candidates.length < 2 || !group.candidates.some(c => c.method === 'chair_runoff' || (group.seats && c.method === 'plurality'))) continue;
            for (const member of roster.mail) {
                const answers = Object.fromEntries(group.candidates.map(({ agenda }) => [agenda.id, choices.get(agenda.id)?.get(member)]));
                const issue = mailProblem([group], answers);
                if (!issue) continue;
                for (const { agenda } of group.candidates) errors[agenda.id] ??= '우편투표 확인 필요 · ' + issue;
                break;
            }
        }
    }
    const resolved = agendas.map(agenda => {
        const target = meetingByAgenda.get(agenda.id);
        if (!target) return agenda;
        const roster = eligible.get(target.meetingId);
        const votes = choices.get(agenda.id) || new Map();
        if (target.secret) {
            if (!roster) errors[agenda.id] = '총회 명부를 확인하세요.';
            return withLegacyVoteTotals({ ...agenda, written_yes: 0, written_no: 0, written_abstain: 0 });
        }
        if (!target.election && roster?.aggregate) {
            if (votes.size) errors[agenda.id] = '무기명 안건에 개인별 서면 응답이 있습니다.';
            const snap=agenda.vote_snapshot;
            const fixed=snap?.fixed;
            return withLegacyVoteTotals({...agenda,written_yes:fixed?.yes ?? 0,written_no:fixed?.no ?? 0,
                written_abstain:fixed?.abstain ?? 0,written_invalid:snap?.writtenInvalid ?? 0});
        }
        if (!target.election && roster && votes.size < roster.written.size && !agenda.vote_snapshot) {
            errors[agenda.id] ??= '이 안건의 서면 응답 ' + (roster.written.size - votes.size) + '건이 미입력 상태입니다. 서면 개표에서 입력하세요.';
        } else if (!roster || (target.election && votes.size !== roster.mail.size)) {
            errors[agenda.id] ??= '총회 소속 또는 우편투표 미기재 내역을 확인하세요.';
        }
        if (target.election) return withLegacyVoteTotals(agenda, { mailElectionVotes: mailByAgenda.get(agenda.id) || [] });
        if (!Object.hasOwn(agenda, 'onsite_yes')) {
            if (roster?.written.size) errors[agenda.id] = '서면·현장 분리 집계 설정이 필요합니다.';
            return agenda;
        }
        const totals = { written_yes: 0, written_no: 0, written_abstain: 0 };
        for (const choice of votes.values()) if (choice !== 'hold') totals['written_' + choice]++;
        return withLegacyVoteTotals({ ...agenda, ...totals, ...(invalid.has(agenda.id) || 'written_invalid' in agenda ? { written_invalid: invalid.get(agenda.id) || 0 } : {}) });
    });
    return { agendas: resolved, mailElectionVotes: mail, ballotErrors: errors };
}
