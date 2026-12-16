import { normalizeCheckInPayload } from './storeNormalizers';
import { getAgendaIdsForMeeting, isElectionModeAllowedForMeetingType } from './voteCalculations';
import { getExcludedMemberIds, getMeetingAdmissionStatus } from './storeHelpers';
import { checkInMember, replaceCheckInMember, cancelCheckInMember, saveWrittenAdmission } from './votecastRepository';

function validateBallots(agendas, rows) {
    const ids = new Set(agendas.map(a => a.id));
    return ids.size > 0 && rows.every(row =>
        ['yes', 'no', 'abstain'].includes(row.choice) && ids.delete(row.agenda_id)
    ) && ids.size === 0;
}

export function createAttendanceActions({ getState, getPending, getChannel, refreshBallots }) {
    async function commit(mode, memberId, input, proxy, votes) {
        const state = getState();
        const payload = normalizeCheckInPayload(input, proxy, votes);
        const meetingId = payload.meetingId || state.activeMeetingId;
        const key = meetingId + ':' + memberId;
        const pending = getPending();
        const fail = message => ({ ok: false, error: new Error(message) });
        if (!meetingId || state.activeMeetingId !== meetingId
            || getMeetingAdmissionStatus(state.voteData, meetingId) !== 'open') {
            return fail('현재 접수 중인 총회가 아닙니다.');
        }
        if (state.dataConnectionError) return fail(state.dataConnectionError);
        if (pending.has(key)) return fail('이미 처리 중입니다.');
        const existing = state.attendance.find(r => r.member_id === memberId && r.meeting_id === meetingId);
        const expectedId = input?.expectedId;
        if (mode === 'new' ? !!existing : expectedId == null || existing?.id !== expectedId) {
            return fail('접수 상태가 변경되었습니다. 목록에서 다시 확인하세요.');
        }
        if (input?.writtenOnly && existing?.type && existing.type !== 'written') {
            return fail('본인 또는 대리로 접수된 조합원입니다.');
        }
        const { meetingType, electionMode, hasElection, writtenVotes, electionVotes } = payload;
        if (mode !== 'cancel') {
            if (getExcludedMemberIds(state.voteData, meetingId, state.agendas).includes(memberId)
                || !state.members.some(m => m.id === memberId && m.is_active !== false)) return fail('총회 명부를 확인하세요.');
            if ((!meetingType && !hasElection) || !isElectionModeAllowedForMeetingType(meetingType, electionMode)) {
                return fail('참석 유형과 선거 참여 방식을 확인하세요.');
            }
            const ids = new Set(getAgendaIdsForMeeting(state.agendas, meetingId));
            const items = state.agendas.filter(a => ids.has(a.id));
            if ((meetingType === 'written' && !validateBallots(items.filter(a => a.type !== 'election'), writtenVotes))
                || (electionMode === 'mail' && !validateBallots(items.filter(a => a.type === 'election'), electionVotes))) {
                return fail('미기재 또는 중복된 표가 있습니다. 안건별 선택을 확인하세요.');
            }
        }
        pending.add(key);
        try {
            const save = mode === 'edit' ? replaceCheckInMember : checkInMember;
            const { error } = input?.writtenOnly
                ? await saveWrittenAdmission(memberId, meetingId, expectedId, mode === 'cancel' ? null : writtenVotes)
                : mode === 'cancel'
                ? await cancelCheckInMember(memberId, meetingId, expectedId)
                : await save({ memberId, meetingId, expectedId, type: meetingType, hasElection,
                    proxyName: payload.proxyName, ballotIssued: payload.ballotIssued,
                    votes: writtenVotes.length ? writtenVotes : null,
                    electionVotes: electionVotes.length ? electionVotes : null });
            if (error) {
                if (error.code === 'VC001') await refreshBallots();
                return { ok: false, error };
            }
            // The broadcast is only an invalidation. No individual choices travel on a public channel.
            getChannel()?.send({ type: 'broadcast', event: 'changed', payload: { meetingId } })
                .catch(() => {});
            await refreshBallots();
            return { ok: true };
        } catch (error) {
            return { ok: false, error };
        } finally {
            pending.delete(key);
        }
    }
    return {
        saveWrittenAdmission: (memberId, meetingId, expectedId, writtenVotes) =>
            commit(writtenVotes === null ? 'cancel' : expectedId == null ? 'new' : 'edit', memberId, {
                writtenOnly: true, meetingType: 'written', meetingId, expectedId, writtenVotes
            }),
        checkInMember: (...args) => commit('new', ...args),
        replaceCheckInMember: (...args) => commit('edit', ...args),
        cancelCheckInMember: (memberId, meetingId, expectedId) => commit('cancel', memberId, { meetingId, expectedId }),
        getCheckInDetails: async (memberId, meetingId = getState().activeMeetingId) => {
            const latest = await refreshBallots();
            if (!latest) throw new Error('접수 내역을 다시 불러오지 못했습니다.');
            const matches = row => row.member_id === memberId && row.meeting_id === meetingId;
            const record = latest.attendance.find(matches);
            if (!record) throw new Error('기존 접수 내역이 없습니다.');
            const choices = rows => Object.fromEntries(rows.filter(matches).map(row => [row.agenda_id, row.choice]));
            return {
                attendanceRecord: record, meetingType: record.type || 'none',
                electionMode: record.has_election ? (record.type === 'direct' ? 'onsite' : 'mail') : 'none',
                proxyName: record.proxy_name || '', ballotIssued: !!record.ballot_issued,
                writtenVotes: choices(latest.writtenVotes), electionVotes: choices(latest.mailElectionVotes)
            };
        }
    };
}
