'use client';

import { approvalReportRows } from '@/lib/jointApproval';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, FileCheck2, FlaskConical, Monitor, RotateCcw, Search, X } from 'lucide-react';
import { changeAttendance, emptyPractice, practiceAudit, practiceDeclaration, practiceBoard,
    sampleAttendance, samplePapers, sampleOnsite, submitPractice, decidePractice, practiceSnapshot, restorePractice } from '@/lib/rehearsal';
import CountGrid from '@/components/admin/CountGrid';
import { CANCEL_REASON } from '@/lib/committee';
import { getElectionRule } from '@/lib/electionRules';
import { supabase } from '@/lib/supabase';
import { createCountSync, listenForAttendance } from '@/lib/attendanceSignals';
import { deskSnapshot, followsDesk, nextDeskSnapshot } from '@/lib/rehearsalAttendance';

const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-100 disabled:opacity-40';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 font-bold text-white hover:bg-blue-800 disabled:opacity-40';
const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-base';
const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const subscribe = () => () => {};
const choices = ['yes','no','abstain'];
const deskTime = at => new Date(at).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour12:false});

async function readDesk(config) {
    const response=await fetch('/api/rehearsal/attendance?meeting='+config.meeting.id,
        {cache:'no-store', signal:AbortSignal.timeout(12000)});
    if (!response.ok) throw new Error('안내데스크 조회 실패');
    return deskSnapshot(config,await response.json());
}

function load(key,version) {
    try {
        const saved = JSON.parse(sessionStorage.getItem(key));
        if (saved?.version === version) return saved.practice;
    } catch { /* Practice still works when storage is disabled. */ }
    return emptyPractice();
}

export default function Rehearsal(props) {
    const ready = useSyncExternalStore(subscribe,()=>true,()=>false);
    return ready ? <Practice {...props}/> : <p className="p-8">리허설을 준비하고 있습니다…</p>;
}

