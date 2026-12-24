'use client';

import { useEffect, useRef, useState } from 'react';
import { Ban, CircleCheck, CircleHelp, Check, CircleAlert, CircleDashed, ClipboardCheck, FilePenLine, List, Mail, TriangleAlert, UserRoundCheck, UsersRound, Vote } from 'lucide-react';
import { writtenProgress } from '@/lib/committeeProgress';
import { usesPaperDesk, paperTotals, paperRoster, onsite, issuedLabel, paperCorrection } from '@/lib/paperIssue';
import { useStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { electionMode, generalLabels, electionLabels, initialAdmissionVotes, isNamedApprovalGroup, projectedStats, proxyOf, proxyKey, rosterFilters } from '@/lib/admissionRoster';
import { isElectionModeAllowedForMeetingType } from '@/lib/voteCalculations';
import { electionGroups, isSecretElection, mailProblem, secretMailNotice } from '@/lib/electionManagement';
import { meetingReportStats, quorumReport } from '@/lib/quorum';

const mailLabels = {yes:'찬성',no:'반대',abstain:'기권'};
const time = t => t ? new Date(t).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}) : '—';
const operator = e => e?.desk || ({admin:'관리자',commission:'선관위',checkin:'안내데스크'})[e?.duty] || '—';
const description = r => r ? [generalLabels[r.type || 'none'],proxyOf(r),electionLabels[electionMode(r)],r.ballot_issued && '선거용지 교부',
    onsite(r.type) && (r.meeting_id==null || usesPaperDesk(r.meeting_id)) && 'ratification_issued' in r && '추인용지 '+issuedLabel(r.ratification_issued),r.authorized && '위임 확인'].filter(Boolean).join(' · ') : '접수 없음';

function Choices({label,options,value,select,disabled}) {
    return <fieldset><legend>{label}</legend><div className="cm-row">
        {Object.entries(options).map(([key,name])=><button key={key} className={value===key?'cm-primary':'cm-btn'}
            aria-pressed={value===key} onClick={()=>select(key)} disabled={disabled?.(key)}>{name}</button>)}
    </div></fieldset>;
}

function AdmissionReview({row,payload,votes,named,secret,cancel,busy,disabled,error,back,submit,correction,reason,setReason}) {
    const mail=!cancel && payload.electionMode==='mail';
    const removingMail=row.election==='mail' && !mail;
    const returningBallot=(row.record?.ballot_issued && (cancel || !payload.ballotIssued))
        || (row.record?.ratification_issued && (cancel || !payload.papers?.ratification));
    const type=cancel?row.type:payload.meetingType || 'none';
    const mode=cancel?row.election:payload.electionMode;
    const proxy=cancel?row.proxy:payload.proxyName;
    const issued=cancel?row.record.ballot_issued:payload.ballotIssued;
    const GeneralIcon=markers[type] || CircleDashed;
    const ElectionIcon=mode==='mail'?Mail:mode==='onsite'?Vote:CircleDashed;
    const title=cancel?'접수 취소 확인':row.record?'접수 변경 확인':'신규 접수 확인';
    const action=cancel?'접수 취소 확정':row.record?'변경 저장':'접수 저장';
    return <>
        <div className="cm-review-body">
            <header>
                <p>{cancel?<CircleAlert size={18} aria-hidden="true"/>:<ClipboardCheck size={18} aria-hidden="true"/>}{title}</p>
                <h2 tabIndex={-1}>{row.label}</h2>
            </header>
            {row.record && !cancel && <p className="cm-review-before">기존 접수　{description(row.record)}</p>}
            <dl className="cm-review-summary">
                <div data-kind={type}>
                    <dt><GeneralIcon size={18} aria-hidden="true"/>일반 안건 참석</dt>
                    <dd>{generalLabels[type]}</dd>
                </div>
                <div data-kind={mode==='mail'?'electionOnly':mode==='onsite'?'direct':'none'}>
                    <dt><ElectionIcon size={18} aria-hidden="true"/>선거 참여</dt>
                    <dd>{electionLabels[mode]}</dd>
                </div>
            </dl>
            {proxy && <p>대리인　<strong>{proxy}</strong></p>}
            {issued && !cancel && <p>선거 투표용지 교부 완료</p>}
            {payload.papers && onsite(type) && <p>제7호 추인용지　<b>{issuedLabel(cancel?row.record.ratification_issued:payload.papers.ratification)}</b></p>}
            {correction && <label>용지 교부 변경·취소 사유
                <input className="mt-1 block w-full rounded-lg border p-2" required maxLength={200} disabled={busy}
                    placeholder="실물 확인 결과와 변경 사유" value={reason} onChange={e=>setReason(e.target.value)}/>
            </label>}
            {cancel && <strong className="cm-review-danger">이 조합원의 일반 참석과 선거 참여를 모두 취소합니다.</strong>}
            {mail && secret && <div className="cm-review-notice">
                <TriangleAlert size={21} aria-hidden="true"/>
                <div><strong>현장 투표용지를 중복 교부하지 마세요.</strong>
                    <p>비밀투표이므로 우편투표 참여 여부만 기록합니다.</p></div>
            </div>}
            {mail && named.length>0 && <section className="cm-review-votes">
                <strong>우편투표 원본과 후보별 응답을 대조하세요.</strong>
                <dl>{named.map(a=><div key={a.id}><dt>{a.title}</dt>
                    <dd>{mailLabels[votes[a.id]]}</dd></div>)}</dl>
            </section>}
            {(removingMail || returningBallot) && <div className="cm-review-notice">
                <TriangleAlert size={21} aria-hidden="true"/>
                <div>
                    {removingMail && <p>{secret?'우편투표 참여를 취소합니다. 원본 회수와 중복 교부 여부를 확인하세요.':'기존 우편투표 참여와 저장된 응답도 삭제됩니다.'}</p>}
                    {returningBallot && <p>교부한 투표용지의 회수 여부를 확인하세요.</p>}
                </div>
            </div>}
            {error && <p role="alert">{error}</p>}
        </div>
        <footer>
            <button className="cm-btn" disabled={busy} onClick={back}>돌아가기</button>
            <button className="cm-primary" disabled={disabled} onClick={submit}>
                {busy?'처리 중…':<><Check size={18} aria-hidden="true"/>{action}</>}
            </button>
        </footer>
    </>;
}

