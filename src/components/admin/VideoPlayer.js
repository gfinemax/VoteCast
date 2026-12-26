'use client';

import { useEffect, useRef, useState } from 'react';
import { Film, FolderOpen, Plus, X } from 'lucide-react';

export default function VideoPlayer({ videos, selected, onSelect, onAdd }) {
    const input = useRef(null);
    const [clip, setClip] = useState(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        if (clip) return () => URL.revokeObjectURL(clip.url);
    }, [clip]);

    function openFile(event) {
        const file = event.target.files?.[0];
        if (!file) return;
        event.target.value = '';
        setFailed(false);
        setClip({ name: file.name, url: URL.createObjectURL(file) });
    }

    return <section aria-label="영상 재생" data-vote-input-scope="" className="vc-audio flex-wrap">
        <h3 className="vc-row"><Film size={17}/>영상</h3>
        <input hidden ref={input} type="file" accept="video/mp4,video/webm,.mp4,.webm" onChange={openFile}/>
        <button type="button" onClick={()=>input.current.click()} title="이 PC에서만 재생">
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
                <span className="shrink-0 text-emerald-300">이 PC에서만 재생</span>
                <span className="truncate" title={clip.name}>{clip.name}</span>
                <button className="ml-auto" aria-label="영상 닫기" onClick={()=>setClip(null)}><X size={16}/></button>
            </div>
            <video key={clip.url} src={clip.url} controls playsInline preload="metadata" aria-label={clip.name}
                className="max-h-[35vh] w-full rounded-lg bg-black" onError={()=>setFailed(true)}/>
            {failed && <p role="alert" className="mt-2 text-sm text-amber-200">재생할 수 없는 영상입니다. MP4(H.264) 또는 WebM 파일을 선택하세요.</p>}
        </div>}
    </section>;
}
