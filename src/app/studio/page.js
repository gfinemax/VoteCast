'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Check, Clock3, PanelLeft, Power, Printer, Settings, UserCheck, Users, X } from 'lucide-react';
import { useStore, useProjectorFeed } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { isDecisionMaterial, makeRundown, meetingGroups, moveMaterial, normalizeMaterials, presentationChoices, publishedProgram, renameOpeningFolder } from '@/lib/broadcast';
import { getMeetingAdmissionStatus } from '@/lib/storeHelpers';
import { useProjector } from '@/components/admin/ProjectorContext';
import VoteControl from '@/components/admin/VoteControl';
import WrittenAdmission from '@/components/admin/WrittenAdmission';
import { initialCountingSelection, studioSelection } from '@/lib/studioSelection';
import BallotControl from './BallotControl';
import { usesPaperDesk } from '@/lib/paperIssue';

import StudioModeMenu from './StudioModeMenu';
import BroadcastDesk from '@/components/admin/BroadcastDesk';
import Rundown from '@/components/admin/Rundown';
import AuthStatus from '@/components/ui/AuthStatus';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import './studio.css';

const CommitteeDesk = dynamic(() => import('./CommitteeDesk'), {loading: () => <p role="status">선관위 자료 준비 중…</p>});
const CommitteePrint = dynamic(() => import('./CommitteePrint'));
const QuorumSettings = dynamic(() => import('@/components/admin/QuorumSettings'));
const AgendaList = dynamic(() => import('@/components/admin/AgendaList'));
const CueEditor = dynamic(() => import('@/components/admin/CueEditor'));
const ReportEditor = dynamic(() => import('@/components/admin/ReportEditor'));
const noCues = [];

function Elapsed({ start }) {
    const [now, setNow] = useState(Date.now);
    useEffect(()=>{
        const timer = setInterval(()=>setNow(Date.now()),1000);
        return ()=>clearInterval(timer);
    },[]);
    const seconds = Math.max(0, Math.floor((now-start)/1000));
    return <span className="vc-row text-sm font-medium tabular-nums">
        <Clock3 size={16}/>{[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':')}
    </span>;
}

function Modal({ title, onClose, children, busy = false }) {
    const ref = useRef(null);
    useEffect(()=>{
        const dialog=ref.current;
        dialog.showModal();
        return ()=>dialog.close();
    },[]);
    return <dialog ref={ref} aria-modal="true" aria-label={title} onCancel={event=>busy ? event.preventDefault() : onClose()} className="vc-modal">
        <div className="vc-row border-b border-slate-200 p-4">
            <h2 className="mr-auto text-lg font-semibold">{title}</h2>
            <button aria-label="닫기" disabled={busy} onClick={onClose}><X size={20}/></button>
        </div>
        {children}
    </dialog>;
}

function OpeningFolderEditor({ row, save, close }) {
    const [name,setName] = useState(row.folderName);
    const [busy,setBusy] = useState(false);
    const [error,setError] = useState('');
    async function submit(event) {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        try {
            await save(name);
            close();
        } catch (err) {
            setError(err.message || '폴더 이름을 저장하지 못했습니다.');
            setBusy(false);
        }
    }
    return <Modal title="폴더 이름 변경" onClose={close} busy={busy}>
        <form className="vc-cue-form" onSubmit={submit}>
            <label>폴더 이름
                <input autoFocus required maxLength={36} disabled={busy} value={name} onFocus={e=>e.target.select()}
                    onChange={e=>{setName(e.target.value);setError('');}}/>
            </label>
            <p className="text-sm text-slate-600">이 총회의 진행 순서에 표시됩니다. 송출 문구와 발표 자료는 그대로 유지됩니다.</p>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="vc-row justify-end text-sm">
                <button type="button" className="vc-small mr-auto" disabled={busy || name===row.label}
                    onClick={()=>{setName(row.label);setError('');}}>기본 이름 복원</button>
                <button type="button" className="vc-small" disabled={busy} onClick={close}>취소</button>
                <button className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white"
                    disabled={busy || !name.trim() || name.trim()===row.folderName}>{busy?'저장 중…':'저장'}</button>
            </div>
        </form>
    </Modal>;
}

