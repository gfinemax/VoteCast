'use client';

import { useEffect, useRef, useState } from 'react';
import { Film, FolderOpen, Play, Plus, Square, X } from 'lucide-react';

export default function VideoPlayer({ videos, selected, onSelect, onAdd, live, ready, locked, start, stop }) {
    const input = useRef(null);
    const player = useRef(null);
    const [clip, setClip] = useState(null);
    const [failed, setFailed] = useState(false);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        if (clip) return () => URL.revokeObjectURL(clip.url);
    }, [clip]);

    function openFile(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        event.target.value = '';
        stop();
        setLoaded(false);
        setFailed(false);
        setClip({ name: file.name, url: URL.createObjectURL(file) });
    }

    return <section aria-label="영상 재생" data-vote-input-scope="" className="vc-audio flex-wrap">
        <h3 className="vc-row"><Film size={17}/>영상</h3>
        <input hidden ref={input} type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={openFile}/>
        <button type="button" onClick={()=>input.current.click()} title="업로드 없이 미리보기 및 송출">
            <FolderOpen size={16}/>내 PC에서 열기
        </button>
        {videos.length>0 && <select aria-label="송출할 영상 준비" className="min-w-0 max-w-full flex-1 truncate rounded border border-slate-600 bg-slate-800 p-1"
            value={selected?.kind==='video' ? selected.id : ''}
            onChange={event=>onSelect(videos.find(video=>video.id===event.target.value))}>
            <option value="" disabled>송출 영상 선택</option>
            {videos.map(video=><option key={video.id} value={video.id}>{video.title}</option>)}
        </select>}
        <button type="button" className="ml-auto text-blue-200" disabled={!onAdd} onClick={onAdd}>
            <Plus size={16}/>송출 영상 등록
        </button>
        {clip && <div className="w-full min-w-0">
            <div className="vc-row mb-2 text-xs">
                <span className="shrink-0 text-emerald-300">{live ? '송출 중' : '미리보기'}</span>
                <span className="min-w-0 flex-1 truncate" title={clip.name}>{clip.name}</span>
                {live ? <button type="button" className="shrink-0 rounded-lg bg-rose-700 px-3 py-2 text-white" onClick={stop}>
                    <Square size={14}/>송출 종료</button> :
                    <button type="button" className="vc-send shrink-0" disabled={!ready || locked || failed || !loaded}
                        onClick={()=>start(player.current,clip.name)}><Play size={15}/>영상 송출</button>}
                <button type="button" aria-label="영상 닫기" onClick={()=>{stop();setClip(null);}}><X size={16}/></button>
            </div>
            <video ref={player} key={clip.url} src={clip.url} controls playsInline preload="metadata" aria-label={clip.name}
                className="max-h-[35vh] w-full rounded-lg bg-black"
                onLoadedMetadata={event=>{
                    const valid = event.currentTarget.videoWidth > 0;
                    setLoaded(valid);
                    setFailed(!valid);
                }} onError={()=>setFailed(true)}/>
            {failed ? <p role="alert" className="mt-2 text-sm text-amber-200">재생할 수 없는 영상입니다. MP4(H.264) 또는 WebM 파일을 선택하세요.</p>
                : <p role="status" className="mt-2 text-xs text-slate-300">{live
                    ? '이 플레이어에서 소리와 재생 위치를 조절하세요. 영상이 끝나면 이전 화면으로 돌아갑니다.'
                    : ready ? '같은 브라우저의 송출창에서 현재 위치부터 재생합니다. 다른 PC에는 송출 영상 등록을 이용하세요.'
                    : '이 PC의 같은 브라우저에서 송출창을 열어 주세요. 이미 열려 있으면 송출창을 새로고침하세요.'}</p>}
        </div>}
    </section>;
}
