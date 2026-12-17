'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, ClipboardList, Maximize2, Monitor, PanelLeft } from 'lucide-react';
import { useProjectorFeed, useStore } from '@/lib/store';
import { meetingGroups, publishedProgram } from '@/lib/broadcast';
import { getMeetingAdmissionStatus, isWrittenCountingOpen } from '@/lib/storeHelpers';
import ProgramScreen from '@/components/ProgramScreen';
import ScreenDialog from '@/components/admin/ScreenDialog';
import VoteControl from '@/components/admin/VoteControl';
import WrittenAdmission from '@/components/admin/WrittenAdmission';
import AuthStatus from '@/components/ui/AuthStatus';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import '../admin/studio.css';
import './commission.css';

function AgendaOverview({ agendas, currentAgendaId, onStep }) {
    return <aside className="vc-rundown commission-rundown" id="commission-agendas" aria-labelledby="commission-agendas-title">
        <div className="vc-row commission-rundown-head">
            <h2 id="commission-agendas-title" className="text-base font-semibold text-slate-800">안건 진행</h2>
            <span className="ml-auto text-xs text-slate-600">{agendas.length}건</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
            {agendas.length ? <ol className="px-2 py-1">
                {agendas.map(agenda => {
                    const current = agenda.id === currentAgendaId;
                    return <li key={agenda.id} aria-current={current ? 'step' : undefined}
                        className={'vc-group commission-agenda' + (current ? ' vc-selected' : '')}>
                        <ClipboardList size={15} aria-hidden="true"/>
                        <span className="min-w-0 flex-1">{agenda.title}</span>
                        {agenda.vote_snapshot && <Check size={15} className="text-emerald-700" role="img" aria-label="결과 확정"/>}
                        {current && <span className="commission-current">현재</span>}
                    </li>;
                })}
            </ol> : <p className="p-3 text-sm text-slate-600">표시할 안건이 없습니다.</p>}
        </div>
        {onStep && <div className="vc-row commission-agenda-nav">
            <button className="vc-small" onClick={() => onStep(-1)}><ChevronLeft size={15}/>이전 안건</button>
            <button className="vc-small" onClick={() => onStep(1)}>다음 안건<ChevronRight size={15}/></button>
        </div>}
    </aside>;
}

function CommissionMonitor({ meetingTitle, connected }) {
    const { state: feed, offline } = useProjectorFeed();
    const [zoom, setZoom] = useState(false);
    const program = publishedProgram(feed);
    const live = connected && !!feed && !offline;
    const status = offline ? '연결 끊김' : live ? 'LIVE' : feed ? '대기' : '연결 중';

    return <section className="vc-desk commission-desk" aria-labelledby="commission-monitor-title">
        <div className="vc-monitor-head vc-row">
            <Monitor size={20} aria-hidden="true"/>
            <h2 id="commission-monitor-title" className="font-semibold">현재 송출 화면</h2>
            <span className={live ? 'vc-dot on' : 'vc-dot'} role="status">{status}</span>
        </div>
        <div className="vc-stage"><div className={'vc-screen' + (live ? ' vc-active' : '')}>
            {feed ? <ProgramScreen program={program} stats={feed.displayStats}/> :
                <p className="grid h-full place-items-center bg-slate-950 p-3 text-center text-sm text-slate-300">
                    {offline ? '송출 화면을 불러오지 못했습니다.' : '송출 화면을 불러오는 중입니다.'}
                </p>}
        </div></div>
        <div className="vc-row vc-screen-foot">
            <span className="min-w-0 flex-1 truncate">
                {feed && <>{program.meeting && program.meeting !== meetingTitle ? program.meeting + ' · ' : ''}{program.label || program.title}</>}
            </span>
            {feed && <button aria-label="송출 화면 확대" onClick={() => setZoom(true)}><Maximize2 size={16}/></button>}
        </div>
        {zoom && <ScreenDialog program={program} stats={feed?.displayStats} close={() => setZoom(false)}/>}
    </section>;
}

