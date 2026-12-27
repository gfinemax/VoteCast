'use client';

import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Coffee, ExternalLink, FileText, Lock, Maximize2, Monitor, MonitorOff, Play, Plus, Users, X } from 'lucide-react';
import { useStore, getMeetingAttendanceStats, getAgendaAttendanceDisplayStats, getExcludedMemberIds } from '@/lib/store';
import { configuredRule, specialLabel, evaluateQuorum, usesOfficerRates } from '@/lib/quorum';
import { isCorrectionFor, isDecisionMaterial, liveSlides, pageAllowed, pageRangeLabel, prepareProgram, showsQuorumFooter } from '@/lib/broadcast';
import { shouldHandleGlobalShortcut } from './keyboardScope';
import ProgramScreen from '@/components/ProgramScreen';
import AudioPlayer from './AudioPlayer';
import NextScreen from './NextScreen';
import PresentationPicker from './PresentationPicker';
import ScreenDialog from './ScreenDialog';
import { connectVideoDesk, createLocalDisplay, screenKey, videoChannel } from '@/lib/localVideo';
import { rememberMaterial } from '@/lib/recentMaterials';

function quorumPreview(state, meeting, agenda) {
    const meetingId = meeting.id;
    const { attendance, members, agendas, voteData, mailElectionVotes } = state;
    const excluded = new Set(getExcludedMemberIds(voteData,meetingId,agendas));
    const activeMemberIdSet = new Set(members.filter(m=>m.is_active!==false && !excluded.has(m.id)).map(m=>m.id));
    const meetingStats = getMeetingAttendanceStats(attendance,meetingId,activeMemberIdSet);
    return { totalMembers:activeMemberIdSet.size, quorumScope: agenda?.type || 'folder',
        quorumRule: configuredRule(meeting,agenda), officerRates:usesOfficerRates(meetingId),
        specialLabel: specialLabel(agenda ? [agenda] : meeting.items),
        specialRule: meeting.quorum_rules?.twoThirds,
        ...getAgendaAttendanceDisplayStats({ agenda, meetingId, meetingStats, attendance, mailElectionVotes, activeMemberIdSet }) };
}

function PageControls({ program, max, change, disabled }) {
    const {page,startPage,endPage} = program;
    return <div className="vc-row text-sm tabular-nums">
        <button aria-label="이전 페이지" disabled={disabled || !pageAllowed(program,page-1,max)} onClick={()=>change(page-1)}><ChevronLeft size={18}/></button>
        <span>{endPage==null ? page+' / '+(max || '…') : startPage===endPage ? page+'쪽만' : page+'쪽 · '+pageRangeLabel(startPage,endPage)}</span>
        <button aria-label="다음 페이지" disabled={disabled || !pageAllowed(program,page+1,max)} onClick={()=>change(page+1)}><ChevronRight size={18}/></button>
    </div>;
}

export function ProgramMonitor({ meeting, live, feed, offline, connected, onPageCount, windowControls, children }) {
    const [expanded, setExpanded] = useState(false);
    const published = connected && !offline && !!feed;
    const status = offline ? '연결 끊김' : published ? 'LIVE' : feed ? '대기' : '연결 중';
    return <>
        <div className="vc-monitor-head vc-row">
            <Monitor size={20}/><h2 className="font-semibold">현재 송출 화면</h2>
            <span className={published?'vc-dot on':'vc-dot'} role="status">{status}</span>
            {windowControls}
        </div>
        {live.kind !== 'local-video' && <div className="vc-stage"><div className={'vc-screen '+(published?'vc-active':'')}>
            {feed ? <ProgramScreen program={live} stats={feed.displayStats} onPageCount={onPageCount}/> :
                <p className="grid h-full place-items-center bg-slate-950 text-sm">
                    {offline ? '송출 화면을 불러오지 못했습니다.' : '송출 화면을 불러오는 중입니다.'}
                </p>}
        </div></div>}
        <div className="vc-row vc-screen-foot">
            <span className="min-w-0 flex-1 truncate">{live.meeting && live.meeting!==meeting?.title ? live.meeting+' · ' : ''}{live.label || live.title}</span>
            {children}
            {feed && <button aria-label="송출 화면 확대" onClick={()=>setExpanded(true)}><Maximize2 size={16}/></button>}
        </div>
        {expanded && feed && <ScreenDialog program={live} stats={feed.displayStats} close={()=>setExpanded(false)}/>}
    </>;
}

