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
    return next;
}
