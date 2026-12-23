'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getExcludedMemberIds, useStore } from '@/lib/store';
import { buildTallyAudit } from '@/lib/tallyCalculations';
import { canDecide, canEnter, columns, duties, inspectCount, modes } from '@/lib/countSheet';
import './countSheet.css';

async function request(mid, action='read', data={}) {
    const result = await supabase.rpc('votecast_count_sheet',{p_mid:mid,p_action:action,p_data:data});
    if (result.error) throw new Error(result.error.code==='PGRST202'
        ? '개표 집계 입력용 DB 업데이트가 필요합니다. (20261223133203)' : result.error.message);
    return result.data;
}

export function useCountStatus(mid,tab) {
    const [status,setStatus]=useState(null);
    useEffect(()=>{
        if (!mid || !['verify','certificate','manual'].includes(tab)) return;
        let cancelled=false;
        request(mid,'status').then(data=>{
            if (!cancelled) setStatus({mid,...data});
        }).catch(()=>{ /* Existing installations can still use the original workflow. */ });
        return ()=>{ cancelled=true; };
    },[mid,tab]);
    return status?.mid===mid ? status : null;
}

function Assignment({board,names,save,busy}) {
    const [operators,setOperators]=useState([]);
    const [error,setError]=useState('');
    const [staff,setStaff]=useState(board.assignment || {});
    const [mode,setMode]=useState(board.mode || 'solo');
    useEffect(()=>{
        supabase.rpc('votecast_operators',{p_email:null}).then(({data,error})=>{
            if (error) setError(error.message);
            else setOperators(data.filter(u=>u.role==='commission' && u.verified));
        });
    },[]);
    const roles=mode==='solo'?['chair']:['chair','first','second'];
    const valid=roles.every(k=>operators.some(o=>o.id===staff[k])) && new Set(roles.map(k=>staff[k])).size===roles.length
        && (mode!==board.mode || roles.some(k=>staff[k]!==board.assignment?.[k]));
    return <details open={!board.enabled} className="cs-assign">
        <summary>총회별 집계 방식과 담당자 · {board.enabled?modes[board.mode]:'미배정'}</summary>
        <fieldset className="cs-modes">
            <legend>집계 방식</legend>
            {Object.entries(modes).map(([key,label])=><label key={key}>
                <input type="radio" name="count-mode" checked={mode===key} onChange={()=>setMode(key)}/>{label}
            </label>)}
        </fieldset>
        <p>{mode==='solo'?'위원장만 입력·확정하고, 주변 위원이 원본을 호명하고 화면과 대조합니다.':'두 위원이 제출한 표수가 일치해야 확정할 수 있습니다.'}
            {' '}인증된 선관위 계정 {roles.length}개의 로그인 이메일을 확인하세요.</p>
        <div className="cs-line">
            {roles.map((k,i)=><label key={k}>{duties[k]} {names?.[i]?.name}
                <select value={staff[k] || ''} onChange={e=>setStaff({...staff,[k]:e.target.value})}>
                    <option value="">계정 선택</option>
                    {operators.map(o=><option key={o.id} value={o.id}>{o.email}</option>)}
                </select>
            </label>)}
            <button className="cs-primary" disabled={busy || !valid}
                onClick={()=>{if (confirm(modes[mode]+' 방식으로 배정할까요?'+(board.enabled?' 변경 시 미확정 안건은 다시 입력해야 합니다.':'')))
                    save('assign',{mode,...Object.fromEntries(roles.map(k=>[k,staff[k]])),generation:board.generation});}}>배정 저장</button>
        </div>
        {error && <p role="alert">{error}</p>}
    </details>;
}

