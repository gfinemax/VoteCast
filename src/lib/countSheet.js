import { buildDefaultDeclaration, calculateAgendaPass } from './voteCalculations.js';
import { getElectionResultLabel, getElectionRule } from './electionRules.js';
import { paperReference } from './paperIssue.js';
import { agendaQuorumIssue, configuredRule, evaluateQuorum, usesOfficerRates } from './quorum.js';
import { inspectApproval } from './jointApproval.js';

export const columns = { issued:'기준', returned:'투표수', yes:'찬성', no:'반대', abstain:'기권·무효', invalid:'중 무효' };
export const writtenColumns = {writtenYes:'찬성',writtenNo:'반대',writtenInvalid:'무효',writtenAbstain:'기권'};
export const duties = { first:'1차 입력', second:'독립 검산', chair:'위원장', admin:'관리자', observer:'참관',
    assign:'담당자 배정', confirm:'최종 확정', cancel:'확정 취소', broadcast:'결과 송출' };
export const modes = {solo:'위원장 단독 입력 + 현장 검산', dual:'위원 2인 독립 입력 + 자동 대조 검산'};
export const canDecide = board => board?.duty==='chair' || (board?.mode!=='solo' && board?.duty==='admin');
export function certificateAccess(board, role) {
    const issue = !!board && !board.unavailable && (!board.enabled || canDecide(board) || role === 'admin');
    return { view: role === 'admin' || issue, issue };
}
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

export function needsAttendanceMigration(audit,board) {
    return usesOfficerRates(audit.meetingId) && audit.agendaResults.some(row=>{
        const stats=board.rows[row.id]?.stats;
        return !row.frozen && stats && !stats.quorumRule?.agendaDirect;
    });
}

