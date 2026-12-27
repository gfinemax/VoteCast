'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, FileText, Film, ImageIcon, Monitor, Presentation, X } from 'lucide-react';
import { prepareProgram } from '@/lib/broadcast';
import { presentationPdf } from '@/lib/presentationPdf';

const formats = [
    ['동영상', 'MP4 · WebM', Film],
    ['PowerPoint', 'PPT · PPTX', Presentation, '.ppt,.pptx'],
    ['PDF', 'PDF 문서', FileText, '.pdf'],
    ['이미지', 'JPG · PNG · WebP', ImageIcon, 'image/jpeg,image/png,image/webp']
];

export default function PresentationPicker({ rows, meeting, current, videoInput, videoLive, lastFile, onFile, onSelect, close }) {
    const dialog = useRef(null);
    const [progress,setProgress] = useState('');
    const [error,setError] = useState('');
    useEffect(()=>{
        const element = dialog.current;
        element.showModal();
        return ()=>element.close();
    },[]);
    const registered = rows.filter(row=>row.kind==='image' ||
        (row.kind==='slides' && prepareProgram(row,meeting)?.kind==='slides'));
    const choices = registered.includes(current) ? [current,...registered.filter(row=>row!==current)] : registered;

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
            onFile({kind:image?'image':'slides', title:file.name, src:URL.createObjectURL(data), page:1});
            close();
        } catch (e) {
            setError(e.message || '자료를 열 수 없습니다.');
            setProgress('');
        }
    }

    return <dialog ref={dialog} aria-modal="true" aria-label="발표 자료 선택" onCancel={close}
        className="vc-material-picker m-auto w-[min(94vw,560px)] rounded-2xl p-5 text-slate-100">
        <div className="vc-row mb-5 justify-between">
            <h2 className="text-xl font-bold">발표 자료 선택</h2>
            <button aria-label="닫기" onClick={close}><X size={20}/></button>
        </div>
        <h3 className="vc-row font-semibold"><Monitor size={17}/>내 PC에서 불러오기</h3>
        <div className="my-3 grid grid-cols-2 gap-2">
            {formats.map(([name,detail,Icon,accept])=><div key={name}>
                <button className="vc-row w-full" disabled={!!progress || (!accept && videoLive)}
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
        {videoLive && <p className="mt-1 text-sm text-amber-200">새 동영상을 열려면 현재 영상 송출을 종료하세요.</p>}
        {progress && <p role="status" className="mt-2 text-emerald-300">{progress}</p>}
        {error && <p role="alert" className="mt-2 text-amber-200">{error}</p>}
        {lastFile && <button disabled={!!progress} className="vc-row mt-3 w-full"
            onClick={()=>{onFile(lastFile);close();}}>
            <span className="min-w-0 truncate"><small>최근 파일</small>{lastFile.title}</span><ChevronRight size={17}/>
        </button>}
        <h3 className="mb-2 mt-5 font-semibold">진행 순서에 등록된 자료</h3>
        <div className="grid max-h-[32vh] gap-1 overflow-y-auto">
            {!choices.length && <p className="text-sm text-slate-400">등록된 발표 자료가 없습니다.</p>}
            {choices.map(row=><button key={row.id} disabled={!!progress} className="vc-row w-full"
                onClick={()=>{onSelect(row);close();}}>
                <span className="min-w-0 flex-1 break-words">
                    <small>{row===current && '현재 순서 · '}{row.report?.title || row.agenda?.title || row.folderName || (row.kind==='image' ? '이미지' : '발표 자료')}</small>
                    {row.label || row.title}
                </span>
                <ChevronRight size={17}/>
            </button>)}
        </div>
    </dialog>;
}
