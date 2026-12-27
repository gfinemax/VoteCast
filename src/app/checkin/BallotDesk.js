'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Check, Search, Vote } from 'lucide-react';
import { ballotRoster } from '@/lib/ballotDesk';

function BallotConfirmation({entry,phase,record,actions,refresh,blocked,manage,close,done,counts,dialogBack}) {
    const dialog=useRef(null);
    const [confirmed,setConfirmed]=useState(false);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const returning=entry.status==='issued';
    const {member}=entry;
    const stale=record?.id!==entry.record.id || phase.revision!==entry.revision ||
        (!manage && (!phase.open || (returning && !phase.mine?.includes(String(record?.id)))));
    const disabled=busy || blocked || stale || !confirmed;
    const delta=returning?-1:1;
    const label=member.unit+' · '+member.name;
    useImperativeHandle(dialogBack, () => () => { if (!busy) close(); });
    useEffect(()=>{
        const el=dialog.current;
        el.showModal();
        return ()=>el.close();
    },[]);
    async function submit() {
        if (disabled) return;
        setBusy(true);
        setError('');
        try {
            const result=await actions.saveBallot(25,returning?'return':'issue',{
                memberId:member.id,expectedId:entry.record.id,revision:entry.revision,
                verified:!returning,recovered:returning,supervise:manage
            });
            if (!result.ok) throw result.error;
            done(label+(returning?' · 교부 취소 완료':manage && !phase.open?' · 교부 기록 정정 완료':' · 교부 완료'));
        } catch (err) {
            setError(err?.message || '저장 여부를 확인하지 못했습니다. 명부에서 다시 확인하세요.');
        } finally {
            setBusy(false);
            refresh();
        }
    }
    return <dialog ref={dialog} aria-label="선거용지 확인" onCancel={e=>{e.preventDefault();if (!busy) close();}}
        className="m-auto max-h-[94dvh] w-[94vw] max-w-md rounded-2xl bg-white text-slate-950 shadow-xl backdrop:bg-slate-950/55">
        <div className="space-y-4 p-5 break-keep">
            <div><p className={'text-sm font-bold '+(returning?'text-red-700':'text-blue-800')}>
                {returning?'선거용지 회수 및 교부 취소':manage && !phase.open?'마감 후 교부 기록 정정':'선거용지 교부 확인'}</p>
                <h2 className="mt-1 text-2xl font-bold">{label}</h2></div>
            <p className="rounded-xl bg-slate-50 p-3 text-sm">
                직접 참석 · 감사·대의원 선거용지 1세트
                <strong className="mt-1 block">{returning?'출석은 유지되고 현장 선거 참여만 취소됩니다.':'우편·기교부 기록 없음'}</strong>
            </p>
            {!stale && <dl className="space-y-2 text-sm tabular-nums">
                {[['직접 참석',counts.direct,0],['교부 완료',counts.issued,delta],
                    ['미교부',counts.ready,-delta],['우편투표',counts.mail,0],
                    ['선거 참여 합계',counts.election,delta]].map(([title,value,change])=>
                    <div key={title} className="flex justify-between"><dt>{title}</dt>
                        <dd>{value}명 → <strong>{value+change}명</strong></dd></div>)}
            </dl>}
            <label className="flex min-h-14 items-center gap-3 rounded-xl border border-slate-300 p-3 font-bold">
                <input type="checkbox" className="size-5 shrink-0 accent-blue-700" checked={confirmed} disabled={busy || stale}
                    onChange={e=>setConfirmed(e.target.checked)}/>
                {returning?'교부한 선거용지를 모두 회수했습니다.':manage && !phase.open?'본인·선거권과 실제 교부 사실을 확인했습니다.':'본인과 선거권을 확인했습니다.'}
            </label>
            {!returning && phase.open && <p className="text-sm text-blue-900">저장 성공을 확인한 뒤 한 세트만 전달하세요.</p>}
            {(stale || blocked || error) && <p role="alert" className="font-semibold text-red-700">
                {stale?'교부 또는 출석 상태가 바뀌었습니다. 다시 조회하세요.':blocked?'연결을 확인하세요.':error}</p>}
        </div>
        <div className="sticky bottom-0 flex gap-3 border-t border-slate-200 bg-white p-4 font-bold">
            <button className="min-h-12 flex-1 rounded-xl border border-slate-300" disabled={busy} onClick={close}>돌아가기</button>
            <button className={'min-h-12 flex-[1.6] rounded-xl text-white disabled:opacity-40 '+(returning?'bg-red-700':'bg-blue-700')}
                disabled={disabled} onClick={submit}>{busy?'저장 중…':returning?'교부 취소 확정':manage && !phase.open?'교부 정정 확정':'교부 완료'}</button>
        </div>
    </dialog>;
}

