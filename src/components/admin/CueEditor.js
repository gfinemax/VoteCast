'use client';

import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { materialCueId } from '@/lib/broadcast';
import { presentationPdf } from '@/lib/presentationPdf';
import { checkPdfEndPage } from '@/components/PDFViewer';

const types = {
    notice: ['공지 문구', ''],
    slides: ['발표 자료 (PPT · PPTX · PDF)', '.ppt,.pptx,.pdf'],
    image: ['이미지', 'image/jpeg,image/png,image/webp'],
    video: ['동영상', 'video/mp4,video/webm']
};

export default function CueEditor({ rows, initial, folder, presentations=[], after, onSave, onClose, defaultKind='notice' }) {
    const [kind, setKind] = useState(folder ? 'slides' : initial?.kind || defaultKind);
    const [selected, setSelected] = useState(presentations[0]?.src || '');
    const reused = presentations.find(item=>item.src===selected);
    const removed = !!selected && !reused;
    const [src, setSrc] = useState(initial?.src || '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [progress,setProgress] = useState('');
    const titleInput = useRef(null);
    const pageInput = useRef(null);
    useEffect(()=>{
        if (!reused?.src) return;
        // The parent dialog opens after this form mounts.
        const frame = requestAnimationFrame(()=>pageInput.current?.focus());
        return ()=>cancelAnimationFrame(frame);
    },[reused?.src]);
    const saveCurrent = useRef(null);
    useEffect(()=>{
        // Conversion may take time while another operator updates the rundown.
        saveCurrent.current = cue => {
            if (removed) throw new Error('삭제된 자료입니다. 파일을 다시 선택하세요.');
            return onSave(cue);
        };
        return ()=>{ saveCurrent.current = null; };
    },[onSave,removed]);
    const anchors = rows.filter(row => !row.custom);
    const anchor = anchors.find(row => row.id === (initial?.after || after)) || anchors[0];

    async function save(event) {
        event.preventDefault();
        if (removed) return;
        const form = new FormData(event.currentTarget);
        const title = reused ? reused.title : form.get('title').trim();
        if (!title) return setError('제목을 입력하세요.');
        const parent = folder || anchors.find(row=>row.id===form.get('after'));
        if (!parent) return setError('자료를 넣을 위치를 확인하세요.');
        const page = Number(form.get('page') ?? 1);
        if (!Number.isSafeInteger(page) || page<1) return setError('시작 페이지를 1 이상의 정수로 입력하세요.');
        const endPage = Number(form.get('endPage'));
        if (kind==='slides' && (!Number.isSafeInteger(endPage) || endPage<page)) {
            return setError('종료 페이지는 시작 페이지와 같거나 커야 합니다.');
        }
        setProgress('');
        setError('');
        setBusy(true);
        try {
            let url = reused ? reused.src : src.trim();
            const file = form.get('file');
            if (kind !== 'notice' && file?.size) {
                const slides = kind==='slides';
                if (!slides && !types[kind][1].split(',').includes(file.type)) throw new Error('선택한 자료 형식과 파일을 확인하세요.');
                const data = slides ? await presentationPdf(file,endPage,setProgress) : file;
                if (slides && data===file) {
                    setProgress('페이지 확인 중…');
                    await checkPdfEndPage(file,endPage);
                }
                if (!saveCurrent.current) return;
                setProgress('업로드 중…');
                const key = 'program/' + crypto.randomUUID() + '.' + (slides?'pdf':file.type.split('/')[1]);
                const bucket = supabase.storage.from('agenda-materials');
                const {error} = await bucket.upload(key, data, {contentType:slides?'application/pdf':file.type});
                if (!saveCurrent.current) return;
                if (error) throw new Error('업로드 실패 · 파일 크기와 자료 저장소 권한을 확인하세요.');
                url = bucket.getPublicUrl(key).data.publicUrl;
                setSrc(url);
                event.target.elements.file.value = '';
            }
            if (kind !== 'notice' && !/^https:\/\/[^\s]+$/i.test(url)) throw new Error('공개 HTTPS 주소를 입력하거나 파일을 선택하세요.');
            if (kind==='slides' && /\.pptx?([?#]|$)/i.test(url)) throw new Error('PowerPoint는 파일로 선택하고 주소는 PDF만 입력하세요.');
            if (kind==='slides' && !file?.size) {
                setProgress('페이지 확인 중…');
                await checkPdfEndPage(url,endPage);
            }
            if (!saveCurrent.current) return;
            setProgress('진행 순서에 저장 중…');
            await saveCurrent.current({id:materialCueId(parent,kind,initial?.id), kind, title, body:form.get('body')?.trim() || '',
                after:parent.id, src:kind==='notice'?'':url, page, ...(kind==='slides'?{endPage}:{})});
        } catch (e) {
            setError(e.message || '저장에 실패했습니다.');
            setBusy(false);
        }
    }

    return <form onSubmit={save} className="vc-cue-form">
        {folder ? <p className="rounded-lg bg-blue-50 p-3 text-sm font-semibold text-blue-900">{folder.agenda?.title || folder.folderName || folder.label}</p> : <>
            <label>삽입할 위치<select name="after" defaultValue={anchor.id} disabled={busy}>
                {anchors.map(row=><option key={row.id} value={row.id}>{row.agenda ? row.agenda.title+' · ' : ''}{row.folderName || row.label} 다음</option>)}
            </select></label>
            <label>종류<select value={kind} disabled={busy} onChange={e=>{setKind(e.target.value);setSrc('');}}>
                {Object.entries(types).map(([value,[name]])=><option value={value} key={value}>{name}</option>)}
            </select></label>
        </>}
        {(presentations.length>0 || removed) && <label className="min-w-0">발표 자료
            <select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setError('');}}>
                {removed && <option value={selected} disabled>목록에서 삭제된 자료</option>}
                {presentations.map(item=><option key={item.src} value={item.src}>{item.title} · {item.context}</option>)}
                <option value="">＋ 새 파일 또는 PDF 주소 등록</option>
            </select>
            {removed && <span role="alert" className="text-sm text-red-700">자료 목록이 변경되었습니다. 파일을 다시 선택하세요.</span>}
        </label>}
        {!reused && <label>제목<input ref={titleInput} name="title" defaultValue={initial?.title} maxLength={36} disabled={busy} required
            placeholder={kind==='slides' || kind==='video'?'파일 선택 시 자동 입력':'예시 · 휴식 후 2부를 시작합니다'}/></label>}
        {kind==='notice' ? <label>안내 문구<textarea name="body" maxLength={80} rows={3} defaultValue={initial?.body} /></label> : <>
            {!reused && <>
            <label>{kind==='slides'?'발표 자료 (PPT · PPTX · PDF)':'자료 파일'}<input key={kind} type="file" name="file" disabled={busy} accept={types[kind][1]} onChange={e=>{
                const file = e.target.files?.[0];
                if (file && (kind==='slides' || kind==='video') && !titleInput.current.value.trim()) titleInput.current.value=file.name.replace(/\.[^.]+$/,'').slice(0,36);
            }}/></label>
            <label>{kind==='slides'?'또는 공개 PDF 주소':'또는 공개 파일 주소'}<input type="url" disabled={busy} value={src} onChange={e=>setSrc(e.target.value)} placeholder="https://…"/></label>
            </>}
            {kind==='slides' && <div key={selected}>
                <div className="grid grid-cols-2 gap-3">
                    <label className="min-w-0">시작 페이지<input ref={pageInput} type="number" name="page" required
                        disabled={busy} min="1" step="1" placeholder="시작 쪽" defaultValue={reused?'':initial?.page || 1}
                        onKeyDown={e=>{
                            if (e.key==='Enter') {
                                e.preventDefault();
                                e.currentTarget.form.elements.endPage.select();
                            }
                        }}/></label>
                    <label className="min-w-0">종료 페이지<input type="number" name="endPage" required
                        disabled={busy} min="1" step="1" placeholder="종료 쪽" defaultValue={initial?.endPage ?? initial?.page ?? ''}/></label>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">지정한 범위만 송출합니다. 한 쪽만 보여주려면 두 칸에 같은 번호를 입력하세요.</p>
            </div>}
            {!reused &&
            <p className="text-xs leading-relaxed text-slate-600">공개 송출이 가능한 파일만 등록하세요. 기기에 저장한 파일을 선택하면 주소보다 우선합니다.
                {kind==='slides' && ' PowerPoint는 브라우저에서 정지 화면 PDF로 변환해 공개 저장소에 올립니다. 애니메이션·동영상은 재생되지 않으며 글꼴과 배치가 달라질 수 있습니다. 송출 전 미리보기를 확인하세요.'}
                {kind==='video' && ' 송출창에서 브라우저의 소리 재생 허용을 확인하세요.'}</p>}
        </>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-end gap-3 text-sm font-semibold">
            {initial && <button className="mr-auto text-red-700" type="button" disabled={busy} onClick={async()=>{
                if (!confirm('진행 순서에서 이 자료를 뺄까요? 현재 송출은 유지됩니다.')) return;
                setBusy(true);
                try { await onSave(null); } catch(e) {setError(e.message);setBusy(false);}
            }}>순서에서 삭제</button>}
            <button type="button" onClick={onClose} disabled={busy}>취소</button>
            <button className="rounded-lg bg-blue-600 px-4 py-2 text-white" disabled={busy || !!removed}>{busy?progress || '저장 중…':'순서에 저장'}</button>
        </div>
    </form>;
}
