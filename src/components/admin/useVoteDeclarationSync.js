'use client';

import { useState } from 'react';
import { buildDefaultDeclaration } from '@/lib/store';

export default function useVoteDeclarationSync({
    electionAgendas,
    currentAgenda,
    currentAgendaId,
    declaration,
    declarationEditStateByAgenda,
    effectiveTotalAttendance,
    isElection,
    isSpecialVote,
    isQuorumSatisfied,
    isConfirmed,
    votesYes,
    votesNo,
    votesAbstain,
    updateAgenda,
    setDeclarationEditMode
}) {
    const declarationEditState = declarationEditStateByAgenda?.[currentAgendaId] || { isEditing: false, isAutoCalc: true };
    const isEditingDeclaration = declarationEditState.isEditing;
    const isAutoCalc = declarationEditState.isAutoCalc;
    const [declarationDraft, setDeclarationDraft] = useState({ agendaId: null, value: '' });
    const localDeclaration = declarationDraft.agendaId === currentAgendaId
        ? declarationDraft.value
        : (declaration || '');

    const generateDefaultDeclaration = (overrides = {}) => buildDefaultDeclaration({
        agenda: currentAgenda,
        electionAgendas,
        effectiveTotalAttendance,
        isElection,
        isSpecialVote,
        isQuorumSatisfied,
        votesYes,
        votesNo,
        votesAbstain,
        overrides
    });
    const setIsEditingDeclaration = (value) => {
        if (!currentAgendaId) return;
        setDeclarationEditMode(currentAgendaId, value, isAutoCalc);
    };

    const setIsAutoCalc = (value) => {
        if (!currentAgendaId) return;
        setDeclarationEditMode(currentAgendaId, isEditingDeclaration, typeof value === 'function' ? value(isAutoCalc) : value);
    };

    const saveDeclaration = async () => {
        if (currentAgenda && localDeclaration !== declaration) {
            const result = await updateAgenda({ id: currentAgenda.id, declaration: localDeclaration });
            if (!result?.ok) { alert(result?.error?.message || '선포문 저장 실패'); return false; }
        }
    };

    const handleStartDeclarationEdit = () => {
        if (isConfirmed) return;

        const initialDeclaration = declaration || generateDefaultDeclaration();
        setDeclarationDraft({ agendaId: currentAgendaId, value: initialDeclaration });
        setDeclarationEditMode(currentAgendaId, true, false);
    };

    const handleDeclarationDraftChange = (value) => {
        setDeclarationDraft({ agendaId: currentAgendaId, value });
    };

    const handleFinishDeclarationEdit = async () => {
        if (await saveDeclaration() === false) return;
        setIsEditingDeclaration(false);
    };

    return {
        generateDefaultDeclaration,
        isEditingDeclaration,
        isAutoCalc,
        localDeclaration: isAutoCalc && !isConfirmed && !isEditingDeclaration ? generateDefaultDeclaration() : localDeclaration,
        setIsAutoCalc,
        handleDeclarationDraftChange,
        handleStartDeclarationEdit,
        handleFinishDeclarationEdit
    };
}