const triple = v => v ? [v.yes,v.no,v.abstain].join(' / ') : '—';
function History({history,close}) {
    const dialog=useRef(null);
    useEffect(()=>{
        const element=dialog.current;
        element.showModal();
        return ()=>element.close();
    },[]);
    return <dialog ref={dialog} className="cs-history" aria-label="제출·수정 이력" onCancel={close}>
        <div className="cs-line"><b>{history.title} · 제출·수정 이력</b><button onClick={close}>닫기</button></div>
        {!history.events.length && <p>조회할 기록이 없습니다.</p>}
        {history.events.map(e=>{
            const v=e.details.votes || e.details;
            return <p key={e.id}>{new Date(e.at).toLocaleString('ko-KR')} · {duties[e.duty]} · {e.actor || '이전 계정'}
                {' · '}{triple(v)}{v.issued!=null && ' (교부 '+v.issued+' · 회수 '+v.returned+' · 중 무효 '+v.invalid+')'}
                {e.details.review?.witnessed && ' · 원본 대조 및 현장 검산 확인'}
                {e.details.reason && ' · '+e.details.reason}</p>;
        })}
    </dialog>;
}

function FieldReview({item,close,approve,disabled}) {
    const dialog=useRef(null);
    const [original,setOriginal]=useState(false);
    const [witnessed,setWitnessed]=useState(false);
    const {row,server,votes,total,fixed,values,resultLabel}=item;
    useEffect(()=>{
        const element=dialog.current;
        element.showModal();
        return ()=>element.close();
    },[]);
    return <dialog ref={dialog} className="cs-review" aria-labelledby="cs-review-title" onCancel={close}>
        <small>현장 검산 · 최종 확정</small>
        <h2 id="cs-review-title">{row.title}</h2>
        <p>{item.contest?'득표 / 미선택':'찬성 / 반대'} / 기권·무효 순서로 원본과 대조하세요.</p>
        <dl>
            {!row.agenda.secret_ballot && <><dt>{row.isElection?'우편':'서면'}</dt><dd>{triple(fixed)}</dd></>}
            <dt>{row.agenda.secret_ballot?'통합 개표':'현장'}</dt><dd>{triple(values)}</dd>
            <dt>교부 / 회수 / 중 무효</dt><dd>{values.issued} / {values.returned} / {values.invalid}</dd>
            <dt>최종 집계</dt><dd>{triple(votes)}</dd>
            <dt>{row.isElection?'선거 참여':'출석'} / 표수 차이</dt><dd>{total}명 / {item.diff}표</dd>
        </dl>
        <p>{row.thresholdLabel}</p>
        <strong>{item.contest?'득표 검산':'의결 결과'} · {resultLabel}</strong>
        <p>{item.decision.vote_snapshot.declaration}</p>
        <label><input type="checkbox" checked={original} onChange={e=>setOriginal(e.target.checked)}/>개표 원본과 대조하였습니다.</label>
        <label><input type="checkbox" checked={witnessed} onChange={e=>setWitnessed(e.target.checked)}/>현장 선관위원이 화면의 표수를 검산하였습니다.</label>
        <div className="cs-line">
            <button onClick={close}>다시 입력</button>
            <button className="cs-primary" disabled={disabled || !original || !witnessed}
                onClick={()=>approve(item,{original,witnessed,sequence:server.seq})}>최종 확정</button>
        </div>
    </dialog>;
}

