'use client';

import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Check, CircleAlert, UserRound, UsersRound, Vote, X } from 'lucide-react';
import AdmissionImpact from '@/components/AdmissionImpact';
import { fieldPayload, electionIssueLabel, onsite } from '@/lib/paperIssue';
import { generalLabels, proxyKey, proxyOf } from '@/lib/admissionRoster';

export default function PaperDesk({member,meetingId,deskLabel,records,enabled,actions,close,done,meeting,size,stats,hasElection,dialogBack}) {
    const record=member.existing;
    const [step,setStep]=useState(record?'view':'new');
    const [type,setType]=useState(record?.type || 'direct');
    const [proxy,setProxy]=useState(proxyOf(record) || member.proxy || '');
    const [receipt,setReceipt]=useState(null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const heading=useRef(null);
    const direct=type==='direct';
    const byMail=record?.has_election && record.type!=='direct';
    const duplicate=!direct && proxy.trim() && [...records.values()].some(r=>
        r.member_id!==member.id && proxyKey(proxyOf(r))===proxyKey(proxy));
    const stale=record?.id!==records.get(member.id)?.id;
    const eligible=onsite(record?.type) && !record.has_election && !record.ballot_issued;
    const canCorrect=eligible && receipt?.canCorrect===true;
    const editing=step==='edit';
    const cancelling=step==='cancel';
    const locked=busy || !enabled || stale || (!!record && !canCorrect);
    const unchanged=record?.type===type && (direct || proxy.trim()===proxyOf(record));
    const disabled=locked || step==='view' || (!cancelling && (unchanged || (!direct && !proxy.trim())));
    const title={view:'접수 내역 확인',edit:'참석 정보 수정',cancel:'접수 취소 확인',new:'현장 참석 접수'};
    useEffect(()=>{heading.current.focus();},[]);
    useEffect(()=>{
        if (!eligible || stale || !enabled) return;
        let active=true;
        actions.getDeskReceipt(member.id,meetingId,record.id).then(result=>{
            if (active) setReceipt(result);
        }).catch(()=>{
            if (active) setReceipt({failed:true});
        });
        return ()=>{active=false;};
    },[actions,eligible,enabled,meetingId,member.id,record?.id,stale]);
    function changeStep(next) {
        setStep(next);
        setError('');
        setType(record.type);
        setProxy(proxyOf(record) || member.proxy || '');
        heading.current.focus();
    }
    useImperativeHandle(dialogBack, () => () => {
        if (busy) return;
        const changed = editing ? !unchanged : !record && !direct;
        if (changed && !window.confirm('저장하지 않은 입력을 버리고 돌아갈까요?')) return;
        if (editing || cancelling) changeStep('view');
        else close();
    });
    function choose(next) {
        if (next===type) return;
        setType(next);
        setError('');
    }
    async function save() {
        if (disabled) return;
        setBusy(true);
        setError('');
        try {
            const payload=fieldPayload(meetingId,type,proxy);
            const result=await (cancelling ? actions.cancelCheckInMember(member.id,meetingId,record.id,{fieldDesk:true})
                : editing ? actions.replaceCheckInMember(member.id,{...payload,expectedId:record.id})
                : actions.checkInMember(member.id,payload));
            if (!result?.ok) throw result?.error;
            const message=cancelling?'접수 취소':generalLabels[type]+(editing?' 수정':'');
            done(member.unit+' · '+member.name+' '+message+' 완료');
        } catch (err) {
            setError(err?.message || '접수 상태를 다시 확인하세요.');
        } finally { setBusy(false); }
    }
    return <div role="dialog" aria-modal="true" aria-labelledby="paper-title"
        onKeyDown={e=>{if (e.key==='Escape' && !busy) close();}}
        className="desk-overlay z-50 flex items-end justify-center bg-slate-950/50 md:items-center">
        <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] bg-white shadow-2xl md:rounded-[24px]">
            <header className="desk-dialog-header flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4">
                <div><p className="text-sm font-bold text-emerald-800">{title[step]}</p>
                    <h2 ref={heading} tabIndex={-1} id="paper-title" className="mt-1 text-2xl font-bold text-slate-950 outline-none">
                        <span className="mr-3 text-slate-500">{member.unit}</span>{member.name}</h2></div>
                <button disabled={busy} className="rounded-full bg-slate-100 p-3" onClick={close} aria-label="창 닫기"><X size={20}/></button>
            </header>
            <section className="min-h-0 overflow-y-auto overscroll-contain p-4 text-base text-slate-900 break-keep">
            {record && <div className="space-y-3 [overflow-wrap:anywhere]">
                <div className="rounded-xl bg-slate-50 p-4">
                    {record.type && <p>기존 접수　<b>{generalLabels[record.type]} {proxyOf(record)}</b></p>}
                    {canCorrect ? <p className="mt-1 text-sm font-semibold text-emerald-800">
                        {deskLabel || '내 계정'} · {new Date(receipt.at).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul'})} 처리
                    </p> : <p>선거 기록　<b>{byMail?'우편투표 접수 완료':record.type==='direct'?electionIssueLabel(record):'직접 참석 기록 없음'}</b></p>}
                </div>
                {!stale && step==='view' && <div role="status" className="text-sm text-slate-700">
                    {canCorrect ? '접수 중에는 이 계정이 처리한 출석을 수정하거나 취소할 수 있습니다.'
                        : receipt?.failed ? '담당 계정을 확인하지 못했습니다. 창을 닫고 다시 확인하세요.'
                        : eligible && !receipt ? '접수 담당 계정을 확인하고 있습니다…'
                        : '이 접수의 변경·취소는 선관위에 요청하세요.'}
                    {record.type==='direct' && <p className="mt-1">실제 교부 여부는 선관위 교부대장에서 확인하세요.</p>}
                </div>}
                {cancelling && <div className="flex items-start gap-2 rounded-xl bg-red-50 p-4 text-red-900">
                    <CircleAlert className="mt-0.5 shrink-0" size={20}/>
                    <p><strong>{member.unit} · {member.name} 님의 접수를 취소할까요?</strong>
                        <br/>취소하면 미접수 상태로 돌아갑니다.</p>
                </div>}
            </div>}
            {(!record || editing) && <fieldset disabled={locked} className="min-w-0 space-y-4 mt-3">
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
                {!editing && <div className="flex items-start gap-3 rounded-xl bg-slate-50 p-4 text-sm leading-relaxed text-slate-700">
                    <Vote className="mt-0.5 shrink-0" size={20} aria-hidden="true"/>
                    <p><strong className="block text-slate-900">지금은 출석만 접수합니다.</strong>
                        선거 시작 후 ‘선거용지 교부’ 화면에서 처리하세요.
                        {!direct && ' 대리인에게는 교부하지 않습니다.'}
                        <br/>서면결의서와 우편투표는 선관위에 전달하세요.</p>
                </div>}
            </fieldset>}
            {(editing || cancelling) && enabled && !stale && <div className="mt-3">
                <AdmissionImpact {...{meeting,size,stats,records,record,type,hasElection}} cancel={cancelling} mode="none" issued={false}/>
            </div>}
            {(stale || !enabled || error) && <p role="alert" className="mt-3 font-bold text-red-700">{stale?'접수가 변경되었습니다. 창을 닫고 명부에서 다시 확인하세요.':error || '접수 상태와 연결을 확인하세요.'}</p>}
            </section>
            <footer className="desk-dialog-actions flex shrink-0 gap-3 border-t border-slate-200 p-4">
                <button className="desk-button desk-secondary min-h-12 flex-1" disabled={busy}
                    onClick={()=>editing || cancelling ? changeStep('view') : close()}>
                    {editing || cancelling?'돌아가기':'닫기'}
                </button>
                {step==='view' && canCorrect && !stale && <>
                    <button className="desk-button min-h-12 flex-[1.3] bg-white text-red-700" disabled={locked}
                        onClick={()=>changeStep('cancel')}>접수 취소</button>
                    <button className="desk-button desk-primary min-h-12 flex-[1.3]" disabled={locked}
                        onClick={()=>changeStep('edit')}>접수 수정</button>
                </>}
                {step!=='view' && <button className={'desk-button min-h-12 flex-[2] '+(cancelling?'bg-red-700 text-white':'desk-primary')}
                    disabled={disabled} onClick={save}>
                    {busy?'처리 중…':cancelling?'접수 취소 확정':editing?'변경 저장':'출석 접수'}
                </button>}
            </footer>
        </div>
    </div>;
}