function AdmissionEditor({row,meeting,report,enabled,done,close,review,setReview,busy,setBusy}) {
    const {state,actions}=useStore();
    const {record,id}=row;
    const elections=meeting.items.filter(a=>a.type==='election');
    const groups=electionGroups(elections,state.voteData.electionPositions?.[meeting.id]);
    const acceptsWritten=report.items.length>0 || report.hasSecret;
    const [type,setType]=useState(record ? row.type : acceptsWritten ? 'written' : 'none');
    const [mode,setMode]=useState(record ? row.election : elections.length ? 'mail' : 'none');
    const [name,setName]=useState(row.proxy);
    const [issued,setIssued]=useState(!!record?.ballot_issued);
    const paperDesk=usesPaperDesk(meeting.id);
    const [ratification,setRatification]=useState(onsite(record?.type)?record.ratification_issued??null:false);
    const [authorized,setAuthorized]=useState(false);
    const [reason,setReason]=useState('');
    const legacyDirect=record?.type==='direct' && record.has_election && !record.ballot_issued;
    const directPaper=paperDesk && type==='direct';
    const verifyProxy=paperDesk && type==='proxy' && ratification &&
        !(record?.type==='proxy' && record.ratification_issued && name.trim()===row.proxy);
    const [votes,setVotes]=useState(()=>initialAdmissionVotes(row,meeting.id,groups,state.mailElectionVotes));
    const [error,setError]=useState('');
    const stale=record?.id!==report.byMember.get(id)?.id;
    const locked=!enabled || stale || busy;
    const duplicate=name.trim() && [...report.byMember.values()].some(r=>r.member_id!==id && proxyKey(proxyOf(r))===proxyKey(name));
    const counted=record?.type==='written' && state.writtenVotes.some(v=>v.meeting_id===meeting.id && v.member_id===id);
    const named=elections.filter(a=>!a.secret_ballot);
    const secret=isSecretElection(elections);
    const problem=!type || !mode ? '일반 안건 참석과 선거 참여 방식을 각각 선택하세요.' :
        type==='none' && mode==='none' ? '참석 또는 선거 참여를 선택하세요.' :
        type==='proxy' && !name.trim() ? '대리인 성명을 입력하세요.' :
        verifyProxy && !authorized ? '제7호 의결권 위임 범위를 확인하세요.' :
        !isElectionModeAllowedForMeetingType(type,mode) ? '참석 방식에 맞는 선거 참여를 선택하세요.' :
        mode==='mail' ? mailProblem(groups,votes) : '';
    const projected=projectedStats(report.stats,record,type,mode);
    const quorum=stats=>quorumReport(meetingReportStats(meeting,meeting.items,stats,report.roster.length)).q;
    const next=quorum(projected);
    const payload={meetingId:meeting.id,expectedId:record?.id,meetingType:type==='none'?null:type,electionMode:mode,
        proxyName:type==='proxy'?name.trim():null,ballotIssued:mode==='onsite' && issued,
        electionVotes:mode==='mail'?named.map(a=>({agenda_id:a.id,choice:votes[a.id]})):[]};
    const cancel=review==='cancel';
    if (paperDesk) payload.papers={ratification:onsite(type)?ratification:null,authorized:type==='proxy' && authorized,reason:reason.trim()};
    const correction=paperDesk && paperCorrection(record,type,payload.ballotIssued,payload.papers.ratification,cancel,mode);
    const disabled=locked || (cancel?counted:!!problem) || (correction && !reason.trim());
    const unavailable=stale?'접수가 변경되었습니다. 창을 닫고 다시 확인하세요.':!enabled?'현재 접수할 수 없습니다.':'';
    function reviewAction(action) {
        setError('');
        setReview(action);
    }
    async function save() {
        if (!review || disabled) return;
        setBusy(true); setError('');
        try {
            const result=await (cancel ? actions.cancelCheckInMember(id,meeting.id,record.id,payload.papers) :
                record ? actions.replaceCheckInMember(id,payload) : actions.checkInMember(id,payload));
            if (!result.ok) throw result.error;
            done(row.label+' · '+(cancel?'접수 취소':'접수 저장')+' 완료');
        } catch(e) { setError(e?.message || '접수를 저장하지 못했습니다.'); }
        finally { setBusy(false); }
    }
    if (review) return <AdmissionReview {...{row,payload,votes,named,secret,cancel,busy,disabled,correction,reason,setReason}}
        error={unavailable || (cancel && counted?'서면 응답이 개표되어 접수를 취소할 수 없습니다.':!cancel && problem) || error}
        back={()=>reviewAction(null)} submit={save}/>;
    return <>
        {record && <p>현재 접수　{description(record)}</p>}
        <fieldset disabled={locked} className="cm-form-fields">
            <Choices label="일반 안건 참석" options={generalLabels} value={type}
                disabled={key=>counted || (key==='written' && !acceptsWritten)}
                select={key=>{
                    if (type===key) return;
                    setType(key);
                    if (paperDesk) {
                        setAuthorized(false); setReason('');
                        setIssued(key===record?.type && !!record.ballot_issued);
                        setRatification(key===record?.type ? record.ratification_issued??null : false);
                        if (key==='direct') { setMode(key===record?.type?row.election:'none'); return; }
                        if (key==='proxy' && !record && mode==='mail') { setMode('none'); return; }
                    }
                    if (!isElectionModeAllowedForMeetingType(key,mode)) setMode('');
                }}/>
            {counted && <p className="cm-help">개표된 서면 응답이 있어 참석 방식 변경과 접수 취소가 제한됩니다.</p>}
            {type==='proxy' && <label>대리인 성명 <input required autoComplete="off" maxLength={100} value={name} onChange={e=>{setName(e.target.value);setAuthorized(false);}}/>
                {duplicate && <span className="cm-warn"> 다른 조합원에게도 같은 이름이 등록되어 있습니다. 위임장을 확인하세요.</span>}</label>}
            {!!elections.length && !directPaper && <Choices label="선거 참여" options={electionLabels} value={mode} select={setMode}
                disabled={key=>!type || !isElectionModeAllowedForMeetingType(type,key)}/>}
            {type==='proxy' && !!elections.length && <p>대리인에게 선거 투표용지를 교부하지 마세요. 우편투표는 조합원 본인의 제출분입니다.</p>}
            {directPaper && <label><input type="checkbox" checked={issued}
                onChange={e=>{setIssued(e.target.checked);setMode(e.target.checked?'onsite':'none');}}/> 선거용지 교부 · 현장 선거 참여</label>}
            {directPaper && legacyDirect && !issued && <label><input type="checkbox" checked={mode==='onsite'}
                onChange={e=>setMode(e.target.checked?'onsite':'none')}/> 기존 현장 선거 참여 유지 (교부 체크 없음)</label>}
            {paperDesk && onsite(type) && <>
                {type==='proxy' && <label><input type="checkbox" checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/> 제7호 의결권 위임 범위 확인</label>}
                <Choices label={'제7호 추인용지 1부'+(ratification==null?' · 기존 기록 미확인':'')}
                    options={{yes:'교부',no:'미교부'}} value={ratification==null?'':ratification?'yes':'no'}
                    disabled={key=>key==='yes' && type==='proxy' && !authorized && !ratification}
                    select={key=>setRatification(key==='yes')}/>
            </>}
            {!directPaper && mode==='onsite' && <label><input type="checkbox" checked={issued} onChange={e=>setIssued(e.target.checked)}/> 선거 투표용지 교부 완료</label>}
            {mode==='mail' && <>
                {secret ? <p className="cm-help">{secretMailNotice}</p> :
                    elections.length>named.length && <p>비밀투표는 참여만 기록하며 개인별 선택을 저장하지 않습니다.</p>}
                {!record && groups.some(isNamedApprovalGroup) && <p className="cm-help">기명 찬반투표는 ‘찬성’이 기본값입니다. 우편투표 원본과 다른 응답은 수정하세요.</p>}
                {named.map(a=><Choices key={a.id} label={a.title} options={mailLabels} value={votes[a.id]}
                    select={choice=>setVotes({...votes,[a.id]:choice})}/>)}
            </>}
        </fieldset>
        {type && mode && <p className="cm-impact">개회 인정 {quorum(report.stats).included} → {next.included}명 / 기준 {next.target}명　선거 참여 {report.stats.election} → {projected.election}명</p>}
        {problem && <p className="cm-warn">{problem}</p>}
        {unavailable && <p role="alert">{unavailable}</p>}
        <div className="cm-row">
            {record && <button className="cm-btn cm-cancel" disabled={locked || counted} data-review="cancel" onClick={()=>reviewAction('cancel')}>접수 취소</button>}
            <button className="cm-btn" disabled={busy} onClick={close}>닫기</button>
            <button className="cm-primary" disabled={locked || !!problem} data-review="save" onClick={()=>reviewAction('save')}>접수 저장</button>
        </div>
    </>;
}

