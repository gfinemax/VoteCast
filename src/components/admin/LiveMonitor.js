'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useStore } from '@/lib/store';
import { getElectionRule } from '@/lib/electionRules';
import { buildDefaultDeclaration, getAgendaIdsForMeeting } from '@/lib/voteCalculations';
import { calculateAgendaPass, getAgendaAttendanceDisplayStats, getAgendaVoteBuckets, getAttendanceQuorumTarget, getExcludedMemberIds, getKeyboardNavigableAgendaIds, getMeetingAttendanceStats, normalizeAgendaType } from '@/lib/store';
import { Monitor, CheckCircle2, Play, Settings } from 'lucide-react';
import AlertModal from '@/components/ui/AlertModal';
import { useProjector } from '@/components/admin/ProjectorContext';
import { shouldHandleGlobalShortcut } from '@/components/admin/keyboardScope';

import dynamic from 'next/dynamic';

const PDFViewer = dynamic(() => import('@/components/PDFViewer'), { ssr: false });
const EMPTY_INACTIVE_MEMBER_IDS = [];

const getAgendaPresentation = (agenda, agendas, pageOverride) => {
    if (!agenda) return { finalSource: null, currentPage: 1, sourceVersion: '' };

    const individualSource = agenda.presentation_source;
    let masterSource = null;
    let masterAgenda = null;

    const agendaIndex = agendas.findIndex((item) => item.id === agenda.id);
    if (agendaIndex >= 0) {
        for (let i = agendaIndex; i >= 0; i -= 1) {
            if (agendas[i].type === 'folder') {
                masterSource = agendas[i].presentation_source;
                masterAgenda = agendas[i];
                break;
            }
        }
    }

    const sourceOwner = individualSource ? agenda : masterAgenda;

    return {
        finalSource: individualSource || masterSource,
        currentPage: Math.max(1, parseInt(pageOverride, 10) || agenda.start_page || 1),
        sourceVersion: sourceOwner?.updated_at || sourceOwner?.updatedAt || sourceOwner?.id || ''
    };
};

function BroadcastGlow() {
    return (
        <div className="pointer-events-none absolute -inset-1 rounded-lg border border-emerald-300/50 shadow-[0_0_18px_rgba(16,185,129,0.45)] animate-pulse" />
    );
}

function OnAirBadge({ className = 'z-10' }) {
    return (
        <div className={`absolute top-1 right-1 inline-flex items-center gap-1 rounded bg-emerald-600/90 px-1.5 py-0.5 text-[8px] font-bold text-white ${className}`}>
            <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white/80" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
            </span>
            <span>ON AIR</span>
        </div>
    );
}

function PreviewBadge({ isBroadcasting = false, className = 'z-10' }) {
    return (
        <div className={`absolute top-1 right-1 inline-flex items-center gap-1 rounded bg-blue-600/90 px-1.5 py-0.5 text-[8px] font-bold text-white ${className}`}>
            {isBroadcasting && (
                <span className="relative flex h-1.5 w-1.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300/80" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-300" />
                </span>
            )}
            <span>PREVIEW</span>
        </div>
    );
}

