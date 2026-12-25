// The desk workflow belongs to this meeting only. Identify the fourteen
// resolutions by stable IDs, not by their current display order or title.
export const usesPaperDesk = mid => mid===25;
export const ratificationAgenda = id => id>=32 && id<=45;
export const onsite = type => type==='direct' || type==='proxy';
const issuedLabel = value => value==null?'미확인':value?'교부':'미교부';

// Legacy direct participants could be registered without checking issuance.
export const electionIssueLabel = record => record.has_election && !record.ballot_issued
    ? '교부 확인 필요' : issuedLabel(record.ballot_issued);

// A proxy can represent a member who already voted by mail. The mail
// receipt belongs to the member, never to the proxy.
export function electionPaperStatus(record) {
    if (record?.type==='direct') {
        return record.has_election && !record.ballot_issued ? '미확인' : issuedLabel(record.ballot_issued);
    }
    if (record?.has_election) return '우편';
    return record?.type==='proxy' ? '교부 불가' : '—';
}

export function paperRoster(rows,filter) {
    const counts={'전체':rows.length,'미확인':0,'미교부':0};
    const visible=[];
    for (const row of rows) {
        const paper=electionPaperStatus(row.record);
        if (paper==='미확인' || paper==='미교부') counts[paper]++;
        if (filter==='전체' || paper===filter) visible.push({...row,paper});
    }
    return {counts,visible};
}

export function paperTotals(records) {
    const result={election:0,electionUnknown:0,mail:0};
    for (const r of records) {
        if (!r) continue;
        if (r.has_election && r.type!=='direct') result.mail++;
        if (r.type==='direct' && r.ballot_issued) result.election++;
        else if (r.type==='direct' && r.has_election) result.electionUnknown++;
    }
    return result;
}

export function paperReference(row,totals) {
    if (!totals || row.frozen || !row.isElection) return null;
    return {
        label:'선거', issued:totals.election+(row.agenda.secret_ballot?totals.mail:0), unknown:totals.electionUnknown
    };
}

export function paperCorrection(record,type,election,cancel,mode) {
    if (!record) return false;
    if (cancel) return onsite(record.type);
    return Boolean(record.ballot_issued)!==election ||
        (record.type==='direct' && Boolean(record.has_election)!==(mode==='onsite')) ||
        (onsite(record.type) && type!==record.type);
}

// The previous admission RPC requires an explicit false for new onsite records.
// Keep its historical value on edits. The updated RPC preserves history itself.
export function admissionPapers(record,type,reason='') {
    const previous=record?.type===type ? record.ratification_issued??null : false;
    return {ratification:onsite(type)?previous:null,reason:reason.trim()};
}

export function fieldPayload(meetingId,type,proxyName) {
    return {
        meetingId,meetingType:type,proxyName:type==='proxy'?proxyName.trim():null,
        electionMode:'none',ballotIssued:false,papers:admissionPapers(null,type)
    };
}
