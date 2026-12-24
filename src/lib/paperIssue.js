// The paper packet belongs to this meeting only. Identify the fourteen
// resolutions by stable IDs, not by their current display order or title.
export const usesPaperDesk = mid => mid===25;
export const ratificationAgenda = id => id>=32 && id<=45;
export const onsite = type => type==='direct' || type==='proxy';
export const issuedLabel = value => value==null?'미확인':value?'교부':'미교부';

// Legacy direct participants could be registered without checking issuance.
export const electionIssueLabel = record => record.has_election && !record.ballot_issued
    ? '교부 확인 필요' : issuedLabel(record.ballot_issued);

// A proxy can represent a member who already voted by mail. The mail
// receipt belongs to the member, never to the proxy.
export function paperStatuses(record) {
    const {type,has_election,ballot_issued,ratification_issued}=record || {};
    let election='—';
    if (type==='direct') {
        election=has_election && !ballot_issued ? '미확인' : issuedLabel(ballot_issued);
    } else if (has_election) {
        election='우편';
    } else if (type==='proxy') {
        election='교부 불가';
    }
    const ratification=onsite(type) ? issuedLabel(ratification_issued) : type==='written' ? '서면 제출' : '—';
    return [election,ratification];
}

export function paperRoster(rows,filter) {
    const counts={'전체':rows.length,'미확인':0,'미교부':0};
    const visible=[];
    for (const row of rows) {
        const papers=paperStatuses(row.record);
        if (papers.includes('미확인')) counts['미확인']++;
        if (papers.includes('미교부')) counts['미교부']++;
        if (filter==='전체' || papers.includes(filter)) visible.push({...row,papers});
    }
    return {counts,visible};
}

export function paperTotals(records) {
    const result={election:0,electionUnknown:0,ratification:0,unknown:0,mail:0};
    for (const r of records) {
        if (!r) continue;
        if (r.has_election && r.type!=='direct') result.mail++;
        if (r.type==='direct' && r.ballot_issued) result.election++;
        else if (r.type==='direct' && r.has_election) result.electionUnknown++;
        if (!onsite(r.type)) continue;
        if (r.ratification_issued==null) result.unknown++;
        else if (r.ratification_issued) result.ratification++;
    }
    return result;
}

export function paperReference(row,totals) {
    if (!totals || row.frozen) return null;
    if (row.isElection) return {
        label:'선거', issued:totals.election+(row.agenda.secret_ballot?totals.mail:0), unknown:totals.electionUnknown
    };
    if (!ratificationAgenda(row.id)) return null;
    return {label:'제7호',issued:totals.ratification,unknown:totals.unknown};
}

export function paperCorrection(record,type,election,ratification,cancel,mode) {
    if (!record) return false;
    if (cancel) return onsite(record.type);
    return Boolean(record.ballot_issued)!==election ||
        (record.type==='direct' && Boolean(record.has_election)!==(mode==='onsite')) ||
        (onsite(record.type) && ((record.ratification_issued??null)!==ratification || type!==record.type));
}

export function fieldPayload(meetingId,type,proxyName,election,ratification,authorized) {
    const issued=type==='direct' && election;
    return {
        meetingId,meetingType:type,proxyName:type==='proxy'?proxyName.trim():null,
        electionMode:issued?'onsite':'none',ballotIssued:issued,
        papers:{ratification,authorized:type==='proxy' && authorized}
    };
}