export default function CommissionPage() {
    const { state, actions } = useStore();
    const { agendas, currentAgendaId, activeMeetingId, voteData } = state;
    const [preferredMeetingId, setPreferredMeetingId] = useState(null);
    const [showAgendas, setShowAgendas] = useState(true);
    const groups = useMemo(() => meetingGroups(agendas), [agendas]);
    const currentAgenda = agendas.find(agenda => agenda.id === currentAgendaId && agenda.type !== 'folder');
    const currentMeeting = groups.find(group => group.id === currentAgendaId || group.items.some(agenda => agenda.id === currentAgendaId));
    const activeMeeting = groups.find(group => group.id === activeMeetingId);
    const agendaMeeting = currentMeeting || (currentAgenda ? null : activeMeeting);
    const visibleAgendas = agendaMeeting?.items || (currentAgenda ? [currentAgenda] : []);
    const writtenMeetings = groups.filter(group => getMeetingAdmissionStatus(voteData, group.id) !== 'idle');
    const writtenMeeting = writtenMeetings.find(group => group.id === preferredMeetingId)
        || writtenMeetings.find(group => group.id === activeMeetingId)
        || writtenMeetings.findLast(group => isWrittenCountingOpen(voteData, group.id, activeMeetingId))
        || writtenMeetings.at(-1);
    const onStep = state.role === 'admin' ? actions.moveAgendaSelection : undefined;

    return <div className={'vc-studio commission-studio' + (showAgendas ? '' : ' vc-collapsed')}>
        <header className="vc-head commission-head">
            <button className="vc-icon" aria-label="안건 목록" aria-expanded={showAgendas}
                aria-controls={showAgendas ? 'commission-agendas' : undefined} onClick={() => setShowAgendas(visible => !visible)}>
                <PanelLeft size={18}/>
            </button>
            <h1 className="commission-title text-lg font-bold text-slate-900">선거관리위원회</h1>
            {agendaMeeting && <span className="commission-meeting" title={agendaMeeting.title}>{agendaMeeting.title}</span>}
            <div className="vc-row ml-auto">
                <FullscreenToggle iconOnly/>
                <AuthStatus/>
            </div>
        </header>
        {state.dataConnectionError && !currentAgenda && <p className="vc-error" role="alert">{state.dataConnectionError}</p>}
        <div className="vc-columns commission-columns">
            {showAgendas && <AgendaOverview agendas={visibleAgendas} currentAgendaId={currentAgendaId} onStep={onStep}/>}
            <CommissionMonitor meetingTitle={agendaMeeting?.title} connected={state.projectorConnectedCount > 0}/>
            <main className="vc-right commission-workspace" aria-label="개표 및 안건 관리">
                <div className="commission-written">
                    {writtenMeetings.length > 1 && <label className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
                        서면 개표 총회
                        <select className="vc-small min-w-0 flex-1" value={writtenMeeting.id}
                            onChange={event => setPreferredMeetingId(Number(event.target.value))}>
                            {writtenMeetings.map(meeting => <option key={meeting.id} value={meeting.id}>{meeting.title}</option>)}
                        </select>
                    </label>}
                    <WrittenAdmission key={writtenMeeting?.id} meetingId={writtenMeeting?.id} compact/>
                </div>
                <div className="vc-work commission-selection">
                    <ClipboardList size={15} aria-hidden="true"/>
                    <span className="min-w-0 truncate" title={currentAgenda?.title}>{currentAgenda?.title || '선택된 안건 없음'}</span>
                </div>
                {currentAgenda ? <VoteControl compact commission onStep={onStep}/> :
                    <div className="vc-inspector">
                        <h2 className="text-base font-semibold">안건 관리</h2>
                        <p className="text-sm text-slate-600">총회관리자가 안건을 선택하면 투표 결과를 입력할 수 있습니다.</p>
                    </div>}
            </main>
        </div>
    </div>;
}