function AdmissionDialog({row,events,close,...props}) {
    const ref=useRef(null);
    const [review,setReview]=useState(null);
    const [busy,setBusy]=useState(false);
    const previous=useRef(null);
    useEffect(()=>{
        const dialog=ref.current;
        if (review) dialog.querySelector('h2')?.focus();
        else if (previous.current) dialog.querySelector('[data-review="'+previous.current+'"]')?.focus();
        previous.current=review;
    },[review]);
    useEffect(()=>{
        const dialog=ref.current;
        dialog.showModal();
        return ()=>dialog.close();
    },[]);
    return <dialog ref={ref} aria-label={row.label+(review?' 접수 확인':'')} className="cm-admission-dialog"
        data-review-step={review} onCancel={event=>{
            event.preventDefault();
            if (busy) return;
            if (review) setReview(null);
            else close();
        }}>
        {!review && <div className="cm-row"><h2>{row.label} · {row.history?'접수 이력':row.record?'접수 변경':'신규 접수'}</h2>
            {row.history && <button className="cm-btn" onClick={close}>닫기</button>}</div>}
        {row.history ? events.filter(e=>e.member===row.id).map(e=><section key={e.id}>
            <strong>{time(e.at)} · {operator(e)} {e.actor && ' · '+e.actor.slice(0,8)}</strong>
            <p>{description(e.before)} → {description(e.after)}</p>
            {e.before?.reason && <p>변경 사유　{e.before.reason}</p>}
        </section>) : <AdmissionEditor {...{row,close,review,setReview,busy,setBusy,...props}}/>}
    </dialog>;
}

