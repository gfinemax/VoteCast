'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { copyReports, reportNumber } from '@/lib/broadcast';

export default function ReportEditor({ meeting, groups, save, close }) {
    const [items, setItems] = useState(meeting.report_items || []);
    const [source, setSource] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const sources = groups.filter(g=>g.id!==meeting.id && g.report_items?.length);
    const change = (index, patch) => setItems(items.map((item,i)=>i===index ? {...item,...patch} : item));
    function move(index, delta) {
        const next = [...items];
        next.splice(index + delta, 0, ...next.splice(index, 1));
        setItems(next);
    }
    function copy() {
        const other = sources.find(g=>String(g.id)===source);
        if (!other || !confirm(other.title+'의 보고 제목 '+other.report_items.length+'건을 목록 끝에 추가할까요?')) return;
        setItems([...items, ...copyReports(other.report_items)]);
        setSource('');
    }
    async function submit(e) {
        e.preventDefault();
        const reports = items.map(item=>({...item,title:item.title.trim(),page:Number(item.page)||null}));
        if (reports.some(item=>!item.title)) return setError('비어 있는 보고 제목을 입력하세요.');
        setBusy(true);
        try {
            await save(meeting, reports);
            close();
        } catch (err) {
            setError(err.message || '보고안건을 저장하지 못했습니다.');
            setBusy(false);
        }
    }
    return <form className="text-sm" onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-3 p-4">
            <p className="font-semibold">{meeting.title}</p>
            <p className="text-xs leading-5 text-slate-600">보고 순서에 따라 번호가 붙습니다. 시작 쪽을 비우면 제목만 송출합니다.
                {!meeting.presentation_source && ' 통합 PDF는 총회 · 안건 관리에서 총회를 편집해 등록하세요.'}</p>
            {sources.length>0 && <div className="vc-row">
                <select className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2" value={source}
                    aria-label="복사할 총회" onChange={e=>setSource(e.target.value)}>
                    <option value="">다른 총회의 보고 제목 가져오기</option>
                    {sources.map(g=><option key={g.id} value={g.id}>{g.title}</option>)}
                </select>
                <button type="button" className="vc-small" disabled={!source} onClick={copy}>복사</button>
            </div>}
            {items.map((item,i)=>{
                const number = reportNumber(i);
                return <div key={item.id} className="rounded-xl border border-slate-200 p-3">
                    <div className="vc-row mb-2">
                        <span className="mr-auto font-bold text-blue-800">{number}</span>
                        <button type="button" className="vc-icon" aria-label={number+' 위로'} disabled={!i} onClick={()=>move(i,-1)}><ArrowUp size={15}/></button>
                        <button type="button" className="vc-icon" aria-label={number+' 아래로'} disabled={i===items.length-1} onClick={()=>move(i,1)}><ArrowDown size={15}/></button>
                        <button type="button" className="vc-icon text-red-700" aria-label={number+' 삭제'} onClick={()=>{
                            if (!item.title || confirm(number+'를 삭제할까요? 저장 후에도 현재 송출 화면은 유지됩니다.')) setItems(items.filter(r=>r!==item));
                        }}><Trash2 size={15}/></button>
                    </div>
                    <input className="w-full rounded-lg border border-slate-300 p-2" aria-label={number+' 제목'}
                        placeholder="보고 제목" required maxLength={100} value={item.title} onChange={e=>change(i,{title:e.target.value})}/>
                    <div className="vc-row mt-2 justify-between text-xs">
                        <label>통합 PDF 시작 쪽 <input type="number" min="1" max="999999" placeholder="선택"
                            className="ml-1 w-20 rounded border border-slate-300 p-1.5" aria-label={number+' 시작 쪽'}
                            value={item.page ?? ''} onChange={e=>change(i,{page:e.target.value})}/></label>
                        <label className="vc-row"><input type="checkbox" checked={item.done} onChange={e=>change(i,{done:e.target.checked})}/>보고 완료</label>
                    </div>
                </div>;
            })}
            <button type="button" className="vc-small w-full justify-center" onClick={()=>setItems([...items,...copyReports([{title:''}])])}>
                <Plus size={16}/>보고안건 추가
            </button>
        </fieldset>
        <div className="sticky bottom-0 border-t border-slate-200 bg-white p-4">
            {error && <p role="alert" className="mb-2 text-red-700">{error}</p>}
            <div className="vc-row justify-end">
                <button className="vc-small" type="button" disabled={busy} onClick={close}>취소</button>
                <button className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white" disabled={busy}>{busy?'저장 중…':'보고안건 저장'}</button>
            </div>
        </div>
    </form>;
}