// The roster and the count RPC arrive independently. Compare each open agenda
// against its own electorate. Named mail totals count completed ballots only.
export function attendanceMatches(audit,board) {
    if (needsAttendanceMigration(audit,board)) return false;
    const current=countAttendance(audit);
    return audit.agendaResults.every(row=>{
        if (row.frozen) return true;
        const stats=board.rows[row.id]?.stats;
        if (!stats || stats.totalMembers!==audit.activeMembers.length) return false;
        if ((stats.quorumRule?.direct ?? 20)!==(configuredRule(audit.meeting,row.agenda)?.direct ?? 20)) return false;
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
const blank = value => value == null || value === '';
const parseFields = (fields,values) => Object.keys(fields).every(key=>numeric(values[key]))
    ? Object.fromEntries(Object.keys(fields).map(key=>[key,Number(values[key])])) : null;

function remainder(target,yes,no) {
    return Number.isSafeInteger(target) && numeric(yes) && numeric(no)
        ? Math.max(0,target-Number(yes)-Number(no)) : null;
}

// Work on a draft only. A recorded invalid vote cannot also be opposition.
// The RPC includes invalid ballots in onsite abstentions but not written ones.
function balanceVotes(values,stats,written,automatic) {
    const target=written ? stats.fixedAttendanceCount : numeric(values.returned) ? Number(values.returned) : null;
    const yes=written ? 'writtenYes' : 'yes';
    const no=written ? 'writtenNo' : 'no';
    const invalid=written ? 'writtenInvalid' : 'invalid';
    if (blank(values[invalid])) values[invalid]=0;
    if (automatic[no]) values[no]=remainder(target,values[yes],values[invalid]) ?? '';
    const rest=remainder(target,values[yes],values[no]);
    if (written) {
        values.writtenAbstain=rest==null || !numeric(values[invalid])
            ? '' : Math.max(0,rest-Number(values[invalid]));
    } else {
        values.abstain=rest ?? '';
    }
}

export function editCountField(item,key,value) {
    const values={...item.values,[key]:value};
    const automatic={...item.automatic};
    const written=item.aggregate && ['writtenYes','writtenNo','writtenInvalid'].includes(key);
    if (written || (item.regular && ['returned','yes','no','invalid'].includes(key))) {
        const no=written ? 'writtenNo' : 'no';
        if (key===no) delete automatic[no];
        if (key===(written?'writtenYes':'yes') && (values[no]==null || values[no]==='')) automatic[no]=true;
        balanceVotes(values,item.stats,written,automatic);
    }
    return {values,automatic,autoReturned:key!=='returned' && item.autoReturned};
}

export function writtenBreakdown(snapshot) {
    if (!snapshot?.stats?.aggregateWritten) return {};
    const {fixed,writtenInvalid}=snapshot;
    return {writtenYes:fixed.yes,writtenNo:fixed.no,writtenInvalid,writtenAbstain:fixed.abstain-writtenInvalid};
}

export function countDifference(diff) {
    return diff==null?'입력 필요':diff===0?'일치':Math.abs(diff)+'표 '+(diff<0?'부족':'초과');
}

// Only the entry grid supplies paper totals (false for meetings without a
// paper desk). Raw submissions and snapshots must be checked as recorded.
export function inspectCount(row, server, draft, elections, sourceError, papers) {
    const { agenda, frozen, isElection } = row;
    if (frozen ? agenda.vote_snapshot?.result==='JOINT_APPROVAL' : row.jointApproval || server.jointApproval)
        return inspectApproval(row,server,draft,sourceError);
    const stats = frozen ? agenda.vote_snapshot.stats : server.stats;
    const regular = !isElection && !agenda.secret_ballot;
    const aggregate = !!stats.aggregateWritten && regular;
    const stale = !frozen && draft && (draft.basis !== server.basis || draft.seq !== server.seq);
    const raw = frozen ? { ...row.onsite, ...agenda.vote_snapshot.sheet, ...writtenBreakdown(agenda.vote_snapshot) }
        : draft?.values || server.counts || {};
    const reference=paperReference(row,papers);
    const paperBased=papers && isElection;
    const basisLabel=paperBased ? (agenda.secret_ballot ? '배부+우편' : '배부')
        : agenda.secret_ballot ? '통합 대상' : isElection ? '현장 선거인' : '현장 참석자';
    const liveEntry=!frozen && !stale && (draft ? papers!==undefined : !server.counts);
    const values = regular || liveEntry ? {...raw} : raw;
    const automatic=regular && !frozen ? {...draft?.automatic} : {};
    const autoReturned=draft?.autoReturned ?? (raw.returned==null || raw.returned==='');
    // Recover the old four-field draft without treating an auto-filled
    // opposition count as an explicit entry in the new form.
    if (regular && !frozen && draft) {
        if (raw.onsiteAbstain!=null) {
            values.abstain=numeric(raw.onsiteAbstain) && numeric(raw.invalid)
                ? Number(raw.onsiteAbstain)+Number(raw.invalid) : '';
            delete values.onsiteAbstain;
        }
        if (draft.autoKeys?.includes('no')) {
            values.no='';
            values.abstain='';
        }
        if (aggregate && draft.autoKeys?.includes('writtenNo')) values.writtenNo='';
    }
    if (liveEntry) {
        values.issued=reference?.issued ?? stats.onsite;
        if (autoReturned) values.returned=values.issued;
        if (regular && draft) {
            // Only optional invalid counts default to zero. A cleared
            // opposition count must still be entered manually.
            if (numeric(raw.yes) && raw.no==null) automatic.no=true;
            if (aggregate && numeric(raw.writtenYes) && raw.writtenNo==null) automatic.writtenNo=true;
            if (automatic.no || blank(raw.invalid) || (autoReturned && raw.returned!==values.returned && numeric(values.yes) && numeric(values.no)))
                balanceVotes(values,stats,false,automatic);
            if (aggregate && (automatic.writtenNo || blank(raw.writtenInvalid))) balanceVotes(values,stats,true,automatic);
        }
    }
    if (aggregate && numeric(raw.writtenInvalid) && raw.writtenAbstain==null) values.writtenAbstain=0;
    const writtenOther=aggregate ? remainder(stats.fixedAttendanceCount,values.writtenYes,values.writtenNo) : null;
    const invalidOverflow=aggregate && writtenOther!=null && numeric(values.writtenInvalid)
        && Number(values.writtenInvalid)>writtenOther;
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
    const votes = frozen ? row.final : counts && !invalidOverflow && !inconsistent && Object.fromEntries(choices.map(k => [k,counts[k]+fixed[k]]));
    const diff = votes && choices.reduce((sum,k)=>sum+votes[k],0)-total;
    const countWarning = reference && reference.issued!==stats.onsite
        ? basisLabel+' '+reference.issued+'표 · 대상 '+stats.onsite+'표 불일치'
        : numeric(values.issued) && numeric(values.returned) && Number(values.issued)!==Number(values.returned)
            ? basisLabel+' 대비 투표수 '+countDifference(Number(values.returned)-Number(values.issued)) : '';
    const formatError = invalidOverflow ? '서면 무효표 수 초과'
        : aggregate && writtenDiff!==0 ? '서면 '+countDifference(writtenDiff)
        : aggregate && onsiteDiff!==null && onsiteDiff!==0 ? '현장 '+countDifference(onsiteDiff)
        : !counts ? '입력 필요' : counts.invalid>counts.abstain ? '무효 수 초과'
        : counts.returned!==stats.onsite || counts.yes+counts.no+counts.abstain!==counts.returned ?
            (agenda.secret_ballot?'통합 개표 합계 불일치':'현장 합계 불일치') : '';
    const sourceIssue = inconsistent ? '비밀투표 참여 인원과 기명 응답 유무를 확인하세요.' :
        !stats.complete || sourceError ? (isElection?'우편':'서면')+' 원본 확인' : '';
    const outdated = server.revision!==agenda.vote_revision;
    const issue = frozen ? '' : outdated ? '동기화 대기' : stale || (!draft && server.needsRecheck) ? '변경된 자료 확인' : sourceIssue || countWarning ||
        (!server.quorum ? agendaQuorumIssue(stats,agenda.type) : (counts || draft) && formatError) || (diff ? '합계 불일치' : '');
    // In dual entry the other clerk's receipt is visible before their counts are.
    // Rehearsal can also retain counts after a receipt has been invalidated.
    const submitted = !frozen && !!server.counts && !!(server.chairSubmitted || server.first || server.second || server.matched);
    const hasDraft = !frozen && !!draft;
    const status = frozen ? server.published ? '송출 완료' : '최종 확정'
        : hasDraft ? (submitted ? '수정 중' : '입력 중') : server.chairSubmitted ? '현장 검산 대기' : server.matched ? '검산 완료'
        : server.first && server.second ? '검산 불일치'
        : server.first ? '1차 제출' : server.second ? '검산 제출' : '미입력';
    const contest = isElection && getElectionRule(agenda,elections).isContest;
    const special = row.type==='twoThirds' || row.type==='special';
    const passed = votes && calculateAgendaPass(votes.yes,total,special);
    const resultLabel = frozen ? row.result : !votes || issue ? '' : isElection
        ? getElectionResultLabel(agenda,votes.yes,total,elections) : passed ? '가결' : '부결';
    const submission = draft && !stale && !outdated && !inconsistent && !countWarning && !formatError && !frozen &&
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
    return {row,server,stats,fixed,total,values,automatic,autoReturned,basisLabel,reference,countWarning,writtenOther,regular,aggregate,writtenDiff,onsiteDiff,votes,diff,status,issue,stale,submitted,hasDraft,submission,decision,resultLabel,contest};
}
