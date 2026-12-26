'use client';

import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, Circle, LockKeyhole, Move, Pencil, Search, TriangleAlert } from 'lucide-react';
import { usesPaperDesk, paperTotals } from '@/lib/paperIssue';
import { evaluateQuorum, scopeFor } from '@/lib/quorum';
import { countReviewLines } from '@/lib/studioCount';
import { canDecide, canEnter, columns, editCountField, countDifference, readCountDrafts, countAttendance, displacedCounts, duties, inspectCount } from '@/lib/countSheet';
import './countSheet.css';
import ApprovalPanel, { ApprovalTable } from './ApprovalPanel';
import { approvalLines, approvalSummary, candidates } from '@/lib/jointApproval';

const triple = v => v ? [v.yes,v.no,v.abstain].join(' / ') : '—';
const combinedLabel = stats => stats.fixedAttendanceCount==null ? stats.total+'명' :
    '우편 '+stats.fixedAttendanceCount+'명 + 현장 '+stats.direct+'명 = '+stats.total+'명';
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
                {' · '}{v.candidates ? approvalSummary(v) : v.written_kim_yes!=null ?
                    candidates.map(c=>c.name+' 서면 '+approvalLines(v,'written',c.id)+' · 현장 '+approvalLines(v,'onsite',c.id)).join(' / ')
                    : triple(v)}{v.issued!=null && ' ('+history.basisLabel+' '+v.issued+' · 투표수 '+v.returned+' · 중 무효 '+v.invalid+')'}
                {v.writtenYes!=null && ' · 서면 찬성 '+v.writtenYes+' / 반대 '+v.writtenNo+' / 무효 '+v.writtenInvalid+' / 기권 '+v.writtenAbstain}
                {e.details.review?.witnessed && ' · 원본 대조 및 현장 검산 확인'}
                {e.details.reason && ' · '+e.details.reason}</p>;
        })}
    </dialog>;
}

// Keep the native modal and move its top-left corner within the viewport.
function placeReview(panel,left,top) {
    if (!panel?.open) return;
    const {width,height}=panel.getBoundingClientRect();
    const x=document.documentElement.clientWidth-width;
    const y=document.documentElement.clientHeight-height;
    const fit=(value,space)=>space<=16 ? space/2 : Math.min(space-8,Math.max(8,value ?? space/2));
    Object.assign(panel.style,{
        position:'fixed',margin:'0',right:'auto',bottom:'auto',
        left:fit(left,x)+'px',top:fit(top,y)+'px'
    });
}

