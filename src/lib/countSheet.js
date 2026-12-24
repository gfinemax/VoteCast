import { buildDefaultDeclaration, calculateAgendaPass } from './voteCalculations.js';
import { getElectionResultLabel, getElectionRule } from './electionRules.js';
import { configuredRule, evaluateQuorum } from './quorum.js';

export const columns = { issued:'교부', returned:'회수', yes:'찬성', no:'반대', abstain:'기권·무효', invalid:'중 무효' };
export const duties = { first:'1차 입력', second:'독립 검산', chair:'위원장', admin:'관리자', observer:'참관',
    assign:'담당자 배정', confirm:'최종 확정', cancel:'확정 취소', broadcast:'결과 송출' };
export const modes = {solo:'위원장 단독 입력 + 현장 검산', dual:'위원 2인 독립 입력 + 자동 대조 검산'};
export const canDecide = board => board?.duty==='chair' || (board?.mode!=='solo' && board?.duty==='admin');
export const canEnter = board => board?.active && (board.mode==='solo'
    ? board.duty==='chair' : ['first','second'].includes(board.duty));
const choices = ['yes','no','abstain'];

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
        if (!row.isElection) return stats.total===current.total && stats.direct===current.direct &&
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

export function inspectCount(row, server, draft, elections, sourceError) {
    const { agenda, frozen, isElection } = row;
    const stats = frozen ? agenda.vote_snapshot.stats : server.stats;
    const fixed = frozen ? row.fixed : stats.fixed;
    const stale = draft && (draft.basis !== server.basis || draft.seq !== server.seq);
    const values = frozen ? { ...row.onsite, ...agenda.vote_snapshot.sheet } : draft?.values || server.counts || {};
    const complete = Object.keys(columns).every(key => /^\d{1,8}$/.test(String(values[key])));
    const counts = complete ? Object.fromEntries(Object.keys(columns).map(key => [key,Number(values[key])])) : null;
    const total = frozen ? row.attendanceCount : stats.total;
    const combinedElection = isElection && agenda.secret_ballot;
    // Never add a named mail subtotal to a count of the whole ballot box.
    const inconsistent = combinedElection && (stats.onsite!==total || stats.direct+stats.fixedAttendanceCount!==total ||
        choices.some(k=>fixed[k]!==0) || !stats.complete || sourceError);
    const votes = frozen ? row.final : counts && !inconsistent && Object.fromEntries(choices.map(k => [k,counts[k]+fixed[k]]));
    const diff = votes && choices.reduce((sum,k)=>sum+votes[k],0)-total;
    const formatError = !counts ? '입력 필요' : counts.invalid>counts.abstain ? '무효 수 초과'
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
        {basis:server.basis,seq:server.seq,counts};
    let decision = null;
    if (!frozen && !draft && !issue && (server.matched || server.chairSubmitted) && counts) {
        const { issued, returned, invalid, ...onsite } = counts;
        const sheet = {issued,returned,invalid};
        const declaration = buildDefaultDeclaration({agenda,effectiveTotalAttendance:total,isElection,
            isSpecialVote:special,votesYes:votes.yes,votesNo:votes.no,votesAbstain:votes.abstain,
            overrides:{invalid},electionAgendas:elections});
        decision = { id:row.id, onsite_yes:onsite.yes, onsite_no:onsite.no, onsite_abstain:onsite.abstain,
            ...('ballot_sheet' in agenda ? {ballot_sheet:sheet} : {}),
            vote_snapshot:{ committeeMode:true, countBasis:server.basis, stats, sheet, fixed, onsite, votes,
                totalMembers:stats.totalMembers, writtenInvalid:agenda.written_invalid || 0, declaration,
                result:contest?'PENDING':passed?'PASSED':'FAILED',resultLabel,resultReason:'',timestamp:new Date().toISOString() } };
    }
    return {row,server,stats,fixed,total,values,votes,diff,status,issue,stale,submission,decision,resultLabel,contest};
}
