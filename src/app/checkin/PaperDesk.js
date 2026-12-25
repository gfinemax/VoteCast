'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, UserRound, UsersRound, Vote, X } from 'lucide-react';
import { fieldPayload, electionIssueLabel } from '@/lib/paperIssue';
import { generalLabels, proxyKey, proxyOf } from '@/lib/admissionRoster';

export default function PaperDesk({member,meetingId,record,records,enabled,actions,close,done}) {
    const [type,setType]=useState('direct');
    const [proxy,setProxy]=useState(member.proxy || '');
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const heading=useRef(null);
    const direct=type==='direct';
    const byMail=record?.has_election && record.type!=='direct';
    const duplicate=!direct && proxy.trim() && [...records.values()].some(r=>proxyKey(proxyOf(r))===proxyKey(proxy));
    useEffect(()=>{heading.current.focus();},[]);
    function choose(next) {
        if (next===type) return;
        setType(next);
        setError('');
    }
    async function save() {
        if (record || busy || !enabled || (!direct && !proxy.trim())) return;
        setBusy(true);
        setError('');
        try {
            const result=await actions.checkInMember(member.id,fieldPayload(meetingId,type,proxy));
            if (!result?.ok) throw result?.error;
            done(member.unit+' · '+member.name+' '+generalLabels[type]+' 완료');
        } catch (err) {
            setError(err?.message || '접수 상태를 다시 확인하세요.');
        } finally { setBusy(false); }
    }
    return <div role="dialog" aria-modal="true" aria-labelledby="paper-title"
        onKeyDown={e=>{if (e.key==='Escape' && !busy) close();}}
        className="desk-overlay z-50 flex items-end justify-center bg-slate-950/50 md:items-center">
        <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] bg-white shadow-2xl md:rounded-[24px]">
            <header className="desk-dialog-header flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4">
                <div><p className="text-sm font-bold text-emerald-800">{record?'접수 내역 확인':'현장 참석 접수'}</p>
                    <h2 ref={heading} tabIndex={-1} id="paper-title" className="mt-1 text-2xl font-bold text-slate-950 outline-none">
                        <span className="mr-3 text-slate-500">{member.unit}</span>{member.name}</h2></div>
                <button disabled={busy} className="rounded-full bg-slate-100 p-3" onClick={close} aria-label="창 닫기"><X size={20}/></button>
            </header>
            <section className="min-h-0 overflow-y-auto overscroll-contain p-4 text-base text-slate-900 break-keep">
            {record ? <div className="space-y-3">
                <div className="rounded-xl bg-amber-50 p-4 text-amber-950">
                    <strong className="flex items-center gap-2"><CircleAlert size={20}/>이미 접수되었습니다</strong>
                    <p className="mt-1">접수 내역을 변경하려면 선관위에 요청하세요.</p>
                </div>
                {record.type && <p>일반 안건　<b>{generalLabels[record.type]} {proxyOf(record)}</b></p>}
                <p>선거 기록　<b>{byMail?'우편투표 접수 완료':record.type==='direct'?electionIssueLabel(record):'직접 참석 기록 없음'}</b></p>
                {record.type==='direct' && <p className="text-sm text-slate-600">실제 교부 여부는 선관위 교부대장에서 확인하세요.</p>}
            </div> : <fieldset disabled={busy || !enabled} className="min-w-0 space-y-4">
                <div className="grid grid-cols-2 gap-2">
                    {['direct','proxy'].map(key=>{
                        const Icon=key==='direct'?UserRound:UsersRound;
                        return <button key={key} aria-pressed={type===key} onClick={()=>choose(key)}
                            className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-slate-300 font-bold aria-pressed:border-emerald-700 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-900">
                            <Icon size={20}/>{generalLabels[key]}{type===key && <Check size={17}/>}
                        </button>;
                    })}
                </div>
                {!direct && <div className="space-y-2">
                    <label className="font-bold">대리인 성명
                        <input autoFocus className="mt-1 block w-full rounded-lg border border-slate-300 p-3 text-base font-normal" autoComplete="off"
                            maxLength={100} value={proxy} onChange={e=>setProxy(e.target.value)}/>
                    </label>
                    {duplicate && <p className="text-sm text-amber-800">다른 조합원에게도 등록된 이름입니다. 위임장을 확인하세요.</p>}
                </div>}
                <div className="flex items-start gap-3 rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-700">
                    <Vote className="mt-0.5 shrink-0" size={20} aria-hidden="true"/>
                    <p><strong className="block text-slate-900">지금은 출석만 접수합니다.</strong>
                        선거 투표용지는 선거 시작 후 선관위에서 교부합니다.
                        {!direct && ' 대리인에게는 교부하지 않습니다.'}
                        <br/>서면결의서와 우편투표는 선관위에 전달하세요.</p>
                </div>
            </fieldset>}
            {(!enabled || error) && <p role="alert" className="mt-3 font-bold text-red-700">{error || '접수 상태와 연결을 확인하세요.'}</p>}
            </section>
            <footer className="desk-dialog-actions flex shrink-0 gap-3 border-t border-slate-200 p-4">
                <button className="desk-button desk-secondary min-h-12 flex-1" disabled={busy} onClick={close}>닫기</button>
                {!record && <button className="desk-button desk-primary min-h-12 flex-[2]" disabled={!enabled || busy || (!direct && !proxy.trim())}
                    onClick={save}>{busy?'저장 중…':'출석 접수'}</button>}
            </footer>
        </div>
    </div>;
}
