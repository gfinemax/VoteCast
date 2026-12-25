'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ArrowRight, ClipboardCheck, RefreshCw } from 'lucide-react';
import { jointAgenda } from '@/lib/jointApproval';
import { supabase } from '@/lib/supabase';
import { admissionReview, compareReturn, returnFields, writtenProgress } from '@/lib/committeeProgress';

function ReturnCheck({mid,papers,disabled,control}) {
    const [snapshot,setSnapshot]=useState(null);
    const [draft,setDraft]=useState(null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [saveError,setSaveError]=useState('');
    const serial=useRef(0);
    const load=useCallback(async(save=null)=>{
        const id=++serial.current;
        try {
            const {data,error}=await supabase.rpc('votecast_paper_check',{p_mid:mid,p_save:save});
            if (error) throw error;
            if (serial.current!==id) return;
            setSnapshot(data);
            setError('');
            if (save) setDraft(null);
        } catch(e) {
            if (serial.current!==id) return;
            if (save) setSaveError('저장 여부를 확인하세요. '+(e.message || '회수 기록 저장 실패'));
            else setError(e.code==='PGRST202'?'회수 기록용 DB 업데이트가 필요합니다.':e.message || '회수 기록 조회 실패');
        }
    },[mid]);
    const revision=JSON.stringify(papers);
    useEffect(()=>{
        if (busy) return;
        const refresh=()=>{if (!document.hidden) void load();};
        refresh();
        const timer=setInterval(refresh,10000);
        document.addEventListener('visibilitychange',refresh);
        return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
    },[load,busy,revision]);
    useImperativeHandle(control,()=>({canLeave:()=>!busy && (!draft || confirm('저장하지 않은 회수 수량을 버리고 이동할까요?'))}));
    useEffect(()=>{
        if (!draft) return;
        const warn=e=>{e.preventDefault();e.returnValue='';};
        window.addEventListener('beforeunload',warn);
        return ()=>window.removeEventListener('beforeunload',warn);
    },[draft]);
    const synced=snapshot && Object.keys(papers).every(key=>papers[key]===snapshot.totals[key]);
    const conflict=draft && (draft.seq!==snapshot?.seq || draft.basis!==snapshot?.basis);
    const counts=draft?.received || snapshot?.received || {};
    const rows=returnFields.map(([key,label,unknown])=>({
        key,title:label,issued:papers[key],...compareReturn(papers[key],papers[unknown],counts[key])
    }));
    const valid=rows.every(({key})=>/^[0-9]{1,6}$/.test(String(counts[key])));
    const matched=rows.every(row=>row.matched);
    const electionReady=synced && !conflict && !snapshot.stale && !disabled && !error && !saveError && matched;
    const locked=disabled || busy || !synced || !!error || !snapshot?.writable;
    function edit(key,value) {
        if (!/^[0-9]{0,6}$/.test(value)) return;
        setDraft({seq:snapshot.seq,basis:snapshot.basis,received:{...counts,[key]:value}});
    }
    async function save() {
        if (locked || !valid || conflict) return;
        if (!confirm((matched?'교부·회수 수량이 일치합니다.':'불일치 또는 미확인 항목이 있습니다.')+' 실물과 대조한 수량을 저장할까요? 개표 표수는 변경되지 않습니다.')) return;
        setSaveError('');
        setBusy(true);
        try {
            const received=Object.fromEntries(rows.map(({key})=>[key,Number(counts[key])]));
            // Older RPCs still require the third key. Preserve any historical count.
            if ('ratification' in snapshot.totals) received.ratification=snapshot.received?.ratification ?? 0;
            await load({seq:snapshot.seq,basis:snapshot.basis,received});
        } finally { setBusy(false); }
    }
    return <section className="cm-over-card cm-returns">
        <div className="cm-row"><h2>교부·회수 검산표</h2>
            <button className="cm-btn" disabled={busy} onClick={()=>load()}><RefreshCw size={15}/>다시 조회</button></div>
        <p>우편은 참여 명부와 분리한 실제 투표지를 대조합니다. 현장표와 섞기 전에 각각 확인하세요.</p>
        <div className="cm-return-grid" role="table" aria-label="투표용지 수량 대조">
            <div role="row">{['용지','교부·접수','회수','차이','대조'].map(t=><b key={t} role="columnheader">{t}</b>)}</div>
            {rows.map(({key,title,issued,diff,matched,label:status})=><div key={key} role="row">
                <strong role="rowheader">{title}</strong>
                <span role="cell">{issued}부</span>
                <span role="cell">{snapshot?.writable?<input aria-label={title+' 회수'} inputMode="numeric"
                    placeholder="—" disabled={locked || !!conflict} value={counts[key]??''} onChange={e=>edit(key,e.target.value)}/>:counts[key]??'—'}</span>
                <span role="cell">{diff===null?'—':(diff>0?'+':'')+diff}</span>
                <b role="cell" className={matched?'cm-good':'cm-warn'}>{status}</b>
            </div>)}
        </div>
        <p>비밀선거 통합 회수 <b>{electionReady?Number(counts.election)+Number(counts.mail)+'부':'—'}</b></p>
        {!electionReady && <p className="cm-warn">현장과 우편 수량을 각각 확인할 때까지 두 용지를 분리해 두세요.</p>}
        {saveError && <p role="alert">{saveError}</p>}
        {error && <p role="alert">{error}</p>}
        {snapshot && !synced && <p className="cm-warn">접수 명부와 교부 수량을 동기화하고 있습니다.</p>}
        {conflict || snapshot?.stale ? <p className="cm-warn">명부 또는 저장 기록이 바뀌었습니다. 실물과 다시 대조하세요.</p> :
            !matched && <p className="cm-warn">미확인이나 차이가 있으면 원인을 확인하세요. 미회수분은 기권·무효로 자동 처리되지 않습니다.</p>}
        <div className="cm-row">
            <small>{!snapshot?(error?'조회 실패':'조회 중'):draft?'저장 전':snapshot.at?'저장 '+new Date(snapshot.at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'저장 기록 없음'}</small>
            {draft && <button className="cm-btn" disabled={busy} onClick={()=>{setDraft(null);setSaveError('');}}>저장본으로 복귀</button>}
            {snapshot && !snapshot.writable && <small>조회 전용 · 관리자와 배정된 위원장만 저장할 수 있습니다.</small>}
            {snapshot?.writable && <button className="cm-primary ml-auto disabled:opacity-45" disabled={locked || !valid || !!conflict || (!draft && !snapshot.stale)}
                onClick={save}>{busy?'저장 중…':'회수 수량 저장'}</button>}
        </div>
    </section>;
}

export default function CommitteeOverview({meeting,report,state,status,control,navigate,openWritten}) {
    const {quorum,papers,checks,issues}=admissionReview(meeting,report,state.attendance,state.mailElectionVotes);
    const joint=meeting.items.some(a=>jointAgenda(meeting.id,a));
    const separateElection=meeting.items.some(a=>a.type==='election');
    const pending=report.registered.map(m=>({id:m.id,label:[m.unit,m.name].filter(Boolean).join(' · '),progress:writtenProgress(report,m.id)}))
        .filter(m=>m.progress?.pending);
    const total=report.items.length?report.registered.length:0;
    const percent=total?Math.floor(100*report.complete/total):0;
    return <main className="cm-pane cm-overview">
        {state.dataConnectionError && <p role="alert">{state.dataConnectionError}</p>}
        <div className="cm-over-top">
            {quorum.rows.map(({label,count,target,met})=><section key={label}>
                <h3>{label}{label==='직접 참석'?' · 의결 시':''}</h3><strong>{count} / {target}명</strong>
                <span className={met?'cm-good':'cm-warn'}>{!report.roster.length?'명부 확인':met?'충족':(target-count)+'명 부족'}</span>
            </section>)}
            <section><h3>선거 참여</h3><strong>{report.stats.election}명</strong>
                {papers && <span>우편 {papers.mail} · 현장 {report.stats.election-papers.mail}</span>}</section>
        </div>
        <div className="cm-over-columns">
            <div>
                {joint && <section className="cm-over-card">
                    <div className="cm-row"><h2>제6호 감사·대의원 선출</h2>
                        <button className="cm-btn" onClick={()=>navigate('register')}>접수·성원 <ArrowRight size={16}/></button></div>
                    <p>선거 참석 확인은 조회 전용입니다. 실제 교부는 별도 대장에 기록하고, 개표 집계 입력에서 감사용지와 대의원용지를 각각 대조하세요.</p>
                </section>}
                {papers && (!joint || separateElection) && <ReturnCheck mid={meeting.id} papers={papers} disabled={!!state.dataConnectionError || status==='idle'} control={control}/>}
                <section className="cm-over-card"><div className="cm-row"><h2>접수 마감 점검</h2>
                    <button className="cm-btn" onClick={()=>navigate('register')}>접수 명부 <ArrowRight size={16}/></button></div>
                    {checks.map(([name,detail,ok])=><div key={name} className="cm-check-row">
                        <span>{name}</span><b>{detail}</b><b className={ok?'cm-good':'cm-warn'}>{ok?'정상':'확인 필요'}</b></div>)}
                    <p>자동 점검 {issues}건 확인 필요 · 서면 {report.registered.length}명의 원본은 별도로 대조하세요.</p>
                </section>
            </div>
            {report.aggregate ? <section className="cm-over-card">
                <div className="cm-row"><h2>무기명 서면결의</h2>
                    <button className="cm-btn" onClick={()=>navigate('entry')}>개표 집계 입력 <ArrowRight size={16}/></button></div>
                <strong>서면 접수 {report.registered.length}명</strong>
                <p>개인별 개표를 생략합니다. 일반 안건마다 서면 합계를 접수 인원과 대조하세요.</p>
            </section> : <section className="cm-over-card">
                <div className="cm-row"><h2>서면 개표 진행률</h2>
                    <button className="cm-btn" onClick={()=>navigate('count')}>서면 개표 <ArrowRight size={16}/></button></div>
                {total ? <>
                    <strong className="text-xl">{report.complete} / {total}명 완료 · {percent}%</strong>
                    <progress className="cm-progress" value={report.complete} max={total} aria-label="서면 개표 완료 인원"/>
                    <p>미입력·보류 {report.remaining}건 · 기명 안건 기준</p>
                    {pending.length===0 && <b className="cm-good"><ClipboardCheck className="inline" size={18}/> 입력 완료</b>}
                    {pending.map(m=><button key={m.id} className="cm-pending-member" onClick={()=>openWritten({id:m.id,label:m.label})}>
                        <strong>{m.label}</strong>
                        <span className="cm-written-state" data-progress={m.progress.kind}>{m.progress.label} {m.progress.pending}건</span><ArrowRight size={15}/>
                    </button>)}
                </>:<p>현재 입력할 기명 서면결의서가 없습니다.</p>}
            </section>}
        </div>
    </main>;
}