const markers = {all:List, direct:UserRoundCheck, proxy:UsersRound, written:FilePenLine, electionOnly:Mail, unregistered:CircleDashed};

function RosterFilters({admissions,filter,setFilter}) {
    const counts = {all:admissions.length};
    for (const {category} of admissions) counts[category] = (counts[category] || 0) + 1;
    return <div className="cm-roster-filters" role="group" aria-label="전체 명부 참석 유형별 필터">
        {rosterFilters.map(([key,label])=>{
            const Icon = markers[key];
            return <button key={key} type="button" data-kind={key} aria-pressed={key===filter} onClick={()=>setFilter(key)}
                title={key==='unregistered' ? '일반 참석과 선거 참여가 모두 없는 조합원' : undefined}>
                <Icon size={17} aria-hidden="true"/>{label} <b>{counts[key] || 0}명</b>
            </button>;
        })}
    </div>;
}

const paperIcons={
    '교부':CircleCheck,'미교부':CircleDashed,'미확인':CircleHelp,
    '교부 불가':Ban,'우편':Mail,'서면 제출':FilePenLine
};

function PaperBadge({status}) {
    const Icon=paperIcons[status];
    return Icon ? <span className="cm-paper-badge" data-status={status}>
        <Icon size={16} aria-hidden="true"/>{status}
    </span> : <span className="cm-paper-empty">—</span>;
}

