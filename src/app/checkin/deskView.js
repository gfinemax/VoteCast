export function meetingHeading(title = '') {
    const match = title.match(/^(.+?)\s*\(\s*(\d{1,2})월\s*(\d{1,2})일\s*\)\s*$/);
    if (!match) return { title };
    return { title: match[1], date: match[2].padStart(2, '0') + '.' + match[3].padStart(2, '0') };
}

const normalize = value => String(value ?? '').normalize('NFC').replace(/\s+/g, '');

export function rosterView(members, records, filter, search) {
    const query = normalize(search);
    const visible = members.filter(member => {
        const record = records.get(member.id);
        if (query) {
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
