import { getElectionAgendaValidationStats } from '../../lib/voteCalculations.js';

// The paper roster records participation separately from physical delivery.
// QR devices do not need individual ballot responses to include postal voters.
export function deskElectionStats(opening, papers, validation) {
    if (!papers) return getElectionAgendaValidationStats(validation);
    return {
        directCount: opening.election - papers.mail,
        actualMailVoteCount: papers.mail,
        expectedTotalVotes: opening.election
    };
}

export function meetingHeading(title = '') {
    const match = title.match(/^(.+?)\s*\(\s*(\d{1,2})월\s*(\d{1,2})일\s*\)\s*$/);
    if (!match) return { title };
    return { title: match[1], date: match[2].padStart(2, '0') + '.' + match[3].padStart(2, '0') };
}

const normalize = value => String(value ?? '').normalize('NFC').replace(/\s+/g, '');

// At election time a proxy's name must never match the member they represent.
export function attendanceLookup(roster, byMember, search) {
    const query=normalize(search);
    if (!query) return [];
    return roster.filter(m=>normalize(m.unit).includes(query) || normalize(m.name).includes(query))
        .map(member=>{
            const record=byMember.get(member.id);
            const direct=record?.type==='direct';
            const warning=record?.ballot_issued ? '선거용지 교부 기록 있음 · 중복 교부 금지'
                : record?.has_election ? direct ? '선거 참여 기록 있음 · 교부 내역 확인 필요' : '우편투표 접수 · 중복 교부 금지'
                : !direct ? '직접 참석 기록 없음' : '';
            return {member,type:record?.type,warning};
        });
}

export function buildRosterSearch(members, records) {
    return new Map(members.map(member => [member.id,
        [member.name, member.unit, member.proxy, records.get(member.id)?.proxy_name].map(normalize)]));
}

export function rosterView(members, records, filter, search, index) {
    const query = normalize(search);
    if (!query && filter === 'all') return { visible: members, searching: false };
    const visible = members.filter(member => {
        const record = records.get(member.id);
        if (query) {
            if (index) return index.get(member.id).some(value => value.includes(query));
            return [member.name, member.unit, member.proxy, record?.proxy_name]
                .some(value => normalize(value).includes(query));
        }
        return filter === 'all' || (filter === 'done' ? !!record : !record);
    });
    return { visible, searching: !!query };
}

// Ignore hidden inputs retained when the operator switches types and switches back.
export function deskChanges(detail, form, electionAgendas) {
    if (!detail) return [];
    const changes = [];
    if (detail.meetingType !== form.meetingType) changes.push('meeting');
    else if (form.meetingType === 'proxy' && detail.proxyName.trim() !== form.proxyName.trim()) {
        changes.push('proxy');
    }
    if (electionAgendas.length) {
        if (detail.electionMode !== form.electionMode) changes.push('election');
        else if (form.electionMode === 'onsite' && detail.ballotIssued !== form.ballotIssued) {
            changes.push('ballot');
        } else if (form.electionMode === 'mail' && electionAgendas.some(
            agenda => detail.electionVotes?.[agenda.id] !== form.electionVotes?.[agenda.id]
        )) changes.push('votes');
    }
    return changes;
}
