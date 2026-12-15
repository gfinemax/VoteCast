'use client';

import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { getAttendanceQuorumTarget, normalizeAgendaType } from '@/lib/voteCalculations';

const PDFViewer = dynamic(() => import('@/components/PDFViewer'), { ssr: false });

function Waves() {
    const id = useId();
    return <svg viewBox="0 0 960 540" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <defs>
            <radialGradient id={id+'blue'} cx="55%" cy="100%" r="97%">
                <stop stopColor="#3254b3"/><stop offset=".5" stopColor="#102d78"/><stop offset="1" stopColor="#061339"/>
            </radialGradient>
            <linearGradient id={id+'gold'}>
                <stop stopColor="#f4bd62"/><stop offset=".2" stopColor="#fff4bb"/><stop offset=".5" stopColor="#b8a376"/>
                <stop offset=".84" stopColor="#ffd680"/><stop offset="1" stopColor="#fff0bd"/>
            </linearGradient>
        </defs>
        <path fill={'url(#'+id+'blue)'} d="M0 0H960V540H0Z"/>
        <path fill="#030e36" opacity=".38" d="M0 326Q700 580 960 281V540H0Z"/>
        <path fill="#091b52" opacity=".72" d="M0 517Q340 316 960 460V540H0Z"/>
        {Array.from({ length: 24 }, (_, i) => <path key={i}
            d={`M-5 ${419+i*5} C210 ${365+i*3}, 318 ${581-i*8}, 575 ${456+i*2} S 831 ${452-i*5} 965 ${248+i*8}`}
            fill="none" stroke={'url(#'+id+'gold)'} strokeWidth={i % 6 === 0 ? 1.65 : 0.8} opacity={.95-i*.026}/>)}
    </svg>;
}

function Video({ program, audience, preview, onMedia }) {
    const ref = useRef(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const el = ref.current;
        if (preview) return;
        const sync = () => {
            const time = Math.max(0, (Date.now() - program.sentAt) / 1000);
            if (isFinite(el.duration)) el.currentTime = Math.min(el.duration, time);
            el.play().catch(() => { if (el.isConnected) setFailed(true); });
        };
        if (el.readyState) sync();
        else el.addEventListener('loadedmetadata', sync);
        return () => el.removeEventListener('loadedmetadata', sync);
    }, [program.sentAt, preview]);
    return <>
        <video ref={ref} src={program.src} muted={!audience} playsInline controls={preview || failed}
            onLoadedData={() => onMedia?.(true)} onPlaying={() => setFailed(false)}
            onError={() => { setFailed(true); onMedia?.(false); }} className="h-full w-full object-contain"/>
        {failed && <div className="absolute top-1 text-[3cqw]">영상 재생을 확인하세요</div>}
    </>;
}

function Quorum({ program, stats }) {
    if (!stats) return <p className="text-[6cqw]">성원 현황</p>;
    const type = normalizeAgendaType(program.agendaType);
    const election = type === 'election';
    const target = getAttendanceQuorumTarget(type, stats.totalMembers);
    const directTarget = Math.ceil(stats.totalMembers * 0.2);
    const ready = stats.totalMembers > 0 && stats.total >= target && (!election || stats.direct >= directTarget);
    return <div className="w-[77%] text-center leading-snug">
        <p className="text-[2.1cqw] text-amber-200">{program.meeting}</p>
        <h1 className="text-[4.1cqw] font-bold">{election ? '선거 성원 현황' : '총회 성원 현황'}</h1>
        <p className="text-[10cqw] font-black tabular-nums">{stats.total}<span className="text-[3cqw]">명</span></p>
        <p className="text-[2cqw]">본인 {stats.direct}　{election ? '대리 제외' : '대리 ' + stats.proxy}　 {stats.fixedAttendanceLabel} {stats.fixedAttendanceCount}</p>
        <div className="mt-[2cqw] flex justify-between text-[2cqw]"><span>재적 {stats.totalMembers}명</span> <span>개회 기준 {target}명</span></div>
        <div className="my-[1cqw] h-[1.2cqw] rounded-full bg-white/20"><div className="h-full rounded-full bg-emerald-300" style={{width: Math.min(100,100*stats.total/(stats.totalMembers || 1))+'%'}}/></div>
        {election && <p className="text-[2cqw]">직접 참석 {stats.direct}명 / 필요 {directTarget}명</p>}
        <p className="mt-[2cqw] text-[2.5cqw] font-bold text-emerald-200">{ready ? '성원이 충족되었습니다' : '조합원님의 입장을 기다리고 있습니다'}</p>
    </div>;
}

