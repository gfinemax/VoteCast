import { buildDefaultDeclaration, calculateAgendaPass } from './voteCalculations.js';
import { getElectionResultLabel, getElectionRule } from './electionRules.js';
import { configuredRule, evaluateQuorum } from './quorum.js';

export const columns = { issued:'교부', returned:'회수', yes:'찬성', no:'반대', abstain:'기권·무효', invalid:'중 무효' };
export const onsiteColumns = {issued:'교부',returned:'회수',yes:'찬성',no:'반대',invalid:'무효',onsiteAbstain:'기권'};
export const writtenColumns = {writtenYes:'찬성',writtenNo:'반대',writtenInvalid:'무효',writtenAbstain:'기권'};
export const duties = { first:'1차 입력', second:'독립 검산', chair:'위원장', admin:'관리자', observer:'참관',
    assign:'담당자 배정', confirm:'최종 확정', cancel:'확정 취소', broadcast:'결과 송출' };
export const modes = {solo:'위원장 단독 입력 + 현장 검산', dual:'위원 2인 독립 입력 + 자동 대조 검산'};
export const canDecide = board => board?.duty==='chair' || (board?.mode!=='solo' && board?.duty==='admin');
export const canEnter = board => board?.active && (board.mode==='solo'
    ? board.duty==='chair' : ['first','second'].includes(board.duty));
export function canSetWrittenMode(board,aggregate) {
    return !!board?.enabled && !board.unavailable &&
        (['admin','chair'].includes(board.duty) || (aggregate===true && board.canEnableAggregate===true));
}

const choices = ['yes','no','abstain'];

export function countStorageKey(mid,board) {
    if (!board?.enabled) return null;
    const parts=['count-sheet',mid,board.generation,board.version,board.user];
    if (Object.values(board.rows).some(r=>r.stats.aggregateWritten)) parts.push('aggregate');
    return parts.join(':');
}

export function readCountDrafts(key) {
    try { return JSON.parse(sessionStorage.getItem(key)) || {}; } catch { return {}; }
}

export function countAttendance(audit) {
    const {direct,proxy,written,total,election}=audit.meetingStats;
    const onsite=audit.memberRows.filter(r=>r.hasElection && r.attendanceType==='direct').length;
    const opening=evaluateQuorum('folder',audit.meetingStats,audit.activeMembers.length,configuredRule(audit.meeting));
    return {total,direct,proxy,written,election,onsite,mail:election-onsite,opening};
}

// The roster and the count RPC arrive independently. Compare each open agenda
// against its own electorate. Named mail totals count completed ballots only.
export function attendanceMatches(audit,board) {
    const current=countAttendance(audit);
    return audit.agendaResults.every(row=>{
        if (row.frozen) return true;
        const stats=board.rows[row.id]?.stats;
        if (!stats || stats.totalMembers!==audit.activeMembers.length) return false;
        if (!row.isElection) return !!stats.aggregateWritten===(!!audit.meeting?.aggregate_written && !row.agenda.secret_ballot)
            && stats.total===current.total && stats.direct===current.direct &&
            stats.proxy===current.proxy && stats.fixedAttendanceCount===current.written;
        return stats.direct===current.onsite && ((!row.agenda.secret_ballot && !stats.complete) ||
            (stats.total===current.election && stats.fixedAttendanceCount===current.mail));
    });
}

// Retain only the operator's own values when an attendance change invalidates
// a submission. Do not carry a review, a different revision or another role over.
export function displacedCounts(previous,board) {
    const result={};
    if (!canEnter(board) || !canEnter(previous) || board.duty!==previous.duty) return result;
    for (const [id,server] of Object.entries(board.rows)) {
        const old=previous.rows[id];
        if (!server.counts && old?.counts && old.revision===server.revision && old.basis!==server.basis)
            result[id]={basis:old.basis,seq:old.seq,values:old.counts};
    }
    return result;
}

const numeric = value => /^\d{1,8}$/.test(String(value));
const parseFields = (fields,values) => Object.keys(fields).every(key=>numeric(values[key]))
    ? Object.fromEntries(Object.keys(fields).map(key=>[key,Number(values[key])])) : null;

const writtenOrder = Object.keys(writtenColumns);
const onsiteOrder = Object.keys(onsiteColumns).slice(2);

