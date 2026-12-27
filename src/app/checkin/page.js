'use client';

import { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { configuredRule, evaluateQuorum, quorumTarget, usesOfficerRates } from '@/lib/quorum';
import dynamic from 'next/dynamic';
import { electionMode } from '@/lib/admissionRoster';
import { useDeskViewport } from './useDeskViewport';
import Link from 'next/link';
import { useStore } from '@/lib/storeContext';
import { getExcludedMemberIds } from '@/lib/storeHelpers';
import { summarizeAttendance, getUniqueAttendanceRecords, normalizeAgendaType } from '@/lib/voteCalculations';
import { AlertCircle, ChevronDown, ChevronUp, Settings } from 'lucide-react';
import BallotDesk from './BallotDesk';
import { useBallotWindow } from './useBallotWindow';
import PaperDesk from './PaperDesk';
import { usesPaperDesk, paperTotals } from '@/lib/paperIssue';
import { deskAssignment } from '@/lib/deskAssignments';
import DeskUpdate from './DeskUpdate';
import DeskRoster from './DeskRoster';
import DeskBackGuard from './DeskBackGuard';
import InstallHelp from '../desk/InstallHelp';
import { deskElectionStats, meetingHeading } from './deskView';
import FlipNumber from '@/components/ui/FlipNumber';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import AuthStatus from '@/components/ui/AuthStatus';
import { getMeetingIdForAgenda } from '@/lib/storeAgendaUtils';

const AdmissionDialog = dynamic(() => import('./AdmissionDialog'), {
    loading: () => <div role="status" className="desk-overlay z-50 grid place-items-center">접수 화면 준비 중…</div>
});

export default function CheckInPage() {
    const { state } = useStore();
    const id = state.activeMeetingId;
    const {phase,refresh}=useBallotWindow(!state.deskLabel && (!id || usesPaperDesk(id)) && state.agendas.some(a=>usesPaperDesk(a.id)));
    const windowState=state.deskLabel ? state.ballotWindow : phase;
    const issuing=!!windowState?.open;
    // Close any pending dialog if the operator closes or switches the meeting.
    return <CheckInSession key={String(id) + '/' + state.voteData?.meetingAdmissionStatus?.[id] + '/' + (!id && issuing)}
        phase={windowState} refreshPhase={refresh}/>;
}

function CheckInSession({phase,refreshPhase}) {
    const deskRef = useDeskViewport();
    const { state, actions } = useStore();
    const { members, attendance, activeMeetingId, agendas, voteData, mailElectionVotes, currentAgendaId, dataConnectionError, lastDataSyncAt } = state; // activeMeetingId is Global

    const [searchTerm, setSearchTerm] = useState("");
    const [receipt, setReceipt] = useState('');
    useEffect(() => {
        if (!receipt) return;
        const timer = window.setTimeout(() => setReceipt(''), 3000);
        return () => window.clearTimeout(timer);
    }, [receipt]);
    const [counterMode, setCounterMode] = useState("general"); // 'general' | 'election'

    const [isStatsOpen, setIsStatsOpen] = useState(false);
    const [member, selectMember] = useState(null);
    const openEdit = useCallback((row, existing) => selectMember({...row, existing}), []);
    const close = useCallback(() => selectMember(null), []);
    const onSearch = useCallback(value => { setSearchTerm(value); setReceipt(''); }, []);

    // Identify Folders (General Meetings)
    const folders = useMemo(() => agendas.filter(a => a.type === 'folder'), [agendas]);

    const displayMeetingId = useMemo(() => {
        if (activeMeetingId) return activeMeetingId;
        if (phase?.open) return 25;

        const currentAgendaMeetingId = getMeetingIdForAgenda(agendas, currentAgendaId);
        if (currentAgendaMeetingId) return currentAgendaMeetingId;

        return folders[0]?.id || null;
    }, [activeMeetingId, agendas, currentAgendaId, folders, phase?.open]);

    const displayAdmissionStatus = displayMeetingId
        ? voteData?.meetingAdmissionStatus?.[displayMeetingId] || 'idle'
        : 'idle';
    const isDisplayedMeetingOpen = !!displayMeetingId && activeMeetingId === displayMeetingId && displayAdmissionStatus === 'open';
    const displayMeetingStatusLabel = isDisplayedMeetingOpen
        ? '진행 중'
        : displayAdmissionStatus === 'closed'
            ? '접수 마감'
            : '총회 시작 전';
    const canRegisterForDisplayedMeeting = isDisplayedMeetingOpen && !dataConnectionError;

    const inactiveMemberIds = useMemo(
        () => getExcludedMemberIds(voteData, displayMeetingId, agendas),
        [voteData, displayMeetingId, agendas]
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

    // Use the active meeting for edits, or a display meeting for read-only summary.
    const currentMeeting = useMemo(() => {
        return folders.find(f => f.id === displayMeetingId);
    }, [folders, displayMeetingId]);

    const heading = meetingHeading(currentMeeting?.title || '');
    const meetingAttendanceRecords = useMemo(
        () => displayMeetingId ? getUniqueAttendanceRecords(attendance, displayMeetingId, activeMemberIdSet) : [],
        [displayMeetingId, activeMemberIdSet, attendance]
    );
    const attendanceRecordByMemberId = useMemo(
        () => new Map(meetingAttendanceRecords.map((record) => [record.member_id, record])),
        [meetingAttendanceRecords]
    );

    // Derive Active Agendas (Items inside the current Active Meeting Folder)
    // Assumption: Agendas are ordered. Meeting is a folder. Items follow it until next folder.
    const activeAgendas = useMemo(() => {
        if (!displayMeetingId || agendas.length === 0) return [];

        const folderIndex = agendas.findIndex(a => a.id === displayMeetingId);
        if (folderIndex === -1) return [];

        const items = [];
        for (let i = folderIndex + 1; i < agendas.length; i++) {
            if (agendas[i].type === 'folder') break; // Stop at next folder
            items.push(agendas[i]);
        }
        return items;
    }, [displayMeetingId, agendas]);
    const writtenAgendas = useMemo(
        () => activeAgendas.filter((agenda) => normalizeAgendaType(agenda?.type) !== 'election'),
        [activeAgendas]
    );
    const electionAgendas = useMemo(
        () => activeAgendas.filter((agenda) => normalizeAgendaType(agenda?.type) === 'election'),
        [activeAgendas]
    );
    const hasElectionAgenda = electionAgendas.length > 0;

    const paperDesk = usesPaperDesk(displayMeetingId);
    const papers = useMemo(() => paperDesk ? paperTotals(meetingAttendanceRecords) : null,
        [paperDesk, meetingAttendanceRecords]);
    const showingElection = hasElectionAgenda && counterMode === 'election';
    const stats = useMemo(() => {
        const total = activeMembers.length;
        const opening = summarizeAttendance(meetingAttendanceRecords);
        const agenda = electionAgendas.find(a=>a.id===currentAgendaId) || electionAgendas[0];
        const election = deskElectionStats(opening, papers, {
            agenda, meetingId:displayMeetingId, attendance, mailElectionVotes, activeMemberIdSet
        });
        const q = showingElection
            ? evaluateQuorum('election', {direct:election.directCount, fixedAttendanceCount:election.actualMailVoteCount},
                total, configuredRule(currentMeeting,agenda))
            : evaluateQuorum('folder', opening, total, configuredRule(currentMeeting));
        const displayed = showingElection && papers ? election.expectedTotalVotes : q.included;
        return {
            total, q, displayed, opening, checkedIn:opening.total, participantCount:opening.participantTotal,
            directCount:opening.direct, proxyCount:opening.proxy, writtenCount:opening.written,
            electionCount:election.expectedTotalVotes, rate:total ? (displayed * 100 / total).toFixed(1) : 0
        };
    }, [displayMeetingId, activeMemberIdSet, activeMembers.length, attendance, electionAgendas, showingElection, mailElectionVotes, currentAgendaId, currentMeeting, papers, meetingAttendanceRecords]);
    const displayedTotal = stats.displayed;
    const displayedDirect = stats.q.direct;
    const directTargets = !showingElection && usesOfficerRates(displayMeetingId)
        ? [['직접 참석 · 임원 선출 20%',quorumTarget(20,stats.total)],['직접 참석 · 그 외 10%',quorumTarget(10,stats.total)]]
        : [[showingElection ? '선거 현장 참여' : '직접참석',stats.q.directTarget]];


    const electionAgendaIdSet = useMemo(
        () => new Set(electionAgendas.map((agenda) => agenda.id)),
        [electionAgendas]
    );
    const electionModeByMemberId = useMemo(() => {
        const nextMap = new Map();

        meetingAttendanceRecords.forEach((record) => {
            nextMap.set(record.member_id, electionMode(record));
        });

        if (paperDesk) return nextMap;
        mailElectionVotes.forEach((vote) => {
            if (!electionAgendaIdSet.has(vote?.agenda_id)) return;
            if (!activeMemberIdSet.has(vote?.member_id)) return;
            nextMap.set(vote.member_id, 'mail');
        });

        return nextMap;
    }, [activeMemberIdSet, electionAgendaIdSet, mailElectionVotes, meetingAttendanceRecords, paperDesk]);

    const [selectedWindow,selectWindow]=useState(null);
    const issuing=paperDesk && phase?.open && (!isDisplayedMeetingOpen || selectedWindow===phase.revision);
    const dialogOpen = !!member;
    const dialogBack = useRef(null);
    const installDialog = useRef(null);
    function handleBack() {
        if (installDialog.current?.open) installDialog.current.close();
        else if (dialogBack.current) dialogBack.current();
        else if (dialogOpen) close(); // The admission form is still loading.
        else if (issuing) return false;
        else if (isStatsOpen) setIsStatsOpen(false);
        else if (searchTerm) onSearch('');
        else return false;
        return true;
    }
    const onFocus = useCallback(() => {
        setIsStatsOpen(false);
        if (!paperDesk) setReceipt('');
    }, [paperDesk]);

    return (
        <div ref={deskRef} className="checkin-desk flex flex-col bg-slate-50 font-sans">
            <DeskBackGuard onBack={handleBack} dialogOpen={dialogOpen} issuing={issuing} />
            {/* 1. Header & Active Meeting Banner (Compact) */}
            <header inert={dialogOpen} className="z-20 shrink-0">
                <div className="max-w-4xl mx-auto">
                    {/* Top Bar: Title + Status */}
                    <div className="desk-heading flex items-center gap-1 px-3 py-2.5 sm:gap-3">
                        {currentMeeting ? (
                            <div className="flex min-w-0 items-center gap-1 min-[360px]:gap-1.5" title={currentMeeting.title}>
                                <span className="relative flex shrink-0 h-2.5 w-2.5">
                                    {isDisplayedMeetingOpen && (
                                        <span className="absolute inset-0 rounded-full ring-4 ring-emerald-100"></span>
                                    )}
                                    <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isDisplayedMeetingOpen ? 'bg-emerald-500' : 'bg-slate-400'}`}></span>
                                </span>
                                <span className="truncate text-sm font-bold text-slate-950 min-[360px]:text-base min-[390px]:text-lg">{heading.title}</span>
                                {heading.date && <span className="shrink-0 text-xs font-medium text-slate-600">{heading.date}</span>}
                                <span className={`hidden sm:inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${isDisplayedMeetingOpen ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                                    {displayMeetingStatusLabel}
                                </span>
                                {state.role === 'admin' && <Link
                                    href="/studio"
                                    className="hidden md:inline-flex shrink-0 items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 hover:text-blue-800"
                                >
                                    <Settings size={14} />
                                    총회 운영
                                </Link>}
                            </div>
                        ) : (
                            <span className="text-xs font-bold text-red-500 flex items-center gap-1"><AlertCircle size={12} /> 입장 중단됨</span>
                        )}

                        <div className="flex-grow"></div>
                        <InstallHelp qr={!!state.deskLabel} dialogRef={installDialog} />
                        <FullscreenToggle className="desk-fullscreen shrink-0" />
                        {state.deskLabel ? <span title={state.deskLabel} className={'max-w-24 shrink-0 rounded-lg px-2 py-1 text-center font-bold ' + deskAssignment(state.assignment).tone}>
                            <span className="block truncate text-sm">{state.deskLabel}</span>
                            <span className="block text-[11px]">{deskAssignment(state.assignment).label}</span>
                        </span> : <AuthStatus />}
                    </div>

                    <DeskUpdate />
                    {paperDesk && <div className="mx-2.5 mb-2 flex rounded-xl bg-slate-200 p-1 text-sm font-bold text-slate-700">
                        <button aria-pressed={!issuing} disabled={!isDisplayedMeetingOpen} onClick={()=>selectWindow(null)}
                            className="min-h-11 flex-1 rounded-lg aria-pressed:bg-emerald-800 aria-pressed:text-white disabled:opacity-60">
                            참석 접수{!isDisplayedMeetingOpen && ' · 마감'}</button>
                        <button aria-pressed={!!issuing} disabled={!phase?.open} onClick={()=>selectWindow(phase.revision)}
                            className="min-h-11 flex-[1.3] rounded-lg aria-pressed:bg-blue-800 aria-pressed:text-white disabled:opacity-65">
                            선거용지 교부{!issuing && (phase?.failed?' · 연결 확인':phase?.open?' · 진행 중':phase?.revision && phase.revision!=='idle'?' · 마감':' · 대기')}</button>
                    </div>}
                    {!isDisplayedMeetingOpen && !issuing && currentMeeting && (
                        <div role="status" className="sm:hidden bg-slate-100 px-4 py-1 text-xs font-semibold text-slate-700">
                            {displayMeetingStatusLabel} · 접수 중지
                        </div>
                    )}
                    {dataConnectionError && (
                        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800">
                            <AlertCircle size={14} className="shrink-0" />
                            <span className="min-w-0 flex-1">{dataConnectionError}</span>
                            {lastDataSyncAt && (
                                <span className="hidden shrink-0 text-amber-700 sm:inline">
                                    최근 변경 확인 {new Date(lastDataSyncAt).toLocaleString('ko-KR')}
                                </span>
                            )}
                        </div>
                    )}

                    {/* Compact Stats Bar (Always Visible) */}
                    {displayMeetingId && !issuing && (
                        <div className="desk-stats px-2.5">
                            <div className="desk-summary rounded-[18px] px-3 py-3 text-white">
                                <div className="flex flex-wrap items-center gap-1.5 font-bold tabular-nums min-[375px]:gap-2 sm:gap-4">
                                    <span>{showingElection ? '선거' : '출석'}</span>
                                    <div className="desk-counter" role="status" aria-label={(showingElection ? '선거 참여 ' : '총회 성원 ') + displayedTotal + '명'}>
                                        <FlipNumber value={displayedTotal} colorTheme={showingElection ? 'orange' : 'forest'} />
                                    </div>
                                    <span>/ {stats.total}명</span>
                                    <span className={`border-l border-white/40 pl-2 text-[1.14em] ${showingElection ? 'text-amber-200' : 'text-emerald-200'}`}>{stats.rate}%</span>
                                    <button aria-expanded={isStatsOpen} onClick={() => setIsStatsOpen(!isStatsOpen)}
                                        className="ml-auto flex min-h-11 items-center gap-0.5 rounded-xl border border-white/70 bg-white/5 px-1 active:bg-white/20 min-[375px]:px-2">
                                        {isStatsOpen ? '접기' : '통계'}
                                        {isStatsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                    </button>
                                </div>
                                <div role="progressbar" aria-label={showingElection ? '선거 참여율' : '총회 출석률'}
                                    aria-valuenow={stats.rate} className="mt-2 h-2 overflow-hidden rounded-full bg-white/25">
                                    <div className={`h-full rounded-full motion-safe:transition-[width] ${showingElection ? 'bg-amber-200' : 'bg-emerald-200'}`}
                                        style={{ width: stats.rate + '%' }} />
                                </div>
                            </div>
                            {paperDesk && <div className="flex flex-wrap justify-between gap-1 px-1 pt-2 text-xs font-bold tabular-nums text-slate-700">
                                {!showingElection && <span className={displayedTotal>=stats.q.target?'text-emerald-800':'text-amber-800'}>
                                    개회 {displayedTotal>=stats.q.target?'충족':(stats.q.target-displayedTotal)+'명 부족'}</span>}
                                {showingElection ? <>
                                    <span>현장 {displayedDirect}명 + 우편 {papers.mail}명 = 선거 참여 {stats.electionCount}명</span>
                                    <span>용지 교부 {papers.election}부</span>
                                </> :
                                    <span>직접 참석 {stats.directCount}명</span>}
                                {!!papers.electionUnknown && <span className="w-full text-right text-amber-800">
                                    선거용지 교부 확인 필요 {papers.electionUnknown}명</span>}
                            </div>}
                            {hasElectionAgenda && (
                                <div className="flex items-center gap-1 text-xs font-bold">
                                    <button aria-pressed={!showingElection} onClick={() => setCounterMode('general')}
                                        className="min-h-10 rounded-lg px-3 text-slate-600 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-800">총회 성원</button>
                                    <button aria-pressed={showingElection} onClick={() => setCounterMode('election')}
                                        className="min-h-10 rounded-lg px-3 text-slate-600 aria-pressed:bg-orange-50 aria-pressed:text-orange-800">{paperDesk ? '선거 참여' : '선거권자'}</button>
                                    {stats.participantCount !== stats.checkedIn && !showingElection && (
                                        <span className="text-amber-800">선거 포함 {stats.participantCount}명</span>
                                    )}
                                </div>
                            )}

                            {/* Collapsible Detail Stats */}
                            {isStatsOpen && (
                                <div className="mt-1 max-h-[32cqh] overflow-y-auto overscroll-contain space-y-3 border-t border-slate-100 pt-2 animate-in slide-in-from-top-2 duration-200">
                                    <div className={`grid grid-cols-2 ${hasElectionAgenda ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-2 text-center`}>
                                        <div className="bg-cyan-50 border border-cyan-100 rounded-xl p-2">
                                            <div className="text-sm text-cyan-700 font-bold mb-1">직접</div>
                                            <div className="text-3xl font-black text-cyan-800 leading-none">{stats.directCount}</div>
                                        </div>
                                        <div className="bg-sky-50 border border-sky-100 rounded-xl p-2">
                                            <div className="text-sm text-sky-700 font-bold mb-1">대리</div>
                                            <div className="text-3xl font-black text-sky-800 leading-none">{stats.proxyCount}</div>
                                        </div>
                                        <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-2">
                                            <div className="text-sm text-indigo-700 font-bold mb-1">서면결의</div>
                                            <div className="text-3xl font-black text-indigo-800 leading-none">{stats.writtenCount}</div>
                                        </div>
                                        {hasElectionAgenda && (
                                            <div className="bg-amber-50 border border-amber-100 rounded-xl p-2">
                                                <div className="text-sm text-amber-700 font-bold mb-1">선거</div>
                                                <div className="text-3xl font-black text-amber-800 leading-none">{stats.electionCount}</div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-600 flex items-center justify-between">
                                        <span>{hasElectionAgenda ? '총회/선거 전체 처리' : '총회 전체 처리'}</span>
                                        <span className="text-slate-900">{hasElectionAgenda ? stats.participantCount : stats.checkedIn}명</span>
                                    </div>

                                    {/* Progress Bars (Target) */}
                                    <div className="space-y-4">
                                        {directTargets.map(([label,target])=><div key={label} className="space-y-1.5">
                                            <div className="flex justify-between text-sm font-bold text-slate-700">
                                                <span>{label} <span className="text-xs font-medium text-slate-500">({target}명 목표)</span></span>
                                                <span className={displayedDirect >= target ? "text-cyan-600" : ""}>{displayedDirect}/{target}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                                <div className={`h-full ${displayedDirect >= target ? 'bg-cyan-500' : 'bg-slate-300'}`} style={{ width: `${Math.min(100, (displayedDirect / (target || 1)) * 100)}%` }}></div>
                                            </div>
                                        </div>)}
                                        <div className="space-y-1.5">
                                            <div className="flex justify-between text-sm font-bold text-slate-700">
                                                <span>{showingElection ? '선거 성원' : '전체 성원'} <span className="text-xs font-medium text-slate-500">({stats.q.label})</span></span>
                                                <span className={stats.q.included >= stats.q.target ? "text-blue-600" : ""}>{stats.q.included}/{stats.q.target}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden relative">
                                                <div className="absolute top-0 bottom-0 w-[1px] bg-slate-300" style={{left:100*stats.q.target/(stats.total||1)+'%'}}></div>
                                                <div className="h-full bg-blue-500" style={{ width: `${Math.min(100, (stats.q.included / (stats.total || 1)) * 100)}%` }}></div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </header>

            {issuing ? <BallotDesk key={phase.revision} dialogBack={dialogBack} members={activeMembers} records={attendanceRecordByMemberId}
                phase={phase} refresh={refreshPhase} actions={actions} blocked={!!dataConnectionError}/> : <DeskRoster
                members={activeMembers} records={attendanceRecordByMemberId}
                electionModes={electionModeByMemberId} hasElection={hasElectionAgenda}
                enabled={!!displayMeetingId} canRegister={canRegisterForDisplayedMeeting}
                paperDesk={paperDesk} onCreate={selectMember} onEdit={openEdit}
                search={searchTerm} receipt={receipt} dialogOpen={dialogOpen}
                onSearch={onSearch} onFocus={onFocus}
            />}
            {paperDesk && member && <PaperDesk member={member} dialogBack={dialogBack} meetingId={displayMeetingId}
                deskLabel={state.deskLabel} meeting={currentMeeting} size={stats.total} stats={stats.opening} hasElection={hasElectionAgenda}
                records={attendanceRecordByMemberId} enabled={canRegisterForDisplayedMeeting} actions={actions}
                close={close} done={message=>{
                    close(); setReceipt(message); setSearchTerm(''); setIsStatsOpen(false);
                }}/>}
            {!paperDesk && member && <AdmissionDialog
                {...{member, displayMeetingId, actions, activeMemberIdSet, attendanceRecordByMemberId, meetingAttendanceRecords,
                    electionAgendas, writtenAgendas, voteData, dataConnectionError, canRegisterForDisplayedMeeting,
                    setReceipt, setSearchTerm}}
                dialogBack={dialogBack} closeCheckInModal={close}/>}
        </div>
    );
}
