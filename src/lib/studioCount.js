import { attendanceMatches, inspectCount } from './countSheet.js';
import { paperTotals, usesPaperDesk } from './paperIssue.js';

function line(label, counts, invalid, target) {
    const {yes,no,abstain}=counts;
    const total=yes+no+abstain;
    return {label,yes,no,abstain:abstain-invalid,invalid,total,target,difference:total-target};
}

// Stored abstentions include invalid ballots. Split them once for both views.
export function countReviewLines(item) {
    const {row,decision}=item;
    const {fixed,onsite,sheet,writtenInvalid,votes,stats}=decision.vote_snapshot;
    if (row.agenda.secret_ballot) return [line('통합',onsite,sheet.invalid,stats.total)];
    return [
        line(row.isElection?'우편':'서면',fixed,writtenInvalid,stats.fixedAttendanceCount),
        line('현장',onsite,sheet.invalid,stats.onsite),
        line('합계',votes,writtenInvalid+sheet.invalid,stats.total)
    ];
}

// A preview is display-only. Never merge it into agendas, the editable draft,
// the decision snapshot or the data used to prepare a broadcast.
export function studioCountPreview(board,audit,id,sourceError) {
    if (board?.loading) return {status:'선관위 배정 확인 중'};
    if (!board?.admin || board.unavailable) return {status:'집계 조회 실패',hint:'연결을 확인하세요. 자동으로 다시 조회합니다.'};
    if (board.enabled===false) return null;
    const row=audit?.agendaResults.find(item=>item.id===id);
    const server=board.rows?.[id];
    if (!row || !server || server.revision!==row.agenda.vote_revision) return {status:'안건 동기화 중'};
    if (row.frozen) return {status:'최종 확정'};
    if (!board.active) return {status:'담당자 배정 확인 필요'};
    if (server.studio?.needsRecheck) return {status:'재검산 필요',hint:'안건 또는 출석 기준이 변경되었거나 확정이 취소되었습니다. 선관위에서 다시 제출하세요.'};
    const solo=board.mode==='solo';
    if (solo && !server.chairSubmitted) return {status:'집계 입력 대기'};
    if (!solo && !server.matched) {
        if (server.first && server.second) return {status:'검산 불일치',hint:'두 위원의 제출값이 일치할 때까지 표수를 표시하지 않습니다.'};
        return {status:server.first || server.second ? '1인 제출 · 다른 위원 대기' : '선관위 집계 대기'};
    }
    const counts=solo ? server.studio?.soloCounts : server.counts;
    if (!counts) return {status:'제출 완료',hint:'미리보기를 불러올 수 없습니다. 집계 조회용 DB 업데이트를 확인하세요.'};
    if (!attendanceMatches({...audit,agendaResults:[row]},board)) return {status:'출석 기준 동기화 중'};
    const papers=usesPaperDesk(audit.meetingId) && paperTotals(audit.memberRows.map(r=>r.record));
    const item=inspectCount(row,{...server,counts},null,audit.electionAgendas,sourceError,papers);
    if (!item.decision) return {status:'검산 필요',hint:item.issue};
    const receipt={
        status:solo?'제출 완료 · 현장 검산 대기':'검산 일치 · 확정 대기',
        hint:solo?'위원장 또는 관리자가 현장 검산 후 최종 확정하면 송출할 수 있습니다.'
            :'선관위 개표 집계 입력에서 위원장 또는 관리자가 최종 확정하면 송출할 수 있습니다.',
        submittedAt:server.studio?.submittedAt,result:item.resultLabel
    };
    if (item.approval) return {...receipt,votes:item.votes,approvalCounts:item.values};
    return {...receipt,lines:countReviewLines(item),sheet:item.decision.vote_snapshot.sheet,contest:item.contest};
}
