export const generalLabels = {direct:'직접 참석', proxy:'대리 참석', written:'서면결의', none:'미참석'};
export const electionLabels = {onsite:'현장투표', mail:'우편투표', none:'미참여'};
export const rosterFilters = [
    ['all','전체'], ['direct','직접'], ['proxy','대리'], ['written','서면'],
    ['electionOnly','선거만 참여'], ['unregistered','미접수']
];
export const admissionFilters = [
    ['all','전체 명부'], ['none','일반 미접수'], ['direct','직접 참석'], ['proxy','대리 참석'], ['written','서면 제출'],
    ['onsite','현장투표'], ['mail','우편투표'], ['absent','선거 미참여'], ['issue','대리인 확인 필요']
];

export const electionMode = r => !r?.has_election ? 'none' : r.type==='direct' ? 'onsite' : 'mail';
export const proxyOf = r => r?.type==='proxy' ? r.proxy_name?.trim() || '' : '';
export const proxyKey = name => name.replace(/\s/g,'').toLowerCase();

export function isNamedApprovalGroup({method,candidates}) {
    return method==='approval_majority' && candidates.length>0 &&
        candidates.every(c=>!c.agenda.secret_ballot && c.method===method);
}

export function initialAdmissionVotes(row,meetingId,groups,savedVotes) {
    if (row.record) {
        if (row.election!=='mail') return {};
        return Object.fromEntries(savedVotes.filter(v=>v.meeting_id===meetingId && v.member_id===row.id)
            .map(v=>[v.agenda_id,v.choice]));
    }
    const votes={};
    for (const {candidates} of groups.filter(isNamedApprovalGroup)) {
        for (const {agenda} of candidates) votes[agenda.id]='yes';
    }
    return votes;
}

export function rosterRows(rows, byMember) {
    const names=new Map();
    for (const record of byMember.values()) {
        const key=proxyKey(proxyOf(record));
        if (key) names.set(key,(names.get(key)||0)+1);
    }
    return rows.map(row=>{
        const record=byMember.get(row.id);
        const proxy=proxyOf(record);
        const count=names.get(proxyKey(proxy));
        const type=record?.type || 'none';
        const election=electionMode(record);
        // Each member has one roster color, even if they also mailed an election ballot.
        const category=type!=='none' ? type : election==='none' ? 'unregistered' : 'electionOnly';
        const issue=type!=='proxy' ? '' : !proxy ? '성명 미입력' : count>1 ? '동일 이름 '+count+'건' : '';
        return {...row,record,type,proxy,election,issue,category};
    });
}

export function matchesAdmission(row,filter,query='') {
    if (query && !proxyKey(row.label+' '+row.proxy).includes(proxyKey(query))) return false;
    if (filter==='none') return row.type==='none';
    if (filter==='absent') return row.election==='none';
    if (filter==='issue') return !!row.issue;
    return filter==='all' || row.category===filter || row.election===filter;
}

export function projectedStats(stats,record,type,election) {
    const next={...stats};
    if (record?.type) { next[record.type]--; next.total--; }
    if (type && type!=='none') { next[type]++; next.total++; }
    next.election+=Number(!!election && election!=='none')-Number(!!record?.has_election);
    if (stats.participantTotal!=null) {
        const participates=(type && type!=='none') || (election && election!=='none');
        next.participantTotal+=Number(!!participates)-Number(!!(record?.type || record?.has_election));
    }
    return next;
}

// A cancellation removes the saved record, even if the editor contains an unsaved draft.
export function admissionImpact(stats,records,record,{cancel,type,mode,issued,hasElection}) {
    const next=projectedStats(stats,record,cancel?'none':type,cancel?'none':mode);
    const rows=[];
    function add(label,before,after,{detail=false,unit='명'}={}) {
        if (detail && before===after) return;
        rows.push({label,before,after,delta:after-before,unit,detail});
    }
    if (hasElection && stats.participantTotal!=null) add('전체 접수',stats.participantTotal,next.participantTotal);
    add('일반 안건 참석',stats.total,next.total);
    for (const key of ['direct','proxy','written']) {
        add(generalLabels[key],stats[key],next[key],{detail:true});
    }
    const previous=electionMode(record);
    const target=cancel?'none':mode;
    if (hasElection || stats.election || next.election) add('선거 참여',stats.election,next.election);
    const issueDelta=Number(!cancel && !!issued)-Number(!!record?.ballot_issued);
    if (previous!==target || issueDelta) {
        let onsite=0, ballots=0;
        for (const r of records.values()) {
            if (electionMode(r)==='onsite') onsite++;
            if (r.ballot_issued) ballots++;
        }
        const onsiteAfter=onsite+Number(target==='onsite')-Number(previous==='onsite');
        add('현장투표',onsite,onsiteAfter,{detail:true});
        add('우편투표',stats.election-onsite,next.election-onsiteAfter,{detail:true});
        if (issueDelta) add('선거용지 교부',ballots,ballots+issueDelta,{unit:'부'});
    }
    return {rows,next};
}