function Practice({ config, storageKey, version, startAsChair }) {
    const {meeting,items,members,positions} = config;
    const [saved,setPractice] = useState(()=>restorePractice(config,load(storageKey,version)));
    const following=followsDesk(saved);
    const [desk,setDesk]=useState(null);
    const [deskError,setDeskError]=useState('');
    const [locking,setLocking]=useState(false);
    const [refresh,setRefresh]=useState(0);
    const unavailable=following && (!desk || !!deskError);
    const practice=useMemo(()=>following && desk ? {...saved,...desk} : saved,[following,desk,saved]);
    useEffect(()=>{
        if (!following || locking) return;
        let stopped=false;
        const sync=createCountSync(async signal=>{
            if (!signal && document.hidden) return;
            try {
                const next=await readDesk(config);
                if (!stopped) {
                    setDesk(previous=>nextDeskSnapshot(previous,next));
                    setDeskError('');
                }
            } catch {
                if (!stopped) setDeskError('안내데스크 집계를 갱신하지 못했습니다. 연결과 관리자 로그인을 확인하세요.');
            }
        });
        // Rehearsal has no StoreProvider. Subscribe only to the signal, then
        // read the authorized attendance projection without any vote choices.
        const signals=listenForAttendance(payload=>{
            if (payload?.meetingId===config.meeting.id && ['attendance','election'].includes(payload.change)) {
                void sync.wake();
            }
        });
        const channel=supabase.channel('attendance_sync')
            .on('broadcast',{event:'changed'},({payload})=>signals.receive(payload))
            .subscribe(status=>sync.connection(status==='SUBSCRIBED'));
        void sync.refresh();
        document.addEventListener('visibilitychange',sync.refresh);
        window.addEventListener('online',sync.refresh);
        return ()=>{
            stopped=true;
            sync.stop();
            signals.close();
            void supabase.removeChannel(channel);
            window.removeEventListener('online',sync.refresh);
            document.removeEventListener('visibilitychange',sync.refresh);
        };
    },[config,following,locking,refresh]);
    const [warning,setWarning] = useState(false);
    const [query,setQuery] = useState('');
    const [preview,setPreview] = useState(false);
    const [certificate,setCertificate]=useState(false);
    const [chair,setChair]=useState(()=>practice.chair ?? !!startAsChair);
    const [notice,setNotice]=useState('');
    const draftKey=storageKey+':drafts:'+version;
    const audit = useMemo(()=>practiceAudit(config,practice),[config,practice]);
    const {meetingStats:stats,opening,agendaResults,errors,electionAgendas} = audit;
    const row = agendaResults.find(a=>a.id===practice.current) || agendaResults[0];
    const hasElection = electionAgendas.length>0;
    const electionDirect=audit.memberRows.filter(r=>r.hasElection && r.attendanceType==='direct').length;
    const confirmed = Object.keys(practice.confirmed).length;
    const board=useMemo(()=>practiceBoard(config,practice,audit),[config,practice,audit]);
    const sample=useMemo(()=>sampleAttendance(config),[config]);
    const hasRecords=Object.keys(practice.records).length>0;
    const missingPapers=Object.keys(errors).length;
    function save(changes, reset=false) {
        // A role switch must not persist a live response as a frozen snapshot.
        const next = reset ? emptyPractice() : {...(following && !practice.open ? practice : saved),...changes};
        setNotice('');
        setPractice(next);
        try {
            if (reset) {
                sessionStorage.removeItem(storageKey);
                sessionStorage.removeItem(draftKey);
            }
            else sessionStorage.setItem(storageKey,JSON.stringify({version,practice:next}));
            setWarning(false);
        } catch { setWarning(true); }
    }
    function reset() {
        if (!confirm('이 탭의 연습 기록을 모두 비우고 안내데스크 출석을 다시 연동할까요? 실전 기록은 유지됩니다.')) return;
        setQuery('');
        setPreview(false);
        setCertificate(false);
        setDesk(null);
        setDeskError('');
        setRefresh(n=>n+1);
        save(null,true);
    }
    async function startCounting(resume=false) {
        if (locking) return;
        if (!following && !resume) {
            save({open:false,chair:true});
            setChair(true);
            return;
        }
        setLocking(true);
        setNotice('');
        try {
            const latest=await readDesk(config);
            setDesk(latest);
            setDeskError('');
            if (!resume && !Object.keys(latest.records).length) {
                setNotice('안내데스크에 접수된 인원이 없습니다.');
                return;
            }
            save({...latest,source:'live',open:false,chair:resume?chair:true});
            if (!resume) setChair(true);
        } catch {
            setNotice('최신 인원을 확인하지 못했습니다. 다시 시도하세요.');
        } finally { setLocking(false); }
    }
    function switchRole(next) {
        setChair(next);
        save({chair:next});
    }
    function generatePapers() {
        const papers=samplePapers(config,practice);
        save({papers});
        setNotice('비어 있는 서면·우편 응답을 채웠습니다. 기존 응답과 무기명 안건은 유지했습니다.');
    }
    function submit(action,entries) {
        try {
            if (locking || unavailable || action!=='submit') return false;
            save(submitPractice(practice,audit,board,entries));
            setNotice(Object.keys(entries).length+'건 연습 제출 완료 · 각 행의 현장 검산을 눌러 확인하세요.');
            return true;
        } catch (error) { setNotice(error.message);return false; }
    }
    function decide({row},checks) {
        if (locking || unavailable) return;
        if (row.frozen && !confirm(row.title+' · 연습 확정을 취소할까요? 다시 입력해야 합니다.')) return;
        try {
            save(decidePractice(practice,audit,board,row.id,checks,row.frozen ? CANCEL_REASON : ''));
            setNotice(row.title+(row.frozen?' · 연습 확정 취소':' · 연습 확정 완료'));
        } catch (error) { setNotice(error.message); }
    }
    function admitAll() {
        const records = {...practice.records};
        for (const m of members) records[m.id] ??= {type:'direct',election:hasElection};
        save({records});
    }
    const matches = members.filter(m=>[m.name,m.unit,practice.records[m.id]?.proxyName].join(' ').includes(query.trim()));
    return <main className="min-h-screen bg-slate-50 text-sm text-slate-900 break-keep">
        <header className="border-b border-amber-300 bg-amber-100">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-5 py-3">
                <span className="flex items-center gap-2 rounded-lg bg-amber-950 px-3 py-2 font-bold text-amber-100"><FlaskConical size={17}/>리허설</span>
                <div className="mr-auto"><h1 className="text-lg font-bold">{meeting.title}</h1>
                    <p className="text-xs text-amber-900">이 탭에서만 연습합니다. 실전 기록과 송출 화면은 바뀌지 않습니다.</p></div>
                <button className={button+' bg-white'} disabled={locking} onClick={reset}><RotateCcw size={15}/>연습 초기화</button>
                <a href="/studio" className="font-bold text-amber-950 underline underline-offset-4"
                    onClick={e=>{if (!confirm('리허설을 나가 실전 운영 화면으로 이동할까요?')) e.preventDefault();}}>실전 운영으로 이동</a>
            </div>
        </header>
        <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
            {warning && <p role="alert">이 브라우저에서 저장할 수 없습니다. 새로고침하면 연습 내용이 사라집니다.</p>}
            <section className={panel+' space-y-4'}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex rounded-xl bg-slate-100 p-1" role="group" aria-label="체험 역할">
                        {['관리자 체험','선관위원장 체험'].map((label,i)=>
                            <button key={label} disabled={locking} aria-pressed={chair===!!i} onClick={()=>switchRole(!!i)}
                                className={'rounded-lg px-3 py-2.5 font-bold '+(chair===!!i?'bg-blue-700 text-white shadow-sm':'text-slate-700')}>{label}</button>)}
                    </div>
                    <button className={button} disabled={locking || (following && !desk)} onClick={()=>setCertificate(true)}><FileCheck2 size={17}/>투표결과 확인서 미리보기</button>
                </div>
                <div className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-4 py-3">
                    <div className="mr-auto space-y-1">
                        <strong className="text-blue-900">{following ? (practice.deskStatus==='closed'?'실전 접수 마감 · 재개 대기':'안내데스크 출석 자동 연동') :
                            saved.deskAt ? '개표 연습 · 출석 고정' : '가상 출석 연습'}</strong>
                        {practice.deskAt && <span className="ml-2 text-xs text-slate-600">{deskTime(practice.deskAt)} 기준</span>}
                        <p className="text-slate-600">{following ?
                            '개표 연습 중에도 접수가 바뀌면 출석과 선거 참여를 바로 갱신합니다. 실전 접수 마감 시 인원을 고정하고 재개 시 다시 연동합니다.' :
                            '안내데스크의 이후 변경은 반영되지 않습니다. 이 탭에서만 연습합니다.'} 실제 투표 선택은 가져오지 않습니다.</p>
                    </div>
                    {following ? <>
                        <button className={button+' bg-white'} disabled={locking} onClick={()=>setRefresh(n=>n+1)}>지금 갱신</button>
                        {!practice.open && <button className={button+' bg-white'} disabled={locking || unavailable}
                            onClick={()=>save({...desk,source:'fixed'})}>출석 고정</button>}
                    </> : saved.deskAt ?
                        <button className={button+' bg-white'} disabled={locking} onClick={()=>startCounting(true)}>실시간 연동 재개</button> :
                        <button className={button+' bg-white'} onClick={reset}>초기화 후 안내데스크 연동</button>}
                </div>
                {following && deskError && <p role="alert" className="font-semibold text-red-700">{deskError} {desk && '마지막으로 확인한 집계입니다.'}</p>}
                <div className="flex flex-wrap gap-2">
                    {practice.open && <button className={primary} disabled={locking || !hasRecords || (following && !!deskError)}
                        onClick={()=>startCounting()}>{locking?'최신 인원 확인 중…':following?'개표 연습 시작':'접수 마감 후 위원장 체험'}</button>}
                    {following && practice.open && <button className={button} disabled={locking}
                        onClick={()=>{save({source:'manual',chair:false});setChair(false);}}>빈 명부로 직접 연습</button>}
                    {practice.open && (following || !hasRecords) && <button className={button} disabled={locking || !members.length}
                        onClick={()=>save({source:'manual',records:sample})}>가상 출석 자동 생성 ({Object.keys(sample).length}명)</button>}
                    {(!following || !practice.open) && <button className={button} disabled={locking || !hasRecords || !missingPapers}
                        onClick={generatePapers}>서면·우편투표 자동 생성</button>}
                    {chair && !practice.open && !saved.deskAt && <button className={button} disabled={confirmed>0}
                        onClick={()=>save({open:true})}>접수 재개</button>}
                </div>
                <p className="text-slate-600">{following && practice.open ? (!desk ? (deskError?'':'안내데스크 집계를 불러오는 중입니다…') :
                    !hasRecords?'안내데스크 접수를 기다리고 있습니다.':'개표 연습을 시작해도 실전 접수는 그대로 유지됩니다.') :
                    !hasRecords && following?'안내데스크 접수를 기다리고 있습니다.':
                    !hasRecords?'가상 출석을 생성하거나 관리자 체험에서 직접 출석을 접수하세요.':
                    missingPapers?'서면·우편 응답이 필요한 안건 '+missingPapers+'건입니다. 연습용 응답을 직접 입력하거나 자동 생성하세요.':
                    practice.open?'접수를 마감하면 안건별 표수를 입력하고 검산할 수 있습니다.':
                    chair?'현장 표수를 입력하거나 예시를 채우고 제출하세요. 각 행에서 현장 검산 후 연습 결과를 확정합니다.':
                    '선관위원장 체험에서 같은 연습 자료로 일괄 입력과 현장 검산을 연습할 수 있습니다.'}</p>
                {notice && <p role="status" className="font-semibold text-blue-800">{notice}</p>}
            </section>
            {(!following || desk) && <>
            <section className={panel+' flex flex-wrap items-center gap-x-8 gap-y-3'}>
                <div className="mr-auto">
                    <h2 className="font-bold text-slate-600">개의 성원 · 재적 {members.length}명</h2>
                    <p className="mt-1 text-2xl font-bold">{opening.included} / {opening.target}명
                        <span className={'ml-3 text-sm '+(opening.ready?'text-emerald-700':'text-amber-800')}>{opening.ready?'충족':'미달'}</span></p>
                </div>
                {[['일반 출석',stats.total],['직접',stats.direct],['대리',stats.proxy],['서면',stats.written],['선거 참여',stats.election],['확정 안건',confirmed+' / '+items.length]].map(([label,n])=>
                    <div key={label}><p className="text-slate-500">{label}</p><strong className="text-xl tabular-nums">{n}</strong></div>)}
                {hasElection && <p className="w-full text-slate-600">선거 참여 {stats.election}명 중 현장 {electionDirect}명 · 우편 {stats.election-electionDirect}명
                    {stats.participantTotal>stats.total && ' · 우편으로 선거에만 참여한 '+(stats.participantTotal-stats.total)+'명은 일반 출석에서 제외됩니다.'}</p>}
            </section>
            {chair && practice.deskAt && stats.proxy>0 && <details className={panel}>
                <summary className="cursor-pointer font-bold">대리 참석 명부 · {stats.proxy}명 (읽기 전용)</summary>
                {members.filter(m=>practice.records[m.id]?.type==='proxy').map(m=><p className="mt-2" key={m.id}>
                    {m.unit} {m.name}　대리인 {practice.records[m.id].proxyName || '성명 미입력'}</p>)}
            </details>}
            {chair ? <section className="count-sheet" aria-label="선관위원장 개표 연습">
                <h2>개표 집계 입력 · 리허설</h2>
                {practice.open ? <p>{following?'현재 안내데스크 인원으로 연습하려면 위에서 개표 연습 시작을 누르세요.':'출석 접수 중입니다. 위에서 접수를 마감하세요.'}</p> :
                    <CountGrid board={board} audit={audit} ballotErrors={errors} storageKey={draftKey}
                        busy={locking} disconnected={unavailable} attendanceMode={following?practice.deskStatus:saved.deskAt?'fixed':'manual'}
                        sampleCounts={sampleOnsite} save={submit} decide={decide}
                        getHistory={id=>(practice.history || []).filter(event=>event.aid===id).reverse()}/>}
            </section> : <div className="grid items-start gap-5 lg:grid-cols-[minmax(340px,2fr)_3fr]">
                <section className={panel}>
                    <div className="flex items-center justify-between">
                        <h2 className="text-lg font-bold">{practice.deskAt?'안내데스크 접수 내역':'출석 접수'}</h2>
                        {!practice.deskAt && <button className={practice.open?primary:button} disabled={confirmed>0}
                            onClick={()=>save({open:!practice.open})}>{practice.open?'접수 마감':'접수 재개'}</button>}
                    </div>
                    <p className="my-3 text-xs text-slate-600">{practice.deskAt?'안내데스크 출석은 읽기 전용입니다.':confirmed?'접수를 재개하려면 연습 확정을 모두 취소하세요.':practice.open?'직접 참석자는 현장 선거, 대리·서면 참석자는 우편 선거로 연습합니다.':'접수를 마쳤습니다. 안건별 개표 결과를 확정할 수 있습니다.'}</p>
                    <div className="flex items-center gap-2">
                        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-300 p-2"><Search size={16}/>
                            <input className="min-w-0 flex-1" aria-label="조합원 검색" placeholder="성명 · 동·호수 · 대리인" value={query} onChange={e=>setQuery(e.target.value)}/></label>
                        {!practice.deskAt && <button className={button} disabled={!practice.open || !members.length} onClick={admitAll}>미접수 전원 직접</button>}
                    </div>
                    <div className="mt-3 max-h-[52vh] divide-y divide-slate-100 overflow-auto">
                        {matches.length===0 && <p className="py-5 text-slate-500">해당 조합원이 없습니다.</p>}
                        {matches.map(m=>{
                            const entry=practice.records[m.id];
                            const change = value=>save(changeAttendance(practice,m.id,value));
                            return <div key={m.id} className="flex flex-wrap items-center gap-2 py-2.5">
                                <div className="mr-auto"><strong>{m.name}</strong><div className="text-xs text-slate-500">{m.unit}</div></div>
                                {practice.deskAt ? <span className="text-slate-700">{!entry?'미접수':
                                    [({direct:'직접',proxy:'대리인 '+(entry.proxyName || '성명 미입력'),written:'서면'})[entry.type],entry.election && (entry.type==='direct'?'현장 선거':'우편 선거')].filter(Boolean).join(' · ')}</span> : <>
                                <select aria-label={m.name+' 참석 방식'} disabled={!practice.open} className={field+' !px-1 !text-sm'}
                                    value={entry?.type || ''} onChange={e=>change(e.target.value?{type:e.target.value,election:hasElection && e.target.value==='direct'}:null)}>
                                    <option value="">미접수</option><option value="direct">직접</option><option value="proxy">대리</option><option value="written">서면</option>
                                </select>
                                {hasElection && <label className="flex items-center gap-1 text-xs">
                                    <input type="checkbox" disabled={!practice.open || !entry} checked={!!entry?.election}
                                        onChange={e=>change({...entry,election:e.target.checked})}/>{!entry?'선거':entry.type==='direct'?'현장':'우편'}
                                </label>}
                                </>}
                            </div>;
                        })}
                    </div>
                </section>
                <section className={panel+' min-w-0 space-y-4'}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-lg font-bold">안건별 개표</h2>
                        {positions.map(p=><span key={p.position} className="rounded-full bg-slate-100 px-3 py-1 text-xs">{p.position} {p.seats}명 선출</span>)}
                    </div>
                    {following && practice.open ? <p>개표 연습을 시작하면 안건별 입력이 열립니다.</p> : row ? <>
                        <select disabled={locking} className={field+' w-full truncate font-semibold'} aria-label="개표 안건" value={row.id}
                            onChange={e=>save({current:Number(e.target.value)})}>
                            {agendaResults.map(r=><option value={r.id} key={r.id}>{practice.confirmed[r.id]?'✓ ':''}{r.title}</option>)}
                        </select>
                        {board.rows[row.id].stats.aggregateWritten ?
                            <button className={button} disabled={locking} onClick={()=>switchRole(true)}>위원장 화면에서 무기명 서면·현장 합계 입력</button> :
                            <CountPanel disabled={locking || unavailable} key={row.id} {...{row,practice,save,audit,decide}} error={errors[row.id]} preview={()=>setPreview(true)}/>}

                    </> : <p>등록된 안건이 없습니다.</p>}
                </section>
            </div>}
            <section className={panel}>
                <h2 className="mb-3 text-lg font-bold">연습 결과</h2>
                {agendaResults.map(r=><button key={r.id} disabled={locking} onClick={()=>{
                    if (chair && r.frozen) { save({current:r.id});setPreview(true);return; }
                    save({current:r.id,chair:false});setChair(false);window.scrollTo(0,0);
                }}
                    className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-3 text-left hover:bg-slate-50">
                    <span className="flex-1">{r.title}</span>
                    <span className="text-slate-500">{r.totalVotes} / {r.attendanceCount}표</span>
                    <strong className="w-28 text-right text-blue-800">{practice.confirmed[r.id]?r.result:'미확정'}</strong>
                </button>)}
            </section>
            </>}
            <p className="text-xs text-slate-500">명부와 안건은 화면을 열 때 불러옵니다. 구성이 바뀐 뒤 새로고침하거나 탭을 닫으면 연습 기록이 사라집니다.</p>
        </div>
        {certificate && <PracticeCertificate {...{meeting,audit,confirmed}} close={()=>setCertificate(false)}/>}
        {preview && <div role="dialog" aria-label="리허설 결과 화면" aria-modal="true" className="fixed inset-0 z-20 grid place-items-center overflow-auto bg-slate-950 p-8 text-center text-white">
            <div className="max-w-4xl space-y-8">
                <p className="text-xl font-bold text-amber-300">리허설 · 송출되지 않는 연습 화면</p>
                <h2 className="text-3xl font-bold">{row.title}</h2>
                <p className="text-6xl font-black">{row.result}</p>
                <p className="whitespace-pre-line text-2xl leading-relaxed">{practiceDeclaration(row,electionAgendas)}</p>
                <button className={button+' hover:text-slate-950'} autoFocus onKeyDown={e=>{if(e.key==='Escape')setPreview(false);}} onClick={()=>setPreview(false)}><X size={16}/>닫기</button>
            </div>
        </div>}
    </main>;
}

