'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Film, FolderOpen, Lock, Play, Radio, Square, X } from 'lucide-react';
import { localMaterial } from '@/lib/recentMaterials';

function SendAction({ opening, stop, disabled, onClick, resultLocked, busy, result }) {
    return opening ? <button className="vc-send" onClick={stop}><Square size={15}/>연결 취소</button> :
        <button className="vc-send" disabled={disabled} onClick={onClick}>
            {resultLocked ? <Lock size={15}/> : <Play size={15}/>}
            {busy ? '저장 중…' : result ? '결과 송출' : '화면 송출'}
        </button>;
}

function VideoSlot({ clip, live, queued, quiet, opening, ready, start, stop, header, locked }) {
    const player = useRef(null);
    const [status,setStatus] = useState('loading');
    useLayoutEffect(()=>{
        const video = player.current;
        if (live) {
            video.closest('.vc-desk')?.querySelector('.vc-monitor-head')?.scrollIntoView({block:'nearest'});
            video.focus({preventScroll:true});
        } else if (!queued) video.pause();
    },[live,queued]);

    return <section className={live ? 'vc-stage' : queued ? 'vc-next' : undefined} hidden={!live && !queued}>
        {queued && header}
        <div className={live ? 'vc-screen vc-active bg-black' : 'vc-preview vc-video-preview'}>
            <video ref={player} src={clip.src} controls={live || !opening} playsInline muted={quiet}
                data-vote-input-scope="" preload={live || queued ? 'auto' : 'metadata'} aria-label={clip.title || clip.label}
                className="h-full w-full object-contain"
                onLoadedMetadata={e=>setStatus(e.currentTarget.videoWidth ? 'ready' : 'failed')}
                onError={()=>{if (live || (opening && queued)) stop();setStatus('failed');}}/>
            {queued && <>
                <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold" title={clip.title}>{clip.title}</p>
                    {status==='failed' ? <p role="alert" className="text-xs text-amber-200">재생할 수 없습니다. MP4(H.264) 또는 WebM을 선택하세요.</p>
                        : <p role="status" className="mt-1 text-xs text-slate-300">
                            {opening ? '송출창 연결 중…' : status==='loading' ? '영상 확인 중…' :
                                quiet ? '무음 미리보기 · 화면 송출 시 현재 위치부터 소리와 함께 재생' :
                                ready ? '현재 위치부터 송출 · 서버 업로드 없음' : '화면 송출 시 송출창 자동 열기 · 서버 업로드 없음'}
                        </p>}
                </div>
                <SendAction {...{opening,stop}} disabled={locked || status!=='ready'} onClick={()=>start(player.current,clip.title)}/>
            </>}
        </div>
    </section>;
}

export default function NextScreen({ children, navigation, warning, result, resultLocked, canSend, send,
    locked, busy, preparedFile, lastClip, chooseFile, forgetClip, input, live, opening, ready, start, stop }) {
    const queued = !!lastClip && preparedFile===lastClip.src;
    useLayoutEffect(()=>{
        if (!preparedFile && opening) stop();
    },[opening,stop,preparedFile]);

    function openFile(event) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file && !opening) chooseFile(localMaterial(file,file,'local-video'));
    }

    const header = <div className="vc-row vc-next-head">
        <Radio size={17}/><h3>다음 송출 준비</h3>
        <div className="vc-row ml-auto">
            {lastClip && !queued && <button className="vc-row" disabled={opening} onClick={()=>chooseFile(lastClip)} title={lastClip.title}>
                <Film size={15}/>영상 준비
            </button>}
            <button className="vc-row vc-open-video" disabled={opening} onClick={()=>input.current.click()}
                title="내 PC에서 영상 열기 · 서버 업로드 없음">
                <FolderOpen size={17}/>동영상 불러오기
            </button>
            {lastClip && !opening && <button aria-label="영상 닫기" title={lastClip.title+' 닫기'} onClick={()=>forgetClip(lastClip)}><X size={16}/></button>}
            {navigation}
        </div>
    </div>;

    return <>
        <input hidden ref={input} type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={openFile}/>
        {/* Key by file so taking a preview live preserves its decoder and playhead. */}
        {[live,lastClip].filter(Boolean).map(clip=><VideoSlot key={clip.src} clip={clip}
            live={clip===live} queued={queued && clip===lastClip} quiet={!!live && clip!==live}
            {...{opening,ready,start,stop,header,locked}}/>)}
        {!queued && <section className="vc-next">
            {header}
            <div className="vc-preview">{children}<SendAction {...{opening,stop,resultLocked,busy,result}} disabled={locked || !canSend} onClick={send}/></div>
            {warning}
        </section>}
    </>;
}
