const normalize=value=>String(value??'').normalize('NFC').replace(/\s/g,'');

export function ballotRoster(members,records,phase,filter='eligible',search='') {
    const mine=new Set(phase?.mine);
    const blocked=new Set(phase?.blocked);
    const counts={all:members.length,ready:0,issued:0,direct:0,mail:0,election:0,unknown:0};
    const visible=[];
    const query=normalize(search);
    for (const member of members) {
        const record=records.get(member.id);
        const direct=record?.type==='direct';
        const mailed=!direct && record?.has_election;
        const issued=direct && record.ballot_issued;
        const conflict=direct && (blocked.has(String(record.id)) || record.has_election==null || record.ballot_issued==null);
        if (direct) counts.direct++;
        if (record?.has_election) counts.election++;
        if (mailed) counts.mail++;
        const status=issued?'issued':mailed?'mail':!direct?'absent':record.has_election || conflict?'unknown':'ready';
        if (['issued','ready','unknown'].includes(status)) counts[status]++;
        const own=!!issued && mine.has(String(record.id));
        if (filter==='eligible') {
            if (status!=='ready' && status!=='issued') continue;
        } else if (filter==='mine' ? !own : filter!=='all' && status!==filter) continue;
        if (query && ![member.unit,member.name].some(value=>normalize(value).includes(query))) continue;
        const reason=issued?'교부 완료':mailed?'우편투표 완료':conflict?'기록 확인 필요':status==='unknown'?'기존 참여 확인':
            direct?'직접 참석':record?.type==='proxy'?'대리 참석':record?.type==='written'?'서면결의':'미접수';
        visible.push({member,record,status,reason,own});
    }
    if (filter==='eligible') visible.sort((a,b)=>Number(a.status==='issued')-Number(b.status==='issued'));
    return {visible,counts};
}
