'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, FileCheck2, LockKeyhole, UserRound, UsersRound, Vote, X } from 'lucide-react';
import { fieldPayload, electionIssueLabel, issuedLabel, onsite } from '@/lib/paperIssue';
import { generalLabels, proxyKey, proxyOf } from '@/lib/admissionRoster';

function Paper({election=false,checked,onChange,blocked}) {
    const Icon=election?Vote:FileCheck2;
    return <label className={'flex min-h-16 items-center gap-3 rounded-xl border p-3 '+
        (blocked?'border-slate-200 bg-slate-50 text-slate-500':election?'border-amber-300 bg-amber-50 text-amber-950':'border-blue-200 bg-blue-50 text-blue-950')}>
        <Icon size={22} aria-hidden="true"/>
        <span className="flex-1 font-bold">{election?'선거 투표용지':'제7호 추인 투표용지'}
            <span className="block text-xs font-medium">{blocked || (election?'감사·대의원 선출':'제7-1호~제7-14호 · 1부')}</span>
        </span>
        {blocked?<LockKeyhole size={18} aria-label="교부 제한"/>:
            <input type="checkbox" className="size-6 accent-emerald-700" checked={checked} onChange={e=>onChange(e.target.checked)}/>}
    </label>;
}

export default function PaperDesk({member,meetingId,record,records,enabled,actions,close,done}) {
    const [type,setType]=useState('direct');
    const [proxy,setProxy]=useState(member.proxy || '');
    const [authorized,setAuthorized]=useState(false);
    const [election,setElection]=useState(false);
    const [ratification,setRatification]=useState(false);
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
        setElection(false);
        setRatification(false);
        setAuthorized(false);
        setError('');
    }
    async function save() {
        if (record || busy || !enabled || (!direct && !proxy.trim())) return;
        setBusy(true);
        setError('');
        try {
            const result=await actions.checkInMember(member.id,fieldPayload(meetingId,type,proxy,election,ratification,authorized));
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
                    <p className="mt-1">용지를 추가로 교부하지 마세요. 변경이나 추가 교부는 선관위에 요청하세요.</p>
                </div>
                {record.type && <p>일반 안건　<b>{generalLabels[record.type]} {proxyOf(record)}</b></p>}
                <p>선거용지　<b>{byMail?'우편투표 접수 완료':record.type==='direct'?electionIssueLabel(record):'교부 대상 아님'}</b></p>
                <p>추인용지　<b>{onsite(record.type)?issuedLabel(record.ratification_issued):record.type==='written'?'서면결의 접수 완료':'선관위 확인'}</b></p>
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
                            maxLength={100} value={proxy} onChange={e=>{setProxy(e.target.value);setAuthorized(false);setRatification(false);}}/>
                    </label>
                    {duplicate && <p className="text-sm text-amber-800">다른 조합원에게도 등록된 이름입니다. 위임장을 확인하세요.</p>}
                    <label className="flex items-center gap-2 py-2 text-sm font-bold">
                        <input type="checkbox" className="size-5 accent-emerald-700" checked={authorized} disabled={!proxy.trim()}
                            onChange={e=>{setAuthorized(e.target.checked);setRatification(false);}}/>제7호 의결권 위임 범위를 확인했습니다.
                    </label>
                </div>}
                <div className="space-y-2">
                    <div className="flex min-h-10 items-center justify-between"><b>투표용지 교부</b>
                        {direct && <button className="desk-button desk-secondary min-h-10 px-3 text-sm" disabled={election && ratification}
                            onClick={()=>{setElection(true);setRatification(true);}}>전체 교부 완료</button>}</div>
                    <Paper election checked={election} onChange={setElection} blocked={!direct && '대리인 교부 불가'}/>
                    <Paper checked={ratification} onChange={setRatification} blocked={!direct && !authorized && '위임 범위 확인 후 교부'}/>
                    <p className="text-sm text-slate-600">전달한 용지만 체크하세요. 선거용지를 체크하면 선거 참여로 집계됩니다.<br/>서면·우편은 선관위에 전달하세요.</p>
                </div>
            </fieldset>}
            {(!enabled || error) && <p role="alert" className="mt-3 font-bold text-red-700">{error || '접수 상태와 연결을 확인하세요.'}</p>}
            </section>
            <footer className="desk-dialog-actions flex shrink-0 gap-3 border-t border-slate-200 p-4">
                <button className="desk-button desk-secondary min-h-12 flex-1" disabled={busy} onClick={close}>닫기</button>
                {!record && <button className="desk-button desk-primary min-h-12 flex-[2]" disabled={!enabled || busy || (!direct && !proxy.trim())}
                    onClick={save}>{busy?'저장 중…':election || ratification?'접수 완료':'출석만 접수'}</button>}
            </footer>
        </div>
    </div>;
}