export default function BallotDesk({members,records,phase,refresh,actions,blocked,manage=false,dialogBack}) {
    const [filter,setFilter]=useState(manage?'issued':'eligible');
    const [search,setSearch]=useState('');
    const [entry,setEntry]=useState(null);
    const [receipt,setReceipt]=useState('');
    const list=useRef(null);
    const returning=!manage && filter==='mine';
    const scope=manage && search.trim()?'all':filter;
    const {visible,counts}=useMemo(()=>ballotRoster(members,records,phase,scope,search),[members,records,phase,scope,search]);
    useEffect(()=>{list.current.scrollTop=0;},[filter,search]);
    useEffect(()=>{
        if (!receipt) return;
        const timer=setTimeout(()=>setReceipt(''),4500);
        return ()=>clearTimeout(timer);
    },[receipt]);
    const denominator=counts.ready+counts.issued;
    return <section className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-2 px-3 pb-3 text-slate-900 tabular-nums">
        <div className="shrink-0 rounded-2xl bg-linear-to-br from-blue-800 to-blue-950 px-4 py-3 text-white">
            <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold"><Vote size={20}/>{phase.open?'교부 진행 중':'교부대장'}</span>
                <strong className="text-xl">{counts.issued} / {denominator}명</strong>
            </div>
            <progress className="my-1 block h-1.5 w-full overflow-hidden rounded-full accent-sky-300" value={counts.issued}
                max={denominator || 1} aria-label="교부 진행률"/>
            <div className="flex flex-wrap justify-between gap-x-2 text-sm">
                <span>직접 참석 {counts.direct}명</span><span>우편 {counts.mail}명</span><span>선거 참여 {counts.election}명</span>
            </div>
            {counts.unknown>0 && <p className="mt-1 text-xs text-amber-200">교부 대상에서 확인 필요 {counts.unknown}명 제외 · 교부대장에서 확인</p>}
        </div>
        {manage && <div className="max-h-24 overflow-auto text-sm text-slate-700">
            {phase.desks?.map(d=>d.label+' '+d.amount+'명').join('　·　')}
            {!phase.open && <p className="font-bold text-amber-800">실제 교부·회수 내역만 정정하세요. 신규 교부는 관리자가 시작한 뒤 가능합니다.</p>}
        </div>}
        <div className="relative shrink-0">
            <Search size={20} aria-hidden className="absolute top-3 left-3 text-slate-500"/>
            <input value={search} onChange={e=>{setSearch(e.target.value);setReceipt('');}} type="search"
                className="h-11 w-full rounded-xl border border-slate-300 bg-white pr-3 pl-10 text-base"
                placeholder="조합원 번호 또는 성명" aria-label="교부 명부 검색" autoComplete="off"/>
        </div>
        {receipt && <p role="status" className="rounded-lg bg-blue-100 p-2 text-sm font-bold text-blue-950">{receipt}</p>}
        {!manage ? <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 text-sm">
            {returning || search.trim() ? <>
                <strong className={returning?'text-red-800':'text-blue-900'} aria-live="polite">
                    {returning?'내 교부 내역':filter==='ready'?'미교부':'교부 대상'} {visible.length}명
                </strong>
                {search.trim() && <button className="min-h-11 font-semibold text-blue-700" onClick={()=>setSearch('')}>검색 지우기</button>}
            </> : <div className="flex flex-1 gap-1 rounded-xl bg-slate-200 p-1">
                {[['eligible','교부 대상',denominator],['ready','미교부',counts.ready]].map(([key,title,count])=>
                    <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}
                        className="min-h-11 flex-1 rounded-lg font-bold text-slate-700 aria-pressed:bg-white aria-pressed:text-blue-800">
                        {title} {count}명</button>)}
            </div>}
            {(returning || phase.mine?.length>0) && <button className="min-h-11 rounded-xl border border-slate-300 bg-white px-3 font-semibold"
                onClick={()=>{setFilter(returning?'eligible':'mine');setSearch('');setReceipt('');}}>
                {returning?'교부 목록으로':'내 교부 취소'}
            </button>}
        </div> : search.trim()?<div className="flex min-h-11 items-center justify-between text-sm font-bold">
            전체 검색 · {visible.length}명<button className="min-h-11 text-blue-700" onClick={()=>setSearch('')}>검색 지우기</button>
        </div>:<div className="grid shrink-0 grid-cols-3 rounded-xl bg-slate-200 p-1">
            {[['all','전체'],['ready','미교부'],['issued','교부 완료']].map(([key,title])=>
                <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}
                    className="min-h-11 rounded-lg text-sm font-bold aria-pressed:bg-white aria-pressed:text-blue-800">
                    {title} {counts[key]}</button>)}
        </div>}
        <div ref={list} className="min-h-0 flex-1 divide-y divide-slate-200 overflow-y-auto overscroll-contain">
            {!visible.length && <p className="py-8 text-center text-slate-600">
                {manage?'해당하는 조합원이 없습니다.':returning?'취소할 교부 내역이 없습니다.':
                    search.trim()?'검색 결과가 없습니다.':filter==='ready'?'미교부자가 없습니다.':'교부 대상자가 없습니다.'}
            </p>}
            {visible.map(row=>{
                const {member,status,reason,own}=row;
                const canIssue=status==='ready' && (phase.open || (manage && phase.revision!=='idle'));
                const canReturn=status==='issued' && (manage || (returning && own));
                const action=canReturn?'교부 취소':phase.open?'교부하기':'교부 정정';
                return <div key={member.id} className="flex min-h-16 items-center gap-3 py-2">
                    <span className="font-semibold text-slate-600">{member.unit}</span>
                    <div className="min-w-0 flex-1 break-all"><strong className="text-lg">{member.name}</strong>
                        <p className="text-xs text-slate-600">{status==='issued' && !canReturn?'직접 참석':reason}{own?' · 내 교부':''}</p></div>
                    {canIssue || canReturn ? <button disabled={blocked} onClick={()=>setEntry({...row,revision:phase.revision})}
                        aria-label={member.unit+' '+action}
                        className={'min-h-11 shrink-0 rounded-xl px-4 text-sm font-bold disabled:opacity-50 '+(canReturn?
                            'border border-red-200 bg-white text-red-700':'bg-blue-700 text-white')}>{action}</button> :
                        status==='issued'?<span className="flex items-center gap-1 text-sm font-bold text-blue-800"><Check size={17}/>교부 완료</span>
                            :<span className="text-sm font-semibold text-slate-600">{status==='ready'?'대기':'교부 불가'}</span>}
                </div>;
            })}
        </div>
        {entry && <BallotConfirmation {...{entry,phase,actions,refresh,blocked,manage,counts,dialogBack}} record={records.get(entry.member.id)}
            close={()=>setEntry(null)} done={message=>{setEntry(null);setSearch('');setReceipt(message);if (returning) setFilter('eligible');}}/>}
    </section>;
}