export default function StudioPage() {
    const {state, actions} = useStore();
    const {state:feed,offline} = useProjectorFeed();
    const projector = useProjector();
    const voteControl = useRef(null);
    const modeStatus = useRef(null);
    const [panel,setPanel] = useState(null);
    const [committeeView,setCommitteeView] = useState(false);
    const [collapsed,setCollapsed] = useState(false);
    const admin = state.role === 'admin';
    const committee = !admin || committeeView;
    const [next,setRow] = useState(null);
    const [videoPrepared,prepareVideo] = useState(false);
    function setNext(id) {
        prepareVideo(false);
        setRow(id);
    }
    const [preferred,setPreferred] = useState(null);
    const [error,setError] = useState('');
    const [saving,setSaving] = useState(false);
    const { agendas, voteData, currentAgendaId, activeMeetingId } = state;
    const groups = useMemo(() => meetingGroups(agendas), [agendas]);
    const [local, setLocal] = useState(() => admin ? null : initialCountingSelection(groups, state));
    const { meeting, currentGroup, work } = studioSelection(groups, state, preferred, local);
    const dataVersion = voteData.meetingDataVersions?.[meeting?.id] || '';
    const pinned = committee || !!local;
    const cuesByMeeting = voteData.broadcastCues || {};
    const stored = admin && cuesByMeeting[meeting?.id] || noCues;
    const additions = useMemo(() => normalizeMaterials(stored), [stored]);
    const [moving,setMoving] = useState(false);
    const rows = useMemo(() => admin ? makeRundown(meeting,additions,
        process.env.NEXT_PUBLIC_MEMBER_SLIDES_AVAILABLE==='yes',voteData.openingFolderNames) : [],
        [admin,meeting,additions,voteData.openingFolderNames]);
    const live = publishedProgram(feed);
    const index = rows.findIndex(row=>row.id===live.id);
    const selected = rows.find(row=>row.id===next) || rows[index+1] || rows[0];
    const workResult = rows.find(row=>row.kind==='result' && row.agenda===work);
    const reporting = !pinned && selected?.section === 'reports';
    const reportId = meeting?.id + ':quorum';
    const showReport = admin && meeting && (selected?.id === reportId || live.id === reportId);
    const status = meeting && activeMeetingId===meeting.id ? 'open' : getMeetingAdmissionStatus(voteData,meeting?.id);
    const tallyUrl = '/admin/tally?tab=summary' + (meeting ? '&meeting='+meeting.id : '');
    const connected = !!(state.projectorConnectedCount || projector.isProjectorOpen);
    function close() {
        if (panel?.kind==='manage' && currentGroup && panel.originalId !== currentAgendaId) switchMeeting(currentGroup.id);
        setPanel(null);
    }

    async function choose(row) {
        if (!pinned && (row.section === 'reports' || (row.agenda && row.agenda.id !== work?.id))
            && voteControl.current?.canLeave() === false) return;
        setError('');
        setNext(row.id);
        if (!pinned && row.agenda && row.agenda.id !== currentAgendaId) {
            if (!await actions.setAgenda(row.agenda.id)) setError('안건 선택을 저장하지 못했습니다.');
        }
    }
    const selectWork = async id => {
        if (id === work?.id || voteControl.current?.canLeave() === false) return;
        if (pinned) {
            setLocal({ meetingId: meeting.id, agendaId: id });
        } else if (!await actions.setAgenda(id)) {
            setError('안건을 다시 선택하세요.');
        }
    };
    const step = delta => {
        if (!committee && pinned) return;
        if (!meeting) return;
        const index = meeting.items.indexOf(work);
        if (committee) {
            const item = meeting.items[index+delta];
            return item && selectWork(item.id);
        }
        const starts = new Map(rows.filter(row=>row.agenda && !row.custom && row.kind==='slides')
            .map(row=>[row.agenda,row]));
        for (let i=index+delta; meeting.items[i]; i+=delta) {
            const first = starts.get(meeting.items[i]);
            if (first) return choose(first);
        }
    };
    function canSwitch({newWindow=false,logout=false}={}) {
        if (!newWindow && (saving || modeStatus.current?.busy)) {
            window.alert('저장 중입니다. 저장이 끝난 뒤 다시 시도하세요.');
            return false;
        }
        const pending=modeStatus.current?.pending || 0;
        const warning=pending ? '미제출 개표 집계가 '+pending+'건 있습니다. 이동해도 자동 제출되지 않습니다.\n' : '';
        const question=logout ? '현재 계정에서 로그아웃할까요?' : newWindow ? '새 창에서 열까요?' : '이동할까요?';
        if ((pending || logout) && !window.confirm(warning+question)) return false;
        return newWindow || voteControl.current?.canLeave()!==false;
    }
    function toggleDesk() {
        if (!admin || !canSwitch()) return;
        prepareVideo(false);
        setCommitteeView(!committeeView);
        setLocal(committeeView ? null : {meetingId:meeting?.id,agendaId:work?.id});
        setPreferred(committeeView ? null : meeting?.id);
        setCollapsed(false);
    }
    function openProjector() {
        if (admin && canSwitch({newWindow:true}) && !projector.openProjectorWindow()) {
            setError('송출 화면을 열지 못했습니다. 팝업을 허용한 뒤 다시 시도하세요.');
        }
    }
    async function switchAccount() {
        if (!canSwitch({logout:true})) return;
        try {
            const {error}=await supabase.auth.signOut({scope:'local'});
            if (error) throw error;
            window.location.replace('/login');
        } catch {
            setError('로그아웃하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.');
        }
    }
    const changeMeeting = id => {
        if (!canSwitch()) return;
        switchMeeting(id);
    };
    const switchMeeting = id => {
        setPreferred(id);
        if (!committee) actions.setMeetingId(id);
        setLocal(!committee ? null : { meetingId: id });
        setNext(null);
        setError('');
    };
    const changeAdmission = async () => {
        const opening = status !== 'open';
        const other=groups.find(g=>g.id===activeMeetingId && g.id!==meeting.id);
        const message = '총회 접수를 시작할까요?' + (other ? ' 기존 접수가 마감됩니다. '+other.title:'');
        if (opening && !confirm(meeting.title+'\n'+message)) return;
        setSaving(true);
        try {
            const saved=await actions.setMeetingAdmissionStatus(meeting.id,opening?'open':'closed');
            if (saved===null) return;
            if (!saved) {
                setError('접수 상태를 저장하지 못했습니다. 연결을 확인하세요.');
                return;
            }
            switchMeeting(meeting.id);
            if (!opening) setPanel({kind:'finish'});
        } finally { setSaving(false); }
    };
    const saveOrder = updated => actions.updateVoteData('broadcastCues',{...cuesByMeeting,[meeting.id]:updated});
    const reorder = async (id, direction) => {
        if (moving) return;
        const updated = moveMaterial(additions,id,direction);
        if (updated===additions) return;
        setMoving(true);
        setError('');
        try { await saveOrder(updated); }
        catch { setError('자료 순서를 저장하지 못했습니다. 연결 상태를 확인하세요.'); }
        finally { setMoving(false); }
    };
    const saveCue = async cue => {
        if (moving) throw new Error('자료 순서를 저장하고 있습니다. 잠시 후 다시 시도하세요.');
        if (panel.meetingId!==meeting.id || (cue && !rows.some(row=>row.id===cue.after))) {
            throw new Error('총회 또는 진행 순서가 변경되었습니다. 다시 열어 주세요.');
        }
        const old = panel.row;
        if (old) {
            const current = additions.find(item=>item.id===old.id);
            if (!current) throw new Error('자료가 삭제되었습니다. 진행 순서를 확인하세요.');
            if (['after','kind','title','src','body','page','endPage'].some(key=>current[key]!==old[key])) {
                throw new Error('다른 PC에서 이 자료를 수정했습니다. 창을 닫고 최신 자료를 다시 열어 주세요.');
            }
        }
        const updated = additions.filter(item=>item.id!==old?.id);
        if (cue) {
            const pos = old && old.after===cue.after ? additions.findIndex(item=>item.id===old.id) : updated.length;
            updated.splice(pos,0,cue);
        }
        await saveOrder(updated);
        setNext(cue?.id || old?.after || null);
        close();
    };
    const addMaterial = row => setPanel({kind:'edit',meetingId:meeting.id,folder:row});
    const saveFolderName = async name => {
        const current = rows.find(row=>row.id===panel.row.id);
        if (current?.folderName !== panel.row.folderName) {
            throw new Error('총회 또는 폴더 이름이 변경되었습니다. 창을 닫고 다시 열어 주세요.');
        }
        const names = renameOpeningFolder(voteData.openingFolderNames, current, name);
        await actions.updateVoteData('openingFolderNames', names);
    };
    const manageReports = () => setPanel({kind:'reports',meeting});
    const saveReports = async (original, reports) => {
        const result = await actions.updateAgenda({id:original.id,report_items:reports},original.vote_revision);
        if (!result.ok) throw result.error || new Error('보고안건을 저장하지 못했습니다.');
    };

    return <div className={'vc-studio '+(collapsed?'vc-collapsed':'')}>
        <header className="vc-head">
            <button className="vc-brand" aria-label={!committee ? "진행 순서" : "개표 안건 목록"} aria-expanded={!collapsed} onClick={()=>setCollapsed(!collapsed)}>
                <span><Check size={20} strokeWidth={3}/></span>VoteCast<PanelLeft size={16} className="text-slate-400"/>
            </button>
            <StudioModeMenu meetingId={meeting?.id} {...{admin,committee,canSwitch,toggleDesk,openProjector,switchAccount}}/>
            <select aria-label="총회 선택" className="vc-meeting" value={meeting?.id || ''} onChange={e=>changeMeeting(Number(e.target.value))}>
                {groups.length ? groups.map(g=><option key={g.id} value={g.id}>{g.title}</option>):<option>총회 선택</option>}
            </select>
            <div className="vc-session">
                <span className={status==='open'?'vc-dot on':'vc-dot'}>{status==='open'?'접수 중':status==='closed'?'접수 마감':'준비 중'}</span>
                {status==='open' && voteData.meetingStartedAt?.[meeting.id] && <Elapsed start={voteData.meetingStartedAt[meeting.id]}/>}
            </div>
            <nav className="vc-row">
                {admin && <button className="vc-small vc-desk-switch" onClick={toggleDesk}>{committeeView?'총회관리':'선관위 업무'}</button>}
                {!committee && <>
                <Link className="vc-small" href="/checkin" target="_blank" title="안내데스크"><UserCheck size={16}/><span>안내데스크</span></Link>
                <Link className="vc-small" href="/admin/members" target="_blank" title="조합원 관리"><Users size={16}/><span>조합원 관리</span></Link>
                <Link className="vc-small" href="/admin/operators" target="_blank" title="운영자 권한 관리"><Settings size={16}/><span>권한 관리</span></Link>
                <button disabled={!meeting || saving} className="vc-small" onClick={changeAdmission}><Power size={15}/>{status==='open'?'접수 마감':status==='closed'?'접수 재개':'진행 시작'}</button>
                </>}
                <FullscreenToggle iconOnly/><AuthStatus beforeLogout={()=>canSwitch({logout:true})}/>
            </nav>
        </header>
        {usesPaperDesk(meeting?.id) && status!=='idle' && <BallotControl key={dataVersion} {...{meeting,saving}}/>}
        {(state.dataConnectionError || error) && <div className="vc-error" role="alert">{state.dataConnectionError || error}
            {state.dataConnectionError && state.lastDataSyncAt && <span className="ml-2">마지막 동기화 {new Date(state.lastDataSyncAt).toLocaleString('ko-KR')}</span>}
            {error && <button className="ml-3" onClick={()=>setError('')}>닫기</button>}</div>}
        {committee ? <CommitteeDesk key={meeting?.id+':'+dataVersion} {...{meeting,work,status,live,collapsed,voteControl,modeStatus,selectWork,step}}
            online={connected && !offline && !!feed}/> : <div className="vc-columns">
            {!collapsed && <Rundown key={'rundown-'+meeting?.id} {...{meeting,rows,selected,work,live,choose,tallyUrl,manageReports,addMaterial,reorder,moving}} connected={connected && !offline && !!feed}
                sync={state.materialSync} syncError={state.dataConnectionError} refreshMaterials={actions.refreshMaterials}
                renameFolder={row=>setPanel({kind:'renameFolder',row})}
                edit={row=>setPanel({kind:'edit',row,meetingId:meeting.id,
                    folder:row?.kind==='slides' && (row.report || isDecisionMaterial(row)) ? rows.find(r=>r.id===row.after) : null})}
                manage={()=>setPanel({kind:'manage',originalId:currentAgendaId})}/>}
            <BroadcastDesk key={'desk-'+meeting?.id} {...{meeting,rows,selected,live,feed,offline,connected,projector,videoPrepared,prepareVideo}} work={reporting ? null : work}
                onPrepare={choose} onPublished={async program=>{
                    const pos=rows.findIndex(row=>row.id===program.id);
                    if (pos<0) return;
                    setNext(rows[pos+1]?.id || program.id);
                    const agenda = rows[pos].agenda;
                    if (!pinned && agenda && agenda.id!==currentAgendaId && !await actions.setAgenda(agenda.id)) {
                        setError('송출했습니다. 관리할 안건은 오른쪽에서 다시 선택하세요.');
                    }
                }}/>
            <div className="vc-right">
                {meeting && <div className="p-3">
                    {admin && <button className="vc-small mb-2 w-full justify-center" onClick={()=>setPanel({kind:'rules'})}>
                        <Settings size={15}/>성원 기준 · 비밀투표 설정
                    </button>}
                    <WrittenAdmission key={meeting.id + ':' + dataVersion} meetingId={admin || status !== 'idle' ? meeting.id : undefined} compact={!showReport}
                        onAdmission={admin ? changeAdmission : undefined} saving={saving}/>
                </div>}
                {meeting && !reporting && <div className="vc-work">
                    <select aria-label={admin ? '관리할 안건' : '개표할 안건'} value={work?.id || ''}
                        onChange={e=>selectWork(Number(e.target.value))}>
                        <option value="" disabled>{admin ? '관리할 안건 선택' : '개표할 안건 선택'}</option>
                        {meeting.items.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                    {admin ? <button className={pinned?'vc-pin pinned':'vc-pin'} disabled={!work && !pinned} aria-pressed={pinned}
                        title="진행 순서를 선택해도 관리 안건 유지" onClick={()=>{
                            if (pinned && (currentAgendaId !== work?.id || selected?.section === 'reports')
                                && voteControl.current?.canLeave() === false) return;
                            setLocal(pinned ? null : { meetingId: meeting.id, agendaId: work.id });
                        }}>
                        {pinned?'고정됨':'고정'}
                    </button> : <span className="vc-pin pinned">개표 안건</span>}
                    {admin && <button type="button" className="vc-small whitespace-nowrap" aria-haspopup="dialog"
                        disabled={!work?.vote_snapshot}
                        title={work?.vote_snapshot ? work.title+' · 의장용 인쇄' : '결과 확정 후 인쇄할 수 있습니다.'}
                        onClick={()=>setPanel({kind:'decision',meeting,items:[work]})}>
                        <Printer size={16}/>의장용 인쇄
                    </button>}
                </div>}
                {reporting ? <div className="space-y-3 border-t border-slate-200 p-4">
                    <h2 className="font-bold">보고안건</h2>
                    <p className="text-sm leading-6 text-slate-600">왼쪽 보고 폴더를 열어 제목이나 발표 자료를 선택하세요. 보고안건은 투표와 개표 대상에서 제외됩니다.</p>
                    <button className="vc-small" onClick={manageReports}>보고안건 관리</button>
                </div> : work ? <VoteControl ref={voteControl} key={work.id + ':' + dataVersion} compact agendaId={work.id} live={live} onStep={step}
                    studioMeetingId={meeting.id}
                    onPrepareResult={admin && workResult ? ()=>setNext(workResult.id) : undefined}/> : <div className="p-5">
                    <h2 className="font-semibold">안건 관리</h2>
                    <p className="mt-3 text-sm leading-relaxed text-slate-600">안건을 선택하면 투표 결과와 선포 문구를 준비할 수 있습니다.</p>
                    {admin && <button className="vc-small mt-4" onClick={()=>setPanel({kind:'manage',originalId:currentAgendaId})}>총회 · 안건 관리</button>}
                </div>}
                {admin && status==='closed' && <Link target="_blank" href={tallyUrl} className="vc-tally m-4">선거 검산 및 확인서 열기 →</Link>}
            </div>
        </div>}
        {admin && <>
        {panel?.kind==='decision' && <CommitteePrint meeting={panel.meeting} request={panel} close={close}/>}
        {panel?.kind==='rules' && meeting && <Modal title="성원 기준 · 비밀투표 설정" onClose={close}>
            <QuorumSettings key={meeting.id} meeting={meeting} close={close}/>
        </Modal>}
        {panel?.kind==='manage' && <Modal title="총회 · 안건 관리" onClose={close}><AgendaList/></Modal>}
        {panel?.kind==='reports' && <Modal title="보고안건 관리" onClose={close}>
            <ReportEditor meeting={panel.meeting} groups={groups} save={saveReports} close={close}/>
        </Modal>}
        {panel?.kind==='renameFolder' && <OpeningFolderEditor row={panel.row} save={saveFolderName} close={close}/>}
        {panel?.kind==='edit' && meeting && <Modal title={(panel.folder?.folderName?'발표 자료':panel.folder?.memberIntro?'조합원 협조 요청사항 발표 자료':panel.folder?.agenda?'의결안건 발표 자료':panel.folder?'보고 발표 자료':'안내 및 자료')+(panel.row?' 편집':' 추가')} onClose={close}>
            <CueEditor initial={panel.row} folder={panel.folder}
                presentations={panel.folder && !panel.row ? presentationChoices(meeting,additions,rows) : undefined}
                rows={rows} after={selected?.after || selected?.id} onSave={saveCue} onClose={close}/>
        </Modal>}
        {panel?.kind==='finish' && <Modal title="출석 접수 마감" onClose={close}>
            <div className="space-y-4 p-5 text-sm">
                <p>{meeting?.title} 접수를 마감했습니다. {meeting?.aggregate_written?'무기명 서면결의는 개표 집계 입력에서 합계로 입력하세요.':'서면 개표는 성원 보고에서 별도로 마감할 수 있습니다.'}</p>
                <button className="vc-small" onClick={()=>{setNext(meeting.id+':quorum');close();}}>성원 보고 · 서면 개표 관리</button>
                <button className="vc-small" onClick={()=>{setNext(meeting.id+':end');close();}}>폐회 안내 준비</button>
                <Link target="_blank" className="vc-tally" href={tallyUrl}>선거 검산 및 확인서 →</Link>
            </div>
        </Modal>}
        </>}
    </div>;
}
