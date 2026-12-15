'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';

const types = {
    notice: ['공지 문구', ''],
    slides: ['발표 자료 (PDF)', 'application/pdf'],
    image: ['이미지', 'image/jpeg,image/png,image/webp'],
    video: ['동영상', 'video/mp4,video/webm']
};

export default function CueEditor({ rows, initial, after, onSave, onClose }) {
    const [kind, setKind] = useState(initial?.kind || 'notice');
    const [src, setSrc] = useState(initial?.src || '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const anchors = rows.filter(row => !row.custom);
    const anchor = anchors.find(row => row.id === (initial?.after || after)) || anchors[0];

    async function save(event) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const title = form.get('title').trim();
        if (!title) return setError('제목을 입력하세요.');
        setError('');
        setBusy(true);
        try {
            let url = src.trim();
            const file = form.get('file');
            if (kind !== 'notice' && file?.size) {
                if (!types[kind][1].split(',').includes(file.type)) throw new Error('선택한 자료 형식과 파일을 확인하세요.');
                const key = 'program/' + crypto.randomUUID() + '.' + file.type.split('/')[1];
                const bucket = supabase.storage.from('agenda-materials');
                const {error} = await bucket.upload(key, file, {contentType:file.type});
                if (error) throw new Error('업로드 실패 · 파일 크기와 자료 저장소 권한을 확인하세요.');
                url = bucket.getPublicUrl(key).data.publicUrl;
                setSrc(url);
            }
            if (kind !== 'notice' && !/^https:\/\/[^\s]+$/i.test(url)) throw new Error('공개 HTTPS 주소를 입력하거나 파일을 선택하세요.');
            await onSave({id:initial?.id || crypto.randomUUID(), kind, title, body:form.get('body')?.trim() || '',
                after:form.get('after'), src:kind==='notice'?'':url, page:Number(form.get('page')) || 1});
        } catch (e) {
            setError(e.message || '저장에 실패했습니다.');
            setBusy(false);
        }
    }

    return <form onSubmit={save} className="vc-cue-form">
        <label>삽입할 위치<select name="after" defaultValue={anchor.id}>
            {anchors.map(row=><option key={row.id} value={row.id}>{row.agenda ? row.agenda.title+' · ' : ''}{row.label} 다음</option>)}
        </select></label>
        <label>종류<select value={kind} onChange={e=>{setKind(e.target.value);setSrc('');}}>
            {Object.entries(types).map(([value,[name]])=><option value={value} key={value}>{name}</option>)}
        </select></label>
        <label>제목<input name="title" defaultValue={initial?.title} maxLength={36} required placeholder="예시 · 휴식 후 2부를 시작합니다"/></label>
        {kind==='notice' ? <label>안내 문구<textarea name="body" maxLength={80} rows={3} defaultValue={initial?.body} /></label> : <>
            <label>자료 파일<input key={kind} type="file" name="file" accept={types[kind][1]}/></label>
            <label>또는 공개 파일 주소<input type="url" value={src} onChange={e=>setSrc(e.target.value)} placeholder="https://…"/></label>
            {kind==='slides' && <label>시작 페이지<input type="number" name="page" min="1" step="1" defaultValue={initial?.page || 1}/></label>}
            <p className="text-xs leading-relaxed text-slate-600">공개 송출이 가능한 파일만 등록하세요. 기기에 저장한 파일을 선택하면 주소보다 우선합니다.
                {kind==='slides' && ' PowerPoint는 PDF로 내보낸 뒤 등록하세요.'}
                {kind==='video' && ' 송출창에서 브라우저의 소리 재생 허용을 확인하세요.'}</p>
        </>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-end gap-3 text-sm font-semibold">
            {initial && <button className="mr-auto text-red-700" type="button" disabled={busy} onClick={async()=>{
                if (!confirm('진행 순서에서 이 자료를 뺄까요? 현재 송출은 유지됩니다.')) return;
                setBusy(true);
                try { await onSave(null); } catch(e) {setError(e.message);setBusy(false);}
            }}>순서에서 삭제</button>}
            <button type="button" onClick={onClose} disabled={busy}>취소</button>
            <button className="rounded-lg bg-blue-600 px-4 py-2 text-white" disabled={busy}>{busy?'저장 중…':'순서에 저장'}</button>
        </div>
    </form>;
}
