'use client';

import { useRef, useState } from 'react';
import { getElectionRule, getElectionResultLabel } from '@/lib/electionRules';

export default function useVoteDecisionModal({
    committeeMode, currentAgenda, declaration, canConfirmDecision, isQuorumSatisfied, fixedVoteTotals, totalMembers, electionAgendas,
    displayStats,
    effectiveTotalAttendance,
    votesYes,
    votesNo,
    votesAbstain,
    isPassed,
    isLocalDirty,
    resultStatus,
    resultReason,
    isElection = false,
    updateAgenda,
    setConfirmReadyAgendaId
}) {
    const [confirmModalState, setConfirmModalState] = useState({ isOpen: false, type: null });

    const saving = useRef(false);
    const fingerprint = JSON.stringify([currentAgenda, totalMembers, displayStats, fixedVoteTotals, declaration,
        votesYes, votesNo, votesAbstain, isQuorumSatisfied, resultStatus, resultReason, electionAgendas]);

    const handleConfirmDecision = () => {
        if (isLocalDirty || !canConfirmDecision) return;
        setConfirmModalState({ isOpen: true, fingerprint, type: 'confirm' });
    };

    const handleResetDecision = () => {
        setConfirmReadyAgendaId(null);
        setConfirmModalState({ isOpen: true, fingerprint, type: 'reset' });
    };

    const handleCancelDecisionModal = () => {
        setConfirmModalState({ isOpen: false, type: null });
    };

    const executeModalAction = async () => {
        if (!currentAgenda || saving.current) return;
        if (fingerprint !== confirmModalState.fingerprint ||
            (confirmModalState.type === 'confirm' && !canConfirmDecision)) {
            handleCancelDecisionModal();
            setConfirmReadyAgendaId(null);
            return alert('안건 또는 집계가 변경되었습니다. 확인 후 다시 진행하세요.');
        }
        let snapshotData = null;
        const reset = confirmModalState.type === 'reset';
        const reason = reset ? window.prompt('확정 취소 사유를 입력하세요. 기존 인쇄본은 회수하고 재확정 후 교체하세요.')?.trim() : '';
        if (reset && !reason) return;

        if (confirmModalState.type === 'confirm') {
            const trimmedReason = String(resultReason || '').trim();
            const isWithdrawn = resultStatus === 'withdrawn';
            const isConditionalApproved = resultStatus === 'conditional_approved';
            const isAdjourned = resultStatus === 'adjourned' || (!isWithdrawn && !isQuorumSatisfied);
            const contest = isElection && getElectionRule(currentAgenda, electionAgendas).isContest;
            const normalLabel = isElection
                ? getElectionResultLabel(currentAgenda, votesYes, effectiveTotalAttendance, electionAgendas)
                : (isPassed ? '가결' : '부결');
            const resultLabel = isWithdrawn
                ? '상정 철회'
                : (isAdjourned ? '유회 (성원 미달)' : (isConditionalApproved ? '조건부 가결' : normalLabel));
            snapshotData = {
                ...(committeeMode ? { committeeMode: true } : {}),
                writtenInvalid: currentAgenda.written_invalid || 0,
                fixed: fixedVoteTotals,
                onsite: { yes: votesYes - fixedVoteTotals.yes, no: votesNo - fixedVoteTotals.no, abstain: votesAbstain - fixedVoteTotals.abstain },
                totalMembers,
                stats: {
                    ...displayStats,
                    total: effectiveTotalAttendance
                },
                votes: { yes: votesYes, no: votesNo, abstain: votesAbstain },
                declaration,
                result: isWithdrawn ? 'WITHDRAWN' : (isAdjourned ? 'ADJOURNED' : (isConditionalApproved ? 'CONDITIONAL_PASSED' : (contest ? 'PENDING' : isPassed ? 'PASSED' : 'FAILED'))),
                resultLabel,
                resultReason: trimmedReason,
                timestamp: new Date().toISOString()
            };
        }
        saving.current = true;
        try {
            const result = await updateAgenda({ id: currentAgenda.id, vote_snapshot: snapshotData, ...(reset && 'correction_reason' in currentAgenda ? {correction_reason: reason} : {}) }, currentAgenda.vote_revision);
            if (!result?.ok) throw result?.error || new Error('저장 실패');
            setConfirmReadyAgendaId(null);
            handleCancelDecisionModal();
        } catch (error) {
            alert(error.message || '의결 저장에 실패했습니다. 다시 확인하세요.');
        } finally {
            saving.current = false;
        }
    };

    return {
        confirmModalState,
        handleConfirmDecision,
        handleResetDecision,
        handleCancelDecisionModal,
        executeModalAction
    };
}
