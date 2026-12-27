'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Film, FolderOpen, Play, Square, X } from 'lucide-react';

export default function VideoPlayer({ live, opening, ready, locked, start, stop }) {
    const input = useRef(null);
    const player = useRef(null);
    const [clip, setClip] = useState(null);
    const [failed, setFailed] = useState(false);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        if (clip) return () => URL.revokeObjectURL(clip.url);
    }, [clip]);

    useLayoutEffect(() => {
        if (live && player.current) {
            player.current.closest('.vc-desk')?.querySelector('.vc-monitor-head')?.scrollIntoView({block:'nearest'});
            player.current.focus({preventScroll:true});
        }
    }, [live]);

    function openFile(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        event.target.value = '';
        stop();
        setLoaded(false);
        setFailed(false);
        setClip({ name: file.name, url: URL.createObjectURL(file) });
    }

    return <>
    <section aria-label="영상 재생" data-vote-input-scope="" className="vc-audio flex-wrap">
        <h3 className="vc-row"><Film size={17}/>영상</h3>
        <input hidden ref={input} type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={openFile}/>
        <button type="button" onClick={()=>input.current.click()} title="업로드 없이 미리보기 및 송출">
            <FolderOpen size={16}/>내 PC에서 열기
        </button>
        <span className="ml-auto text-xs text-emerald-300">서버 업로드 없이 재생</span>
        {clip && <div className="w-full min-w-0">
            <div className="vc-row mb-2 text-xs">
                <span className="shrink-0 text-emerald-300">{live ? '송출 중' : opening ? '송출창 연결 중…' : '미리보기'}</span>
                <span className="min-w-0 flex-1 truncate" title={clip.name}>{clip.name}</span>
                {live || opening ? <button type="button" className="shrink-0 rounded-lg bg-rose-700 px-3 py-2 text-white" onClick={stop}>
                    <Square size={14}/>{opening ? '연결 취소' : '송출 종료'}</button> :
                    <button type="button" className="vc-send shrink-0" disabled={locked || failed || !loaded}
                        onClick={()=>start(player.current,clip.name)}><Play size={15}/>영상 송출</button>}
                <button type="button" aria-label="영상 닫기" onClick={()=>{stop();setClip(null);}}><X size={16}/></button>
            </div>
            {failed ? <p role="alert" className="text-sm text-amber-200">재생할 수 없는 영상입니다. MP4(H.264) 또는 WebM 파일을 선택하세요.</p>
                : <p role="status" className="text-xs text-slate-300">{live
                    ? '상단 현재 송출 화면에서 재생 위치와 음량을 조절하세요.'
                    : opening ? '송출창이 연결되면 영상이 시작됩니다.'
                    : ready ? '영상 송출을 누르면 송출창에서 현재 위치부터 재생됩니다.'
                    : '영상 송출을 누르면 이 PC에 송출창이 열립니다.'}</p>}
        </div>}
    </section>
    {clip && <div data-vote-input-scope="" className={live ? 'vc-stage' : 'w-full'}>
        <div className={live ? 'vc-screen vc-active bg-black' : 'w-full'}>
            <video ref={player} key={clip.url} src={clip.url} controls={!opening} playsInline preload="metadata" aria-label={clip.name}
                className={live ? 'h-full w-full object-contain' : 'max-h-[35vh] w-full rounded-lg bg-black'}
                onLoadedMetadata={event=>{
                    const valid = event.currentTarget.videoWidth > 0;
                    setLoaded(valid);
                    setFailed(!valid);
                }} onError={()=>{stop();setFailed(true);}}/>
        </div>
    </div>}
    </>;
}