function PaperSummary({papers,counts,filter,select}) {
    return <div className="cm-paper-summary">
        <div className="cm-paper-totals">
            <strong>전체 현장 교부</strong>
            <span>선거용지 <b>{papers.election}부</b></span>
            <span>제7호 추인용지 <b>{papers.ratification}부</b></span>
        </div>
        <div className="cm-paper-filter" role="group" aria-label="조회 결과에서 용지 상태로 필터">
            {Object.entries(counts).map(([key,n])=><button key={key} type="button"
                aria-pressed={filter===key} onClick={()=>select(key)}>
                {key==='전체'?'용지 전체':key} <b>{n}명</b>
            </button>)}
        </div>
        {(papers.electionUnknown>0 || papers.unknown>0) && <small>
            <CircleHelp size={15} aria-hidden="true"/>전체 미확인　선거 {papers.electionUnknown}명 · 추인 {papers.unknown}명
            <span>교부 기록이 불분명합니다. 추가 교부 전에 실물과 명부를 대조하세요.</span>
        </small>}
    </div>;
}

function WrittenProgress({report,id}) {
    const progress=writtenProgress(report,id);
    return progress && <small className="cm-written-state" data-progress={progress.kind}>
        {progress.label}{progress.pending>0 && ' '+progress.pending+'건'}
    </small>;
}

