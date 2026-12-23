'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import { Check, FlaskConical, Monitor, RotateCcw, Search, X } from 'lucide-react';
import { changeAttendance, emptyPractice, practiceAudit, practiceDeclaration } from '@/lib/rehearsal';
import { getElectionRule } from '@/lib/electionRules';

const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 font-semibold hover:bg-slate-100 disabled:opacity-40';
const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 font-bold text-white hover:bg-blue-800 disabled:opacity-40';
const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-base';
const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const subscribe = () => () => {};
const choices = ['yes','no','abstain'];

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

function Practice({ config, storageKey, version }) {
    const {meeting,items,members,positions} = config;
    const [practice,setPractice] = useState(()=>load(storageKey,version));
    const [warning,setWarning] = useState(false);
    const [query,setQuery] = useState('');
    const [preview,setPreview] = useState(false);
    const audit = useMemo(()=>practiceAudit(config,practice),[config,practice]);
    const {meetingStats:stats,opening,agendaResults,errors,electionAgendas} = audit;
    const row = agendaResults.find(a=>a.id===practice.current) || agendaResults[0];
    const hasElection = electionAgendas.length>0;
    const confirmed = Object.keys(practice.confirmed).length;
    function save(changes, reset=false) {
        const next = reset ? emptyPractice() : {...practice,...changes};
        setPractice(next);
        try {
            if (reset) sessionStorage.removeItem(storageKey);
            else sessionStorage.setItem(storageKey,JSON.stringify({version,practice:next}));
            setWarning(false);
        } catch { setWarning(true); }
    }
    function reset() {
        if (!confirm('이 탭의 리허설 출석과 투표 기록을 모두 비울까요? 실전 기록은 유지됩니다.')) return;
        setQuery('');
        save(null,true);
    }
    function admitAll() {
        const records = {...practice.records};
        for (const m of members) records[m.id] ??= {type:'direct',election:hasElection};
        save({records});
    }
    const matches = members.filter(m=>(m.name+' '+(m.unit || '')).includes(query.trim()));
    return <main className="min-h-screen bg-slate-50 text-sm text-slate-900 break-keep">
        <header className="sticky top-0 z-10 border-b border-amber-300 bg-amber-100">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-5 py-3">
                <span className="flex items-center gap-2 rounded-lg bg-amber-950 px-3 py-2 font-bold text-amber-100"><FlaskConical size={17}/>리허설</span>
                <div className="mr-auto"><h1 className="text-lg font-bold">{meeting.title}</h1>
                    <p className="text-xs text-amber-900">이 탭에서만 연습합니다. 실전 기록과 송출 화면은 바뀌지 않습니다.</p></div>
                <button className={button+' bg-white'} onClick={reset}><RotateCcw size={15}/>연습 초기화</button>
                <a href="/studio" className="font-bold text-amber-950 underline underline-offset-4"
                    onClick={e=>{if (!confirm('리허설을 나가 실전 운영 화면으로 이동할까요?')) e.preventDefault();}}>실전 운영으로 이동</a>
            </div>
        </header>
        <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
            {warning && <p role="alert">이 브라우저에서 저장할 수 없습니다. 새로고침하면 연습 내용이 사라집니다.</p>}
            <section className={panel+' flex flex-wrap items-center gap-x-8 gap-y-3'}>
                <div className="mr-auto">
                    <h2 className="font-bold text-slate-600">개의 성원 · 재적 {members.length}명</h2>
                    <p className="mt-1 text-2xl font-bold">{opening.included} / {opening.target}명
                        <span className={'ml-3 text-sm '+(opening.ready?'text-emerald-700':'text-amber-800')}>{opening.ready?'충족':'미달'}</span></p>
                </div>
                {[['직접',stats.direct],['대리',stats.proxy],['서면',stats.written],['선거 참여',stats.election],['확정 안건',confirmed+' / '+items.length]].map(([label,n])=>
                    <div key={label}><p className="text-slate-500">{label}</p><strong className="text-xl tabular-nums">{n}</strong></div>)}
            </section>
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(340px,2fr)_3fr]">
                <section className={panel}>
                    <div className="flex items-center justify-between">
                        <h2 className="text-lg font-bold">출석 접수</h2>
                        <button className={practice.open?primary:button} disabled={confirmed>0}
                            onClick={()=>save({open:!practice.open})}>{practice.open?'접수 마감':'접수 재개'}</button>
                    </div>
                    <p className="my-3 text-xs text-slate-600">{confirmed?'접수를 재개하려면 연습 확정을 모두 취소하세요.':practice.open?'직접 참석자는 현장 선거, 대리·서면 참석자는 우편 선거로 연습합니다.':'접수를 마쳤습니다. 안건별 개표 결과를 확정할 수 있습니다.'}</p>
                    <div className="flex items-center gap-2">
                        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-300 p-2"><Search size={16}/>
                            <input className="min-w-0 flex-1" aria-label="조합원 검색" placeholder="이름 또는 동·호수" value={query} onChange={e=>setQuery(e.target.value)}/></label>
                        <button className={button} disabled={!practice.open || !members.length} onClick={admitAll}>미접수 전원 직접</button>
                    </div>
                    <div className="mt-3 max-h-[52vh] divide-y divide-slate-100 overflow-auto">
                        {matches.length===0 && <p className="py-5 text-slate-500">해당 조합원이 없습니다.</p>}
                        {matches.map(m=>{
                            const entry=practice.records[m.id];
                            const change = value=>save(changeAttendance(practice,m.id,value));
                            return <div key={m.id} className="flex flex-wrap items-center gap-2 py-2.5">
                                <div className="mr-auto"><strong>{m.name}</strong><div className="text-xs text-slate-500">{m.unit}</div></div>
                                <select aria-label={m.name+' 참석 방식'} disabled={!practice.open} className={field+' !px-1 !text-sm'}
                                    value={entry?.type || ''} onChange={e=>change(e.target.value?{type:e.target.value,election:hasElection && e.target.value==='direct'}:null)}>
                                    <option value="">미접수</option><option value="direct">직접</option><option value="proxy">대리</option><option value="written">서면</option>
                                </select>
                                {hasElection && <label className="flex items-center gap-1 text-xs">
                                    <input type="checkbox" disabled={!practice.open || !entry} checked={!!entry?.election}
                                        onChange={e=>change({...entry,election:e.target.checked})}/>{!entry?'선거':entry.type==='direct'?'현장':'우편'}
                                </label>}
                            </div>;
                        })}
                    </div>
                </section>
                <section className={panel+' min-w-0 space-y-4'}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-lg font-bold">안건별 개표</h2>
                        {positions.map(p=><span key={p.position} className="rounded-full bg-slate-100 px-3 py-1 text-xs">{p.position} {p.seats}명 선출</span>)}
                    </div>
                    {row ? <>
                        <select className={field+' w-full truncate font-semibold'} aria-label="개표 안건" value={row.id}
                            onChange={e=>save({current:Number(e.target.value)})}>
                            {agendaResults.map(r=><option value={r.id} key={r.id}>{practice.confirmed[r.id]?'✓ ':''}{r.title}</option>)}
                        </select>
                        <CountPanel key={row.id} {...{row,practice,save,audit}} error={errors[row.id]} preview={()=>setPreview(true)}/>
                    </> : <p>등록된 안건이 없습니다.</p>}
                </section>
            </div>
            <section className={panel}>
                <h2 className="mb-3 text-lg font-bold">연습 결과</h2>
                {agendaResults.map(r=><button key={r.id} onClick={()=>{save({current:r.id});window.scrollTo(0,0);}}
                    className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-3 text-left hover:bg-slate-50">
                    <span className="flex-1">{r.title}</span>
                    <span className="text-slate-500">{r.totalVotes} / {r.attendanceCount}표</span>
                    <strong className="w-28 text-right text-blue-800">{practice.confirmed[r.id]?r.result:'미확정'}</strong>
                </button>)}
            </section>
            <p className="text-xs text-slate-500">명부와 안건은 화면을 열 때 불러옵니다. 구성이 바뀐 뒤 새로고침하거나 탭을 닫으면 연습 기록이 사라집니다.</p>
        </div>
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

