'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Clock3, FileText, Film, ImageIcon, ListOrdered, Monitor, Presentation, X } from 'lucide-react';
import { localMaterial, registeredMaterials } from '@/lib/recentMaterials';
import { presentationPdf } from '@/lib/presentationPdf';

const formats = [
    ['동영상', 'MP4 · WebM', Film],
    ['PowerPoint', 'PPT · PPTX', Presentation, '.ppt,.pptx'],
    ['PDF', 'PDF 문서', FileText, '.pdf'],
    ['이미지', 'JPG · PNG · WebP', ImageIcon, 'image/jpeg,image/png,image/webp']
];

function MaterialRow({ item, current, active, busy, choose }) {
    const video = item.kind==='local-video';
    const image = item.kind==='image';
    const ppt = !item.row && /\.pptx?$/i.test(item.title);
    const Icon = video ? Film : image ? ImageIcon : ppt ? Presentation : FileText;
    const type = video ? '동영상' : image ? '이미지' : ppt ? 'PowerPoint' : 'PDF';
    const pages = item.pages || (!item.row && item.kind==='slides' ? item.page+'쪽' : '');
    return <button className="vc-row w-full" data-live={active} disabled={busy || (active && video)} onClick={()=>choose(item)}>
        <Icon size={19} className={video?'text-emerald-300':ppt?'text-orange-300':'text-sky-300'}/>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <small>{active ? <b className="text-emerald-300">송출 중 · </b> : current && <b className="text-sky-300">현재 순서 · </b>}
                {[type, pages, item.row ? item.context : '내 PC'].filter(Boolean).join(' · ')}
            </small>
            {item.title}
        </span>
        {!(active && video) && <ChevronRight size={16}/>}
    </button>;
}

export default function PresentationPicker({ rows, meeting, current, videoInput, recent, liveSrc, liveId, onFile, onSelect, close }) {
    const dialog = useRef(null);
    const [progress,setProgress] = useState('');
    const [error,setError] = useState('');
    useEffect(()=>{
        const element = dialog.current;
        element.showModal();
        return ()=>element.close();
    },[]);
    const registered = registeredMaterials(rows,meeting);
    const choices = registered.filter(item=>item.row===current).concat(registered.filter(item=>item.row!==current));
    const latest = recent.map(item=>item.rowId ? registered.find(entry=>entry.row.id===item.rowId) : item).filter(Boolean);
    function choose(item) {
        if (item.row) onSelect(item.row);
        else onFile(item);
        close();
    }
    const renderItem = item=><MaterialRow key={item.row?.id || item.src} item={item}
        current={!!item.row && item.row===current} busy={!!progress} choose={choose}
        active={item.row ? item.row.id===liveId : item.src===liveSrc}/>;

    async function readFile(event, image) {
        const file = event.target.files?.[0];
        if (!file) return;
        event.target.value = '';
        setError('');
        setProgress('자료 확인 중…');
        try {
            if (image && !['image/jpeg','image/png','image/webp'].includes(file.type)) {
                throw new Error('JPG, PNG 또는 WebP 파일을 선택하세요.');
            }
            const data = image ? file : await presentationPdf(file,1,setProgress);
            if (!dialog.current?.open) return;
            onFile(localMaterial(file,data,image?'image':'slides'));
            close();
        } catch (e) {
            setError(e.message || '자료를 열 수 없습니다.');
            setProgress('');
        }
    }

    return <dialog ref={dialog} aria-modal="true" aria-label="발표 자료 선택" onCancel={close}
        className="vc-material-picker m-auto w-[min(94vw,880px)] rounded-2xl p-5 text-slate-100">
        <div className="vc-row mb-5 justify-between">
            <h2 className="text-xl font-bold">발표 자료 선택</h2>
            <button aria-label="닫기" onClick={close}><X size={20}/></button>
        </div>
        <h3 className="vc-row font-semibold"><Monitor size={17}/>내 PC에서 불러오기</h3>
        <div className="my-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            {formats.map(([name,detail,Icon,accept])=><div key={name}>
                <button className="vc-row w-full" disabled={!!progress}
                    onClick={event=>{
                        if (accept) event.currentTarget.nextElementSibling.click();
                        else { close(); videoInput.current.click(); }
                    }}>
                    <Icon size={21} className="text-sky-300"/>
                    <span>{name}<small>{detail}</small></span>
                </button>
                {accept && <input hidden type="file" accept={accept} aria-label={name+' 파일 선택'}
                    onChange={event=>readFile(event,accept.startsWith('image/'))}/>}
            </div>)}
        </div>
        <p className="text-sm leading-relaxed text-slate-300 break-keep">파일은 서버에 올리지 않고 이 브라우저의 송출창에만 표시합니다. PowerPoint는 정지 화면으로 변환됩니다.</p>
        {progress && <p role="status" className="mt-2 text-emerald-300">{progress}</p>}
        {error && <p role="alert" className="mt-2 text-amber-200">{error}</p>}
        <div className="mt-5 grid gap-5 border-t border-slate-600 pt-4 md:grid-cols-2">
            <section className="min-w-0" aria-label="진행 순서에 등록된 자료">
                <h3 className="vc-row mb-3 font-semibold"><ListOrdered size={18}/>진행 순서에 등록된 자료 <span className="text-sky-300">{choices.length}</span></h3>
                <div className="vc-material-list">
                    {choices.map(renderItem)}
                    {!choices.length && <p>등록된 발표 자료가 없습니다.</p>}
                </div>
            </section>
            <section className="min-w-0 max-md:order-first" aria-label="최근 발표 자료">
                <h3 className="vc-row mb-3 font-semibold"><Clock3 size={18}/>최근 발표 자료 <span className="text-sky-300">{latest.length}</span></h3>
                <div className="vc-material-list">
                    {latest.map(renderItem)}
                    {!latest.length && <p>이 화면에서 불러온 동영상과 선택한 자료가 최근 순으로 표시됩니다.</p>}
                </div>
            </section>
        </div>
    </dialog>;
}