function PracticeCertificate({meeting,audit,confirmed,close}) {
    const dialog=useRef(null);
    useEffect(()=>{
        const element=dialog.current;
        element.showModal();
        return ()=>element.close();
    },[]);
    const {agendaResults,meetingStats,activeMembers,opening}=audit;
    return <dialog ref={dialog} aria-labelledby="practice-certificate" onCancel={close}
        className="m-auto max-h-[90dvh] w-[96vw] max-w-4xl overflow-auto rounded-xl bg-white text-slate-950 shadow-2xl backdrop:bg-slate-950/60">
        <div className="sticky top-0 flex items-center justify-between gap-4 border-b border-amber-300 bg-amber-100 px-5 py-3 font-bold text-amber-950">
            <span>리허설 전용 · 공식 확인서로 사용할 수 없습니다.</span>
            <button className={button+' bg-white'} onClick={close}><X size={16}/>닫기</button>
        </div>
        <div className="space-y-5 p-5 sm:p-9">
            <div className="text-center">
                <h2 id="practice-certificate" className="text-xl font-bold">선거관리위원회 투표결과 확인서 · 연습용</h2>
                <p className="mt-2">{meeting.title}　{meeting.meeting_date}</p>
            </div>
            <div className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-4">
                <span>재적 <b>{activeMembers.length}명</b></span>
                <span>일반 출석 <b>{meetingStats.total}명</b></span>
                <span>선거 참여 <b>{meetingStats.election}명</b></span>
                <span>연습 확정 <b>{confirmed} / {agendaResults.length}건</b></span>
            </div>
            <p>직접 {meetingStats.direct}명 · 대리 {meetingStats.proxy}명 · 서면 {meetingStats.written}명　
                개의 기준 {opening.target}명 중 {opening.included}명 인정</p>
            <div className="overflow-x-auto">
                <table className="w-full min-w-[580px] text-center text-sm tabular-nums">
                    <thead className="bg-slate-100"><tr>{['안건·후보','참석','찬성·득표','반대·미선택','기권·무효','결과'].map(label=>
                        <th className="p-2" key={label}>{label}</th>)}</tr></thead>
                    <tbody>{agendaResults.flatMap(approvalReportRows).map(r=><tr className="border-b border-slate-200" key={r.key??r.id}>
                        <th className="max-w-xs p-2 text-left font-semibold">{r.title}
                            <small className="block font-normal text-slate-500">{r.thresholdLabel}</small></th>
                        {[r.attendanceCount,r.final.yes,r.final.no,r.final.abstain].map((value,i)=>
                            <td key={i}>{r.frozen?value:'—'}</td>)}
                        <td className={r.frozen?'font-bold':'text-slate-500'}>{r.frozen?r.result:'미확정'}</td>
                    </tr>)}</tbody>
                </table>
            </div>
            <p className="text-center text-slate-600">선거관리위원장 __________　 선거관리위원 __________　 선거관리위원 __________</p>
            <p className="text-center font-semibold text-amber-900">연습용 미리보기 · 직인과 서명은 적용되지 않습니다.</p>
        </div>
    </dialog>;
}