function CountPanel({row,practice,save,audit,error,preview}) {
    const {id,isElection,agenda,final,onsite} = row;
    const locked = !!practice.confirmed[id];
    const rule = isElection && getElectionRule(agenda,audit.electionAgendas);
    const labels = rule?.isContest ? ['선택','미선택','기권'] : ['찬성','반대','기권'];
    const fixed = audit.memberRows.filter(({record:r})=>isElection ? r?.has_election && r.type!=='direct' : r?.type==='written');
    const papers = practice.papers[id] || {};
    function fill(responses) {
        save({papers:{...practice.papers,[id]:responses}});
    }
    function count(key,value) {
        const n=Number(value);
        if (Number.isSafeInteger(n) && n>=0 && n<=999999)
            save({counts:{...practice.counts,[id]:{...onsite,[key]:n}}});
    }
    function confirmResult() {
        const confirmed = {...practice.confirmed};
        if (locked) delete confirmed[id];
        else confirmed[id]=true;
        save({confirmed});
    }
    const problem = error || (row.mismatch?'인정 출석과 개표 합계가 다릅니다.':!row.attendanceCount?'참석자를 먼저 접수하세요.':'');
    return <>
        <h3 className="font-semibold">{row.title}</h3>
        {agenda.secret_ballot ? <p>비밀투표입니다. 모든 표를 섞어 현장 집계에 입력하세요.</p> :
            fixed.length>0 && <fieldset disabled={locked} className="rounded-lg bg-slate-50 p-3">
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
        <fieldset disabled={locked} className="grid grid-cols-3 gap-3">
            <legend className="mb-2 font-semibold">현장 집계 · 대상 {agenda.secret_ballot ? row.attendanceCount : isElection ? audit.meetingStats.election-fixed.length : audit.meetingStats.direct+audit.meetingStats.proxy}명</legend>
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
            <button className={primary} disabled={!locked && (practice.open || !!problem)} onClick={confirmResult}><Check size={16}/>{locked?'연습 확정 취소':'연습 결과 확정'}</button>
            <button className={button} disabled={!locked} onClick={preview}><Monitor size={16}/>결과 화면 연습</button>
        </div>
        {practice.open && <p className="text-xs text-slate-600">출석 접수를 마감하면 결과를 확정할 수 있습니다.</p>}
    </>;
}