// Only fill untouched cells. A later correction must not overwrite an operator's
// explicit count (including zero) or a value loaded from a submitted sheet.
export function editCountField(item,key,value) {
    const {stats,aggregate,regular}=item;
    const values={...item.values,[key]:value};
    const autoKeys=item.autoKeys.filter(k=>k!==key);
    const written=aggregate && writtenOrder.includes(key);
    const order=written ? writtenOrder : onsiteOrder;
    const target=written ? stats.fixedAttendanceCount : stats.onsite;
    if (regular && order.includes(key) && Number.isSafeInteger(target)) {
        const remaining=order.slice(order.indexOf(key)+1).filter(k=>
            values[k]==null || values[k]==='' || autoKeys.includes(k));
        const entered=order.filter(k=>!remaining.includes(k));
        const complete=entered.every(k=>numeric(values[k]));
        const rest=target-entered.reduce((sum,k)=>sum+Number(values[k]),0);
        for (const [index,k] of remaining.entries()) {
            values[k]=complete ? (index===0 ? Math.max(0,rest) : 0) : '';
            if (!autoKeys.includes(k)) autoKeys.push(k);
        }
    }
    return {values,autoKeys};
}

export function writtenBreakdown(snapshot) {
    if (!snapshot?.stats?.aggregateWritten) return {};
    const {fixed,writtenInvalid}=snapshot;
    return {writtenYes:fixed.yes,writtenNo:fixed.no,writtenInvalid,writtenAbstain:fixed.abstain-writtenInvalid};
}

export function countDifference(diff) {
    return diff==null?'입력 필요':diff===0?'일치':Math.abs(diff)+'표 '+(diff<0?'부족':'초과');
}