function CountRow({item,editable,review,busy,change,save,show,decide,disconnected}) {
    const {row,stats,server,values,votes,diff,fixed,issue,status,stale,submission,decision,resultLabel,total,contest}=item;
    const frozen=row.frozen;
    const mismatch=status==='검산 불일치';
    const hasDraft=status==='입력 중';
    const [reviewing,setReviewing]=useState(false);
    const input=editable && !frozen;
    return <article className="cs-row" data-color={issue || mismatch?'warn':frozen || server.matched && !hasDraft?'ok':''}>
        <div className="cs-heading">
            <strong>{row.title}</strong>
            <small>{row.thresholdLabel}</small>
            <small>{row.agenda.secret_ballot?'무기명 통합':row.isElection?'우편':'서면'} {triple(fixed)} · {row.agenda.secret_ballot?'개표':'현장'} 기준 {stats.onsite ?? total-fixed.yes-fixed.no-fixed.abstain}표</small>
        </div>
        <div className="cs-numbers">
            {Object.entries(columns).map(([key,label])=><label key={key}>
                {contest && key==='yes'?'득표':contest && key==='no'?'미선택':label}
                {input ? <input aria-label={row.title+' '+label} inputMode="numeric" autoComplete="off" enterKeyHint="next"
                    disabled={!!stale || busy} value={values[key] ?? ''} maxLength={8}
                    onFocus={e=>e.target.select()}
                    onChange={e=>{if (/^\d*$/.test(e.target.value)) change(item,{...values,[key]:e.target.value});}}
                    onKeyDown={e=>{
                        if (e.key!=='Enter') return;
                        e.preventDefault();
                        const fields=[...e.currentTarget.closest('.cs-grid').querySelectorAll('input:enabled')];
                        fields[fields.indexOf(e.currentTarget)+1]?.focus();
                    }}/> : <b>{values[key] ?? '—'}</b>}
            </label>)}
        </div>
        <div className="cs-sum">
            <strong>{triple(votes)}</strong>
            <small>합계 {diff==null?'—':total+diff} / {total}표 {diff ? '('+(diff>0?'+':'')+diff+')':''}</small>
            {resultLabel && <b>{frozen?'':'예상 '}{resultLabel}</b>}
        </div>
        <div className="cs-state">
            <b>{status}</b>
            {issue && <span>{issue}</span>}
            {input && hasDraft && <div>
                <button disabled={busy || disconnected || !submission} onClick={()=>save('submit',{[row.id]:submission})}>제출</button>
                <button disabled={busy} onClick={()=>change(item,null)}>되돌리기</button></div>}
            {review && (frozen || server.matched || (server.chairSubmitted && !hasDraft)) &&
                <button className={frozen?'':'cs-primary'} disabled={busy || disconnected || (!frozen && !decision)}
                    onClick={()=>server.chairSubmitted && !frozen ? setReviewing(true) : decide(item)}>
                    {frozen?'확정 취소':server.chairSubmitted?'현장 검산':'최종 확정'}</button>}
            {reviewing && decision && review && server.chairSubmitted &&
                <FieldReview key={server.basis+':'+server.seq} item={item} close={()=>setReviewing(false)}
                    disabled={busy || disconnected} approve={(entry,checks)=>{setReviewing(false);decide(entry,checks);}}/>}
            <button className="cs-link" onClick={()=>show(row)}>이력</button>
        </div>
    </article>;
}