function useNewAdmissions(byMember) {
    const body=useRef(null);
    const previous=useRef(byMember);
    useEffect(()=>{
        const before=previous.current;
        previous.current=byMember;
        if (before===byMember || !body.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        for (const row of body.current.rows) {
            const id=Number(row.dataset.member);
            if (!before.has(id) && byMember.has(id)) {
                row.animate?.([{backgroundColor:'#fef3c7'}, {backgroundColor:'#fef3c7',offset:0.5}, {backgroundColor:'transparent'}],3000);
            }
        }
    },[byMember]);
    return body;
}

export default function AdmissionTable({rows,admissions,filter,setFilter,meeting,report,admission,blocked,canManage,done,print,openWritten}) {
    const body=useNewAdmissions(report.byMember);
    const [quick,setQuick]=useState(false);
    const [paperFilter,setPaperFilter]=useState('전체');
    const [selected,setSelected]=useState(null);
    const [log,setLog]=useState(null);
    const revision=Array.from(report.byMember.values(),r=>r.id).join(',');
    useEffect(()=>{
        let cancelled=false;
        async function read() {
            const {data,error}=await supabase.rpc('votecast_count_sheet',{p_mid:meeting.id,p_action:'admission_history',p_data:{}});
            if (!cancelled) setLog(error || !Array.isArray(data) ? false : data);
        }
        read().catch(()=>{if(!cancelled)setLog(false);});
        return ()=>{cancelled=true;};
    },[meeting.id,revision]);
    const events=log || [];
    const latest=new Map(events.filter(e=>e.record).map(e=>[e.record,e]));
    const members=new Set(events.map(e=>e.member));
    const enabled=canManage && admission && !blocked;
    const secret=isSecretElection(meeting.items.filter(a=>a.type==='election'));
    const papers=usesPaperDesk(meeting.id) && paperTotals(report.byMember.values());
    const {visible,counts}=papers ? paperRoster(rows,paperFilter) : {visible:rows};
    const headers=['조합원',papers?'참석 유형':'일반 안건 참석','대리인 성명',...(papers?['선거용지','추인용지']:[]),'선거 참여'];
    const mailCount=admissions.filter(r=>r.election==='mail').length;
    function printDetails() {
        const roster=visible.map(r=>{
            const event=latest.get(String(r.record?.id));
            const general=r.record?generalLabels[r.type]:'미접수';
            const election=electionLabels[r.election];
            return [r.label,general,r.proxy || (r.type==='proxy'?'성명 미입력':'—'),
                ...(r.papers || []),election,operator(event),time(event?.at || r.record?.created_at)];
        });
        print({kind:'roster',headers:[...headers,'최종 담당','처리 시각'],doc:{title:meeting.title,confirmedAt:new Date().toISOString()},roster});
    }
    return <>
        <div className="cm-row">
            <div className="cm-group">{['전체 접수 관리','서면 일괄 접수'].map((label,i)=>
                <button key={label} aria-pressed={quick===!!i} onClick={()=>{
                    if (quick!==!!i) { setQuick(!!i); setPaperFilter('전체'); }
                }}>{label}</button>)}</div>
            <span aria-live="polite">{visible.length}명 표시 · {papers && '전체 '}선거 참여 {report.stats.election}명</span>
            {secret && <span>비밀투표 · 우편 {mailCount}명 · 현장 {report.stats.election-mailCount}명</span>}
            <button className="cm-btn ml-auto" disabled={blocked || !visible.length} onClick={printDetails}>성원 상세 명부 인쇄</button>
        </div>
        <RosterFilters {...{admissions,filter,setFilter}}/>
        {papers && <PaperSummary papers={papers} counts={counts} filter={paperFilter} select={setPaperFilter}/>}
        {!admission ? <p className="cm-help">접수가 닫혀 있습니다. 총회관리에서 접수를 시작하거나 재개하세요.</p> :
            quick ? <p>제출자를 확인하고 서면 접수를 누르세요. 기존 우편투표는 유지됩니다.</p> :
            !canManage && <p className="cm-help">관리자와 이 총회에 배정된 위원장이 접수를 변경할 수 있습니다. 서면 제출은 ‘서면 일괄 접수’에서 처리하세요.</p>}
        {log===false && <p role="alert">접수 이력을 불러오지 못했습니다. 접수 시각과 담당자를 확인할 수 없습니다.</p>}
        {!visible.length ? <p>해당 조합원이 없습니다.</p> :
        <table className={papers?'cm-admissions cm-paper-roster':'cm-admissions'} aria-label="조합원 접수 명부">
            <thead><tr>{[...headers,'최종 처리','접수 처리'].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody ref={body}>{visible.map(r=>{
                const e=latest.get(String(r.record?.id));
                const Icon=markers[r.category];
                return <tr key={r.id} data-kind={r.category} data-member={r.id}>
                    <th scope="row">{r.type==='written' && openWritten && report.items.length ?
                        <button className="cm-member-name underline underline-offset-4" title="조합원별 서면 개표 열기"
                            onClick={()=>openWritten(r)}><Icon size={17} aria-hidden="true"/>{r.label}</button> :
                        <span className="cm-member-name">{r.category!=='unregistered' && <Icon size={17} aria-hidden="true"/>}{r.label}</span>}
                    </th>
                    <td data-column="참석 유형">{r.type==='none' ? (r.record?'미참석':'미접수') : <span className="cm-type-badge">{generalLabels[r.type]}</span>}
                        {r.type==='written' && <WrittenProgress report={report} id={r.id}/>}</td>
                    <td data-column="대리인 성명">{r.proxy || (!r.issue && '—')}{r.issue && <strong className="text-red-700">{r.issue}</strong>}</td>
                    {r.papers && <>
                        <td data-column="선거용지"><PaperBadge status={r.papers[0]}/>
                            {r.type==='proxy' && r.election==='mail' && <small>대리인 교부 불가</small>}
                        </td>
                        <td data-column="추인용지"><PaperBadge status={r.papers[1]}/></td>
                    </>}
                    <td data-column="선거 참여">{r.category==='electionOnly'?<span className="cm-type-badge">{electionLabels[r.election]}</span>:electionLabels[r.election]}
                        {secret && r.election==='mail' && <small>비밀 · 접수 완료</small>}</td>
                    <td className="cm-operator">{operator(e)}<small>{time(e?.at || r.record?.created_at)}</small>
                        {members.has(r.id) && <button className="text-blue-700 underline" onClick={()=>setSelected({...r,history:true})}>이력 보기</button>}</td>
                    <td>{quick ? <button className="cm-btn" disabled={blocked || !admission || r.disabled} onClick={r.select}>{r.detail}</button> :
                        canManage ? <button className="cm-btn" disabled={!enabled} onClick={()=>setSelected(r)}>{r.record?'변경':'접수하기'}</button> : '조회 전용'}</td></tr>;
            })}</tbody></table>}
        {selected && <AdmissionDialog {...{meeting,report,enabled,events}} row={selected} close={()=>setSelected(null)}
            done={message=>{setSelected(null);done(message);}}/>}
    </>;
}