function CountPanel({disabled,row,practice,save,audit,error,preview,decide}) {
    const {id,isElection,agenda,final,onsite} = row;
    const locked = !!practice.confirmed[id];
    const awaitingReview = !locked && !!practice.submissions?.[id];
    const rule = isElection && getElectionRule(agenda,audit.electionAgendas);
    const labels = rule?.isContest ? ['선택','미선택','기권'] : ['찬성','반대','기권'];
    const fixed = audit.memberRows.filter(({record:r})=>isElection ? r?.has_election && r.type!=='direct' : r?.type==='written');
    const papers = practice.papers[id] || {};
    function fill(responses) {
        save({papers:{...practice.papers,[id]:responses},submissions:{...practice.submissions,[id]:null}});
    }
    function count(key,value) {
        const n=Number(value);
        if (Number.isSafeInteger(n) && n>=0 && n<=999999)
            save({counts:{...practice.counts,[id]:{...onsite,[key]:n}},submissions:{...practice.submissions,[id]:null}});
    }
    function confirmResult() {
        if (locked) return decide({row});
        save({confirmed:{...practice.confirmed,[id]:practiceSnapshot(row,audit)}});
    }
    const problem = error || (row.mismatch?'인정 출석과 개표 합계가 다릅니다.':!row.attendanceCount?'참석자를 먼저 접수하세요.':
        !row.quorumSatisfied?'의결 정족수 미달입니다.':'');
    return <>
        <h3 className="font-semibold">{row.title}</h3>
        {agenda.secret_ballot ? <p>비밀투표입니다. 신원과 분리한 투표지를 섞어 한 번만 집계하세요.</p> :
            fixed.length>0 && <fieldset disabled={disabled || locked} className="rounded-lg bg-slate-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                    <strong className="mr-auto">{row.fixedLabel} {fixed.length}명</strong>
                    {choices.map((key,i)=><button key={key} className={button+' bg-white !p-1.5 text-xs'} onClick={()=>fill(Object.fromEntries(fixed.map(r=>[r.member.id,key])))}>모두 {labels[i]}</button>)}
                </div>
                <div className="mt-2 max-h-36 overflow-y-auto">{fixed.map(({member:m})=>
                    <label className="flex items-center justify-between gap-3 py-1" key={m.id}>{m.name} {m.unit}
                        <select className="rounded border border-slate-300 bg-white p-1" value={papers[m.id] || ''} onChange={e=>fill({...papers,[m.id]:e.target.value})}>
                            <option value="">미입력</option>{choices.map((key,i)=><option key={key} value={key}>{labels[i]}</option>)}
                        </select>
                    </label>)}</div>
            </fieldset>}
        <fieldset disabled={disabled || locked} className="grid grid-cols-3 gap-3">
            <legend className="mb-2 font-semibold">{agenda.secret_ballot?'무기명 통합 개표':'현장 집계'} · 대상 {agenda.secret_ballot ? row.attendanceCount : isElection ? audit.meetingStats.election-fixed.length : audit.meetingStats.direct+audit.meetingStats.proxy}명</legend>
            {choices.map((key,i)=><label className="min-w-0" key={key}>{labels[i]}
                <input type="number" className={field+' mt-1 w-full'} min="0" step="1" value={onsite[key] || ''} placeholder="0" onChange={e=>count(key,e.target.value)}/>
                <span className="mt-1 block text-xs text-slate-500">합계 {final[key]}표</span>
            </label>)}
        </fieldset>
        <div className="space-y-2 rounded-lg bg-slate-900 p-4 text-white" aria-live="polite">
            <p className="text-slate-300">개표 {row.totalVotes} / 인정 출석 {row.attendanceCount}표 · {row.thresholdLabel}</p>
            <strong className="block text-lg">{problem || (locked?'확정 · ':'예상 · ')+row.result}</strong>
            {!problem && <p className="leading-6">{practiceDeclaration(row,audit.electionAgendas)}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={disabled || awaitingReview || (!locked && (practice.open || !!problem))} onClick={confirmResult}><Check size={16}/>{locked?'연습 확정 취소':'연습 결과 확정'}</button>
            <button className={button} disabled={!locked} onClick={preview}><Monitor size={16}/>결과 화면 연습</button>
        </div>
        {practice.open && <p className="text-xs text-slate-600">출석 접수를 마감하면 결과를 확정할 수 있습니다.</p>}
        {awaitingReview && <p>위원장이 제출한 표수입니다. 선관위원장 체험에서 현장 검산 후 확정하세요.</p>}
    </>;
}