export function inspectCount(row, server, draft, elections, sourceError) {
    const { agenda, frozen, isElection } = row;
    const stats = frozen ? agenda.vote_snapshot.stats : server.stats;
    const regular = !isElection && !agenda.secret_ballot;
    const aggregate = !!stats.aggregateWritten && regular;
    const stale = !frozen && draft && (draft.basis !== server.basis || draft.seq !== server.seq);
    const raw = frozen ? { ...row.onsite, ...agenda.vote_snapshot.sheet, ...writtenBreakdown(agenda.vote_snapshot) }
        : draft?.values || server.counts || {};
    const values = regular ? {...raw} : raw;
    // Legacy drafts included a default zero even before any written votes.
    const defaultZero=aggregate && draft && !draft.autoKeys && !server.counts &&
        raw.writtenAbstain===0 && (!numeric(raw.writtenNo) || !numeric(raw.writtenInvalid));
    const autoKeys = frozen ? [] : draft?.autoKeys || (defaultZero ? ['writtenAbstain'] : []);
    if (aggregate && numeric(raw.writtenInvalid) && raw.writtenAbstain==null) values.writtenAbstain=0;
    // The stored onsite abstain count includes invalid ballots. The regular
    // entry form shows the two parts separately, including on restored sheets.
    if (regular && raw.onsiteAbstain!=null) {
        values.abstain=numeric(raw.onsiteAbstain) && numeric(raw.invalid)
            ? Number(raw.onsiteAbstain)+Number(raw.invalid) : '';
    } else if (regular && numeric(raw.abstain) && numeric(raw.invalid) && Number(raw.abstain)>=Number(raw.invalid)) {
        values.onsiteAbstain=Number(raw.abstain)-Number(raw.invalid);
    }
    const written = aggregate && parseFields(writtenColumns,values);
    const writtenDiff = written ? Object.values(written).reduce((sum,n)=>sum+n,0)-stats.fixedAttendanceCount : null;
    const fixed = frozen ? row.fixed : !aggregate ? stats.fixed : written ? {
        yes:written.writtenYes,no:written.writtenNo,abstain:written.writtenAbstain+written.writtenInvalid
    } : null;
    const onsiteCounts = parseFields(columns,values);
    const onsiteDiff = ['yes','no','abstain'].every(k=>numeric(values[k]))
        ? Number(values.yes)+Number(values.no)+Number(values.abstain)-stats.onsite : null;
    const counts = aggregate && !written ? null : onsiteCounts;
    const total = frozen ? row.attendanceCount : stats.total;
    const combinedElection = isElection && agenda.secret_ballot;
    // Never add a named mail subtotal to a count of the whole ballot box.
    const inconsistent = combinedElection && (stats.onsite!==total || stats.direct+stats.fixedAttendanceCount!==total ||
        choices.some(k=>fixed[k]!==0) || !stats.complete || sourceError);
    const votes = frozen ? row.final : counts && !inconsistent && Object.fromEntries(choices.map(k => [k,counts[k]+fixed[k]]));
    const diff = votes && choices.reduce((sum,k)=>sum+votes[k],0)-total;
    const formatError = aggregate && writtenDiff!==0 ? '서면 '+countDifference(writtenDiff)
        : aggregate && onsiteDiff!==null && onsiteDiff!==0 ? '현장 '+countDifference(onsiteDiff)
        : !counts ? '입력 필요' : counts.invalid>counts.abstain ? '무효 수 초과'
        : counts.issued!==counts.returned ? '교부·회수 불일치'
        : counts.returned!==stats.onsite || counts.yes+counts.no+counts.abstain!==counts.returned ?
            (agenda.secret_ballot?'통합 개표 합계 불일치':'현장 합계 불일치') : '';
    const sourceIssue = inconsistent ? '비밀투표 참여 인원과 기명 응답 유무를 확인하세요.' :
        !stats.complete || sourceError ? (isElection?'우편':'서면')+' 원본 확인' : '';
    const outdated = server.revision!==agenda.vote_revision;
    const issue = frozen ? '' : outdated ? '동기화 대기' : stale || (!draft && server.needsRecheck) ? '변경된 자료 확인' : sourceIssue ||
        (!server.quorum ? '정족수 미달' : (counts || draft) && formatError) || (diff ? '합계 불일치' : '');
    const status = frozen ? server.published ? '송출 완료' : '최종 확정'
        : draft ? '입력 중' : server.chairSubmitted ? '현장 검산 대기' : server.matched ? '검산 완료'
        : server.first && server.second ? '검산 불일치'
        : server.first ? '1차 제출' : server.second ? '검산 제출' : '미입력';
    const contest = isElection && getElectionRule(agenda,elections).isContest;
    const special = row.type==='twoThirds' || row.type==='special';
    const passed = votes && calculateAgendaPass(votes.yes,total,special);
    const resultLabel = frozen ? row.result : !votes || issue ? '' : isElection
        ? getElectionResultLabel(agenda,votes.yes,total,elections) : passed ? '가결' : '부결';
    const submission = draft && !stale && !outdated && !inconsistent && !formatError && !frozen &&
        (!aggregate || (!sourceIssue && stats.onsite+stats.fixedAttendanceCount===total)) &&
        {basis:server.basis,seq:server.seq,counts:aggregate?{...counts,...written}:counts};
    let decision = null;
    if (!frozen && !draft && !issue && (server.matched || server.chairSubmitted) && counts) {
        const { issued, returned, invalid, ...onsite } = counts;
        const sheet = {issued,returned,invalid};
        const writtenInvalid=aggregate ? written.writtenInvalid : agenda.written_invalid || 0;
        const declaration = buildDefaultDeclaration({agenda,effectiveTotalAttendance:total,isElection,
            isSpecialVote:special,votesYes:votes.yes,votesNo:votes.no,votesAbstain:votes.abstain,
            overrides:{invalid:invalid+writtenInvalid},electionAgendas:elections});
        decision = { id:row.id, onsite_yes:onsite.yes, onsite_no:onsite.no, onsite_abstain:onsite.abstain,
            ...('ballot_sheet' in agenda ? {ballot_sheet:sheet} : {}),
            vote_snapshot:{ committeeMode:true, countBasis:server.basis, stats, sheet, fixed, onsite, votes,
                totalMembers:stats.totalMembers, writtenInvalid, declaration,
                result:contest?'PENDING':passed?'PASSED':'FAILED',resultLabel,resultReason:'',timestamp:new Date().toISOString() } };
    }
    return {row,server,stats,fixed,total,values,autoKeys,regular,aggregate,writtenDiff,onsiteDiff,votes,diff,status,issue,stale,submission,decision,resultLabel,contest};
}