export default function LiveMonitor({ mode = 'admin' }) {
    const { state, actions } = useStore();
    const { projectorMode, agendas, currentAgendaId, voteData, projectorData, attendance, members, projectorConnectedCount, mailElectionVotes } = state;
    
    const currentAgenda = useMemo(() => agendas.find(a => a.id === currentAgendaId), [agendas, currentAgendaId]);
    const hasSelectedAgenda = !!currentAgenda && currentAgenda.type !== 'folder';

    // 1. Identify Context (Meeting/Folder) for Stats
    const meetingId = useMemo(() => {
        if (!currentAgenda) return null;
        if (currentAgenda.type === 'folder') return currentAgenda.id;
        const currentIndex = agendas.findIndex(a => a.id === currentAgendaId);
        for (let i = currentIndex - 1; i >= 0; i--) {
            if (agendas[i].type === 'folder') return agendas[i].id;
        }
        return null;
    }, [agendas, currentAgendaId, currentAgenda]);

    const inactiveMemberIds = useMemo(
        () => getExcludedMemberIds(voteData, meetingId, agendas),
        [voteData, meetingId, agendas]
    );
    const activeMemberIdSet = useMemo(() => {
        const inactiveMemberIdSet = new Set(inactiveMemberIds);
        return new Set(
            members
                .filter(member => member.is_active !== false && !inactiveMemberIdSet.has(member.id))
                .map(member => member.id)
        );
    }, [inactiveMemberIds, members]);
    const activeMembers = useMemo(() => {
        return members.filter(member => activeMemberIdSet.has(member.id));
    }, [activeMemberIdSet, members]);
    const [showProjectorAlert, setShowProjectorAlert] = useState(false);
    const [showRestrictionAlert, setShowRestrictionAlert] = useState(false);

    // Projector Window Logic (Global)
    const {
        isProjectorOpen,
        projectorWindowCount,
        openProjectorWindow,
        closeProjectorWindows
    } = useProjector();
    const projectorOpenCount = Math.max(projectorConnectedCount || 0, projectorWindowCount || 0);
    const hasProjectorWindow = isProjectorOpen || projectorOpenCount > 0;

    // Help Message Logic
    const handleProjectorAction = React.useCallback((actionFn) => {
        if (!hasProjectorWindow) {
            setShowProjectorAlert(true);
            return;
        }
        actionFn();
    }, [hasProjectorWindow]);

    const handleCommissionCheck = React.useCallback((callback) => {
        // Explicitly check mode string
        if (mode === 'commission') {
            setShowRestrictionAlert(true);
            return;
        }
        handleProjectorAction(callback);
    }, [handleProjectorAction, mode]);

    // Debug Mode
    useEffect(() => {
        console.log('[LiveMonitor] Current Mode:', mode, 'ProjectorMode:', projectorMode);
    }, [mode, projectorMode]);

    // 2. Derive Attendance Data (Scoped to Meeting) - LIVE from table
    const meetingStats = useMemo(() => {
        return getMeetingAttendanceStats(attendance, meetingId, activeMemberIdSet);
    }, [activeMemberIdSet, attendance, meetingId]);
    const displayStats = useMemo(() => getAgendaAttendanceDisplayStats({
        agenda: currentAgenda,
        meetingStats,
        meetingId,
        attendance,
        mailElectionVotes,
        activeMemberIdSet
    }), [activeMemberIdSet, attendance, currentAgenda, mailElectionVotes, meetingId, meetingStats]);
    const normalizedAgendaType = normalizeAgendaType(currentAgenda?.type);
    const isElectionSummary = normalizedAgendaType === 'election';

    const { finalSource, currentPage, sourceVersion } = useMemo(
        () => getAgendaPresentation(currentAgenda, agendas, voteData?.presentationPage),
        [agendas, currentAgenda, voteData?.presentationPage]
    );
    const nearbyPresentationPages = useMemo(() => {
        const pages = new Set([currentPage - 1, currentPage, currentPage + 1]);
        const currentIndex = agendas.findIndex((agenda) => agenda.id === currentAgendaId);

        if (currentIndex >= 0) {
            for (let offset = -3; offset <= 3; offset += 1) {
                const agenda = agendas[currentIndex + offset];
                if (agenda?.type !== 'folder') {
                    pages.add(agenda?.start_page || 1);
                }
            }
        }

        return Array.from(pages).filter((page) => page > 0);
    }, [agendas, currentAgendaId, currentPage]);

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (mode === 'commission' || !shouldHandleGlobalShortcut(e)) return;

            if (e.key === 'ArrowRight') {
                e.preventDefault();
                actions.updatePresentationPage(1);
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                actions.updatePresentationPage(-1);
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [
        actions, mode,
    ]);

    // Calculate result stats (Snapshot support)
    const snapshot = currentAgenda?.vote_snapshot;
    const isConfirmed = !!snapshot;
    const liveVoteBuckets = getAgendaVoteBuckets(currentAgenda, {
        mailElectionVotes,
        activeMemberIdSet
    });

    const totalAttendance = isConfirmed
        ? (snapshot?.stats?.total ?? displayStats.total)
        : displayStats.total;
    const votesYes = isConfirmed ? snapshot.votes.yes : liveVoteBuckets.final.yes;
    const votesNo = isConfirmed ? snapshot.votes.no : liveVoteBuckets.final.no;
    const votesAbstain = isConfirmed ? snapshot.votes.abstain : liveVoteBuckets.final.abstain;

    const currentAgendaType = currentAgenda?.type || 'majority';
    const normalizedType = normalizeAgendaType(currentAgendaType);
    const isSpecialVote = normalizedType === 'twoThirds';

    // [WAITING SCREEN LOGIC]
    const liveTotalMembers = activeMembers.length;
    const quorumCount = getAttendanceQuorumTarget(normalizedType, liveTotalMembers);
    const isTotalQuorumReached = displayStats.total >= quorumCount;
    const isElection = normalizedType === 'election';
    const directTarget = Math.ceil(liveTotalMembers * 0.2);
    const directAttendance = displayStats.direct;
    const isDirectSatisfied = !isElection || (directAttendance >= directTarget);
    const isReadyToOpen = isTotalQuorumReached && isDirectSatisfied;
    const isQuorumSatisfied = isTotalQuorumReached && isDirectSatisfied;
    const isPassed = isConfirmed && snapshot.result
        ? snapshot.result === 'PASSED'
        : isQuorumSatisfied && calculateAgendaPass(votesYes, totalAttendance, isSpecialVote);
    const quorumLabel = isSpecialVote ? '3분의 2' : '과반수';
    const quorumLinePosition = isSpecialVote ? '66.66%' : '50%';
    const isPptModeOnAir = projectorMode === 'PPT' || projectorMode === 'IDLE';
    const pptAgendaId = projectorMode === 'PPT' ? projectorData?.agendaId : null;
    const pptProjectorPage = Math.max(1, parseInt(projectorData?.presentationPage, 10) || 1);
    const isSelectedPptOnAir = projectorMode === 'PPT'
        && pptAgendaId
        && currentAgenda?.id
        && String(pptAgendaId) === String(currentAgenda.id)
        && pptProjectorPage === currentPage;
    const centerScreenBorder = isPptModeOnAir ? 'border-emerald-500' : 'border-blue-500';
    const resultAgendaId = voteData?.resultAgendaId || projectorData?.agendaId || null;
    const isSelectedResultOnAir = projectorMode === 'RESULT'
        && resultAgendaId
        && currentAgenda?.id
        && String(resultAgendaId) === String(currentAgenda.id);
    const resultScreenBorder = projectorMode === 'RESULT' ? 'border-emerald-500' : 'border-blue-500';
    const waitingScreenBorder = projectorMode === 'WAITING' ? 'border-emerald-500' : 'border-slate-800';
    const resultButtonStateClass = projectorMode === 'RESULT'
        ? (isSelectedResultOnAir
            ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30'
            : 'bg-blue-600 text-white shadow-lg shadow-blue-500/30 hover:bg-blue-500')
        : (projectorMode === 'ADJUSTING'
            ? 'bg-amber-600 text-white shadow-lg shadow-amber-500/30'
            : 'bg-blue-600 text-white shadow-lg shadow-blue-500/30 hover:bg-blue-500');
    const pptButtonStateClass = isPptModeOnAir
        ? (isSelectedPptOnAir
            ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30'
            : 'bg-blue-600 text-white shadow-lg shadow-blue-500/30 hover:bg-blue-500')
        : 'bg-blue-600 text-white shadow-lg shadow-blue-500/30 hover:bg-blue-500';
    const waitingButtonStateClass = projectorMode === 'WAITING'
        ? 'bg-emerald-500 text-white shadow-lg shadow-emerald-500/30'
        : 'bg-blue-600 text-white shadow-lg shadow-blue-500/30 hover:bg-blue-500';
    const resultPreviewTitle = currentAgenda?.title;
    const meetingIds = new Set(getAgendaIdsForMeeting(agendas, meetingId));
    const electionAgendas = agendas.filter(a => a.type === 'election' && meetingIds.has(a.id));
    const contest = isElection && getElectionRule(currentAgenda, electionAgendas).isContest;
    const auto = state.declarationEditState[currentAgendaId]?.isAutoCalc ?? true;
    const generated = buildDefaultDeclaration({
        agenda: currentAgenda, effectiveTotalAttendance: totalAttendance, isElection, electionAgendas,
        isSpecialVote, isQuorumSatisfied, votesYes, votesNo, votesAbstain
    });
    const resultPreviewDeclaration = snapshot?.declaration || (auto || contest || !isQuorumSatisfied ? generated : currentAgenda?.declaration || generated);
    const blocked = !!state.dataConnectionError || !hasSelectedAgenda || (!isConfirmed &&
        (!!state.ballotErrors[currentAgendaId] || votesYes + votesNo + votesAbstain !== totalAttendance || totalAttendance === 0));
    const resultPreviewVotesYes = votesYes;
    const resultPreviewVotesNo = votesNo;
    const resultPreviewVotesAbstain = votesAbstain;
    const resultPreviewTotalAttendance = totalAttendance;
    const resultPreviewIsPassed = !contest && isPassed;
    const publishSelectedResult = React.useCallback(() => {
        if (mode === 'commission') return setShowRestrictionAlert(true);
        if (blocked) return alert('출석 인원과 투표 원본 및 합계를 확인한 뒤 송출하세요.');
        handleProjectorAction(() => {
            console.log('[VoteResult] Shortcut/Click. Current:', projectorMode);
            actions.setProjectorMode('RESULT', {
                agendaId: currentAgenda?.id,
                agendaTitle: currentAgenda?.title,
                declaration: resultPreviewDeclaration,
                votesYes,
                votesNo,
                votesAbstain,
                totalAttendance,
                isPassed: resultPreviewIsPassed
            });
        });
    }, [actions, mode, blocked, resultPreviewDeclaration, currentAgenda?.id, currentAgenda?.title, handleProjectorAction, resultPreviewIsPassed, projectorMode, totalAttendance, votesAbstain, votesNo, votesYes]);
    const publishSelectedPpt = React.useCallback(() => {
        handleCommissionCheck(() => actions.setProjectorMode('PPT', {
            agendaId: currentAgenda?.id,
            agendaTitle: currentAgenda?.title,
            presentationPage: currentPage
        }));
    }, [actions, currentAgenda?.id, currentAgenda?.title, currentPage, handleCommissionCheck]);
    const publishWaitingStatus = React.useCallback(() => {
        handleCommissionCheck(() => actions.setProjectorMode('WAITING', {}));
    }, [actions, handleCommissionCheck]);

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (!shouldHandleGlobalShortcut(e)) return;
            if (!hasSelectedAgenda) return;

            if (e.code === 'Digit1' || e.code === 'Numpad1' || e.key === '1') {
                e.preventDefault();
                publishSelectedResult();
                return;
            }

            if (e.code === 'Digit2' || e.code === 'Numpad2' || e.key === '2') {
                e.preventDefault();
                publishSelectedPpt();
                return;
            }

            if (e.code === 'Digit3' || e.code === 'Numpad3' || e.key === '3') {
                e.preventDefault();
                publishWaitingStatus();
                return;
            }

        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [
        hasSelectedAgenda,
        publishSelectedPpt,
        publishSelectedResult,
        publishWaitingStatus
    ]);

    return (
        <div className="bg-slate-900 rounded-xl overflow-hidden shadow-2xl border-4 border-slate-800">
            {/* Header Status Bar */}
            <div className="bg-slate-950 px-4 py-2 flex justify-between items-center border-b border-slate-800">
                <div className="flex items-center gap-2 text-white font-bold text-sm">
                    <Monitor size={16} className="text-emerald-500" />
                    <span className="tracking-widest text-emerald-500">ON AIR / PREVIEW MONITOR</span>
                </div>
                {mode !== 'commission' && <div className="flex items-center gap-3">
                    <button
                        onClick={openProjectorWindow}
                        className={`flex items-center gap-2 px-3 py-1 rounded font-semibold text-xs transition-all border ${hasProjectorWindow
                            ? 'bg-emerald-900/50 text-emerald-400 border-emerald-500/50 hover:bg-emerald-800/60 hover:text-emerald-300'
                            : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700 hover:text-white'
                            }`}
                    >
                        <Monitor size={12} />
                        <span>{hasProjectorWindow ? `송출창 추가 열기 (${projectorOpenCount})` : '송출창 열기'}</span>
                        {hasProjectorWindow && <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>}
                    </button>
                    {hasProjectorWindow && (
                        <button
                            onClick={closeProjectorWindows}
                            className="flex items-center gap-2 px-3 py-1 rounded font-semibold text-xs transition-all border bg-red-950/50 text-red-300 border-red-500/40 hover:bg-red-900/60 hover:text-red-200 hover:border-red-400/60"
                        >
                            <Monitor size={12} />
                            <span>송출창 전체 닫기</span>
                        </button>
                    )}
                </div>}
            </div>

            {/* Triple Screen Preview Area */}
            <div className="grid grid-cols-3 gap-3 bg-slate-950 p-3">

                {/* 1. RESULT SCREEN (Left) */}
                <div className="flex flex-col gap-2">
                    <div className="relative overflow-visible">
                        {projectorMode === 'RESULT' && <BroadcastGlow />}
                        <div className={`relative aspect-video bg-white rounded overflow-hidden group border-[3px] transition-colors ${resultScreenBorder}`}>
                            <div className="w-full h-full flex flex-col items-center bg-slate-50 relative overflow-hidden">
                            <div className="absolute inset-1 border border-slate-200 rounded pointer-events-none"></div>
                            <div className="w-full h-full flex flex-col items-center justify-between p-2 z-10">
                                {/* Header */}
                                <div className="flex flex-col items-center w-full mt-1">
                                    <div className="bg-slate-900 text-white px-3 py-0.5 rounded-full text-[6px] font-bold shadow-sm mb-1 tracking-wide">
                                        {projectorMode === 'ADJUSTING' ? '잠시 대기' : '투표 결과 보고'}
                                    </div>
                                    <h1 className="text-[11px] font-black text-slate-900 leading-tight text-center line-clamp-2 w-full px-1 break-keep">
                                        {projectorMode === 'ADJUSTING' ? '결과 데이터 정정 중...' : resultPreviewTitle}
                                    </h1>
                                </div>

                                {/* Declaration Box */}
                                <div className="w-full flex-grow flex items-center justify-center px-1 py-1">
                                    <div className="w-full h-full bg-white border border-slate-800 p-1 rounded shadow-sm flex flex-col items-center justify-center text-center relative overflow-hidden">
                                        <div className="absolute top-0 left-0 w-full h-[2px] bg-slate-100"></div>
                                        {resultPreviewDeclaration ? (
                                            <div className="text-[5px] font-sans leading-relaxed text-slate-800 font-medium break-keep whitespace-pre-wrap">
                                                {resultPreviewDeclaration.split(/(가결|부결)/g).map((part, i) => {
                                                    if (part === '가결') return <span key={i} className="inline-block bg-emerald-600 text-white px-1 py-0.5 rounded mx-0.5 font-bold align-middle text-[6px]">가결</span>;
                                                    if (part === '부결') return <span key={i} className="inline-block bg-red-600 text-white px-1 py-0.5 rounded mx-0.5 font-bold align-middle text-[6px]">부결</span>;
                                                    return part;
                                                })}
                                            </div>
                                        ) : (
                                            <div className="text-[5px] font-serif leading-relaxed text-slate-800">
                                                &quot;<span className="font-bold underline decoration-slate-300 underline-offset-2 decoration-2">{resultPreviewTitle}</span>&quot;...
                                                <div className={`mt-1 px-2 py-0.5 rounded text-white font-bold inline-block text-[6px] ${resultPreviewIsPassed ? 'bg-emerald-600' : 'bg-red-600'}`}>
                                                    {resultPreviewIsPassed ? '가 결' : '부 결'}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Stats Grid */}
                                <div className="grid grid-cols-4 gap-1 w-full mb-0.5">
                                    <div className="flex flex-col items-center bg-blue-50 rounded p-0.5 border border-blue-100">
                                        <div className="text-[6px] font-bold text-blue-600">찬</div>
                                        <div className="text-[8px] font-black font-mono text-blue-700 tracking-tight">{resultPreviewVotesYes}</div>
                                    </div>
                                    <div className="flex flex-col items-center bg-red-50 rounded p-0.5 border border-red-50">
                                        <div className="text-[6px] font-bold text-red-700">반</div>
                                        <div className="text-[8px] font-black font-mono text-red-800 tracking-tight">{resultPreviewVotesNo}</div>
                                    </div>
                                    <div className="flex flex-col items-center bg-slate-100 rounded p-0.5 border border-slate-200">
                                        <div className="text-[6px] font-bold text-slate-600">무</div>
                                        <div className="text-[8px] font-black font-mono text-slate-700 tracking-tight">{resultPreviewVotesAbstain}</div>
                                    </div>
                                    <div className="flex flex-col items-center bg-slate-50 rounded p-0.5 border border-slate-100">
                                        <div className="text-[6px] font-bold text-slate-500">총</div>
                                        <div className="text-[8px] font-black font-mono text-slate-800 tracking-tight">{resultPreviewTotalAttendance}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        {/* Maintenance/Adjusting Overlay */}
                        {projectorMode === 'ADJUSTING' && (
                            <div className="absolute inset-0 bg-slate-950 z-20 flex flex-col items-center justify-center text-white">
                                <Settings size={24} className="animate-spin text-slate-400 mb-2" />
                                <div className="text-[8px] font-bold text-slate-300">결과 데이터 정정 중입니다...</div>
                                <div className="text-[6px] text-slate-500 mt-0.5">화면 송출이 일시 중단되었습니다.</div>
                            </div>
                        )}

                        <div className="absolute top-1 left-1 px-1 py-0.5 bg-black/60 text-[8px] text-slate-300 font-mono rounded z-10">SCREEN 1</div>
                        {isSelectedResultOnAir && <OnAirBadge />}
                        {projectorMode !== 'ADJUSTING' && !isSelectedResultOnAir && <PreviewBadge isBroadcasting={projectorMode === 'RESULT'} />}
                        {projectorMode === 'ADJUSTING' && <div className="absolute top-1 right-1 px-1.5 py-0.5 bg-amber-600/90 text-white text-[8px] font-bold rounded z-10">WAIT</div>}
                        </div>
                    </div>
                    {/* Button */}
                    <button
                        onClick={publishSelectedResult}
                        className={`w-full py-2 px-3 rounded-lg font-semibold text-xs flex items-center justify-center gap-2 transition-all ${mode === 'commission' ? 'bg-slate-800/50 text-slate-600 cursor-not-allowed border border-slate-800' : resultButtonStateClass}`}
                    >
                        {projectorMode === 'ADJUSTING' ? <Settings size={14} className="animate-spin" /> : <Play size={14} />}
                        <span>{projectorMode === 'ADJUSTING' ? '화면 켜기 (대기중)' : '선택 안건 결과 송출'}</span>
                        {isSelectedResultOnAir && <span className="w-2 h-2 bg-white rounded-full animate-pulse"></span>}
                    </button>
                </div>

                {/* 2. PPT SCREEN (Center) */}
                <div className="flex flex-col gap-2">
                    <div className="relative overflow-visible">
                        {isPptModeOnAir && <BroadcastGlow />}
                        <div
                            className={`relative aspect-video bg-black rounded overflow-hidden group border-[3px] transition-colors ${centerScreenBorder}`}
                        >
                        {finalSource ? (
                            <div className="w-full h-full bg-white relative overflow-hidden">
                                <PDFViewer
                                    url={finalSource}
                                    pageNumber={currentPage}
                                    preloadPages={nearbyPresentationPages}
                                    cacheVersion={sourceVersion}
                                />
                                <div className="absolute inset-0 bg-transparent z-20" />
                            </div>
                        ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-center p-2 bg-slate-900 text-white">
                                <div className="text-[8px] text-slate-500 mb-1 tracking-widest uppercase">PPT VIEW</div>
                                <h1 className="text-[10px] font-bold line-clamp-2 px-2 leading-tight text-slate-100">{currentAgenda?.title || '정기 총회'}</h1>
                                <div className="text-[6px] text-slate-600 mt-1">No PPT URL Linked</div>
                            </div>
                        )}
                        <div className="absolute top-1 left-1 px-1 py-0.5 bg-black/60 text-[8px] text-slate-300 font-mono rounded z-30">SCREEN 2</div>
                        {isSelectedPptOnAir && <OnAirBadge className="z-30" />}
                        {!isSelectedPptOnAir && isPptModeOnAir && <PreviewBadge isBroadcasting className="z-30" />}
                        {!isPptModeOnAir && <PreviewBadge className="z-30" />}
                        </div>
                    </div>
                    {/* Button */}
                    <button
                        onClick={publishSelectedPpt}
                        className={`w-full py-2 px-3 rounded-lg font-semibold text-xs flex items-center justify-center gap-2 transition-all ${mode === 'commission'
                            ? 'bg-slate-800/50 text-slate-600 cursor-not-allowed border border-slate-800' // Restricted Style
                            : pptButtonStateClass
                            }`}
                    >
                        <Monitor size={14} />
                        <span>안건 설명 송출</span>
                        {mode !== 'commission' && isSelectedPptOnAir && <span className="w-2 h-2 bg-white rounded-full animate-pulse"></span>}
                    </button>
                </div>


                {/* 3. WAITING SCREEN (Right) */}
                <div className="flex flex-col gap-2">
                    <div className="relative overflow-visible">
                        {projectorMode === 'WAITING' && <BroadcastGlow />}
                        <div className={`relative aspect-video bg-slate-900 rounded overflow-hidden group border-[3px] transition-colors ${waitingScreenBorder}`}>
                        <div className="absolute inset-0 overflow-hidden opacity-20">
                            <div className="absolute -top-[20%] -right-[10%] w-20 h-20 bg-blue-600 rounded-full blur-xl"></div>
                            <div className="absolute -bottom-[20%] -left-[10%] w-20 h-20 bg-emerald-600 rounded-full blur-xl"></div>
                        </div>

                        <div className="relative z-10 w-full h-full flex flex-col items-center justify-between px-4 py-1.5">
                            <div className="flex flex-col items-center gap-0.5 mt-0.5">
                                <div className="flex items-center gap-1 opacity-50">
                                    <div className="text-[3px] text-slate-300 tracking-wider">2026 GENERAL MEETING</div>
                                </div>
                                <div className="text-[8px] font-bold text-white leading-none">정기 총회 성원 현황</div>
                            </div>

                            <div className="flex flex-col items-center flex-grow justify-center">
                                <div className="text-[5px] font-medium text-slate-400 mb-0.5">현재 집계 인원</div>
                                <div className="relative flex items-baseline justify-center mb-0.5">
                                    <span className="text-[28px] font-black leading-none tracking-tighter text-white tabular-nums drop-shadow-sm">
                                        {displayStats.total}
                                    </span>
                                    <span className="absolute left-full bottom-1 ml-0.5 text-[6px] text-slate-500 font-light whitespace-nowrap">명</span>
                                </div>
                                <div className="flex items-center text-[4px] text-slate-400 font-medium font-mono gap-1">
                                    <span className="text-emerald-400">{isElectionSummary ? '조합원' : '참석'} {displayStats.direct}</span>
                                    <span className="text-slate-700">|</span>
                                    <span className={isElectionSummary ? 'text-amber-300' : 'text-blue-400'}>{isElectionSummary ? '대리제외' : '대리'} {displayStats.proxy}</span>
                                    <span className="text-slate-700">|</span>
                                    <span className="text-orange-400">{displayStats.fixedAttendanceLabel} {displayStats.fixedAttendanceCount}</span>
                                </div>
                            </div>

                            <div className="w-full bg-slate-800/50 rounded p-1 px-3 border border-white/5 flex flex-col gap-0.5 mb-0.5">
                                <div className="flex justify-between items-end text-[4px] text-slate-400 mb-[1px]">
                                    <span><span className="font-bold text-white">전체 성원</span> ({quorumLabel})</span>
                                    <div><span className="font-bold text-white">{displayStats.total}</span><span className="mx-0.5">/</span>{quorumCount}명</div>
                                </div>
                                <div className="w-full h-[2px] bg-slate-700 rounded-full overflow-hidden relative shadow-inner">
                                    <div className="absolute top-0 bottom-0 w-[0.5px] bg-white/30 z-20 border-r border-black/20" style={{ left: quorumLinePosition }}></div>
                                    <div className={`h-full transition-all duration-1000 ease-out ${isTotalQuorumReached ? 'bg-gradient-to-r from-emerald-600 to-emerald-400' : 'bg-gradient-to-r from-blue-900 to-blue-500'}`} style={{ width: `${Math.min(100, (displayStats.total / (liveTotalMembers || 1)) * 100)}%` }}></div>
                                </div>

                                {isElection && (
                                    <>
                                        <div className="flex justify-between items-end text-[4px] text-emerald-100/80 mt-[1px]">
                                            <span><span className="font-bold text-emerald-400">직접 참석</span> (20%)</span>
                                            <div><span className={isDirectSatisfied ? 'text-emerald-400 font-bold' : 'text-red-400 font-bold'}>{directAttendance}</span><span className="text-slate-500 mx-0.5">/</span>{directTarget}명</div>
                                        </div>
                                        <div className="w-full h-[2px] bg-slate-700 rounded-full overflow-hidden relative shadow-inner">
                                            <div className="absolute top-0 bottom-0 left-[20%] w-[0.5px] bg-emerald-500/50 z-20 border-r border-black/10"></div>
                                            <div className={`h-full transition-all duration-1000 ease-out ${isDirectSatisfied ? 'bg-gradient-to-r from-emerald-600 to-emerald-400' : 'bg-gradient-to-r from-red-900 to-red-600'}`} style={{ width: `${Math.min(100, (directAttendance / (liveTotalMembers || 1)) * 100)}%` }}></div>
                                        </div>
                                    </>
                                )}

                                <div className="text-center mt-0.5">
                                    {isReadyToOpen ? (
                                        <div className="inline-flex items-center gap-1 bg-emerald-950/90 text-emerald-400 px-3 py-1 rounded-full border border-emerald-500/50 text-[5px] font-bold shadow-[0_0_10px_rgba(16,185,129,0.3)] backdrop-blur-md whitespace-nowrap">
                                            <CheckCircle2 size={5} className="animate-bounce" />
                                            <span>성원이 충족되었습니다. 잠시 후 개회하겠습니다.</span>
                                        </div>
                                    ) : (
                                        <div className="inline-flex flex-col gap-0.5 items-center">
                                            <div className="inline-flex items-center justify-center gap-1 bg-slate-800/80 text-slate-300 px-2 py-0.5 rounded-full border border-white/10 shadow-lg backdrop-blur-sm text-[5px] whitespace-nowrap">
                                                <div className="w-1 h-1 bg-red-500 rounded-full animate-pulse"></div>
                                                <span className="font-medium">조합원님의 입장을 기다리고 있습니다...</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="absolute top-1 left-1 px-1 py-0.5 bg-black/60 text-[8px] text-slate-300 font-mono rounded z-10">SCREEN 3</div>
                        {projectorMode === 'WAITING' && <OnAirBadge />}
                        {projectorMode !== 'WAITING' && <PreviewBadge />}
                        </div>
                    </div>
                    {/* Button */}
                    <button
                        onClick={publishWaitingStatus}
                        className={`w-full py-2 px-3 rounded-lg font-semibold text-xs flex items-center justify-center gap-2 transition-all ${mode === 'commission'
                            ? 'bg-slate-800/50 text-slate-600 cursor-not-allowed border border-slate-800' // Restricted Style
                            : waitingButtonStateClass
                            }`}
                    >
                        <Settings size={14} />
                        <span>성원현황 송출</span>
                        {mode !== 'commission' && projectorMode === 'WAITING' && <span className="w-2 h-2 bg-white rounded-full animate-pulse"></span>}
                    </button>
                </div>
            </div>

            {/* Alert Modal */}
            < AlertModal
                isOpen={showProjectorAlert}
                onClose={() => setShowProjectorAlert(false)
                }
                title="송출창 연결 확인"
                message={`송출창(프로젝터 화면)이 연결되지 않았습니다.\n\n우측 상단의 '송출창' 버튼을 눌러\n프로젝터 화면을 먼저 띄워주세요.`}
            />

            {/* Restricted Alert Modal */}
            <AlertModal
                isOpen={showRestrictionAlert}
                onClose={() => setShowRestrictionAlert(false)}
                title="🚫 권한 제한 알림"
                message="선관위 화면에서는 투표 결과를 입력하고 확정할 수 있습니다. 화면 송출은 총회 관리자에게 요청하세요."
            />
        </div>
    );
}
