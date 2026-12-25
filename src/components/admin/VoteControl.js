'use client';

import React, { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { useStore } from '@/lib/store';
import AttendanceSummaryPanel from '@/components/admin/AttendanceSummaryPanel';
import ConfirmedDecisionToast from '@/components/admin/ConfirmedDecisionToast';
import DeclarationEditor from '@/components/admin/DeclarationEditor';
import DecisionConfirmModal from '@/components/admin/DecisionConfirmModal';
import { isCorrectionFor } from '@/lib/broadcast';
import FinalConfirmationPanel from '@/components/admin/FinalConfirmationPanel';
import useAgendaTypeControls from '@/components/admin/useAgendaTypeControls';
import useConfirmedDecisionToast from '@/components/admin/useConfirmedDecisionToast';
import VoteAgendaHeader from '@/components/admin/VoteAgendaHeader';
import VoteInputSection from '@/components/admin/VoteInputSection';
import VoteProgressFooter from '@/components/admin/VoteProgressFooter';
import VoteInspector from './VoteInspector';
import { useStudioCount } from './useCountBoard';
import useVoteControlDerivedContext from '@/components/admin/useVoteControlDerivedContext';
import useVoteDecisionModal from '@/components/admin/useVoteDecisionModal';
import useVoteDeclarationSync from '@/components/admin/useVoteDeclarationSync';
import useVoteInputHandlers from '@/components/admin/useVoteInputHandlers';
import useSplitVoteAutoFocus from '@/components/admin/useSplitVoteAutoFocus';
import { checkSheet, decisionDeclaration } from '@/lib/committee';
import { getEntryTotals } from './voteControlDerivedData';

const getResultStatusFromAgenda = (agenda) => {
    const snapshotResult = agenda?.vote_snapshot?.result;
    if (snapshotResult === 'WITHDRAWN') return 'withdrawn';
    if (snapshotResult === 'CONDITIONAL_PASSED') return 'conditional_approved';
    if (snapshotResult === 'ADJOURNED') return 'adjourned';
    if (agenda?.is_withdrawn) return 'withdrawn';
    return 'normal';
};

export default function VoteControl({ ref, committeeMode = false, compact = false, agendaId, live, onStep, onPrepareResult, studioMeetingId }) {
    const { state, actions } = useStore();
    const { updateAgenda, setDeclarationEditMode, setAgendaTypeLock, moveAgendaSelection } = actions;
    const { members, attendance, agendas, voteData, mailElectionVotes } = state;
    const commission = state.role === 'commission';
    const currentAgendaId = agendaId ?? state.currentAgendaId;
    const countPreview=useStudioCount(studioMeetingId,voteData.meetingDataVersions?.[studioMeetingId] ?? '',currentAgendaId);
    const correcting = !committeeMode && state.role === 'admin' && isCorrectionFor(live ?? state.projectorData?.program, currentAgendaId);
    const [confirmReadyAgendaId, setConfirmReadyAgendaId] = useState(null);
    const [localVoteDraft, setLocalVoteDraft] = useState({
        agendaId: null,
        values: { yes: 0, no: 0, abstain: 0 },
        dirty: false
    });
    const [resultDraft, setResultDraft] = useState({
        agendaId: null,
        status: null,
        reason: ''
    });
    const {
        currentAgenda,
        isConfirmed,
        hasSplitVoteColumns,
        fixedVoteTotals,
        fixedVoteLabel,
        votesYes,
        votesNo,
        votesAbstain,
        declaration,
        totalFixedVotes,
        localVotes,
        isLocalDirty,
        verificationKey, isReadyToConfirm,
        currentAgendaType,
        isSpecialVote,
        isElection,
        electionValidation,
        effectiveTotalAttendance,
        effectiveOnsiteEligibleCount,
        navigableAgendas,
        currentNavIndex,
        agendaProgressSummary,
        progressPercent,
        totalMembers,
        quorumCount,
        quorumTarget,
        directTarget,
        isDirectSatisfied,
        isQuorumSatisfied,
        isPassed,
        totalOnsiteAttendance,
        displayStats,
        voteCountSummary,
        splitVoteDisplayCards,
        canConfirmDecision: baseCanConfirmDecision
    } = useVoteControlDerivedContext({
        members,
        attendance,
        agendas,
        currentAgendaId,
        voteData,
        mailElectionVotes,
        localVoteDraft,
        confirmReadyAgendaId
    });
    const currentMeetingElectionAgendas = useMemo(() => {
        const currentIndex = agendas.findIndex((agenda) => agenda.id === currentAgendaId);
        if (currentIndex < 0) return [];

        let folderIndex = currentIndex;
        while (folderIndex >= 0 && agendas[folderIndex]?.type !== 'folder') {
            folderIndex -= 1;
        }

        const startIndex = folderIndex >= 0 ? folderIndex + 1 : 0;
        const items = [];
        for (let index = startIndex; index < agendas.length; index += 1) {
            const agenda = agendas[index];
            if (agenda?.type === 'folder') break;
            if (agenda?.type === 'election') items.push(agenda);
        }
        return items;
    }, [agendas, currentAgendaId]);

    const hasSheet = currentAgenda && Object.hasOwn(currentAgenda,'ballot_sheet');
    const sheet = hasSheet ? (isLocalDirty && localVoteDraft.sheet || currentAgenda.ballot_sheet ||
        { issued: '', returned: '', invalid: 0 }) : null;
    const sheetError = !isConfirmed && hasSheet ? checkSheet(sheet,effectiveOnsiteEligibleCount,localVotes) : '';
    const draftRevision = isLocalDirty ? localVoteDraft.revision : currentAgenda?.vote_revision;
    const stale = isLocalDirty && draftRevision !== currentAgenda?.vote_revision;
    const ballotError = state.dataConnectionError || (stale ? '다른 단말에서 집계가 변경되었습니다. 입력을 버리고 다시 확인하세요.' : state.ballotErrors[currentAgendaId]);
    function changeSheet(key, value) {
        const amount = value === '' ? '' : Number(value);
        const values = key === 'invalid' ? {...localVotes, abstain: localVotes.abstain - Number(sheet.invalid) + Number(amount)} : localVotes;
        setLocalVoteDraft({agendaId:currentAgendaId, values, sheet:{...sheet,[key]:amount},
            dirty:true, revision:draftRevision});
        setConfirmReadyAgendaId(null);
    }
    const currentAgendaResultSnapshot = currentAgenda?.vote_snapshot;
    const currentAgendaResultDraftId = currentAgenda?.id || null;
    const currentAgendaInitialResultStatus = getResultStatusFromAgenda(currentAgenda);
    const currentAgendaWithdrawalReason = currentAgenda?.withdrawal_reason || '';
    const activeResultStatus = resultDraft.agendaId === currentAgendaResultDraftId
        ? (resultDraft.status || 'normal')
        : currentAgendaInitialResultStatus;
    const activeResultReason = resultDraft.agendaId === currentAgendaResultDraftId
        ? resultDraft.reason
        : (currentAgendaResultSnapshot?.resultReason || currentAgendaWithdrawalReason || '');
    const confirmedDecisionToast = useConfirmedDecisionToast({
        currentAgendaId,
        isConfirmed
    });

    const entryTotals = { ...getEntryTotals(localVotes, hasSplitVoteColumns ? fixedVoteTotals : null), invalid: sheet?.invalid };
    const previewBlocked = isQuorumSatisfied && (!!ballotError || voteCountSummary.isApplyDisabled);
    const {
        generateDefaultDeclaration,
        isEditingDeclaration,
        isAutoCalc,
        automaticDeclaration,
        preview: standardPreview,
        setIsAutoCalc,
        handleDeclarationDraftChange,
        handleStartDeclarationEdit,
        handleFinishDeclarationEdit
    } = useVoteDeclarationSync({
        entryTotals,
        previewBlocked,
        electionAgendas: currentMeetingElectionAgendas,
        currentAgenda,
        currentAgendaId,
        declaration,
        declarationEditStateByAgenda: state.declarationEditState,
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
    });

    const {
        isTypeLocked,
        handleTypeChange,
        toggleTypeLock
    } = useAgendaTypeControls({
        currentAgenda,
        currentAgendaId,
        voteData,
        isConfirmed,
        updateAgenda,
        setAgendaTypeLock
    });
    const primaryOnsiteInputRef = useSplitVoteAutoFocus();

    const {
        handleLocalVoteChange,
        handleApplyLocalVotes,
        handleAutoSum,
        handleResetEditableVotes
    } = useVoteInputHandlers({
        entryTotals,
        automaticDeclaration,
        sheet, draftRevision,
        isApplyDisabled: !!ballotError || !!sheetError || voteCountSummary.isApplyDisabled,
        isConfirmed,
        currentAgenda,
        localVotes,
        isAutoCalc: !hasSheet && isAutoCalc,
        hasSplitVoteColumns,
        effectiveTotalAttendance,
        totalFixedVotes,
        fixedVoteTotals,
        isEditingDeclaration,
        setLocalVoteDraft,
        setConfirmReadyAgendaId,
        generateDefaultDeclaration,
        updateAgenda,
    });

    const {
        displayTotalVotesCast,
        isVoteCountValid,
        onsiteVotesCast,
        isElectionMailMissing,
        hasElectionMailOverlap,
        hasInvalidProxyElection,
        isOnsiteOverflow,
        hasElectionValidationIssue,
        isApplyDisabled,
        voteCountStatusText
    } = voteCountSummary;
    const preview = isConfirmed ? declaration : decisionDeclaration(activeResultStatus,activeResultReason,
        currentAgenda?.title,effectiveTotalAttendance,entryTotals,standardPreview);
    const resultReasonError = (activeResultStatus === 'withdrawn' || activeResultStatus === 'conditional_approved') && !String(activeResultReason || '').trim()
        ? (activeResultStatus === 'withdrawn' ? '상정 철회 사유를 입력해야 합니다.' : '조건 또는 사유를 입력해야 합니다.')
        : '';
    const nonVoting = ['withdrawn','adjourned'].includes(activeResultStatus);
    const confirmationError = nonVoting ? state.dataConnectionError || (activeResultStatus === 'adjourned' && isQuorumSatisfied
        ? '성원을 충족하면 유회 처리할 수 없습니다.' : '') : ballotError;
    const canConfirmDecision = !countPreview && !isEditingDeclaration && !confirmationError && !resultReasonError && (
        nonVoting ? isReadyToConfirm && !isLocalDirty
            : !sheetError && isQuorumSatisfied && baseCanConfirmDecision && (activeResultStatus !== 'conditional_approved' || isPassed)
    );
    const {
        confirmModalState,
        handleConfirmDecision,
        handleResetDecision,
        handleCancelDecisionModal,
        executeModalAction
    } = useVoteDecisionModal({
        canConfirmDecision, isQuorumSatisfied, fixedVoteTotals, totalMembers,
        electionAgendas: currentMeetingElectionAgendas,
        committeeMode, declaration: preview,
        currentAgenda,
        displayStats,
        effectiveTotalAttendance,
        votesYes,
        votesNo,
        votesAbstain,
        isPassed,
        isLocalDirty,
        resultStatus: activeResultStatus,
        resultReason: activeResultReason,
        isElection: isElection,
        updateAgenda,
        setConfirmReadyAgendaId
    });
    useEffect(() => {
        if (isConfirmed || (!isLocalDirty && !isEditingDeclaration && resultDraft.agendaId !== currentAgendaId)) return;
        const warn = event => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [currentAgendaId, isConfirmed, isEditingDeclaration, isLocalDirty, resultDraft.agendaId]);
    useImperativeHandle(ref, () => ({
        canLeave() {
            if (isConfirmed || (!isLocalDirty && !isEditingDeclaration && resultDraft.agendaId !== currentAgendaId)) return true;
            if (!window.confirm('이 안건에 저장하지 않은 내용이 있습니다. 입력 내용을 버리고 이동할까요?')) return false;
            if (isEditingDeclaration) setDeclarationEditMode(currentAgendaId, false, isAutoCalc);
            return true;
        }
    }));

    if (!currentAgenda || currentAgenda.type === 'folder') return <div className="p-10 text-center">안건을 선택해주세요.</div>;
    const handleResultStatusChange = (status) => {
        setResultDraft((prev) => ({
            agendaId: currentAgendaId,
            status,
            reason: status === 'normal' ? '' : (prev.agendaId === currentAgendaId ? prev.reason : activeResultReason)
        }));
        setConfirmReadyAgendaId(null);
    };
    const handleResultReasonChange = (reason) => {
        setResultDraft((prev) => ({
            ...prev,
            agendaId: currentAgendaId,
            reason
        }));
        setConfirmReadyAgendaId(null);
    };

    const canChangeType = state.role === 'admin' && !countPreview;
    const quorumLocked = commission && !isQuorumSatisfied && !isConfirmed;
    if (compact) return <>
        {commission && confirmedDecisionToast.isVisible && <ConfirmedDecisionToast onDismiss={confirmedDecisionToast.dismiss}/>}
        <VoteInspector
            countPreview={countPreview}
            sheet={sheet} sheetError={sheetError} changeSheet={changeSheet}
            discard={isLocalDirty ? ()=>{setLocalVoteDraft({dirty:false});setConfirmReadyAgendaId(null);} : null}
            commission={commission} quorumLocked={quorumLocked} onPrepareResult={onPrepareResult}
            agenda={currentAgenda} confirmed={isConfirmed} correcting={correcting} error={confirmationError}
            attendance={effectiveTotalAttendance} quorumCount={quorumCount} totalMembers={totalMembers} quorumTarget={quorumTarget}
            directTarget={directTarget} quorum={isQuorumSatisfied} stats={displayStats}
            type={currentAgendaType} locked={isTypeLocked} onLock={canChangeType ? toggleTypeLock : undefined}
            onType={canChangeType ? handleTypeChange : undefined}
            election={isElection} electionAgendas={currentMeetingElectionAgendas} validation={electionValidation}
            members={members} fixed={fixedVoteTotals} split={hasSplitVoteColumns} localVotes={localVotes}
            summary={voteCountSummary} eligible={effectiveOnsiteEligibleCount} dirty={isLocalDirty}
            auto={isAutoCalc} onAuto={setIsAutoCalc} onChange={handleLocalVoteChange}
            onApply={handleApplyLocalVotes} onReset={handleResetEditableVotes} onSum={handleAutoSum}
            editing={isEditingDeclaration} declaration={preview} automaticDeclaration={automaticDeclaration}
            onEdit={handleStartDeclarationEdit} onDraft={handleDeclarationDraftChange} onFinish={handleFinishDeclarationEdit}
            status={activeResultStatus} reason={activeResultReason} reasonError={resultReasonError}
            onReason={handleResultReasonChange} onStatus={handleResultStatusChange} ready={isReadyToConfirm}
            setReady={checked => setConfirmReadyAgendaId(checked ? verificationKey : null)}
            canConfirm={canConfirmDecision} onConfirm={handleConfirmDecision} onUndo={handleResetDecision}
            passed={isPassed} votesYes={votesYes}
        />
        <VoteProgressFooter shortcutsOnly onPrevious={onStep && (() => onStep(-1))} onNext={onStep && (() => onStep(1))}
            onApply={quorumLocked || countPreview ? undefined : handleApplyLocalVotes} onToggleAutoCalc={quorumLocked || countPreview || hasSheet ? undefined : setIsAutoCalc} />
        {!countPreview && confirmModalState.isOpen && <DecisionConfirmModal type={confirmModalState.type} correcting={correcting}
            onCancel={handleCancelDecisionModal} onConfirm={executeModalAction} />}
    </>;
    return (
        <div className="space-y-2 pb-28">
            {ballotError && <div role="alert" className="bg-red-50 p-3 text-red-800">{ballotError} 입력 적용과 확정을 중지했습니다.</div>}
            {confirmedDecisionToast.isVisible && (
                <ConfirmedDecisionToast onDismiss={confirmedDecisionToast.dismiss} />
            )}
            <VoteAgendaHeader
                title={currentAgenda.title}
                agenda={currentAgenda}
                electionAgendas={currentMeetingElectionAgendas}
                isSpecialVote={isSpecialVote}
                currentAgendaType={currentAgendaType}
                quorumTarget={quorumTarget} directTarget={directTarget}
            />

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch mb-4">
                <div className="md:col-span-4 flex flex-col items-stretch">
                    <AttendanceSummaryPanel
                        isConfirmed={isConfirmed}
                        quorumTarget={quorumTarget}
                        effectiveTotalAttendance={quorumCount}
                        fixedAttendanceLabel={displayStats.fixedAttendanceLabel}
                        isElection={isElection}
                        totalOnsiteAttendance={totalOnsiteAttendance}
                        proxyCount={displayStats.proxy}
                        fixedAttendanceCount={displayStats.fixedAttendanceCount}
                        directCount={displayStats.direct}
                        totalMembers={totalMembers}
                        isSpecialVote={isSpecialVote}
                        isQuorumSatisfied={isQuorumSatisfied}
                        isDirectSatisfied={isDirectSatisfied}
                        currentAgendaType={currentAgendaType}
                        isTypeLocked={isTypeLocked}
                        onToggleLock={state.role === 'admin' ? toggleTypeLock : undefined}
                        onTypeChange={state.role === 'admin' ? handleTypeChange : undefined}
                        directTarget={directTarget}
                    />
                </div>

                <div className="md:col-span-8 flex flex-col items-stretch">
                    <VoteInputSection
                        isConfirmed={isConfirmed}
                        hasSplitVoteColumns={hasSplitVoteColumns}
                        effectiveTotalAttendance={effectiveTotalAttendance}
                        isLocalDirty={isLocalDirty}
                        isApplyDisabled={!!ballotError || isApplyDisabled}
                        isAutoCalc={isAutoCalc}
                        onApply={handleApplyLocalVotes}
                        onToggleAutoCalc={setIsAutoCalc}
                        onReset={handleResetEditableVotes}
                        isVoteCountValid={isVoteCountValid}
                        isOnsiteOverflow={isOnsiteOverflow}
                        isElection={isElection}
                        hasElectionValidationIssue={hasElectionValidationIssue}
                        isElectionMailMissing={isElectionMailMissing}
                        hasElectionMailOverlap={hasElectionMailOverlap}
                        hasInvalidProxyElection={hasInvalidProxyElection}
                        electionValidation={electionValidation}
                        members={members}
                        onsiteVotesCast={onsiteVotesCast}
                        effectiveOnsiteEligibleCount={effectiveOnsiteEligibleCount}
                        displayTotalVotesCast={displayTotalVotesCast}
                        voteCountStatusText={voteCountStatusText}
                        fixedVoteLabel={fixedVoteLabel}
                        displayStats={displayStats}
                        splitVoteDisplayCards={splitVoteDisplayCards}
                        primaryOnsiteInputRef={primaryOnsiteInputRef}
                        onLocalVoteChange={handleLocalVoteChange}
                        localVotes={localVotes}
                        onAutoSum={handleAutoSum}
                        isQuorumSatisfied={isQuorumSatisfied}
                    />
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                <div className="md:col-span-4 flex flex-col gap-4">
                    <DeclarationEditor
                        isEditing={isEditingDeclaration}
                        isConfirmed={isConfirmed}
                        declaration={preview}
                        isLocalDirty={isLocalDirty}
                        automaticDeclaration={automaticDeclaration}
                        onChange={handleDeclarationDraftChange}
                        onStartEdit={handleStartDeclarationEdit}
                        onFinishEdit={handleFinishDeclarationEdit}
                    />
                </div>
                <div className="md:col-span-8 flex flex-col gap-4">
                    <FinalConfirmationPanel
                        isConfirmed={isConfirmed}
                        isReadyToConfirm={isReadyToConfirm}
                        isLocalDirty={isLocalDirty}
                        isVoteCountValid={isVoteCountValid}
                        voteCountStatusText={voteCountStatusText}
                        displayTotalVotesCast={displayTotalVotesCast}
                        effectiveTotalAttendance={effectiveTotalAttendance}
                        hasElectionValidationIssue={hasElectionValidationIssue}
                        canConfirmDecision={canConfirmDecision}
                        resultStatus={activeResultStatus}
                        resultReason={activeResultReason}
                        resultReasonError={resultReasonError}
                        isElection={isElection}
                        onResultStatusChange={handleResultStatusChange}
                        onResultReasonChange={handleResultReasonChange}
                        onReadyChange={(checked) => setConfirmReadyAgendaId(checked ? verificationKey : null)}
                        onResetDecision={handleResetDecision}
                        onConfirmDecision={handleConfirmDecision}
                    />
                </div>
            </div>
            <VoteProgressFooter
                currentNavIndex={currentNavIndex}
                navigableAgendas={navigableAgendas}
                agendaProgressSummary={agendaProgressSummary}
                progressPercent={progressPercent}
                onPrevious={state.role === 'admin' ? () => moveAgendaSelection(-1) : undefined}
                onNext={state.role === 'admin' ? () => moveAgendaSelection(1) : undefined}
                onApply={handleApplyLocalVotes}
                onToggleAutoCalc={setIsAutoCalc}
                isAutoCalc={isAutoCalc}
            />
            {confirmModalState.isOpen && (
                <DecisionConfirmModal
                    type={confirmModalState.type}
                    correcting={correcting}
                    onCancel={handleCancelDecisionModal}
                    onConfirm={executeModalAction}
                />
            )}
        </div>
    );
}
