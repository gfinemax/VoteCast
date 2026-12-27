'use client';

import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { pageAllowed, showsQuorumFooter } from '@/lib/broadcast';
import { playbackTime } from '@/lib/localVideo';
import Quorum, { QuorumFooter } from './QuorumScreen';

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

function LocalVideo({ frame, onMedia }) {
    const ref = useRef(null);
    useEffect(() => {
        const video = ref.current;
        function sync() {
            if (Number.isNaN(video.duration)) return;
            const target = playbackTime(frame, video.duration);
            video.playbackRate = frame.rate;
            if (Math.abs(video.currentTime - target) > (frame.paused ? 0.02 : 0.2)) video.currentTime = target;
            if (frame.paused || target >= video.duration) video.pause();
            else if (video.paused) video.play().catch(error => {
                if (error.name !== 'AbortError' && video.isConnected) onMedia?.(false);
            });
        }
        if (video.readyState) sync();
        else video.addEventListener('loadedmetadata', sync);
        return () => video.removeEventListener('loadedmetadata', sync);
    }, [frame, onMedia]);
    return <video ref={ref} muted playsInline src={frame.src} className="h-full w-full object-contain"
        onError={() => onMedia?.(false)} />;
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

// Keep the quoted agenda and decision clause together when they fit on one line.
// Leave the published text, including explicit line breaks, unchanged.
function ResultDeclaration({text}) {
    const parts = text.split(/(^"[^\r\n]+?"은(?= (?:서면결의서|우편투표)를 포함한)|출석 인원의 [^\r\n.]+)/g);
    return <p className="w-full min-w-0 text-balance break-keep [overflow-wrap:anywhere]">
        {parts.map((part,i) => i % 2 ? <span key={i} className="inline-block max-w-full">{part}</span> : part)}
    </p>;
}

function ApprovalResult({program:p}) {
    const auditors=Number(p.candidates[0].elected);
    const delegates=p.candidates.slice(1).filter(c=>c.elected).length;
    return <div className="flex h-full w-full flex-col items-center justify-evenly bg-slate-50 px-[4cqw] text-center font-bold text-slate-950">
        <p className="rounded-full bg-slate-900 px-[2cqw] py-[.4cqw] text-[1.7cqw] text-white">투표 결과 보고</p>
        <h1 className="break-keep text-[3.5cqw] leading-tight font-black">{p.title}</h1>
        <p className="text-[2.2cqw] text-slate-700">출석 {p.total}명　·　후보별 당선 기준 {Math.floor(p.total/2)+1}표 이상</p>
        <table className="w-full overflow-hidden rounded-[1.2cqw] bg-white text-[2.6cqw] tabular-nums">
            <thead className="bg-slate-200 text-[1.9cqw]"><tr>{['구분','성명','찬성','반대','기권·무효','결과'].map(t=><th key={t} className="py-[1cqw]">{t}</th>)}</tr></thead>
            <tbody>{p.candidates.map(c=><tr key={c.name} className="border-b border-slate-200">
                <td className="py-[1.25cqw] text-[2cqw]">{c.role}</td><th scope="row">{c.name}</th>
                <td className="text-blue-800">{c.yes}</td><td className="text-rose-700">{c.no}</td><td>{c.abstain}</td>
                <td className={c.elected?'text-emerald-700':'text-slate-600'}>{c.elected?'당선':'미선출'}</td>
            </tr>)}</tbody>
        </table>
        <p className="text-[2.4cqw] text-blue-900">감사 {auditors}명 · 대의원 {delegates}명 선출</p>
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
        <h1 className="max-w-full text-balance break-keep [overflow-wrap:anywhere] text-[3.4cqw] leading-tight font-black">{p.title}</h1>
        <div ref={body} className="grid min-h-0 w-full flex-1 place-items-center overflow-hidden rounded-[1cqw] border border-slate-300 bg-white px-[3cqw] text-[3.1cqw] leading-snug whitespace-pre-wrap">
            <ResultDeclaration text={p.body ?? ''}/>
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
    const startPage = p?.startPage;
    const endPage = p?.endPage;
    const nearby = useMemo(()=>[page-1,page+1].filter(n=>pageAllowed({startPage,endPage},n)),[page,startPage,endPage]);
    const footer = showsQuorumFooter(p);
    const report = p?.kind === 'notice' && p.id?.includes(':report:');
    return <div className="flex h-full w-full flex-col overflow-hidden bg-black text-white" style={{containerType:'size'}}>
        <div className="relative flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
            {p?.kind === 'slides' && pageAllowed(p,page) && <PDFViewer key={p.src} url={p.src} cacheVersion={p.version}
                pageNumber={p.page} preloadPages={nearby} onPageCount={onPageCount} audience={audience} compact={preview && !!onPageCount}/>}
            {p?.kind === 'video' && <Video key={p.src + (p.sentAt || 0)} program={p} audience={audience} preview={preview} onMedia={onMedia}/>}
            {p?.kind === 'local-video' && <LocalVideo key={p.src} frame={p} onMedia={onMedia}/>}
            {p?.kind === 'image' && <Image key={p.src} src={p.src} alt={p.title} fill unoptimized loading="eager"
                onLoad={()=>onMedia?.(true)} onError={()=>onMedia?.(false)} className="object-contain"/>}
            {p?.kind === 'quorum' && <div className="flex h-full w-full items-center justify-center bg-[radial-gradient(ellipse_at_bottom,#124566,#081333)]"><Quorum program={p} stats={stats}/></div>}
            {p?.kind === 'result' && (p.candidates?.length===3 ? <ApprovalResult program={p}/> : <Result program={p}/>)}
            {p?.kind === 'notice' && <>
                <Waves/>
                <div className={'relative w-[91%] text-center break-keep [overflow-wrap:anywhere] ' + (footer ? 'mb-[2cqw]' : 'mb-[5cqw]')}>
                    <p className="text-[2.7cqw] font-semibold tracking-[.16em] text-amber-200">{p.meeting}</p>
                    <div className="mx-auto my-[2.6cqw] h-[.18cqw] w-[6cqw] bg-amber-200"/>
                    {report && <p className="mb-[1.5cqw] text-[3cqw] font-semibold text-blue-100">{p.body}</p>}
                    <h1 className="text-balance font-black tracking-tight" style={{fontSize:p.title?.length>25?'4cqw':p.title?.length>16?'5cqw':'6.6cqw',lineHeight:1.22}}>{p.title}</h1>
                    {!report && <p className="mt-[2.5cqw] text-[2.65cqw] leading-snug whitespace-pre-line text-blue-50">{p.body}</p>}
                </div>
            </>}
        </div>
        {footer && <QuorumFooter stats={stats}/>}
    </div>;
}
