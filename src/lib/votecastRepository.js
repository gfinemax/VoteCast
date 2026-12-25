import { fetchAllRows } from './pagination';
import { supabase } from '@/lib/supabase';

export const fetchSystemSettings = () => (
    supabase
        .from('system_settings')
        .select('*')
        .eq('id', 1)
        .single()
);

// Serialize writes on one terminal. Compare the previous server revision on other terminals.
const expectedVersions = new WeakMap();
export function trackRevision(data, expected) {
    expectedVersions.set(data, expected);
    return data;
}

let queue = Promise.resolve();
export function updateSystemSettings(fields) {
    const run = async () => {
        const expected = expectedVersions.get(fields.vote_data);
        const request = supabase.from('system_settings').update(fields).eq('id', 1);
        if (expected != null) {
            if (expected === 0) request.or('vote_data->>__syncVersion.is.null,vote_data->>__syncVersion.eq.0');
            else request.eq('vote_data->>__syncVersion', String(expected));
        }
        const result = await request.select('id').single();
        if (result.error && expected != null) {
            window.dispatchEvent(new Event('votecast-settings-conflict'));
            if (result.error.code === 'PGRST116') {
                return { error: new Error('다른 단말에서 설정이 변경되었습니다. 최신 자료를 확인한 후 다시 저장하세요.') };
            }
        }
        return result;
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
}

export async function committeeDocument(meetingId, action, payload = {}) {
    const { data, error } = await supabase.rpc('votecast_committee_document', {
        p_mid: meetingId, p_action: action, p_data: payload
    });
    if (error || !data) throw error || new Error('문서를 확인할 수 없습니다.');
    return data;
}

export const fetchProjectorState = () => supabase.rpc('votecast_projector');

export async function certificateSeal(action, { expectedId, image, savedId } = {}) {
    const { data, error } = await supabase.rpc('votecast_certificate_seal', {
        p_action: action, p_expected_id: expectedId, p_image: image, p_saved_id: savedId
    });
    if (error || !data) {
        const message = ['VC001', 'P0001', '42501'].includes(error?.code)
            ? error.message : '직인 저장소에 연결할 수 없습니다. 다시 불러와 주세요.';
        throw new Error(message);
    }
    return data;
}

export const fetchAgendas = () => fetchAllRows(
    () => supabase.from('agendas').select('*', { count: 'exact' }), 'order_index'
);

export const fetchAgendaById = (id) => (
    supabase
        .from('agendas')
        .select('*')
        .eq('id', id)
        .single()
);

export const updateAgendaOrderIndex = (id, orderIndex) => (
    updateAgendaFields(id, { order_index: orderIndex })
);

export const fetchAgendaOrderRowsFrom = (orderIndex) => (
    supabase
        .from('agendas')
        .select('id, order_index')
        .gte('order_index', orderIndex)
        .order('order_index', { ascending: false })
);

export const fetchMaxAgendaOrder = () => (
    supabase
        .from('agendas')
        .select('order_index')
        .order('order_index', { ascending: false })
        .limit(1)
);

export const fetchMaxAgendaId = () => (
    supabase
        .from('agendas')
        .select('id')
        .order('id', { ascending: false })
        .limit(1)
);

export const insertAgenda = (agenda) => (
    supabase
        .from('agendas')
        .insert(agenda)
        .select()
        .single()
);

export function updateAgendaFields(id, fields, previous) {
    if (fields.vote_snapshot === null && fields.correction_reason && previous && !('correction_reason' in previous)) {
        return supabase.rpc('votecast_count_cancel', {
            p_id: id, p_revision: previous.vote_revision, p_reason: fields.correction_reason
        }).single();
    }
    const request = supabase.from('agendas').update(fields).eq('id', id);
    if (previous?.vote_revision != null) request.eq('vote_revision', previous.vote_revision);
    return request.select().single();
}

export async function maintainMeeting(meetingId, action, { token, pin, confirmation, backup } = {}) {
    const { data, error } = await supabase.rpc('votecast_meeting_maintenance', {
        p_action: action, p_meeting: meetingId, p_token: token, p_pin: pin,
        p_confirmation: confirmation, p_backup: backup,
    });
    if (!error && data) return data;
    if (error?.code === 'PGRST202') throw new Error('총회 초기화 기능을 사용하려면 meeting_reset_restore SQL을 먼저 적용해 주세요.');
    if (error?.code === '42501') throw new Error('관리자 권한이 필요합니다.');
    if (error?.code === 'P0001') throw new Error(error.message);
    throw new Error('처리 결과를 확인할 수 없습니다. 다시 실행하기 전에 창을 닫고 최신 백업과 기록을 확인해 주세요.');
}

export async function requestAgendaDeletion(action, { pin, newPin, target } = {}) {
    const { data, error } = await supabase.rpc('votecast_agenda_deletion', {
        p_action: action,
        p_pin: pin,
        p_new_pin: newPin,
        p_id: target?.id,
        p_revision: target?.vote_revision,
        p_title: target?.title,
    });
    if (!error) return data;
    if (error.code === 'PGRST202') return 'missing';
    if (error.code === '42501') return 'forbidden';
    if (error.code === '23503') return 'referenced';
    return 'failed';
}

export const fetchMembers = () => fetchAllRows(
    () => supabase.from('members').select('*', { count: 'exact' })
);

export const fetchMaxMemberId = () => (
    supabase
        .from('members')
        .select('id')
        .order('id', { ascending: false })
        .limit(1)
);

export const insertMember = (member) => (
    supabase
        .from('members')
        .insert(member)
        .select()
        .single()
);

export const updateMemberFields = (id, fields) => (
    supabase
        .from('members')
        .update(fields)
        .eq('id', id)
        .select()
        .single()
);

export const deleteMemberById = (id) => (
    supabase
        .from('members')
        .delete()
        .eq('id', id)
);

function meetingRows(table, columns, meetingId) {
    return fetchAllRows(() => {
        const query = supabase.from(table).select(columns, { count: 'exact' });
        return meetingId == null ? query : query.eq('meeting_id', meetingId);
    });
}

export const fetchAttendance = meetingId => meetingRows('attendance', '*', meetingId);
export const fetchMailElectionVotes = meetingId => meetingRows('mail_election_votes', '*', meetingId);
export const fetchWrittenVotes = meetingId => meetingRows('written_votes', 'id, meeting_id, agenda_id, member_id, choice', meetingId);

// Outside written_count the existing JSON argument carries only the tagged paper metadata.
function saveAdmission(mode, { papers, memberId, meetingId, expectedId, type, hasElection, proxyName, ballotIssued, votes, electionVotes }) {
    return supabase.rpc('votecast_admit', {
        mode, member: memberId, mid: meetingId, expected_id: expectedId == null ? null : String(expectedId),
        kind: type, election: hasElection,
        proxy: proxyName, issued: ballotIssued, written: papers ? { paperIssue: papers } : votes, mail: electionVotes
    });
}

export const ballotOperation = (meetingId,action,data={}) => supabase.rpc('votecast_ballots',{
    p_mid:meetingId,p_action:action,p_data:data
});

export async function fetchDeskReceipt(memberId,meetingId,expectedId) {
    const {data,error}=await supabase.rpc('votecast_desk_receipt',{
        p_mid:meetingId,p_member:memberId,p_expected:String(expectedId)
    });
    if (error) throw error;
    return data;
}

export const checkInMember = payload => saveAdmission('new', payload);
export const replaceCheckInMember = payload => saveAdmission('edit', payload);
export const cancelCheckInMember = (memberId, meetingId, expectedId, papers) => saveAdmission('cancel', { memberId, meetingId, expectedId, papers });
export const saveWrittenAdmission = (memberId, meetingId, expectedId, cancel) =>
    saveAdmission(cancel ? 'written_cancel' : 'written_register', { memberId, meetingId, expectedId });
export const saveWrittenCount = (meetingId, votes) =>
    saveAdmission('written_count', { memberId: null, meetingId, votes });
