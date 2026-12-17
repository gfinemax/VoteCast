'use client';

import { toVoteNumber } from '@/components/admin/voteControlDerivedData';

export default function useVoteInputHandlers({
    isApplyDisabled,
    isConfirmed,
    currentAgenda,
    localVotes,
    sheet, draftRevision, entryTotals,
    isAutoCalc,
    automaticDeclaration,
    hasSplitVoteColumns,
    effectiveTotalAttendance,
    totalFixedVotes,
    fixedVoteTotals,
    isEditingDeclaration,
    setLocalVoteDraft,
    setConfirmReadyAgendaId,
    generateDefaultDeclaration,
    updateAgenda,
}) {
    const editableVoteTargetTotal = hasSplitVoteColumns
        ? effectiveTotalAttendance - totalFixedVotes
        : effectiveTotalAttendance;

    const handleLocalVoteChange = (fieldKey, rawValue) => {
        if (isConfirmed || !currentAgenda) return;

        const value = (rawValue === '' || rawValue === null || rawValue === undefined) ? 0 : parseInt(rawValue);
        if (isNaN(value)) return;

        let newLocal = { ...localVotes, [fieldKey]: value };

        if (isAutoCalc) {
            if (fieldKey === 'yes') {
                const currentAbstain = toVoteNumber(localVotes.abstain);
                newLocal.no = Math.max(0, editableVoteTargetTotal - value - currentAbstain);
            } else if (fieldKey === 'no') {
                const currentAbstain = toVoteNumber(localVotes.abstain);
                newLocal.yes = Math.max(0, editableVoteTargetTotal - value - currentAbstain);
            } else if (fieldKey === 'abstain') {
                const currentNo = toVoteNumber(localVotes.no);
                newLocal.yes = Math.max(0, editableVoteTargetTotal - currentNo - value);
            }
        }

        setLocalVoteDraft({
            agendaId: currentAgenda.id,
            sheet, revision: draftRevision ?? currentAgenda.vote_revision,
            values: newLocal,
            dirty: true
        });
        setConfirmReadyAgendaId(null);
    };

    const handleApplyLocalVotes = async () => {
        if (isApplyDisabled) return;
        if (isConfirmed || !currentAgenda) return;

        const y = toVoteNumber(localVotes.yes);
        const n = toVoteNumber(localVotes.no);
        const a = toVoteNumber(localVotes.abstain);
        let updates = {};
        if (hasSplitVoteColumns) {
            updates.onsite_yes = y;
            updates.onsite_no = n;
            updates.onsite_abstain = a;
        } else {
            updates.votes_yes = y;
            updates.votes_no = n;
            updates.votes_abstain = a;
        }

        if (automaticDeclaration && !isEditingDeclaration) {
            updates.declaration = generateDefaultDeclaration({ ...entryTotals, invalid: sheet?.invalid });
        }

        if (sheet) updates.ballot_sheet = sheet;
        const result = await updateAgenda({ id: currentAgenda.id, ...updates }, draftRevision ?? currentAgenda.vote_revision);
        if (!result?.ok) return alert(result?.error?.message || '투표 저장에 실패했습니다.');
        setLocalVoteDraft({
            agendaId: currentAgenda.id,
            values: { yes: y, no: n, abstain: a },
            dirty: false
        });
        setConfirmReadyAgendaId(null);
    };

    const handleAutoSum = () => {
        if (isConfirmed || !currentAgenda) return;

        const remainder = Math.max(
            0,
            editableVoteTargetTotal - toVoteNumber(localVotes.no) - toVoteNumber(localVotes.abstain)
        );
        handleLocalVoteChange('yes', remainder);
    };

    const handleResetEditableVotes = async () => {
        if (isConfirmed || !currentAgenda) return;

        const updates = hasSplitVoteColumns
            ? {
                onsite_yes: 0,
                onsite_no: 0,
                onsite_abstain: 0
            }
            : {
                votes_yes: 0,
                votes_no: 0,
                votes_abstain: 0
            };

        if (automaticDeclaration && !isEditingDeclaration) {
            updates.declaration = generateDefaultDeclaration({
                yes: fixedVoteTotals.yes,
                no: fixedVoteTotals.no,
                abstain: fixedVoteTotals.abstain
            });
        }

        if (sheet) updates.ballot_sheet = null;
        const result = await updateAgenda({ id: currentAgenda.id, ...updates }, draftRevision ?? currentAgenda.vote_revision);
        if (!result?.ok) return alert(result?.error?.message || '투표 저장에 실패했습니다.');
        setLocalVoteDraft({
            agendaId: currentAgenda.id,
            values: { yes: 0, no: 0, abstain: 0 },
            dirty: false
        });
        setConfirmReadyAgendaId(null);

    };

    return {
        handleLocalVoteChange,
        handleApplyLocalVotes,
        handleAutoSum,
        handleResetEditableVotes
    };
}
