'use client';

import { useImperativeHandle, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { LayoutDashboard, Users, FilePenLine, ListChecks, FileCheck2, Printer, ChevronRight, LockKeyhole } from 'lucide-react';
import { useStore } from '@/lib/store';
import { isWrittenCountingOpen } from '@/lib/storeHelpers';
import { usesPaperDesk, paperTotals } from '@/lib/paperIssue';
import { writtenReport, writtenKey } from '@/lib/writtenCounting';
import { buildTallyAudit, VOTE_CHOICE_LABELS } from '@/lib/tallyCalculations';
import { meetingReportStats, quorumReport } from '@/lib/quorum';
import { currentCertificate, decisionKey } from '@/lib/committee';
import { rankElection, electionGroups } from '@/lib/electionManagement';
import VoteControl from '@/components/admin/VoteControl';
import dynamic from 'next/dynamic';
import { changeWrittenMode, useCountStatus } from '@/components/admin/useCountBoard';
import { certificateAccess, canEnter, canSetWrittenMode, countStorageKey, inspectCount, readCountDrafts } from '@/lib/countSheet';
import { WrittenDialog } from '@/components/admin/WrittenAdmission';
import CommitteePrint, { koreanTime } from './CommitteePrint';
import { stageProgress } from '@/lib/committeeProgress';
import { approvalReportRows, approvalSummary, approvalLines, candidates } from '@/lib/jointApproval';
import CommitteeOverview from './CommitteeOverview';
import AttendanceLookup from '../checkin/AttendanceLookup';
import './committee.css';

const CountSheet = dynamic(() => import('@/components/admin/CountSheet'), {loading: () => <p role="status">개표 자료 준비 중…</p>});

const tabs = [
    ['overview','종합 현황',LayoutDashboard],
    ['register','접수·성원',Users],['count','서면 개표',FilePenLine],
    ['entry','개표 집계 입력',ListChecks],
    ['verify','안건 검산·확정',ListChecks],['certificate','선관위 확인서',FileCheck2]
];

function Matrix({report,open}) {
    return <div className="cm-pane cm-matrix">
        <h2>기명 서면 검산표</h2><p>안건명을 누르면 해당 안건의 서면 개표로 이동합니다.</p>
        <table><thead><tr><th>조합원</th>{report.items.map(a=><th key={a.id}>
            <button onClick={()=>open(a)}>{a.title}</button></th>)}</tr></thead>
            <tbody>{report.registered.map(m=><tr key={m.id}><th>{m.unit} {m.name}</th>
                {report.items.map(a=>{
                    const c=report.ballots.get(writtenKey(a.id,m.id))?.choice;
                    return <td key={a.id} className={!c || c==='hold'?'cm-warn':''}>{VOTE_CHOICE_LABELS[c] || '미입력'}</td>;
                })}</tr>)}</tbody></table>
    </div>;
}

function WrittenSummary({meeting,board,open,errors,report}) {
    const papers=usesPaperDesk(meeting.id) && paperTotals(report.byMember.values());
    const drafts=canEnter(board) ? readCountDrafts(countStorageKey(meeting.id,board)) : {};
    const show = v => v ? [v.yes,v.no,v.abstain].join(' / ') : '—';
    return <section>
        <h2>무기명 서면결의 · 안건별 검산</h2>
        <p className="text-sm text-slate-600">찬성 / 반대 / 기권·무효 순서입니다. 안건명을 누르면 해당 입력란으로 이동합니다.</p>
        <div className="overflow-auto"><table>
            <thead><tr>{['안건','서면','현장','최종','결과','검산'].map(label=><th key={label}>{label}</th>)}</tr></thead>
            <tbody>{meeting.items.filter(a=>a.type!=='election' && !a.secret_ballot).map(a=>{
                const s=a.vote_snapshot;
                const server=board?.rows?.[a.id];
                const item=server && inspectCount({id:a.id,type:a.type,agenda:a,frozen:!!s,fixed:s?.fixed,
                    onsite:s?.onsite,final:s?.votes,attendanceCount:s?.stats.total,result:s?.resultLabel},
                    server,s?null:drafts[a.id],[],errors[a.id],papers);
                const status=board?.unavailable?'조회 필요':item?.issue || item?.status || '조회 중';
                if (item?.approval) return candidates.map((c,i)=>{
                    const result=item.votes?.candidates[i];
                    return <tr key={a.id+'-'+c.id}>
                        <th><button onClick={()=>open(a)}>제6호 · {c.role} {c.name}</button></th>
                        <td>{result?approvalLines(item.values,'written',c.id):'—'}</td>
                        <td>{result?approvalLines(item.values,'onsite',c.id):'—'}</td>
                        <td>{show(result)}</td><td>{result?result.elected?'당선':'미선출':'—'}</td><td>{status}</td>
                    </tr>;
                });
                return <tr key={a.id}>
                    <th><button onClick={()=>open(a)}>{a.title}</button></th>
                    <td>{show(item?.fixed)}{item?.fixed && <small className="block">중 무효 {item.values.writtenInvalid}</small>}</td>
                    <td>{show(s?.onsite || (item?.onsiteDiff!=null ? item.values : null))}</td>
                    <td>{show(item?.issue?null:item?.votes)}</td><td>{item?.resultLabel || '—'}</td>
                    <td className={item?.issue || status==='검산 불일치'?'cm-warn':''}>{status}</td>
                </tr>;
            })}</tbody>
        </table></div>
    </section>;
}

function Closing({meeting,report,opening,certificate,print,save,busy,go,canIssue}) {
    const {state,actions}=useStore();
    const admin=state.role==='admin';
    const {voteData,agendas,attendance,writtenVotes,mailElectionVotes,ballotErrors}=state;
    const defaults=voteData.certificateDefaults?.[meeting.id];
    const [members,setMembers]=useState(certificate?.committeeMembers || defaults?.committeeMembers || ['선거관리위원장','선거관리위원','선거관리위원'].map(role=>({role,name:''})));
    const [place,setPlace]=useState(certificate?.meetingDetails?.location || '');
    const [held,setHeld]=useState(certificate?.meetingDetails?.heldAt || defaults?.heldAt || meeting.meeting_date || '');
    const [history,setHistory]=useState(null);
    const [error,setError]=useState('');
    const audit=buildTallyAudit({meetingId:meeting.id,agendas,attendance,writtenVotes,mailElectionVotes,members:report.roster});
    const reviews=voteData.electionReviews?.[meeting.id] || [];
    const groups=electionGroups(audit.electionAgendas,voteData.electionPositions?.[meeting.id])
        .filter(g=>g.candidates.length).map(g=>rankElection(g,audit.agendaResults,ballotErrors,reviews.find(r=>r.position===g.position)));
    const pending=audit.agendaResults.filter(r=>!r.frozen || r.mismatch);
    const missing=groups.filter(g=>g.rows.some(r=>r.agenda.vote_snapshot?.result==='PENDING') && !g.saved);
    const problem=!opening?'접수·성원에서 개회 보고 기록을 먼저 저장하세요.'
        : !meeting.items.length?'등록된 안건이 없습니다.' : pending.length?'확정·검산 필요 '+pending.length+'건'
        : missing.length?'총회관리의 선거 관리에서 판정을 기록하세요. '+missing.map(g=>g.position).join(', ')
        : !members[0]?.name.trim()?'위원장 성명을 입력하세요.':'';
    const valid=currentCertificate(certificate,meeting.items,opening,reviews);
    const commit=()=>canIssue && save('certificate',{
        previous:certificate?.confirmedAt, opening:opening.confirmedAt, location:place, heldAt:held,
        committeeMembers:members, reviews,
        results:Object.fromEntries(audit.agendaResults.map(r=>[r.id,{snapshot:r.agenda.vote_snapshot,thresholdLabel:r.thresholdLabel}]))
    });
    return <main className="cm-pane">
        <div className="cm-row"><h2>최종 검산 · {meeting.items.length-pending.length} / {meeting.items.length}건 확정</h2>
            <button className="cm-btn" onClick={async()=>{
                try { setHistory(await actions.committeeDocument(meeting.id,'history'));setError(''); }
                catch(e){ setError(e.message); }
            }}>확정·정정 이력</button>
            {admin && <Link className="cm-primary" target="_blank" rel="noopener"
                href={'/admin/tally?tab=certificate&meeting='+encodeURIComponent(meeting.id)}>
                <Printer size={17}/>직인 양식 열기 · A4 3쪽
            </Link>}</div>
        {error && <p role="alert">{error}</p>}
        {history && <div className="cm-history"><button className="cm-btn" onClick={()=>setHistory(null)}>닫기</button>
            {!history.length && <p>기록이 없습니다.</p>}
            {history.map(row=>{
                const s=row.next_result || row.previous_result;
                return <p key={row.event_id}>{koreanTime(row.recorded_at)} · {s.title || row.agenda_id} · {row.next_result?'확정':'취소'}
                    {' · '}{s.votes.candidates ? approvalSummary(s.votes) : [s.votes.yes,s.votes.no,s.votes.abstain].join(' / ')} · {row.reason} · 처리자 {row.actor}</p>;
            })}</div>}
        <p>개회 보고 {opening ? koreanTime(opening.confirmedAt) : '미저장'}　|　확인서 {certificate ? koreanTime(certificate.confirmedAt) : '미발행'}</p>
        {certificate && !valid && <p role="alert">확정 자료가 변경되어 확인서를 다시 발급해야 합니다.</p>}
        <div className="overflow-auto"><table><thead><tr>{['안건','확정 시 참석','찬성·득표','반대·미선택','기권/무효','결과','검산'].map(t=><th key={t}>{t}</th>)}</tr></thead>
            <tbody>{audit.agendaResults.flatMap(approvalReportRows).map(r=><tr key={r.key??r.id}>
                <th><button onClick={()=>go(r.id)}>{r.title}</button></th>
                {[r.attendanceCount,r.final.yes,r.final.no,r.final.abstain,r.result].map((x,i)=><td key={i}>{r.frozen?x:'—'}</td>)}
                <td>{!r.frozen?'대기':r.mismatch?'불일치':r.changedSinceConfirmation?'확정 후 변동':'확정'}</td></tr>)}</tbody></table></div>
        {groups.map(g=><p key={g.position}>{g.position} · {g.saved ? g.rows.map(r=>r.title+' '+r.decision).join(' / ') : g.problem || '후보별 결과 참조'}</p>)}
        <fieldset disabled={!canIssue} className="cm-fields">
            <label>개최 일시<input value={held} onChange={e=>setHeld(e.target.value)}/></label>
            <label>장소<input value={place} onChange={e=>setPlace(e.target.value)}/></label>
            {members.map((member,i)=><label key={i}>{member.role}
                <input value={member.name} onChange={e=>setMembers(members.map((m,j)=>j===i?{...m,name:e.target.value}:m))}/></label>)}
            {canIssue && <button className="cm-btn" onClick={()=>setMembers([...members,{role:'선거관리위원',name:''}])}>위원 추가</button>}
            {canIssue && members.length>1 && <button className="cm-btn" onClick={()=>setMembers(members.slice(0,-1))}>마지막 위원 삭제</button>}
        </fieldset>
        {!canIssue && <p>관리자는 내용을 확인하고 인쇄할 수 있습니다. 최종 저장은 발급 담당자가 진행합니다.</p>}
        {admin ? <p>{!valid ? '직인 양식은 미리볼 수 있으며, 최종 저장 후 인쇄할 수 있습니다.' :
            certificate.sealId ? '직인 양식에서 저장된 직인을 확인하고 인쇄하세요.' :
            '저장본에 직인이 없습니다. 직인 양식에서 ‘이 확인서에 기본 직인 적용’을 선택한 뒤 인쇄하세요.'}</p> :
            valid && <p>서명·날인용 출력입니다. 등록 직인은 관리자가 선거 관리에서 적용합니다.</p>}
        <footer className="cm-actions">
            {canIssue && <><span className="cm-warn">{problem}</span>
                <button className="cm-btn" disabled={!!problem || busy} onClick={commit}>확인서 최종 저장</button></>}
            {!valid && admin ?
                <button className="cm-btn" disabled={busy} onClick={()=>print({kind:'review',doc:{
                    title:meeting.title,held,place,members,opening,rows:audit.agendaResults.flatMap(approvalReportRows),
                    items:meeting.items,createdAt:new Date().toISOString()
                }})}>검토용 인쇄 / PDF · 직인 없음</button> :
                <button className={admin?'cm-btn':'cm-primary'} disabled={!valid || busy} onClick={()=>print({kind:'certificate',doc:certificate})}>직접 서명·날인용 인쇄 / PDF</button>}</footer>
    </main>;
}

export default function CommitteeDesk({meeting,work,status,live,online,collapsed,voteControl,modeStatus,selectWork,step}) {
    const {state,actions}=useStore();
    const {agendas,attendance,members,writtenVotes,voteData,ballotErrors,dataConnectionError}=state;
    const [chosenTab,setTab]=useState(null);
    const countStatus=useCountStatus(meeting?.id,chosenTab || 'start',true);
    const [liveBoard,setLiveBoard]=useState(null);
    const [member,setMember]=useState(null);
    const tab=chosenTab==='count' && meeting?.aggregate_written ? 'entry' :
        chosenTab || (countStatus?.duty==='chair'?'entry':'register');
    const [column,setColumn]=useState(null);
    const [matrix,setMatrix]=useState(false);
    const [picked,setPicked]=useState([]);
    const [request,print]=useState(null);
    const [saving,setSaving]=useState(false);
    const [notice,setNotice]=useState('');
    const [error,setError]=useState('');
    const entryStatus=useRef(null);
    useImperativeHandle(modeStatus,()=>({
        get busy() { return saving || entryStatus.current?.busy; },
        get pending() {
            // The grid owns in-memory edits. Other tabs can only see this account's saved drafts.
            if (entryStatus.current) return entryStatus.current.pending;
            const board=tab==='entry' && liveBoard ? liveBoard : countStatus;
            if (!meeting || !canEnter(board)) return 0;
            return Object.keys(readCountDrafts(countStorageKey(meeting.id,board))).length;
        }
    }));
    const report=useMemo(()=>meeting && writtenReport({agendas,attendance,members,writtenVotes,voteData},meeting.id),
        [meeting,agendas,attendance,members,writtenVotes,voteData]);
    if (!meeting) return <p className="cm-empty">총회관리에서 총회를 등록하세요.</p>;
    if (!chosenTab && !countStatus) return <p className="cm-empty" role="status">총회 담당자를 확인하고 있습니다.</p>;
    const {stats,roster}=report;
    const opening=voteData.openingReports?.[meeting.id];
    const certificate=voteData.tallyConfirmations?.[meeting.id];
    const access=certificateAccess(countStatus,state.role);
    const info=meetingReportStats(meeting,meeting.items,stats,roster.length);
    const {q}=quorumReport(info);
    const counting=isWrittenCountingOpen(voteData,meeting.id,state.activeMeetingId);
    const busy=saving || !!dataConnectionError;
    const selected=meeting.items.filter(a=>a.vote_snapshot && picked.includes(decisionKey(a)));
    const stages=stageProgress(meeting,report,status,tab==='entry' && liveBoard ? liveBoard : countStatus,opening,certificate,voteData.electionReviews?.[meeting.id]);
    const targets=meeting.items.filter(a=>a.type!=='election' && !a.secret_ballot);
    const drafts=canEnter(countStatus) ? readCountDrafts(countStorageKey(meeting.id,countStatus)) : {};
    const modeLocked=targets.some(a=>drafts[a.id] || a.vote_snapshot || a.ballot_sheet || a.onsite_yes || a.onsite_no || a.onsite_abstain ||
        countStatus?.rows?.[a.id]?.chairSubmitted || countStatus?.rows?.[a.id]?.first || countStatus?.rows?.[a.id]?.second)
        || writtenVotes.some(v=>v.meeting_id===meeting.id);
    async function setMode(aggregate) {
        if (busy || modeLocked || !canSetWrittenMode(countStatus,aggregate) || voteControl.current?.canLeave()===false) return;
        if (!confirm(aggregate?'서면 제출 명부는 유지하고 개인별 개표를 생략할까요? 일반 안건의 서면 합계는 현장과 따로 입력합니다.':
            '기명 방식으로 돌아가 조합원별 서면 응답을 입력할까요?')) return;
        setSaving(true);setError('');setNotice('');
        try {
            await changeWrittenMode(meeting,countStatus,aggregate);
            if (!await actions.refreshAgendas()) throw new Error('저장 후 조회하지 못했습니다. 새로고침하세요.');
        } catch(e) { setError(e.message); }
        finally { setSaving(false); }
    }
    function openWritten(row) {
        navigate('count',null,false,{id:row.id,label:row.label});
    }
    function navigate(next,agenda=null,showMatrix=false,person=null) {
        if (saving || voteControl.current?.canLeave()===false) return;
        if (next==='count' && report.aggregate) next='entry';
        setTab(next); setMember(person); setColumn(agenda); setMatrix(showMatrix); setNotice(''); setError('');
    }
    async function save(action,data) {
        if (busy || (data.previous && !confirm('저장된 문서를 새 확정본으로 교체할까요?'))) return;
        setSaving(true);setNotice('');setError('');
        try {
            const doc=await actions.committeeDocument(meeting.id,action,{...data,version:voteData.meetingDataVersions?.[meeting.id]});
            setNotice('저장 완료 · '+koreanTime(doc.confirmedAt));
            if (action==='opening') print({kind:'opening',doc});
        } catch(e) { setError(e.message); }
        finally { setSaving(false); }
    }
    const issue=work && !work.vote_snapshot && ballotErrors[work.id];
    const versionReady=Object.hasOwn(meeting,'secret_ballot');
    return <div className={'cm-desk'+(collapsed?' cm-collapse':'')}>
        <nav className="cm-tabs" aria-label="선관위 업무">
            {tabs.map(([key,title,Icon],i)=><button key={key} disabled={key==='count' && report.aggregate} aria-pressed={key===tab} onClick={()=>{if (tab!==key) navigate(key);}}>
                <Icon size={18}/><span>{title}<span className="cm-stage">{i?i+'단계 · '+stages[key]:'성원 · 용지 대조'}</span></span>
            </button>)}
            <small title={live.title}>{online?'송출 중 · '+(live.title || '대기'):'송출 연결 대기'}</small>
        </nav>
        {tab!=='entry' && <div className="cm-bar">
            <b>재적 {roster.length}명</b><span>직접 {stats.direct}</span><span>대리 {stats.proxy}</span><span>서면 {stats.written}</span>
            <b className={q.ready?'cm-good':'cm-warn'}>개회 인정 {q.included} / 기준 {q.target}명 · {q.ready?'충족':Math.max(0,q.target-q.included)+'명 부족'}</b>
            {tab==='register' && <>
                {usesPaperDesk(meeting.id) && status!=='idle' &&
                    <AttendanceLookup key={meeting.id} meeting={meeting} report={report} disconnected={!!dataConnectionError}/>}
                {opening && <button className="cm-btn" disabled={busy} onClick={()=>print({kind:'opening',doc:opening})}>재인쇄 · {koreanTime(opening.confirmedAt)}</button>}
                <button className="cm-primary" disabled={busy || !roster.length || status==='idle' || !versionReady} onClick={()=>save('opening',{
                    previous:opening?.confirmedAt,counts:[roster.length,stats.direct,stats.proxy,stats.written],rule:info.quorumRule
                })}><Printer size={17}/>성원 보고 저장·인쇄</button></>}
            {tab==='count' && <button className="cm-btn" onClick={()=>navigate('count',null,!matrix)}>{matrix?'입력으로':'전체 검산표'}</button>}
            {tab==='verify' && <button className="cm-btn" disabled={!selected.length || busy} onClick={()=>print({kind:'decision',items:selected})}>선택 인쇄 ({selected.length})</button>}
        </div>}
        {tab==='register' && targets.length>0 && <div className="cm-mode">
            <strong>서면 개표 방식</strong>
            {Object.hasOwn(meeting,'aggregate_written') ?
                <div role="group" aria-label="서면 개표 방식">{['기명 · 개인별 입력','무기명 · 합계 입력'].map((label,index)=>
                    <button key={label} aria-pressed={report.aggregate===!!index} onClick={()=>setMode(!!index)}
                        disabled={busy || modeLocked || !canSetWrittenMode(countStatus,!!index) || report.aggregate===!!index}>{label}</button>)}</div> :
                <span>무기명 합계 입력은 DB 업데이트 후 사용할 수 있습니다.</span>}
            <small>{modeLocked?'개표 기록이 있어 방식이 잠겼습니다.':
                countStatus?.unavailable?'권한을 확인하지 못했습니다. 연결 상태를 확인하세요.':
                !countStatus?.enabled?'개표 집계 입력에서 담당자를 먼저 배정하세요.':
                report.aggregate?'제출자만 접수하고 안건별 합계를 입력합니다.':
                !canSetWrittenMode(countStatus,true)?'현재 계정에는 방식 변경 권한이 없습니다.':
                countStatus.canEnableAggregate?'무기명으로 전환할 수 있습니다. 기명 복귀는 관리자 또는 위원장이 담당합니다.':
                '관리자 또는 위원장이 개표 전 변경할 수 있습니다.'}</small>
            {report.aggregate && <button className="cm-primary" onClick={()=>navigate('entry')}>개표 집계 입력 <ChevronRight size={16}/></button>}
        </div>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {tab==='overview' ? <CommitteeOverview {...{meeting,report,state,status,navigate,openWritten}} control={voteControl}/> :
        tab==='entry' ? <CountSheet mid={meeting.id} focusId={column?.id} onBoard={setLiveBoard} entryStatus={entryStatus}/> :
        !versionReady ? <p role="alert">선관위 데이터베이스 업데이트가 필요합니다. 20261218103000 마이그레이션 적용 후 새로고침하세요.</p> :
        tab==='certificate' && !access.view ?
            !countStatus || countStatus.unavailable ? <p className="cm-help">확인서 권한을 확인하고 있습니다.</p> :
            <p className="cm-help">이 총회의 확인서 발급은 {countStatus.mode==='solo'?'배정된 위원장이':'위원장과 관리자가'} 담당합니다.</p> :
        tab==='certificate' ? <Closing key={[certificate?.confirmedAt,access.issue].join(':')} canIssue={access.issue}
            {...{meeting,report,opening,certificate,save,print,busy}} go={id=>{selectWork(id);navigate('verify');}}/> :
        tab==='verify' ? <div className="cm-work">
            <aside className="cm-list"><h2>안건 <b>{meeting.items.filter(a=>a.vote_snapshot).length} / {meeting.items.length} 확정</b></h2>
                <div className="cm-scroll">{meeting.items.map(a=>{
                    const key=decisionKey(a);
                    const problem=!a.vote_snapshot && ballotErrors[a.id];
                    return <div key={a.id} className="cm-option">
                        <input type="checkbox" aria-label={a.title+' 인쇄 선택'} disabled={!a.vote_snapshot} checked={picked.includes(key)}
                            onChange={e=>setPicked(e.target.checked?[...picked,key]:picked.filter(x=>x!==key))}/>
                        <button aria-pressed={work?.id===a.id} onClick={()=>selectWork(a.id)}>
                            <span>{a.secret_ballot && <LockKeyhole size={14} className="inline"/>} {a.title}</span>
                            <small className={problem?'cm-warn':a.vote_snapshot?'cm-good':''}>{a.vote_snapshot?'확정':problem?'확인':a.ballot_sheet?'검산':'대기'}</small></button>
                    </div>;
                })}</div>
            </aside>
            <main className="cm-pane" key={work?.id}>{work ? <>
                {report.aggregate && countStatus?.enabled && <WrittenSummary meeting={meeting} report={report} board={countStatus}
                    errors={ballotErrors} open={a=>navigate('entry',a)}/>}
                {issue && !report.aggregate && !work.secret_ballot && work.type!=='election' && <button className="cm-btn" onClick={()=>navigate('count',work)}>서면 원본 확인 <ChevronRight size={16}/></button>}
                {countStatus?.enabled ?
                    <>
                        {work.vote_snapshot && <p className="cm-help">{work.vote_snapshot.declaration}</p>}
                        <button className="cm-primary" onClick={()=>navigate('entry',work)}>{countStatus.mode==='solo'?'위원장 단독 입력':'이중 검산'} · 개표 집계 입력으로 이동</button>
                    </> :
                    <VoteControl committeeMode ref={voteControl} compact agendaId={work.id} live={live} onStep={step}/>}
                <footer className="cm-actions">
                    {work.decision_number>0 && <span>{work.decision_number}차 · {work.vote_snapshot?koreanTime(work.vote_snapshot.timestamp):'정정 중'} {work.correction_reason && '· '+work.correction_reason}</span>}
                    <button className="cm-primary" disabled={!work.vote_snapshot || busy} onClick={()=>print({kind:'decision',items:[work]})}><Printer size={17}/>의장용 인쇄</button>
                    <button className="cm-btn" disabled={work.id===meeting.items.at(-1)?.id} onClick={()=>step(1)}>다음 안건 <ChevronRight size={15}/></button>
                </footer>
            </> : <p>왼쪽에서 안건을 선택하세요.</p>}</main>
        </div> : matrix ? <Matrix report={report} open={a=>navigate('count',a)}/> :
        <WrittenDialog key={meeting.id+':'+tab+':'+column?.id} ref={voteControl} inline view={tab} initialAgenda={column} initialMember={member} {...{meeting,report,counting,print,openWritten}}
            canManage={state.role==='admin' || countStatus?.duty==='chair'}
            admission={status==='open' && state.activeMeetingId===meeting.id}/>}
        {request && <CommitteePrint meeting={meeting} request={request} close={()=>print(null)}/>}
    </div>;
}