function Grid({board,audit,mid,save,busy,storageKey,decide,disconnected}) {
    const {state}=useStore();
    const [drafts,setDrafts]=useState(()=>{
        try { return JSON.parse(sessionStorage.getItem(storageKey)) || {}; } catch { return {}; }
    });
    const [warning,setWarning]=useState('');
    const [filter,setFilter]=useState('all');
    const [history,setHistory]=useState(null);
    const editable=canEnter(board);
    const review=canDecide(board);
    const solo=board.mode==='solo';
    const items=audit.agendaResults.filter(row=>board.rows[row.id]).map(row=>
        inspectCount(row,board.rows[row.id],drafts[row.id],audit.electionAgendas,state.ballotErrors?.[row.id]));
    const problems=items.filter(item=>item.issue || item.status==='검산 불일치');
    const done=items.filter(i=>i.row.frozen).length;
    const ready=items.filter(i=>i.decision).length;
    const toSend=Object.fromEntries(items.filter(i=>i.submission).map(i=>[i.row.id,i.submission]));
    const count=Object.keys(toSend).length;
    const visible=filter==='issues'?problems:items.filter(i=>filter==='all' || (filter==='pending' && !i.row.frozen)
        || (filter==='election' && i.row.isElection) || (filter==='regular' && !i.row.isElection));
    function store(next) {
        setDrafts(next);
        try {
            if (Object.keys(next).length) sessionStorage.setItem(storageKey,JSON.stringify(next));
            else sessionStorage.removeItem(storageKey);
            setWarning('');
        } catch { setWarning('브라우저 임시 저장이 차단됐습니다. 이 탭을 닫기 전에 제출하세요.'); }
    }
    function change({row,server},values) {
        const next={...drafts};
        if (values) next[row.id]={basis:server.basis,seq:server.seq,values};
        else delete next[row.id];
        store(next);
    }
    async function submit(action,entries) {
        if (await save(action,entries)) {
            const next={...drafts};
            for (const id of Object.keys(entries)) delete next[id];
            store(next);
        }
    }
    async function show(row) {
        try {
            const events=await request(mid,'history',{id:row.id});
            setHistory({title:row.title,events});
        } catch(e) { setWarning(e.message); }
    }
    return <>
        <div className="cs-line cs-toolbar">
            <b>{duties[board.duty]}</b>
            <span>{solo?'현장 검산 대기':'검산 완료'} {solo?items.filter(i=>i.server.chairSubmitted && !i.row.frozen && !drafts[i.row.id]).length:ready} · 확정 {done} / {items.length}</span>
            <select aria-label="안건 필터" value={filter} onChange={e=>setFilter(e.target.value)}>
                <option value="all">전체 안건</option><option value="regular">일반 안건</option><option value="election">선거 후보</option>
                <option value="pending">미확정</option><option value="issues">확인 필요 ({problems.length})</option>
            </select>
            {editable && <button className="cs-primary" disabled={!count || busy || disconnected}
                onClick={()=>submit('submit',toSend)}>전체 중 입력 완료 {count}건 제출</button>}
        </div>
        {!board.active && <p role="alert">권한이 변경된 담당자가 있습니다. 관리자가 계정을 다시 배정해 주세요.</p>}
        {editable && <p>{solo?'위원장이 표수를 입력하고 제출한 뒤, 옆 위원과 원본을 대조해 현장 검산을 진행하세요.':'두 위원이 각자 원본을 보고 입력합니다.'} Enter로 다음 칸에 이동하세요. 무효는 기권·무효 합계에 포함합니다. 표가 없는 칸에는 0을 입력하세요.
            {Object.keys(drafts).length>0 && <b> 이 탭에 임시 저장 {Object.keys(drafts).length}건 · 제출 전까지 다른 기기에 반영되지 않습니다.</b>}</p>}
        {review && !solo && <p>두 위원의 제출값이 일치하면 확정할 수 있습니다. 결과 송출은 관리자가 진행합니다.</p>}
        {solo && board.admin && <p>배정된 위원장이 입력하고 현장 검산 후 확정합니다. 확정한 결과는 총회 운영 화면에서 송출하세요.</p>}
        {board.duty==='observer' && <p>입력 담당자로 배정되지 않은 계정입니다. 검산 진행 상황만 볼 수 있습니다.</p>}
        <p>표수 순서　찬성 / 반대 / 기권·무효　·　경선은 득표 / 미선택 / 기권·무효</p>
        {warning && <p role="alert">{warning}</p>}
        {history && <History history={history} close={()=>setHistory(null)}/>}
        <div className="cs-grid">
            {!visible.length && <p>표시할 안건이 없습니다.</p>}
            {visible.map(item=><CountRow key={[item.row.id,item.server.basis,item.server.seq].join(':')} {...{item,editable,review,busy,change,show,decide,disconnected}} save={submit}/>)}
        </div>
    </>;
}

