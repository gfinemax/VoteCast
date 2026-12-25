import { normalizeCheckInPayload } from './storeNormalizers';
import { announceAttendance } from './attendanceSignals';
import { getAgendaIdsForMeeting, isElectionModeAllowedForMeetingType } from './voteCalculations';
import { getExcludedMemberIds, getMeetingAdmissionStatus, isWrittenCountingOpen } from './storeHelpers';
import { usesPaperDesk } from './paperIssue';
import { ballotOperation, fetchDeskReceipt, checkInMember, replaceCheckInMember, cancelCheckInMember, saveWrittenAdmission, saveWrittenCount } from './votecastRepository';

function validateBallots(agendas, rows) {
    const ids = new Set(agendas.map(a => a.id));
    return rows.every(row =>
        ['yes', 'no', 'abstain'].includes(row.choice) && ids.delete(row.agenda_id)
    ) && ids.size === 0;
}

export function createAttendanceActions({ getState, getPending, getChannel, refreshBallots, desk, role }) {
    async function persist(meetingId, key, request, change) {
        const pending = getPending();
        if (pending.has(key)) return { ok: false, error: new Error('이미 처리 중입니다.') };
        pending.add(key);
        try {
            const { error } = await request();
            if (error) {
                if (error.code === 'VC001') await refreshBallots();
                return { ok: false, error };
            }
            announceAttendance(getChannel(),meetingId,change);
            window.dispatchEvent(new CustomEvent('votecast-attendance-changed',{detail:{meetingId,change}}));
            await refreshBallots([change]);
            return { ok: true };
        } catch (error) {
            if (error.code === 'VC001') await refreshBallots();
            return { ok: false, error };
        } finally {
            pending.delete(key);
        }
    }

    async function commit(mode, memberId, input, proxy, votes) {
        const state = getState();
        const payload = normalizeCheckInPayload(input, proxy, votes);
        const meetingId = payload.meetingId || state.activeMeetingId;
        const key = meetingId + ':' + memberId;
        const fail = message => ({ ok: false, error: new Error(message) });
        const status = getMeetingAdmissionStatus(state.voteData, meetingId);
        const correction = !desk && usesPaperDesk(meetingId) && status === 'closed'
            && (role === 'admin' || role === 'commission') && (mode === 'edit' || mode === 'cancel')
            && input?.papers?.committeeCorrection === true && !input.papers.fieldDesk;
        if (!meetingId || (!correction && (state.activeMeetingId !== meetingId || status !== 'open'))) {
            return fail('현재 접수 중인 총회가 아닙니다.');
        }
        if (state.dataConnectionError) return fail(state.dataConnectionError);
        const existing = state.attendance.find(r => r.member_id === memberId && r.meeting_id === meetingId);
        const expectedId = input?.expectedId;
        if (mode === 'new' ? !!existing : expectedId == null || existing?.id !== expectedId) {
            return fail('접수 상태가 변경되었습니다. 목록에서 다시 확인하세요.');
        }
        if (input?.writtenOnly && existing?.type && existing.type !== 'written') {
            return fail('본인 또는 대리로 접수된 조합원입니다.');
        }
        const { meetingType, electionMode, hasElection, electionVotes } = payload;
        if (mode !== 'cancel') {
            if (getExcludedMemberIds(state.voteData, meetingId, state.agendas).includes(memberId)
                || !state.members.some(m => m.id === memberId && m.is_active !== false)) return fail('총회 명부를 확인하세요.');
            if ((!meetingType && !hasElection) || !isElectionModeAllowedForMeetingType(meetingType, electionMode)) {
                return fail('참석 유형과 선거 참여 방식을 확인하세요.');
            }
            const ids = new Set(getAgendaIdsForMeeting(state.agendas, meetingId));
            const items = state.agendas.filter(a => ids.has(a.id));
            if (meetingType === 'written' && !items.some(a => a.type !== 'election')) return fail('서면결의 대상 안건이 없습니다.');
            if (electionMode === 'mail' && (!items.some(a => a.type === 'election') || !validateBallots(items.filter(a => a.type === 'election' && !a.secret_ballot), electionVotes))) {
                return fail('미기재 또는 중복된 표가 있습니다. 안건별 선택을 확인하세요.');
            }
        }
        const touchesMail = electionMode === 'mail' || (existing?.has_election && existing.type !== 'direct');
        return persist(meetingId, key, () => {
            if (desk) return desk.save(mode, { ...payload, papers:input?.papers, memberId, meetingId, expectedId });
            if (input?.writtenOnly) return saveWrittenAdmission(memberId, meetingId, expectedId, mode === 'cancel');
            if (mode === 'cancel') return cancelCheckInMember(memberId, meetingId, expectedId, input?.papers);
            const save = mode === 'edit' ? replaceCheckInMember : checkInMember;
            return save({ papers:input?.papers, memberId, meetingId, expectedId, type: meetingType, hasElection,
                proxyName: payload.proxyName, ballotIssued: payload.ballotIssued,
                electionVotes: electionVotes.length ? electionVotes : null });
        }, touchesMail ? 'election' : 'attendance');
    }
    return {
        saveWrittenAdmission: (memberId, meetingId, expectedId, cancel = false) =>
            commit(cancel ? 'cancel' : expectedId == null ? 'new' : 'edit', memberId, {
                writtenOnly: true, meetingType: 'written', meetingId, expectedId
            }),
        saveWrittenCount: (meetingId, entries) => {
            const state = getState();
            if (state.dataConnectionError || !isWrittenCountingOpen(state.voteData, meetingId, state.activeMeetingId)) {
                return { ok: false, error: new Error(state.dataConnectionError || '서면 개표가 열려 있지 않습니다.') };
            }
            return persist(meetingId, 'count:' + meetingId, () => saveWrittenCount(meetingId, entries), 'written');
        },
        checkInMember: (...args) => commit('new', ...args),
        replaceCheckInMember: (...args) => commit('edit', ...args),
        cancelCheckInMember: (memberId, meetingId, expectedId, papers) => commit('cancel', memberId, { meetingId, expectedId, papers }),
        saveBallot: (meetingId,action,data) => {
            const state=getState();
            if (state.dataConnectionError || !usesPaperDesk(meetingId) ||
                (desk && (meetingId!==state.mid || !state.ballotWindow?.open || !['issue','return'].includes(action)))) {
                return Promise.resolve({ok:false,error:new Error('교부 상태와 연결을 확인하세요.')});
            }
            return persist(meetingId,meetingId+':'+(data.memberId??'window'),()=>
                desk ? desk.save(action,{...data,meetingId}) : ballotOperation(meetingId,action,data),'attendance');
        },
        getDeskReceipt: desk ? desk.detail : fetchDeskReceipt,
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
                writtenVotes: choices(latest.writtenVotes),
                electionVotes: desk ? await desk.mail(memberId, meetingId, record.id) : choices(latest.mailElectionVotes)
            };
        }
    };
}