function Result({ program: p }) {
    const body = useRef(null);
    useEffect(() => {
        const node = body.current;
        const fit = () => {
            node.style.fontSize = '3.1cqw';
            let size = 3.1;
            while (node.scrollHeight > node.clientHeight && size > 0.9) node.style.fontSize = (size -= 0.1) + 'cqw';
        };
        const observer = new ResizeObserver(fit);
        observer.observe(node);
        return () => observer.disconnect();
    }, [p.body]);
    return <div className="flex h-full w-full flex-col items-center gap-[1.6cqw] bg-slate-50 p-[3cqw] text-center text-slate-950">
        <p className="rounded-full bg-slate-900 px-[2cqw] py-[0.4cqw] text-[1.7cqw] font-bold text-white">투표 결과 보고</p>
        <h1 className="text-[3.4cqw] leading-tight font-black">{p.title}</h1>
        <div ref={body} className="grid min-h-0 w-full flex-1 place-items-center overflow-hidden rounded-[1cqw] border border-slate-300 bg-white px-[3cqw] text-[3.1cqw] leading-snug whitespace-pre-wrap break-words">
            <p>{p.body}</p>
        </div>
        <div className="grid w-full grid-cols-4 gap-[1cqw]">
            {['찬성','반대','기권 / 무효','총 참석'].map((label,i) => <div key={label} className={'rounded-[1cqw] py-[.7cqw] font-bold '+ ['text-blue-800 bg-blue-50','text-rose-700 bg-rose-50','bg-slate-200','bg-slate-100'][i]}>
                <div className="text-[1.7cqw]">{label}</div><div className="text-[4.7cqw] leading-tight">{[p.yes,p.no,p.abstain,p.total][i]}</div>
            </div>)}
        </div>
    </div>;
}

export default function ProgramScreen({ program, stats, audience = false, preview = false, onPageCount, onMedia }) {
    const p = program;
    const page = p?.page;
    const nearby = useMemo(()=>[page-1,page+1],[page]);
    return <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-black text-white" style={{containerType:'size'}}>
        {p?.kind === 'slides' && <PDFViewer url={p.src} cacheVersion={p.version} pageNumber={p.page} preloadPages={nearby} onPageCount={onPageCount}/>}
        {p?.kind === 'video' && <Video key={p.src + (p.sentAt || 0)} program={p} audience={audience} preview={preview} onMedia={onMedia}/>}
        {p?.kind === 'image' && <Image key={p.src} src={p.src} alt={p.title} fill unoptimized loading="eager"
            onLoad={()=>onMedia?.(true)} onError={()=>onMedia?.(false)} className="object-contain"/>}
        {p?.kind === 'quorum' && <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(ellipse_at_bottom,#124566,#081333)]"><Quorum program={p} stats={stats}/></div>}
        {p?.kind === 'result' && <Result program={p}/>}
        {p?.kind === 'notice' && <>
            <Waves/>
            <div className="relative mb-[5cqw] w-[91%] text-center break-keep [overflow-wrap:anywhere]">
                <p className="text-[2.7cqw] font-semibold tracking-[.16em] text-amber-200">{p.meeting}</p>
                <div className="mx-auto my-[2.6cqw] h-[.18cqw] w-[6cqw] bg-amber-200"/>
                <h1 className="font-black tracking-tight" style={{fontSize:p.title?.length>25?'4cqw':p.title?.length>16?'5cqw':'6.6cqw',lineHeight:1.22}}>{p.title}</h1>
                <p className="mt-[2.5cqw] text-[2.65cqw] leading-snug whitespace-pre-line text-blue-50">{p.body}</p>
            </div>
        </>}
    </div>;
}