export default function BroadcastDesk({ meeting, rows, selected, work, live, feed, offline, connected, projector, onPrepare, onPublished, preparedFile, prepareFile }) {
    const {actions,state} = useStore();
    const [pageOverride,setPage] = useState(null);
    const [media,setMedia] = useState(null);
    const [error,setError] = useState('');
    const [zoom,setZoom] = useState(false);
    const [busy,setBusy] = useState(false);
    const sending = useRef(false);
    const output = useRef(null);
    const [frame, setFrame] = useState(null);
    const [opening, setOpening] = useState(false);
    const [picking,setPicking] = useState(false);
    const videoInput = useRef(null);
    const [recent,setRecent] = useState([]);
    const queued = recent.find(item=>item.src && item.src===preparedFile);
    const file = queued?.kind==='local-video' ? null : queued;
    const fileUrls = useRef(new Set());
    const [localScreen, setLocalScreen] = useState(null);
    const key = screenKey(live);
    const local = frame?.key === key ? frame : null;
    const hasFeed = !!feed;
    const videoLive = local?.kind==='local-video';
    const lastClip = recent.find(item=>item.kind==='local-video' && item.src!==local?.src);
    function chooseFile(item) {
        setError('');
        fileUrls.current.add(item.src);
        setRecent(list=>rememberMaterial(list,item));
        prepareFile(item.src);
    }
    function forgetClip(clip) {
        if (clip.src===preparedFile) prepareFile(null);
        setRecent(list=>list.filter(item=>item.src!==clip.src));
    }
    const stopLocal = useCallback(()=>output.current?.stop(),[]);
    const consumeFile = useEffectEvent(()=>prepareFile(null));
    // Keep an evicted file alive until the audience has switched away from it.
    useEffect(()=>{
        const urls = fileUrls.current;
        return ()=>{ for (const url of urls) URL.revokeObjectURL(url); };
    },[]);
    useEffect(()=>{
        for (const url of fileUrls.current) {
            if (url===local?.src || recent.some(item=>item.src===url)) continue;
            URL.revokeObjectURL(url);
            fileUrls.current.delete(url);
        }
    },[recent,local?.src]);
    useEffect(() => {
        if (!window.BroadcastChannel || !hasFeed) return;
        const desk = connectVideoDesk(new BroadcastChannel(videoChannel), key, {
            show: createLocalDisplay(setFrame), started: ()=>consumeFile(), ready: available => setLocalScreen(available ? key : null),
            opening: setOpening, error: setError
        });
        output.current = desk;
        window.addEventListener('pagehide', desk.stop);
        return () => {
            window.removeEventListener('pagehide', desk.stop);
            output.current = null;
            desk.close();
        };
    }, [key, hasFeed]);
    const page = pageOverride && pageOverride.id===selected?.id && pageOverride.src===selected.src &&
        pageOverride.start===selected.page && pageOverride.end===selected.endPage ? pageOverride.page : null;
    const preview = file || prepareProgram(selected,meeting,page);
    const broadcast = liveSlides(live,state.projectorData?.program);
    const [liveMax,onLiveCount] = usePageCount(local || live);
    const [nextMax,onPreviewCount,pdfError,retryPdf] = usePageCount(preview);
    const previewReady = preview?.kind!=='slides' || (!pdfError && pageAllowed(preview,preview.page,nextMax));
    const previewStats = preview?.kind==='quorum' || showsQuorumFooter(preview)
        ? quorumPreview(state,meeting,selected.agenda) : null;
    const mediaReady = preview?.kind!=='image' || (media?.src===preview.src && media.ok);
    const mediaMessage = media?.src===preview?.src ? '자료를 불러올 수 없습니다' : '자료를 확인하는 중입니다';
    const resultLocked = selected?.kind==='result' && !preview;
    const supported = feed?.broadcastVersion===1;
    const locked = !supported || busy || offline || !!state.dataConnectionError;
    const label = file ? file.title : selected?.agenda ? selected.agenda.title+' · '+selected.label : selected?.folderName || selected?.label;
    const memberPage = page=>rows.find(row=>row.memberNotice && !row.custom && row.page===page);
    const slides = selected?.memberNotice ? (selected.kind==='slides' ? selected
        : rows.find(row=>row.memberIntro && isDecisionMaterial(row)) || memberPage(1))
        : selected?.section==='opening'
        ? selected.kind==='slides' ? selected : rows.find(row=>row.kind==='slides' && row.after===(selected.after || selected.id))
        : selected?.section==='reports'
        ? selected.kind==='slides' ? selected : rows.find(row=>row.kind==='slides' && row.report && row.report.id===selected.report?.id)
        : selected && isDecisionMaterial(selected) ? selected
        : selected?.ratificationIntro ? rows.find(row=>row.ratificationIntro && isDecisionMaterial(row))
        : rows.find(row=>isDecisionMaterial(row) && row.agenda && row.agenda.id===work?.id)
            || rows.find(row=>row.kind==='slides' && row.agenda && row.agenda.id===work?.id);
    const quorum = rows.find(row=>row.kind==='quorum' && row.agenda?.id===work?.id)
        || rows.find(row=>row.kind==='quorum' && row.agenda?.type===work?.type)
        || rows.find(row=>row.kind==='quorum');
    const pause = rows.find(row=>row.id.endsWith(':break'));
    const workingResult = !selected?.ratificationIntro && !selected?.memberNotice && rows.find(row=>row.kind==='result' && row.agenda?.id===work?.id);
    const correctedResult = isCorrectionFor(live,work?.id) ? prepareProgram(workingResult,meeting) : null;
    const currentAgenda = state.agendas.find(item=>item.id===live.agendaId);
    const outdated = live.kind==='result' && live.sentAt && (!currentAgenda?.vote_snapshot || currentAgenda.vote_snapshot.declaration!==live.body || currentAgenda.title!==live.title ||
        JSON.stringify(currentAgenda.vote_snapshot.votes.candidates)!==JSON.stringify(live.candidates) ||
        ['yes','no','abstain'].some(field=>currentAgenda.vote_snapshot.votes[field]!==live[field]) || currentAgenda.vote_snapshot.stats.total!==live.total);
    const select = row=>{
        setError('');
        setPage(null);
        onPrepare(row);
    };

    async function send(program, advance = true) {
        if (locked || sending.current) return;
        if (!program) return setError('안건을 확정한 후 결과를 송출하세요.');
        if (program.kind==='slides' && program.endPage!=null && !pageAllowed(program,program.page,advance?nextMax:liveMax)) {
            return setError('발표 자료의 페이지 범위를 확인하세요.');
        }
        if (program.kind==='notice' && (program.id===meeting.id+':open' || program.id===meeting.id+':'+program.agendaId+':vote')) {
            const opening = program.id===meeting.id+':open';
            const agenda = !opening && meeting.items.find(item=>item.id===program.agendaId);
            const stats = quorumPreview(state,meeting,agenda);
            const q = evaluateQuorum(stats.quorumScope,stats,stats.totalMembers,stats.quorumRule);
            if (!q.ready) return setError(opening ? '총회 개의 기준을 확인하세요.' : '해당 안건의 출석 또는 직접 참석 기준을 확인하세요.');
        }
        if (!connected) return setError('먼저 송출창을 열어 주세요.');
        setError('');
        sending.current = true;
        setBusy(true);
        try {
            await actions.publishProgram(program);
            output.current?.stop();
            if (advance && ['slides','image'].includes(program.kind)) {
                setRecent(list=>rememberMaterial(list,{rowId:program.id}));
            }
            if (advance) {
                setPage(null);
                await onPublished(program);
            }
        } catch(e) { setError(e.message); }
        finally { sending.current=false;setBusy(false); }
    }

    function moveLive(newPage) {
        if (local) {
            if (local.kind==='slides' && pageAllowed(local,newPage,liveMax)) output.current?.turnPage(newPage);
            return;
        }
        if (!broadcast || !pageAllowed(broadcast,newPage,liveMax)) return;
        const target = memberPage(newPage);
        if (target && broadcast.src===target.src && rows.some(row=>row.memberNotice && !row.custom && row.id===broadcast.id)) {
            return send(prepareProgram(target,meeting),!!selected?.memberNotice && !selected.custom);
        }
        send({...broadcast,page:newPage},false);
    }
    const shortcut = useEffectEvent(e=>{
        if (e.repeat || !shouldHandleGlobalShortcut(e) || !meeting) return;
        if (e.key==='ArrowRight' || e.key==='ArrowLeft') {
            const current = local || live;
            if (current.kind!=='slides') return;
            e.preventDefault();
            moveLive(current.page+(e.key==='ArrowRight'?1:-1));
            return;
        }
        if (e.key==='2' && preparedFile) return;
        if (e.key==='2' && (slides?.report || slides?.custom || slides?.memberNotice) && (slides!==selected || !previewReady)) {
            select(slides);
            return;
        }
        const row = { '1':workingResult, '2':slides, '3':quorum }[e.key];
        if (!row) return;
        e.preventDefault();
        send(prepareProgram(row,meeting,row===selected?page:null));
    });
    useEffect(()=>{
        const listener = e=>shortcut(e);
        window.addEventListener('keydown',listener);
        return ()=>window.removeEventListener('keydown',listener);
    },[]);

    function openScreen(additional) {
        const open = additional ? projector.openProjectorWindow : projector.showProjectorWindow;
        setError(open() ? '' : '팝업을 허용한 뒤 다시 시도하세요.');
    }

    return <main className="vc-desk">
        <ProgramMonitor {...{ meeting, feed, offline }} live={local || live} connected={connected || !!local} onPageCount={onLiveCount} windowControls={<>
            <button className="vc-dark ml-auto" onClick={()=>openScreen(false)}>
                <ExternalLink size={15}/>{projector.isProjectorOpen ? '송출창 보기' : '송출창 열기'}
            </button>
            {projector.isProjectorOpen && <button className="vc-dark" title="송출창 추가 열기" aria-label="송출창 추가 열기"
                onClick={()=>openScreen(true)}><Plus size={16}/></button>}
            {connected && <button className="vc-dark" aria-label="송출창 모두 닫기" title="송출창 모두 닫기" onClick={()=>{
                if(confirm('연결된 송출창을 모두 닫을까요?')) projector.closeProjectorWindows();
            }}><X size={16}/></button>}
        </>}>
            {correctedResult && <button className="vc-send" disabled={locked} title={correctedResult.title}
                onClick={()=>send(correctedResult)}><Play size={15}/>정정 결과 송출</button>}
            {local?.ended && <span role="status" className="text-sm font-semibold text-emerald-300">마지막 화면 유지 중</span>}
            {local?.kind==='slides' && <PageControls program={local} max={liveMax} change={moveLive}/>}
            {local ? <button onClick={stopLocal}>{videoLive?'영상 송출 종료':'자료 송출 종료'}</button> :
                live.kind==='slides' && <PageControls program={broadcast || live} max={liveMax} disabled={locked || !broadcast} change={moveLive}/>}
        </ProgramMonitor>
        {(error || offline || !supported || outdated) && <div className="vc-alert" role="alert">
            {offline ? '송출 연결 확인 필요 · 네트워크와 배포 가이드의 DB 설정을 확인하세요.' : !supported ? feed ? '송출 DB 업데이트 필요 · 배포 가이드의 방송 화면 SQL을 적용하세요.' : '송출 정보를 확인하는 중입니다.'
                : error || '송출 중인 결과와 현재 확정본이 다릅니다. 송출 화면을 확인하세요.'}
            {error && <button className="ml-2 underline" onClick={()=>setError('')}>닫기</button>}
        </div>}
        <NextScreen {...{preparedFile,locked,busy,resultLocked,opening,lastClip,chooseFile,forgetClip}} input={videoInput}
            live={videoLive ? local : null} ready={localScreen === key}
            start={(video,title)=>{
                if (!output.current) return setError('이 브라우저에서는 영상 송출을 지원하지 않습니다.');
                setError('');
                output.current.start(video,title,projector.openProjectorWindow);
            }}
            stop={stopLocal}
            canSend={!!preview && mediaReady && previewReady} send={()=>{
                if (!file) return send(preview);
                if (!output.current) return setError('이 브라우저에서는 로컬 자료 송출을 지원하지 않습니다.');
                setError('');
                output.current.present(file,projector.openProjectorWindow);
            }}
            result={!file && selected?.kind==='result'}
            navigation={<>
                <button aria-label="이전 순서" disabled={!selected || rows.indexOf(selected)<=0} onClick={()=>select(rows[rows.indexOf(selected)-1])}><ChevronLeft size={17}/></button>
                <button aria-label="다음 순서" disabled={!selected || rows.indexOf(selected)>=rows.length-1} onClick={()=>select(rows[rows.indexOf(selected)+1])}><ChevronRight size={17}/></button>
            </>}
            warning={preview?.kind==='slides' && pdfError && <div role="alert" className="vc-row mt-2 text-sm text-amber-200">
                <span className="flex-1 break-keep">{pdfError}</span>
                <button type="button" onClick={retryPdf}>다시 불러오기</button>
            </div>}>
                <button className="vc-thumb" aria-label="다음 화면 확대" disabled={!preview} onClick={()=>setZoom(true)}>
                    {preview ? <ProgramScreen program={preview} stats={previewStats} preview onPageCount={onPreviewCount}
                        onMedia={ok=>setMedia({src:preview.src,ok})}/> : <Lock size={19}/>}
                </button>
                <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-medium break-keep [overflow-wrap:anywhere]">{label || '총회와 안건을 등록하세요'}</p>
                    {file && <p className="text-xs text-emerald-300">내 PC · 서버 업로드 없음</p>}
                    {preview?.kind==='slides' ? <>
                        <PageControls program={preview} max={nextMax} change={value=>file ? chooseFile({...file,page:value}) : selected.memberNotice && !selected.custom
                            ? select(memberPage(value)) : setPage({id:selected.id,src:selected.src,start:selected.page,end:selected.endPage,page:value})}/>
                        {!pdfError && nextMax>0 && !previewReady && <p role="alert" className="text-xs text-amber-300">전체 {nextMax}쪽입니다. 발표 범위를 수정하세요.</p>}
                        {!file && selected.custom && selected.endPage==null && <p className="text-xs text-amber-300">종료 쪽 미설정 · 시작 쪽만 송출합니다.</p>}
                    </> :
                        <p className="mt-1 text-xs text-slate-300">{!mediaReady?mediaMessage:resultLocked?'확정 후 송출 가능':selected?.report?'보고 제목':preview?.kind==='result'?'확정 결과':preview?.kind==='quorum'?'실시간 출석 집계':preview?.title !== label ? preview?.title : ''}</p>}
                </div>
        </NextScreen>
        <div className="vc-quick">
            <button disabled={!quorum} title="성원 현황 준비 · 3 키로 즉시 송출" onClick={()=>select(quorum)}><Users/>성원 현황</button>
            <button disabled={opening} aria-haspopup="dialog" title="동영상, PPT, PDF, 이미지 또는 등록된 자료 선택" onClick={()=>setPicking(true)}><FileText/>발표 자료</button>
            <button disabled={!pause} onClick={()=>select(pause)}><Coffee/>휴식 안내</button>
            <button disabled={locked} onClick={()=>send({kind:'blank',label:'화면 가림'},false)}><MonitorOff/>화면 가림</button>
        </div>
        <div className="relative"><AudioPlayer/></div>
        {picking && <PresentationPicker {...{rows,meeting,videoInput,recent}} current={selected?.kind==='image'?selected:slides}
            liveSrc={local?.src} liveId={local ? null : live.id} close={()=>setPicking(false)} onFile={chooseFile} onSelect={row=>{
                setRecent(list=>rememberMaterial(list,{rowId:row.id}));
                select(row);
            }}/>}
        {zoom && preview && <ScreenDialog program={preview} stats={previewStats} preview close={()=>setZoom(false)}/>}
    </main>;
}

function usePageCount(program) {
    const [current,setCount] = useState(null);
    const key = JSON.stringify([program?.src,program?.version]);
    const report = useCallback((count,error,retry)=>setCount(old=>
        old?.key===key && old.count===count && old.error===error && old.retry===retry ? old : {key,count,error,retry}
    ),[key]);
    return current?.key===key ? [current.count,report,current.error,current.retry] : [0,report];
}
