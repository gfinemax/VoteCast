'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Film, FolderOpen, Lock, Play, Radio, Square, X } from 'lucide-react';

export default function NextScreen({ children, navigation, warning, result, resultLocked, canSend, send,
    locked, busy, preparedFile, prepareFile, input, live, opening, ready, start, stop }) {
    const player = useRef(null);
    const [clip, setClip] = useState(null);
    const [status, setStatus] = useState('loading');
    const queued = !!clip && preparedFile==='video' && !live;

    useEffect(() => {
        if (clip) return () => URL.revokeObjectURL(clip.url);
    }, [clip]);

    useLayoutEffect(() => {
        if (live && player.current) {
            player.current.closest('.vc-desk')?.querySelector('.vc-monitor-head')?.scrollIntoView({block:'nearest'});
            player.current.focus({preventScroll:true});
        }
    }, [live]);

    // A different selection must cancel a pending popup and silence any private preview.
    useLayoutEffect(() => {
        if (!preparedFile && opening) stop();
        if (!live && !queued) player.current?.pause();
    }, [live, queued, opening, stop, preparedFile]);

    function openFile(event) {
        const file = event.target.files?.[0];
        if (!file || live || opening) return;
        event.target.value = '';
        setStatus('loading');
        setClip({ name: file.name, url: URL.createObjectURL(file) });
        prepareFile('video');
    }

    const header = <div className="vc-row vc-next-head">
        <Radio size={17}/><h3>다음 송출 준비</h3>
        <div className="vc-row ml-auto">
            {clip && !queued && !live && <button className="vc-row" disabled={opening} onClick={()=>prepareFile('video')} title={clip.name}>
                <Film size={15}/>영상 준비
            </button>}
            <button className="vc-row vc-open-video" disabled={live || opening} onClick={()=>input.current.click()}
                title={live ? '영상 송출 종료 후 다른 동영상을 불러올 수 있습니다.' : '내 PC에서 영상 열기 · 서버 업로드 없음'}>
                <FolderOpen size={17}/>동영상 불러오기
            </button>
            {clip && !live && !opening && <button aria-label="영상 닫기" onClick={()=>{if (queued) prepareFile(null);setClip(null);}}><X size={16}/></button>}
            {navigation}
        </div>
    </div>;
    const action = opening ? <button className="vc-send" onClick={stop}><Square size={15}/>연결 취소</button> :
        <button className="vc-send" disabled={locked || (queued ? status!=='ready' : !canSend)}
            onClick={()=>queued ? start(player.current,clip.name) : send()}>
            {!queued && resultLocked ? <Lock size={15}/> : <Play size={15}/>}
            {busy ? '저장 중…' : !queued && result ? '결과 송출' : '화면 송출'}
        </button>;

    return <>
        <input hidden ref={input} type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={openFile}/>
        {/* Keep the same media element mounted from preview through live playback. */}
        {clip && <section className={live ? 'vc-stage' : queued ? 'vc-next' : undefined} hidden={!live && !queued}>
            {queued && header}
            <div className={live ? 'vc-screen vc-active bg-black' : 'vc-preview vc-video-preview'}>
                <video ref={player} key={clip.url} src={clip.url} controls={!opening} playsInline
                    data-vote-input-scope="" preload="metadata" aria-label={clip.name}
                    className="h-full w-full object-contain"
                    onLoadedMetadata={e=>setStatus(e.currentTarget.videoWidth ? 'ready' : 'failed')}
                    onError={()=>{if (live || (opening && queued)) stop();setStatus('failed');}}/>
                {queued && <>
                    <div className="min-w-0 flex-1">
                        <p className="truncate font-semibold" title={clip.name}>{clip.name}</p>
                        {status==='failed' ? <p role="alert" className="text-xs text-amber-200">재생할 수 없습니다. MP4(H.264) 또는 WebM을 선택하세요.</p>
                            : <p role="status" className="mt-1 text-xs text-slate-300">
                                {opening ? '송출창 연결 중…' : status==='loading' ? '영상 확인 중…' :
                                    ready ? '현재 위치부터 송출 · 서버 업로드 없음' : '화면 송출 시 송출창 자동 열기 · 서버 업로드 없음'}
                            </p>}
                    </div>
                    {action}
                </>}
            </div>
        </section>}
        {!queued && <section className="vc-next">
            {header}
            <div className="vc-preview">{children}{action}</div>
            {warning}
        </section>}
    </>;
}