export default function CountSheet({mid}) {
    const {state,actions}=useStore();
    const {agendas,members,attendance,writtenVotes,mailElectionVotes,voteData,dataConnectionError}=state;
    const audit=useMemo(()=>buildTallyAudit({meetingId:mid,agendas,members,attendance,writtenVotes,mailElectionVotes,
        inactiveMemberIds:getExcludedMemberIds(voteData,mid,agendas)}),
    [mid,agendas,members,attendance,writtenVotes,mailElectionVotes,voteData]);
    const [board,setBoard]=useState(null);
    const [error,setError]=useState('');
    const [sync,setSync]=useState('');
    const [notice,setNotice]=useState('');
    const [busy,setBusy]=useState(false);
    const serial=useRef(0);
    const refresh=useCallback(async()=>{
        const id=++serial.current;
        try {
            const next=await request(mid);
            if (id===serial.current) {setBoard(next);setSync('');}
        } catch(e) {
            if (id===serial.current) setSync(e.message);
        }
    },[mid]);
    useEffect(()=>{
        if (busy) return;
        let timeout;
        let stopped=false;
        async function poll() {
            if (!document.hidden) await refresh();
            if (!stopped) timeout=setTimeout(poll,6000);
        }
        void poll();
        window.addEventListener('online',refresh);
        return ()=>{ stopped=true; clearTimeout(timeout);window.removeEventListener('online',refresh); };
    },[refresh,busy]);
    async function save(action,data) {
        if (busy) return false;
        serial.current++;
        setBusy(true);setError('');setNotice('');
        try {
            const next=await request(mid,action,data);
            setBoard(next);setSync('');
            setNotice(action==='submit'?Object.keys(data).length+'건 제출 완료':'담당자 배정 완료');
            return true;
        } catch(e) { setError(e.message);return false; }
        finally { setBusy(false); }
    }
    async function decide({row,decision},checks) {
        const a=row.agenda;
        if (busy || dataConnectionError || sync) return;
        if (row.frozen) {
            const message=a.title+' 확정을 취소하면 '+(board.mode==='solo'?'위원장이':'두 위원이')+' 다시 입력해야 합니다.';
            decision={id:a.id,vote_snapshot:null};
            if (board.mode==='solo' || 'correction_reason' in a) {
                const reason=prompt(message+' 취소 사유를 입력하세요.')?.trim();
                if (!reason) return;
                decision.correction_reason=reason;
            } else if (!confirm(message+' 취소할까요?')) return;
        } else if (board.mode==='solo') {
            if (!decision || !checks?.original || !checks.witnessed) return;
            decision={...decision,vote_snapshot:{...decision.vote_snapshot,countReview:checks}};
        } else if (!decision || !confirm(decision.vote_snapshot.declaration+'\n\n이 결과를 최종 확정할까요?')) return;
        serial.current++;
        setBusy(true);setError('');setNotice('');
        try {
            const result=await actions.updateAgenda(decision,a.vote_revision);
            if (!result?.ok) throw result?.error || new Error('저장 실패');
            setNotice(a.title+' · '+(row.frozen?'확정 취소':'확정 완료'));
        } catch(e) { setError(e.message); }
        finally { setBusy(false); }
    }
    const stats=audit.meetingStats;
    const storageKey=board?.enabled && ['count-sheet',mid,board.generation,board.version,board.user].join(':');
    return <section className="count-sheet" aria-label="개표 집계 입력">
        <div className="cs-line">
            <h2>개표 집계 입력</h2>
            <span>재적 {audit.activeMembers.length}명　직접 {stats.direct} · 대리 {stats.proxy} · 서면 {stats.written}</span>
            <b>일반 출석 {stats.total}명　선거 참여 {stats.election}명</b>
            <button disabled={busy} onClick={refresh}>새로고침</button>
        </div>
        {(sync || dataConnectionError) && <p role="alert">{sync || dataConnectionError} {board?.enabled && '연결 상태를 확인하고 새로고침하세요.'}</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!board && !sync && <p>검산 기록을 불러오는 중입니다.</p>}
        {board?.admin && <Assignment key={board.generation || 'new'} names={voteData.certificateDefaults?.[mid]?.committeeMembers} {...{board,save}} busy={busy || !!sync || !!dataConnectionError}/>}
        {board && !board.enabled && <p>관리자가 선거 관리 → 개표 집계 입력에서 집계 방식과 담당자를 배정하면 시작됩니다.</p>}
        {board?.enabled && <Grid key={storageKey} {...{storageKey,board,audit,mid,save,decide}} busy={busy}
            disconnected={!!sync || !!dataConnectionError}/>}
    </section>;
}