function ReviewHandle({rehearsal,title}) {
    const handle=useRef(null);
    useEffect(()=>{
        const bar=handle.current;
        const panel=bar.closest('dialog');
        let drag=null;
        function start(event) {
            if (event.button!==0 || event.target.closest('button')) return;
            event.preventDefault();
            const {left,top}=panel.getBoundingClientRect();
            drag={x:event.clientX-left,y:event.clientY-top,id:event.pointerId};
            bar.focus({preventScroll:true});
            bar.classList.add('is-moving');
        }
        function slide(event) {
            if (!drag || drag.id!==event.pointerId) return;
            placeReview(panel,event.clientX-drag.x,event.clientY-drag.y);
        }
        function stop(event) {
            if (!drag || (event.type!=='blur' && drag.id!==event.pointerId)) return;
            drag=null;
            bar.classList.remove('is-moving');
        }
        function fit() {
            if (!panel.style.left) return;
            const {left,top}=panel.getBoundingClientRect();
            placeReview(panel,left,top);
        }
        // Track the entire gesture even when the pointer leaves the title or
        // the browser releases pointer capture during a drag.
        const listeners=new AbortController();
        const options={capture:true,signal:listeners.signal};
        bar.addEventListener('pointerdown',start,options);
        window.addEventListener('pointermove',slide,options);
        window.addEventListener('pointerup',stop,options);
        window.addEventListener('pointercancel',stop,options);
        window.addEventListener('blur',stop,{signal:listeners.signal});
        window.addEventListener('resize',fit,{signal:listeners.signal});
        const observer=new ResizeObserver(fit);
        observer.observe(panel);
        return ()=>{listeners.abort();observer.disconnect();};
    },[]);

    function align(side) {
        const panel=handle.current.closest('dialog');
        placeReview(panel,side==='left'?0:side==='right'?Infinity:undefined);
    }
    function keyDown(event) {
        if (event.target!==event.currentTarget) return;
        const panel=handle.current.closest('dialog');
        const {left:x,top:y}=panel.getBoundingClientRect();
        const step=event.shiftKey?48:12;
        const directions={ArrowLeft:[x-step,y],ArrowRight:[x+step,y],ArrowUp:[x,y-step],ArrowDown:[x,y+step],Home:[]};
        if (!Object.hasOwn(directions,event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        placeReview(panel,...directions[event.key]);
    }
    return <div ref={handle} className="cs-review-handle" tabIndex={0} role="group"
        aria-label="검산 창 이동. 방향키로 이동하고 Home 키로 가운데로 되돌립니다."
        onDoubleClick={event=>{if (!event.target.closest('button')) align('center');}} onKeyDown={keyDown}>
        <small>{rehearsal && '리허설 · '}현장 검산 · 최종 확정</small>
        <div role="group" aria-label="검산 창 위치" className="cs-review-positions">
            <button type="button" onClick={()=>align('left')}>왼쪽</button>
            <button type="button" onClick={()=>align('center')}>가운데</button>
            <button type="button" onClick={()=>align('right')}>오른쪽</button>
        </div>
        <h2 id="cs-review-title">{title}<span aria-hidden="true"><Move size={16}/>이동</span></h2>
    </div>;
}

function ReviewTotals({item}) {
    const {row,total,contest,values,basisLabel,resultLabel}=item;
    const lines=countReviewLines(item);
    const final=lines.at(-1);
    const matched=lines.every(line=>line.difference===0);
    const rate=total>0 ? (100*final.yes/total).toFixed(1)+'%' : '—';
    return <>
        <h3>개표 집계 결과 <span>단위 · 표</span></h3>
        <table className="cs-review-table" aria-label="개표 집계 결과">
            <thead><tr><th scope="col">구분</th><th scope="col">{contest?'득표':'찬성'}</th>
                <th scope="col">{contest?'미선택':'반대'}</th><th scope="col">기권</th><th scope="col">무효</th><th scope="col">합계</th></tr></thead>
            <tbody>{lines.map(line=><tr key={line.label}>
                <th scope="row">{line.label}</th><td>{line.yes}</td><td>{line.no}</td>
                <td>{line.abstain}</td><td>{line.invalid}</td><td>{line.total}</td>
            </tr>)}</tbody>
        </table>
        <h3>검산 결과 <span className={matched?'cs-good':'cs-warn'}>{matched?'표수 일치':'표수 확인 필요'}</span></h3>
        <div className="cs-review-check">
            <span>{row.isElection?'선거 참여':'출석'} <b>{total}명</b></span>
            <span>총 투표수 <b>{final.total}표</b></span>
            <span>차이 <b>{final.difference}표</b></span>
        </div>
        {row.isElection && row.agenda.secret_ballot && <p>비밀투표 · {combinedLabel(item.stats)}</p>}
        <div className="cs-review-basis">{basisLabel} {values.issued}{item.reference?'표':'명'} · {row.agenda.secret_ballot?'통합':'현장'} 투표수 {values.returned}표</div>
        <h3>{contest?'득표 검산':'의결 결과'} <span className={resultLabel==='가결'?'cs-good':''}>{resultLabel}</span></h3>
        <div className="cs-review-result">
            <span>{row.thresholdLabel}</span>
            <b>{contest?'득표':'찬성'} {final.yes}표 ({rate})</b>
        </div>
    </>;
}

function FieldReview({item,close,approve,disabled}) {
    const dialog=useRef(null);
    const [original,setOriginal]=useState(false);
    const [witnessed,setWitnessed]=useState(false);
    const {row,server,votes,values,resultLabel}=item;
    useEffect(()=>{
        const element=dialog.current;
        element.showModal();
        return ()=>element.close();
    },[]);
    return <dialog ref={dialog} className={'cs-review cs-field-review'+(item.approval?' cs-joint-review':'')} aria-labelledby="cs-review-title" onCancel={close}>
        <ReviewHandle rehearsal={server.rehearsal} title={row.title}/>
        {item.approval ? <>
            <p>찬성 / 반대 / 기권·무효 순서로 원본과 대조하세요.</p>
            {item.approval.groups.map(g=><p key={g.source}>{g.label} 교부 / 회수　{g.papers.map(p=>p.name+' '+p.issued+' / '+p.returned).join(' · ')}</p>)}
            <ApprovalTable votes={votes} counts={values}/>
            <p>{row.thresholdLabel}</p>
            <strong>의결 결과 · {resultLabel}</strong>
        </> : <ReviewTotals item={item}/>}
        <h3>의장 선포문</h3>
        <p className="whitespace-pre-line break-keep">{item.decision.vote_snapshot.declaration}</p>
        <h3>최종 확인</h3>
        <label><input type="checkbox" checked={original} onChange={e=>setOriginal(e.target.checked)}/>
            {row.isElection && row.agenda.secret_ballot?'우편·현장 수량을 확인하고 무기명 통합 개표 원본과 대조했습니다.':'개표 원본과 대조하였습니다.'}</label>
        <label><input type="checkbox" checked={witnessed} onChange={e=>setWitnessed(e.target.checked)}/>현장 선관위원이 화면의 표수를 검산하였습니다.</label>
        <div className="cs-line">
            <button onClick={close}>다시 입력</button>
            <button className="cs-primary" disabled={disabled || !original || !witnessed}
                onClick={()=>approve(item,{original,witnessed,sequence:server.seq})}>{server.rehearsal?'연습 결과 확정':'최종 확정'}</button>
        </div>
    </dialog>;
}

function AttendanceTarget({label,count,target}) {
    return <strong className={count>=target?'cs-good':'cs-warn'}>
        {label} {count}/{target}명 · {count>=target?'충족':(target-count)+'명 부족'}
    </strong>;
}

function AttendanceSummary({audit,current,selected,papers,mode,disconnected,children}) {
    const joint=audit.agendaResults.some(r=>r.jointApproval);
    const {opening,total,direct,proxy,written,election,onsite,mail}=current;
    const stats=selected?.stats;
    const scope=scopeFor(stats?.quorumScope || selected?.row.agenda.type);
    const pending=disconnected || (selected && !selected.row.frozen && selected.server.revision!==selected.row.agenda.vote_revision);
    const vote=selected && !selected.row.frozen && !pending &&
        evaluateQuorum(scope,stats,stats.totalMembers,stats.quorumRule);
    const [seen,setSeen]=useState(current);
    const changes=Object.entries({total:'일반 출석',direct:'직접',proxy:'대리',written:'서면',election:'선거 참여',onsite:'현장',mail:'우편'})
        .filter(([key])=>seen[key]!==current[key])
        .map(([key,name])=>name+' '+seen[key]+' → '+current[key]+'명');
    const label={open:'접수 중 · 자동 연동',closed:'접수 마감',fixed:'출석 고정',manual:'가상 출석'};
    return <div className="cs-attendance" aria-live="polite">
        <div className="cs-roster">
            <strong>현장 {direct+proxy}명 <span>(직접 {direct}명 · 대리 {proxy}명)</span></strong>
            <strong>서면 {written}명</strong>
        </div>
        <div className="cs-targets">
            {pending ? <b className="cs-warn">출석 기준 동기화 대기</b> :
                !opening.members || (vote && !vote.members) ? <b className="cs-warn">재적 인원 확인 필요</b> : <>
                    <AttendanceTarget label="개회 출석" count={opening.included} target={opening.target}/>
                    {vote && (scope!=='majority' || vote.target!==opening.target || vote.included!==opening.included) &&
                        <AttendanceTarget label={scope==='election'?'선거 참여':scope==='twoThirds'?'특별결의 출석':'의결 출석'}
                            count={vote.included} target={vote.target}/>}
                    {vote && vote.directTarget>0 &&
                        <AttendanceTarget label={'의결 시 직접 참석 (재적 '+vote.directPercent+'%)'} count={vote.direct} target={vote.directTarget}/>}
                </>}
        </div>
        <details className="cs-management">
            <summary>집계 관리</summary>
            <div className="cs-line cs-toolbar">
                <b>{label[mode] || '접수 대기'}</b>
                <span>재적 {audit.activeMembers.length}명 · 일반 출석 {total}명 (직접 {direct} · 대리 {proxy} · 서면 {written})</span>
                {audit.electionAgendas.length>0 && <span>선거 참여 <b>{election}명</b> (현장 {onsite} · 우편 {mail})</span>}
                {papers && <span>현장 배부　{joint?'제6호 감사·대의원 개별 검산':<>제6호 선거 <b>{papers.election}부</b></>}
                    {!joint && papers.election!==onsite && <b className="text-amber-800"> · 현장 선거 참여와 배부 기록 대조 필요</b>}</span>}
                {children}
            </div>
        </details>
        {changes.length>0 && <div className="cs-delta">
            <span>{changes.join(' · ')}. 입력값은 유지됩니다. 변경된 안건을 재검산하세요.</span>
            <button onClick={()=>setSeen(current)}>변경 확인</button>
        </div>}
    </div>;
}

function EditSubmission({title,disabled,start}) {
    const dialog=useRef(null);
    return <>
        <button disabled={disabled} onClick={()=>dialog.current.showModal()}><Pencil size={16}/>집계 수정</button>
        <dialog ref={dialog} className="cs-review" aria-labelledby="cs-edit-title" aria-describedby="cs-edit-info">
            <small>{title}</small>
            <h2 id="cs-edit-title">제출한 개표 집계를 수정하시겠습니까?</h2>
            <p id="cs-edit-info">수정한 표수는 다시 제출해야 반영됩니다. 기존 제출 기록은 이력에 남습니다.</p>
            <div className="cs-line">
                <button onClick={()=>dialog.current.close()}>취소</button>
                <button className="cs-primary" disabled={disabled} onClick={()=>{dialog.current.close();start();}}>수정 시작</button>
            </div>
        </dialog>
    </>;
}

function CountRow({item,papers,editable,review,busy,change,save,show,decide,disconnected,previous,next,navigate}) {
    const {row,stats,server,values,votes,diff,fixed,issue,status,stale,submission,decision,resultLabel,total,contest}=item;
    const {reference,basisLabel,countWarning,submitted,hasDraft}=item;
    const frozen=row.frozen;
    const mismatch=status==='검산 불일치';
    const [reviewing,setReviewing]=useState(false);
    // Unlocking alone must not create a draft eligible for batch submission.
    const [editStarted,setEditStarted]=useState(false);
    const editing=submitted && editable && (editStarted || hasDraft);
    const locked=submitted && !editing;
    const input=editable && !frozen && !locked;
    const canSubmit=input && submission && !busy && !disconnected;
    const statusLabel=issue && (hasDraft || status==='미입력') ? '확인 필요'
        : editing ? '수정 중' : canSubmit && !issue ? '제출 가능' : status;
    const [expanded,setExpanded]=useState({});
    const panel=useRef(null);
    useEffect(()=>{
        if (editStarted) panel.current?.querySelector('input:enabled')?.focus();
    },[editStarted]);
    function cancelEdit() {
        setEditStarted(false);
        setExpanded({});
        if (hasDraft) change(item,null);
    }
    function fields(group,prefix='') {
        return Object.entries(group).map(([key,label])=>key==='issued' ?
            <div key={key} className="cs-balance cs-basis">
                <span>{basisLabel}</span>
                <output aria-label={row.title+' '+basisLabel}>{values.issued ?? '—'}</output>
            </div> : <label key={key}>
            <span>{contest && key==='yes'?'득표':contest && key==='no'?'미선택':label}
                {input && item.automatic[key] && values[key]!=='' && <small className="cs-auto">자동</small>}
            </span>
            {input ? <input aria-label={row.title+' '+prefix+label} inputMode="numeric" autoComplete="off" enterKeyHint="next"
                disabled={!!stale || busy} value={values[key] ?? ''} maxLength={8}
                onFocus={e=>e.target.select()}
                onChange={e=>{
                    if (!/^\d*$/.test(e.target.value)) return;
                    setEditStarted(false);
                    change(item,editCountField(item,key,e.target.value));
                }}
                onKeyDown={e=>{
                    if (e.key!=='Enter' || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    const fields=[...e.currentTarget.closest('.cs-row').querySelectorAll('input:enabled')];
                    fields[fields.indexOf(e.currentTarget)+(e.shiftKey?-1:1)]?.focus();
                }}/> : <b>{values[key] ?? '—'}</b>}
        </label>);
    }
    function regularFields(written) {
        const prefix=written?'서면 ':'현장 ';
        const key=written?'writtenInvalid':'invalid';
        const invalid=values[key] ?? 0;
        const combined=written ? item.writtenOther : values.abstain;
        const open=!!expanded[key];
        return <div className="cs-regular">
            <div className="cs-numbers cs-four">
                {written ? <div className="cs-balance">
                    <span>투표수{input && <small className="cs-auto">자동</small>}</span>
                    <output aria-label={row.title+' 서면 투표수'}>{stats.fixedAttendanceCount ?? '—'}</output>
                </div> : fields({returned:'투표수'},prefix)}
                {fields(written?{writtenYes:'찬성',writtenNo:'반대'}:{yes:'찬성',no:'반대'},prefix)}
                <div className="cs-balance">
                    <span>기권·무효{input && <small className="cs-auto">자동</small>}</span>
                    <output aria-label={row.title+' '+prefix+'기권·무효'}>{combined==null || combined===''?'—':combined}</output>
                </div>
            </div>
            {input ? <div className="cs-breakdown">
                {open && <div className="cs-numbers">{fields({[key]:'중 무효'},prefix)}</div>}
                <button type="button" aria-label={row.title+' '+prefix+(open?'무효표 접기':'무효표 입력')} aria-expanded={open} onClick={()=>setExpanded(current=>({...current,[key]:!current[key]}))}>
                    {open?'접기':Number(invalid)>0?'중 무효 '+invalid+'표 · 수정':'+ 무효표 입력'}
                </button>
            </div> : combined!=null && combined!=='' && <small className="cs-breakdown">중 무효 {invalid}표</small>}
        </div>;
    }
    function subtotal(label,quantity,difference,combined,invalid,warning) {
        const over=combined!=null && combined!=='' && Number(invalid)>Number(combined);
        return <div className="cs-subtotal"><strong>{label}</strong>
            <b>{quantity}</b>
            {!warning && (over || difference!=null) && <span data-match={!over && difference===0}>
                {!over && difference===0 && <CheckCircle2 size={16}/>}{over?'무효표 수 초과':countDifference(difference)}</span>}
        </div>;
    }
    const basis=basisLabel==='현장 참석자'?'참석자 '+(values.issued ?? '—')+'명':basisLabel+' '+(values.issued ?? '—')+'표';
    const regularPanel = item.regular && <div className="cs-separated">
        {item.aggregate && <div className="cs-written">
            {subtotal('서면결의','참여자 '+(stats.fixedAttendanceCount ?? '—')+'명',item.writtenDiff,item.writtenOther,values.writtenInvalid)}
            {regularFields(true)}
        </div>}
        <div className="cs-onsite">
            {subtotal('현장',basis,item.onsiteDiff,values.abstain,values.invalid,countWarning)}
            {regularFields(false)}
            {countWarning && !frozen && <div className="cs-warning"><TriangleAlert size={20}/>{countWarning}</div>}
            <Image className="cs-art" src="/committee-count.webp" width={328} height={263} alt="" unoptimized/>
        </div>
    </div>;
    return <article ref={panel} id={'count-row-'+row.id} tabIndex={-1} className="cs-row" aria-label={row.title}>
        <div className="cs-heading">
            <h3>{row.title}</h3>
            <small>{frozen?'확정 당시 기준':'의결 기준'}　{row.thresholdLabel}</small>
            {!item.aggregate && <small>{row.agenda.secret_ballot ? '무기명 통합 · '+(row.isElection ? combinedLabel(stats) : total+'표') :
                (row.isElection?'우편':'서면')+' '+triple(fixed)+' · 현장 기준 '+(stats.onsite ?? total-fixed.yes-fixed.no-fixed.abstain)+'표'}</small>}
            {reference && <small>{'제6호 선거용지 배부 '+papers.election+'부'}
                {row.isElection && row.agenda.secret_ballot && ' + 우편 '+papers.mail+'부'}
                {!!reference.unknown && <b className="text-amber-800"> · 미확인 {reference.unknown}명</b>}</small>}
            {!item.regular && countWarning && !frozen && issue!==countWarning && <small className="text-amber-800">{countWarning}</small>}
        </div>
        {(locked || frozen) && <div className="cs-lock" role="status">
            <LockKeyhole size={18}/>
            <div><strong>{frozen?'최종 확정':'제출 완료'} · 입력 잠금</strong>
                {locked && editable && <span>{server.chairSubmitted
                    ? '표수를 바꾸려면 ‘집계 수정’을 누르세요. 맞으면 현장 검산 후 최종 확정하세요.'
                    : '수정하려면 ‘집계 수정’을 누르세요.'}</span>}
            </div>
        </div>}
        {editing && !stale && <div className="cs-lock cs-editing" role="status">
            <Pencil size={18}/><div><strong>집계 수정 중</strong><span>표수를 확인한 뒤 ‘수정 제출’을 누르세요.</span></div>
        </div>}
        {item.approval ? <ApprovalPanel {...{item,input,change,busy}}/> :
            item.regular ? regularPanel : <div className="cs-numbers">{fields(columns)}</div>}
        {!item.approval && <div className="cs-sum">
            <strong>현재 합계　<b>{votes?total+diff:'—'} / {total}표</b></strong>
            <span>{contest?'득표':'찬성'} <b>{votes?.yes ?? '—'}</b></span>
            <span>{contest?'미선택':'반대'} <b>{votes?.no ?? '—'}</b></span>
            <span>기권·무효 <b>{votes?.abstain ?? '—'}</b></span>
            {item.aggregate && votes && !issue && <small>기권 {votes.abstain-Number(values.writtenInvalid)-Number(values.invalid)} · 무효 {Number(values.writtenInvalid)+Number(values.invalid)}</small>}
            {row.isElection && row.agenda.secret_ballot && votes && values.invalid!=null &&
                <small>기권 {votes.abstain-values.invalid} · 무효 {values.invalid}</small>}
            {resultLabel && <b>{frozen?'':'예상 '}{resultLabel}</b>}
        </div>}
        <div className="cs-state">
            <button disabled={!previous} onClick={()=>navigate(previous)}><ArrowLeft size={17}/>이전 안건</button>
            <button className="cs-link" onClick={()=>show(item)}>이력</button>
            {input && (hasDraft || editing) && <button className="cs-link" disabled={busy} onClick={cancelEdit}>{editing?'수정 취소':'되돌리기'}</button>}
            <b className={issue || mismatch?'cs-warn':canSubmit?'cs-good':''}>{issue && !(item.regular && issue===countWarning)?issue:statusLabel}</b>
            {locked && editable && <EditSubmission title={row.title} disabled={busy || disconnected || server.revision!==row.agenda.vote_revision}
                start={()=>setEditStarted(true)}/>}
            {input && (hasDraft || editing || status==='미입력') && <>
                {stale ? <button disabled={busy || disconnected || server.revision!==row.agenda.vote_revision}
                    onClick={()=>{
                        if (server.counts && !server.rehearsal && !confirm('최근 제출된 표수가 있습니다. 이 탭의 입력값으로 다시 검산할까요?')) return;
                        change(item,{values,automatic:item.automatic,autoReturned:item.autoReturned});
                    }}>입력값 유지·재검산</button> :
                    <button className={canSubmit?'cs-primary':''} disabled={!canSubmit} onClick={()=>save('submit',{[row.id]:submission})}>{item.approval?'3명 일괄 ':''}{editing?'수정 제출':'제출'}</button>}
            </>}
            {input && server.rehearsal && !hasDraft && !server.chairSubmitted && server.counts &&
                <button disabled={busy || disconnected} onClick={()=>change(item,{values,automatic:item.automatic,autoReturned:item.autoReturned})}>{server.needsRecheck?'입력값 유지·재검산':'기존 표수로 다시 입력'}</button>}
            {review && (frozen || (!editing && !hasDraft && (server.matched || server.chairSubmitted))) &&
                <button className={frozen?'':'cs-primary'} disabled={busy || disconnected || (!frozen && !decision)}
                    onClick={()=>server.chairSubmitted && !frozen ? setReviewing(true) : decide(item)}>
                    {frozen?'확정 취소':server.chairSubmitted?'현장 검산':'최종 확정'}</button>}
            {reviewing && !editing && decision && review && server.chairSubmitted &&
                <FieldReview key={server.basis+':'+server.seq} item={item} close={()=>setReviewing(false)}
                    disabled={busy || disconnected} approve={(entry,checks)=>{setReviewing(false);decide(entry,checks);}}/>}
            <button className="cs-primary" disabled={!next} onClick={()=>navigate(next)}>다음 안건<ArrowRight size={17}/></button>
        </div>
    </article>;
}

function CountGuide({board,editable,review,items,rehearsal}) {
    const solo=board.mode==='solo';
    const regular=items.some(i=>i.regular);
    const aggregate=items.some(i=>i.aggregate);
    const secret=items.some(i=>i.row.isElection && i.row.agenda.secret_ballot);
    return <details className="cs-guide">
        <summary>
            {editable?'입력 안내':'검산 안내'}
        </summary>
        <div className="cs-guide-body">
            <section>
                <h3>개회와 의결 기준</h3>
                <p>현장 인원은 직접 참석과 대리 참석의 합계입니다. 개회 출석 기준을 충족해도 의결 시에는 본인이 직접 참석한 인원을 따로 확인합니다. 대리·서면은 직접 참석에 포함되지 않습니다.</p>
                <h3>투표수 확인</h3>
                <p>현장 투표수의 기본값은 직접·대리 참석자의 합계입니다. 실제 투표수와 다르면 수정한 뒤 원인을 확인하세요.</p>
            </section>
            {items.some(i=>i.approval) && <section>
                <h3>제6호 후보별 찬반투표</h3>
                <p>서면과 현장 각각 감사·대의원 용지의 교부와 회수를 확인하세요. 찬성과 반대 중 한쪽을 입력하면 회수 수량에서 기권·무효와 입력한 표수를 뺀 값이 다른 칸에 채워집니다. 자동 칸을 수정하면 그 값을 기준으로 다시 계산합니다. 대의원 두 후보는 같은 회수 수량에 맞춰 따로 검산하세요.</p>
            </section>}
            {regular && <section>
                <h3>일반 안건 입력</h3>
                {aggregate && <p><b>무기명 서면결의</b>와 <b>현장</b>을 따로 집계하세요. 현장에서는 서면표를 제외합니다.</p>}
                <p><b>찬성</b>을 입력하면 남은 표가 <b>반대</b>에 채워집니다. 반대를 실제 표수로 고치면 나머지가 <b>기권·무효</b>로 계산됩니다.</p>
            </section>}
            {regular && <section>
                <h3>무효표 구분</h3>
                <p>무효표는 비워 두면 0표로 계산됩니다. 무효표가 있을 때만 <b>+ 무효표 입력</b>을 누르세요. 반대에 ‘자동’ 표시가 있으면 무효표 수만큼 반대가 줄어듭니다.</p>
                <p>예를 들어 기권·무효 3표 중 무효가 1표라면 기권은 2표입니다.</p>
            </section>}
            {secret && <section>
                <h3>비밀선거 통합 개표</h3>
                <p>우편과 현장 투표지 수를 각각 명부와 대조하세요. 신원 정보를 분리한 뒤 투표지를 섞고 후보별로 한 번씩 집계하세요.</p>
                <p>통합 투표수에 우편표가 포함되어 있습니다. <b>우편표를 다시 더하지 마세요.</b></p>
            </section>}
            {editable && <section>
                <h3>입력과 임시 저장</h3>
                <p><kbd>Enter</kbd>는 다음 칸, <kbd>Shift</kbd> + <kbd>Enter</kbd>는 이전 칸으로 이동합니다. 표가 없는 칸은 <b>0</b>을 입력하세요.</p>
                <p>이전·다음 안건으로 이동해도 작성한 값은 유지됩니다. 이동만으로는 제출되지 않습니다.</p>
                <p>작성 중인 값은 이 탭에만 저장됩니다. {rehearsal?'연습 결과는 실제 개표에 반영되지 않습니다.':'다른 기기에는 제출 후 반영됩니다.'}</p>
            </section>}
            <section>
                <h3>제출과 검산</h3>
                {editable && <p>‘확인 필요’를 누르면 오류가 있는 안건만 모아 봅니다. 수정한 안건은 제출하거나 되돌릴 때까지 목록에 남습니다.</p>}
                {editable && <p>제출 전 자동 계산값을 원본과 대조하세요. ‘집계 관리’의 일괄 제출은 숨긴 안건도 포함합니다. ‘비밀선거만’을 선택하면 비밀선거만 제출합니다.</p>}
                {editable && <p>제출하면 입력칸이 잠깁니다. 정정할 때는 <b>집계 수정 → 수정 시작</b>을 누르세요. <b>수정 제출</b>로 변경값을 반영하거나 <b>수정 취소</b>로 기존 제출값을 복원합니다.</p>}
                {editable && solo && <p>제출 후 옆 위원과 원본을 함께 확인하고 <b>현장 검산</b>에서 확정하세요.</p>}
                {!solo && (editable || review) && <p>두 위원이 각자 원본을 보고 입력합니다. 두 제출값이 일치해야 위원장 또는 관리자가 확정할 수 있습니다.</p>}
                {solo && board.admin && <p>관리자와 위원장이 같은 집계표를 사용합니다. 현장 검산 후 확정한 결과는 총회관리에서 송출하세요.</p>}
                {!solo && review && <p>확정 결과는 관리자가 송출합니다.</p>}
                {board.duty==='observer' && <p>참관 계정은 안건별 진행 상황을 조회할 수 있습니다.</p>}
                <p>최종 집계는 찬성 / 반대 / 기권·무효 순입니다. 경선은 득표 / 미선택 / 기권·무효 순입니다.</p>
            </section>
        </div>
    </details>;
}

function AgendaEntry({item,selected,navigate}) {
    const {row,status,issue,votes,total,contest}=item;
    const complete=votes && (row.frozen || item.decision);
    const warning=issue || status==='검산 불일치';
    const label=issue && issue===item.countWarning && !item.reference
        ? countDifference(Number(item.values.returned)-Number(item.values.issued)) : issue;
    return <button type="button" className="cs-agenda" aria-current={selected?'true':undefined} onClick={()=>navigate(item)}>
        <strong>{row.title}</strong><ChevronRight size={18}/>
        {item.approval ? <span className={'cs-progress'+(warning?' cs-warn':complete?' cs-good':'')}>
            {label || status} · 후보 검산 {item.approval.progress}/3
        </span> : complete ? <>
            <span className="cs-progress cs-good"><CheckCircle2 size={17}/>{row.frozen || item.server.matched?status:'제출 완료'}　{total} / {total}표</span>
            <span className="cs-result">
                <span>{contest?'득표':'찬성'}<b>{votes.yes}</b></span>
                <span>{contest?'미선택':'반대'}<b>{votes.no}</b></span>
                <span>기권·무효<b>{votes.abstain}</b></span>
            </span>
        </> : <span className={'cs-progress'+(warning?' cs-warn':'')}>
            {warning?<TriangleAlert size={16}/>:<Circle size={10} fill="currentColor"/>}
            {label || status}
        </span>}
    </button>;
}

export default function CountGrid({board,audit,ballotErrors,getHistory,save,busy,storageKey,decide,disconnected,sampleCounts,attendanceMode,focusId,tools,entryStatus}) {
    const attendance=countAttendance(audit);
    const {opening}=attendance;
    const [drafts,setDrafts]=useState(()=>readCountDrafts(storageKey));
    const [previous,setPrevious]=useState(board);
    if (previous!==board) {
        setPrevious(board);
        const displaced=displacedCounts(previous,board);
        if (Object.keys(displaced).length) setDrafts({...displaced,...drafts});
    }
    const [warning,setWarning]=useState('');
    const [filter,setFilter]=useState('all');
    const [query,setQuery]=useState('');
    const [listOpen,setListOpen]=useState(false);
    const [selectedId,setSelectedId]=useState(focusId);
    const list=useRef(null);
    const editor=useRef(null);
    const focusEditor=useRef(focusId!=null);
    const [editingIssues,setEditingIssues]=useState([]);
    const [history,setHistory]=useState(null);
    const editable=canEnter(board);
    const review=canDecide(board);
    const solo=board.mode==='solo';
    const papers=usesPaperDesk(audit.meetingId) && paperTotals(audit.memberRows.map(r=>r.record));
    const items=audit.agendaResults.filter(row=>board.rows[row.id]).map(row=>
        inspectCount(row,board.rows[row.id],drafts[row.id],audit.electionAgendas,ballotErrors?.[row.id],papers));
    const problems=items.filter(item=>item.issue || item.status==='검산 불일치');
    function selectFilter(next) {
        setFilter(next);
        setEditingIssues([]);
    }
    const done=items.filter(i=>i.row.frozen).length;
    const ready=items.filter(i=>i.decision).length;
    const secretElections=items.filter(i=>i.row.isElection && i.row.agenda.secret_ballot);
    const batch=filter==='secret'?secretElections:items;
    const toSend=Object.fromEntries(batch.filter(i=>i.submission).map(i=>[i.row.id,i.submission]));
    const count=Object.keys(toSend).length;
    const draftCount=Object.keys(drafts).length;
    useImperativeHandle(entryStatus,()=>({busy,pending:editable?draftCount:0}),[busy,editable,draftCount]);
    // Keep a corrected draft in the issue list until submitted or undone.
    // Otherwise a valid keystroke can remove the focused input mid-edit.
    const filtered=filter==='secret'?secretElections:items.filter(i=>filter==='all' || (filter==='pending' && !i.row.frozen)
        || (filter==='issues' && (problems.includes(i) || (drafts[i.row.id] && editingIssues.includes(i.row.id))))
        || (filter==='election' && (i.row.isElection || i.approval)) || (filter==='regular' && !i.row.isElection && !i.approval));
    const keyword=query.replace(/\s/g,'').toLowerCase();
    const visible=filtered.filter(i=>i.row.title.replace(/\s/g,'').toLowerCase().includes(keyword)
        || (i.approval && candidates.some(c=>c.name.includes(keyword))));
    const index=Math.max(0,visible.findIndex(i=>i.row.id===selectedId));
    const current=visible[index];
    const currentId=current?.row.id;
    const hiddenCount=count-visible.filter(item=>item.submission).length;
    // Pin a fallback selection so a live refresh cannot switch the active input.
    if (current && currentId!==selectedId) setSelectedId(currentId);
    function navigate(item) {
        if (!item) return;
        setListOpen(false);
        setSelectedId(item.row.id);
        focusEditor.current=true;
        if (item.row.id===currentId) focusCurrent();
    }
    function focusCurrent() {
        focusEditor.current=false;
        const row=editor.current?.querySelector('.cs-row');
        if (!row) return;
        const target=row.querySelector('input:enabled') || row;
        editor.current.scrollTop=0;
        target.focus({preventScroll:true});
        if (target!==row) target.scrollIntoView({block:'nearest'});
    }
    useEffect(()=>{
        const active=list.current?.querySelector('[aria-current]');
        if (active) {
            const bounds=list.current.getBoundingClientRect();
            const rect=active.getBoundingClientRect();
            if (rect.top<bounds.top) list.current.scrollTop+=rect.top-bounds.top;
            else if (rect.bottom>bounds.bottom) list.current.scrollTop+=rect.bottom-bounds.bottom;
        }
        if (currentId!=null && focusEditor.current) focusCurrent();
    },[currentId,listOpen]);
    useEffect(()=>{
        try {
            if (Object.keys(drafts).length) sessionStorage.setItem(storageKey,JSON.stringify(drafts));
            else sessionStorage.removeItem(storageKey);
        } catch {
            queueMicrotask(()=>setWarning('브라우저 임시 저장이 차단됐습니다. 이 탭을 닫기 전에 제출하세요.'));
        }
    },[drafts,storageKey]);
    function change({row,server},draft) {
        if (filter==='issues' && draft && !editingIssues.includes(row.id))
            setEditingIssues([...editingIssues,row.id]);
        const next={...drafts};
        if (draft) next[row.id]={basis:server.basis,seq:server.seq,...draft};
        else delete next[row.id];
        setDrafts(next);
    }
    const blank=items.filter(i=>!i.row.frozen && !drafts[i.row.id] && !i.server.counts);
    function fillSamples() {
        const next={...drafts};
        for (const {row,server} of blank) {
            next[row.id]={basis:server.basis,seq:server.seq,values:sampleCounts(row,server.stats)};
        }
        setDrafts(next);
    }
    async function submit(action,entries) {
        if (await save(action,entries)) {
            setDrafts(current=>{
                const next={...current};
                for (const id of Object.keys(entries)) {
                    if (current[id]===drafts[id]) delete next[id];
                }
                return next;
            });
        }
    }
    async function show(boardItem) {
        const {row}=boardItem;
        try {
            const events=await getHistory(row.id);
            setHistory({title:row.title,basisLabel:boardItem.basisLabel,events});
        } catch(e) { setWarning(e.message); }
    }
    return <div className="cs-workspace">
        <aside className="cs-sidebar" aria-label="안건 목록" data-open={listOpen}>
            <div className="cs-list-head">
                <h2>안건 목록　<b>{items.length}</b></h2>
                {editable && draftCount>0 && <span className="cs-warn">미제출 {draftCount}건</span>}
                <button type="button" aria-expanded={listOpen} onClick={()=>setListOpen(!listOpen)}>{listOpen?'목록 접기':'목록 열기'}</button>
            </div>
            <div className={'cs-opening '+(!disconnected && opening.ready?'cs-good':'cs-warn')}>
                {disconnected?'개회 기준 확인 대기':!opening.members?'재적 인원 확인 필요':
                    <>{opening.ready?'개회 기준 충족':'개회 기준 미달'} · 출석 {opening.included}명 / 기준 {opening.target}명</>}
            </div>
            <div className="cs-find">
                <label><Search size={18}/><input type="search" aria-label="안건명 검색" placeholder="안건명 검색" value={query} onChange={e=>setQuery(e.target.value)}/></label>
                <select aria-label="안건 필터" value={filter} onChange={e=>selectFilter(e.target.value)}>
                    <option value="all">전체 안건</option><option value="regular">일반 안건</option><option value="election">선거 후보</option>
                    {secretElections.length>0 && <option value="secret">비밀선거만</option>}
                    <option value="pending">미확정</option><option value="issues">확인 필요 ({problems.length})</option>
                </select>
            </div>
            <div className="cs-agendas" ref={list}>
                {visible.map(item=><AgendaEntry key={item.row.id} item={item} selected={current===item} navigate={navigate}/>)}
            </div>
        </aside>
        <div className="cs-editor" ref={editor}>
            <div className="cs-top">
                <AttendanceSummary current={attendance} selected={current} papers={papers} audit={audit} mode={attendanceMode} disconnected={disconnected}>
                    <b>{sampleCounts && '리허설 · '}{duties[board.duty]}</b>
                    {secretElections.length>0 && <button aria-pressed={filter==='secret'} className={filter==='secret'?'cs-primary':''}
                        onClick={()=>selectFilter(filter==='secret'?'all':'secret')}>비밀선거 통합 개표</button>}
                    <span>{solo?'현장 검산 대기':'검산 완료'} {solo?items.filter(i=>i.server.chairSubmitted && !i.row.frozen && !drafts[i.row.id]).length:ready} · 확정 {done} / {items.length}</span>
                    <button type="button" className="cs-issues" aria-pressed={filter==='issues'} title={filter==='issues'?'전체 안건 보기':'확인이 필요한 안건만 보기'}
                        disabled={!problems.length && filter!=='issues'}
                        onClick={()=>selectFilter(filter==='issues'?'all':'issues')}>확인 필요 {problems.length}건</button>
                    {sampleCounts && <button disabled={!blank.length || busy} onClick={fillSamples}>빈 행에 예시 표수 채우기</button>}
                    {editable && <button className="cs-primary" disabled={!count || busy || disconnected}
                        onClick={()=>submit('submit',toSend)}>{filter==='secret'?'비밀선거 제출':'일괄 제출'} ({count}건)
                        {hiddenCount>0 && <span> (숨긴 안건 {hiddenCount}건 포함)</span>}</button>}
                    {tools}
                </AttendanceSummary>
                <CountGuide {...{board,editable,review,items}} rehearsal={!!sampleCounts}/>
            </div>
            {!board.active && <p role="alert">권한이 변경된 담당자가 있습니다. 관리자가 계정을 다시 배정해 주세요.</p>}
            {warning && <p role="alert">{warning}</p>}
            {history && <History history={history} close={()=>setHistory(null)}/>}
            {current ? <CountRow papers={papers} key={[currentId,current.server.basis,current.server.seq].join(':')}
                item={current} previous={visible[index-1]} next={visible[index+1]}
                {...{editable,review,busy,change,show,decide,disconnected,navigate}} save={submit}/> :
                <p>{keyword?'검색 결과가 없습니다.':filter==='issues'?'확인이 필요한 안건이 없습니다.':'표시할 안건이 없습니다.'}
                    <button onClick={()=>{setQuery('');selectFilter('all');}}>전체 안건 보기</button></p>}
        </div>
    </div>;
}
