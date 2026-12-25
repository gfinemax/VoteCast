'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Check, FilePenLine, Search, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { getMeetingAdmissionStatus, isWrittenCountingOpen } from '@/lib/storeHelpers';
import { meetingReportStats, quorumReport } from '@/lib/quorum';
import { fillWrittenDraft, writtenCells, writtenKey, writtenReport } from '@/lib/writtenCounting';
import { admissionFilters, matchesAdmission, rosterRows } from '@/lib/admissionRoster';
import { writtenProgress } from '@/lib/committeeProgress';
import AdmissionTable from './AdmissionTable';

const options = [
    ['yes', '찬성', 'bg-emerald-700 text-white'],
    ['no', '반대', 'bg-rose-700 text-white'],
    ['abstain', '기권', 'bg-slate-700 text-white'],
    ['hold', '판독 보류', 'bg-amber-700 text-white'],
    ['invalid', '무효', 'bg-slate-900 text-white']
];
const primary = 'flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const secondary = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const memberLabel = m => [m.unit, m.name].filter(Boolean).join(' · ');

function WrittenFill({ target, cells, draft, setDraft, canWrite }) {
    const [last, setLast] = useState(null);
    const editable = cells.filter(c => !c.frozen).length;
    if (!editable) return null;
    function apply(plan, label) {
        if (!canWrite || !plan.changed) return;
        if (plan.replaced && !window.confirm(target.label + ' · 기존 입력 ' + plan.replaced +
            '건을 포함해 ' + plan.changed + '개 안건에 모두 ‘' + label + '’ 표시를 할까요?\n저장 전에 원본과 대조하세요.')) return;
        setLast({ before: draft, after: plan.next, label, changed: plan.changed });
        setDraft(plan.next);
    }
    return <div role="group" aria-label="선택한 결의서 일괄 입력"
        className="my-2 flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm">
        <strong>이 결의서 · 미확정 {editable}건</strong>
        {options.slice(0,2).map(([choice,label,color])=>{
            const plan = fillWrittenDraft(cells, target.id, draft, choice);
            return <button key={choice} type="button" disabled={!canWrite || !plan.changed}
                className={'rounded-lg px-4 py-2 font-semibold disabled:opacity-40 '+color}
                onClick={()=>apply(plan,label)}>전체 {label}</button>;
        })}
        {last?.after === draft && <button type="button" className={secondary} disabled={!canWrite}
            onClick={()=>{setDraft(last.before); setLast(null);}}>일괄 입력 되돌리기</button>}
        <span className="text-slate-600" aria-live="polite">{last?.after === draft
            ? last.changed+'건 '+last.label+' 선택 · 저장 전' : '원본과 대조한 뒤 저장하세요.'}</span>
    </div>;
}

export default function WrittenAdmission({ meetingId, compact = false, onAdmission, saving }) {
    const { state, actions } = useStore();
    const { agendas, voteData, members, attendance, writtenVotes, activeMeetingId, dataConnectionError } = state;
    const [view, setView] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [expanded, setExpanded] = useState(false);
    const meeting = agendas.find(a => a.type === 'folder' && a.id === meetingId);
    const report = useMemo(() => meeting && writtenReport({ agendas, voteData, members, attendance, writtenVotes }, meetingId),
        [meeting, meetingId, agendas, voteData, members, attendance, writtenVotes]);
    if (!meeting) return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        관리자가 총회 접수를 시작하면 서면 명단과 개표 현황을 확인할 수 있습니다.
    </p>;

    const status = getMeetingAdmissionStatus(voteData, meetingId);
    const admission = activeMeetingId === meetingId && status === 'open';
    const counting = isWrittenCountingOpen(voteData, meetingId, activeMeetingId);
    const { roster, stats, items, complete, remaining } = report;
    const { rows, message } = quorumReport(meetingReportStats(meeting, meeting.items || items, stats, roster.length));
    const admin = state.role === 'admin';
    const reason = dataConnectionError || (!report.acceptsWritten ? '서면결의 대상 안건이 없습니다.' : '');
    const toggleCount = async () => {
        const question = counting ? '서면 개표를 마감할까요?' : '서면 개표를 시작할까요?';
        if (!window.confirm(meeting.title + '\n' + question + ' 접수 상태는 유지됩니다.' +
            (counting && remaining ? '\n미입력 ' + remaining + '건은 개표를 재개해야 입력할 수 있습니다.' : ''))) return;
        setBusy(true);
        setError('');
        try {
            await actions.updateVoteData('writtenCountingStatus', {
                ...voteData.writtenCountingStatus, [meetingId]: counting ? 'closed' : 'open'
            });
        } catch (e) {
            setError(e.message || '개표 상태를 저장하지 못했습니다.');
        } finally { setBusy(false); }
    };

    return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-800 shadow-sm">
        {compact && <button className="flex w-full items-center justify-between font-semibold" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>
            <span>{report.aggregate?'무기명 서면 접수 · '+stats.written+'명':'서면 개표 · '+complete+'/'+stats.written+'명 완료'}</span>
            <span className="text-blue-700">{expanded ? '접기' : '열기'}</span>
        </button>}
        {(!compact || expanded) && <>
            <h2 className="font-semibold text-base">성원 보고 · {meeting.title}</h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 tabular-nums">
                <span>본인 <b>{stats.direct}</b></span><span>대리 <b>{stats.proxy}</b></span>
                <span className="text-blue-700">서면 <b>{stats.written}</b></span>
                <strong className="ml-auto">접수 {stats.total} / {roster.length}명</strong>
            </div>
            <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-xs tabular-nums">
                {rows.map(row=><div key={row.label} className="flex items-center justify-between gap-2">
                    <span>{row.label}{row.label==='직접 참석'?' (의결 시)':''}</span>
                    <span className="ml-auto">{row.count} / {row.target}명</span>
                    <b className={'min-w-16 text-right '+(row.met?'text-emerald-700':'text-amber-800')}>{!roster.length?'확인 필요':row.met?'충족':(row.target-row.count)+'명 부족'}</b>
                </div>)}
                <p className="border-t border-slate-200 pt-2 font-semibold">{message}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <button className={secondary} disabled={!admission || !!reason} onClick={() => setView('register')}>서면 명단 접수</button>
                {onAdmission ? <button className="ml-auto font-semibold text-blue-700" disabled={saving || !!dataConnectionError} onClick={onAdmission}>
                    {admission ? '접수 마감' : status === 'closed' ? '접수 재개' : '총회 접수 시작'}
                </button> : <span className="text-slate-600">{admission ? '접수 중' : '접수 마감'}</span>}
            </div>
            {report.aggregate ? <p>무기명 서면결의는 개표 집계 입력에서 안건별 합계로 입력합니다.</p> :
            <div className="space-y-2 border-t border-slate-200 pt-3">
                <div className="flex items-center justify-between gap-2">
                    <b>서면 개표 {counting ? '진행 중' : status === 'idle' ? '대기' : '마감'}</b>
                    {admin && status !== 'idle' && <button className="font-semibold text-blue-700" disabled={busy || !!reason}
                        onClick={toggleCount}>{counting ? '개표 마감' : '서면 개표 시작'}</button>}
                </div>
                <div className="flex justify-between gap-2 tabular-nums">
                    <span>완료 {complete}명 · 미완료 {stats.written - complete}명</span>
                    <span className={remaining ? 'text-amber-800' : 'text-slate-600'}>미입력 {remaining}건</span>
                </div>
                <progress className="block h-2 w-full accent-emerald-600" aria-label="서면 개표 완료 인원" value={complete} max={stats.written || 1}/>
                <button className={primary} disabled={!items.length || !stats.written} onClick={() => setView('count')}>
                    <FilePenLine size={16}/>{counting ? '서면 개표 입력' : '개표 내역 보기'}
                </button>
                {!stats.written && !reason && <p className="text-slate-500">{admission ? '먼저 서면 참석자를 접수하세요.' : '접수된 서면 참석자가 없습니다.'}</p>}
            </div>}
            {(reason || error) && <p role="alert" className="text-rose-700">{reason || error}</p>}
        </>}
        {view && !(view==='count' && report.aggregate) && <WrittenDialog {...{ meeting, report, view, admission, counting }} onClose={() => setView(null)}/>}
    </section>;
}

export function WrittenDialog({ meeting, report, view, admission, counting, onClose, inline = false, ref, initialAgenda, initialMember, openWritten, canManage, print }) {
    const { state, actions } = useStore();
    const dialog = useRef(null);
    const search = useRef(null);
    const entryList = useRef(null);
    const [filter, setFilter] = useState('all');
    const [query, setQuery] = useState('');
    const [axis, setAxis] = useState(inline && !initialAgenda ? 'member' : 'agenda');
    const [target, setTarget] = useState(initialAgenda ? {id: initialAgenda.id, label: initialAgenda.title} : initialMember || null);
    const [blind, setBlind] = useState(false);
    const [compared, setCompared] = useState(false);
    const [draft, setDraft] = useState({});
    const [onlyMissing, setOnlyMissing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const registering = view === 'register';
    const { roster, registered, items, byMember, pending, ballots } = report;
    const cells = target ? writtenCells(report, axis, target.id) : [];
    const changes = Object.entries(draft);
    const stale = changes.some(([key, edit]) => !cells.some(cell => cell.key === key && cell.version === edit.version));
    const dirty = changes.length > 0;
    const warning = state.dataConnectionError || (stale ? '접수나 응답이 변경되었습니다. 목록으로 돌아가 다시 확인하세요.' : error);
    const blocked = busy || !!state.dataConnectionError || stale;
    const canWrite = !blocked && counting;
    const choiceFor = c => draft[c.key]?.choice ?? (blind ? null : c.choice);
    const fill = !registering && axis === 'member' && target && counting && !blind &&
        <WrittenFill key={target.id} {...{target,cells,draft,setDraft,canWrite}}/>;
    useImperativeHandle(ref, () => ({
        canLeave: () => !busy && (!dirty || window.confirm('저장하지 않은 응답을 버리고 이동할까요?'))
    }));
    useEffect(() => {
        if (!dirty) return;
        const stop = e => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', stop);
        return () => window.removeEventListener('beforeunload', stop);
    }, [dirty]);
    const answered = cells.filter(c => choiceFor(c) && !['hold','clear'].includes(choiceFor(c))).length;

    useEffect(() => {
        const node = dialog.current;
        if (!node) return;
        node.showModal();
        return () => node.close();
    }, []);
    useEffect(() => {
        if (!target) search.current?.focus();
        else entryList.current?.querySelector('[data-entry]')?.focus();
    }, [target, axis, blind]);

    function leave(close) {
        if (busy || (dirty && !window.confirm('저장하지 않은 응답을 버릴까요?'))) return;
        if (close) return onClose();
        setTarget(null);
        setDraft({});
        setError('');
        setNotice('');
    }

    async function submit(request, message, next = null) {
        if (blocked) return;
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const result = await request();
            setCompared(false);
            if (!result.ok) throw result.error;
            setNotice(message);
            setQuery('');
            setDraft({});
            setTarget(next);
        } catch (e) { setError(e?.message || '저장하지 못했습니다. 다시 확인하세요.'); }
        finally { setBusy(false); }
    }

    function register(m, record) {
        const cancel = record?.type === 'written';
        const label = memberLabel(m);
        if (!window.confirm(label + (cancel ? ' 조합원의 서면 접수를 취소할까요?' : ' 조합원을 서면 참석자로 접수할까요?'))) return;
        submit(() => actions.saveWrittenAdmission(m.id, meeting.id, record?.id, cancel),
            label + (cancel ? ' · 서면 접수 취소 완료' : ' · 서면 접수 완료'));
    }

    function choose(cell, value) {
        const next = { ...draft };
        setCompared(false);
        if ((!blind && cell.choice === value) || !value) delete next[cell.key];
        else next[cell.key] = { version: cell.version, choice: value, entry: cell.entry };
        setDraft(next);
    }

    function save(next = null) {
        if (blind || !dirty || !canWrite) return;
        const entries = changes.map(([, edit]) => ({ ...edit.entry, choice: edit.choice }));
        const corrections = entries.filter(v => v.expected_vote).length;
        if (corrections && !window.confirm('기존 응답 ' + corrections + '건을 변경합니다. 원본과 대조하셨나요?')) return;
        submit(() => actions.saveWrittenCount(meeting.id, entries), target.label + ' · ' + entries.length + '건 저장 완료', next);
    }

    const rows = registering ? roster.map(m => {
        const record = byMember.get(m.id);
        const type = record?.type;
        const started = items.some(a => ballots.has(writtenKey(a.id, m.id)));
        return { id: m.id, label: memberLabel(m), disabled: !admission || !!(type && type !== 'written') || started,
            detail: type === 'direct' ? '본인 접수됨' : type === 'proxy' ? '대리 접수됨'
                : started ? '개표 내역 있음' : type === 'written' ? '접수 취소' : '서면 접수',
            select: () => register(m, record) };
    }) : axis === 'agenda' ? items.map(a => {
        const missing = registered.filter(m => !ballots.has(writtenKey(a.id, m.id)) || ballots.get(writtenKey(a.id,m.id))?.choice === 'hold').length;
        return { id: a.id, label: a.title, missing: !a.vote_snapshot && missing,
            detail: a.vote_snapshot ? '확정됨' : missing ? '미입력 ' + missing + '명' : '입력 완료' };
    }) : registered.map(m => {
        const progress=writtenProgress(report,m.id);
        return {id:m.id,label:memberLabel(m),missing:pending.get(m.id),progress:progress?.kind,
            detail:progress ? progress.label+(progress.pending?' '+progress.pending+'건':'') : '기명 안건 없음'};
    });
    const admissions = registering ? rosterRows(rows,byMember) : [];
    const matches = registering ? admissions.filter(r=>matchesAdmission(r,filter,query)) :
        rows.filter(r=>r.label.includes(query.trim()) && (!onlyMissing || r.missing));

    if (inline) {
        const change = (next, mode = axis) => {
            if (busy || (dirty && !window.confirm('현재 입력을 버리고 이동할까요?'))) return;
            setTarget(next); setDraft({}); setError(''); setNotice(''); setCompared(false);
            if (axis !== mode) { setAxis(mode); setQuery(''); }
        };
        const upcoming = matches.slice(matches.findIndex(r => r.id === target?.id) + 1).find(r => r.missing);
        const different = cells.filter(c => choiceFor(c) !== c.choice).length;
        const comparisonComplete = cells.every(c=>choiceFor(c) && choiceFor(c)!=='clear');
        const keys = (e, cell) => {
            if (busy || e.repeat || e.ctrlKey || e.altKey || e.metaKey || (!blind && (!canWrite || cell.frozen))) return;
            if (e.key === 'Enter' && e.target === e.currentTarget) {
                e.preventDefault();
                const all = [...e.currentTarget.parentElement.querySelectorAll('[data-entry]')];
                all[all.indexOf(e.currentTarget)+1]?.focus();
            } else if (/^[1-5]$/.test(e.key)) {
                e.preventDefault();
                choose(cell,options[Number(e.key)-1][0]);
                e.currentTarget.focus();
            }
        };
        return <div className="cm-work">
            <aside className="cm-list">
                <h2>{registering ? '조합원 명부' : axis === 'member' ? '서면 접수' : '기명 안건'} <b>{rows.length}{axis === 'member' ? '명' : '건'}</b></h2>
                <input ref={search} type="search" aria-label="목록 검색" placeholder={registering ? '조합원 번호 · 성명 · 대리인' : axis==='member' ? '조합원 번호 · 성명' : '안건 검색'} value={query} onChange={e=>setQuery(e.target.value)}/>
                {!registering && <label><input type="checkbox" checked={onlyMissing} onChange={e=>setOnlyMissing(e.target.checked)}/> 미입력·보류만</label>}
                {registering ? <div className="cm-scroll">
                    {admissionFilters.map(([key,label])=>
                        <button key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}
                            <small>{admissions.filter(r=>matchesAdmission(r,key)).length}명</small>
                        </button>)}
                    {quorumReport(meetingReportStats(meeting, meeting.items || items,report.stats,roster.length)).rows.map(row=>
                        <p className="cm-rule" key={row.label}>{row.label}{row.label==='직접 참석'?' (의결 시)':''} {row.count} / {row.target}명
                            <b className={row.met?'cm-good':'cm-warn'}>{row.met?'충족':(row.target-row.count)+'명 부족'}</b></p>)}
                </div> : <div className="cm-scroll">{matches.map(r=><button key={r.id} disabled={busy || r.disabled} aria-pressed={target?.id===r.id}
                    onClick={()=>change(r)}><span>{r.label}</span><small className="cm-written-state" data-progress={r.progress}>{r.detail}</small></button>)}
                    {!matches.length && <p>해당 항목이 없습니다.</p>}</div>}
            </aside>
            <main className="cm-pane">
                {warning && <p role="alert">{warning}</p>}
                {notice && <p role="status">{notice}</p>}
                {registering ? <AdmissionTable rows={matches} closed={getMeetingAdmissionStatus(state.voteData,meeting.id)==='closed'} {...{admissions,filter,setFilter,meeting,report,admission,blocked,canManage,print,openWritten}}
                    done={message=>{setError('');setNotice(message);}}/> : <>
                    <div className="cm-row"><h2>{target?.label || '서면 개표'}</h2>
                        <div className="cm-group">{['member','agenda'].map(a=><button key={a} aria-pressed={axis===a} onClick={()=>change(null,a)}>{a==='member'?'조합원별':'안건별'}</button>)}</div>
                    </div>
                    {!!items.length && !!registered.length && <div className="cm-row"><span>서면 개표 완료 {report.complete} / {registered.length}명</span>
                        <progress className="flex-1 accent-emerald-700" aria-label="서면 개표 완료 인원" max={registered.length} value={report.complete}/></div>}
                    <div className="cm-row"><span>{counting ? '개표 중' : '개표 마감 · 조회 전용'} · 전체 미입력·보류 {report.remaining}건</span>
                        <label><input type="checkbox" checked={blind} disabled={busy || dirty && !blind} onChange={e=>{setDraft({});setBlind(e.target.checked);setCompared(false);}}/> 원본 재검산</label></div>
                    {!target || !cells.length ? <p className="cm-empty">{!items.length ? '기명 서면 안건이 없습니다. 비밀투표는 안건 검산에서 익명으로 합산하세요.' : !registered.length ? '먼저 서면 제출자를 접수하세요.' : '왼쪽 목록에서 입력할 서류 또는 안건을 선택하세요.'}</p> :
                    <div ref={entryList} key={axis+target.id}>
                        {fill}
                        <progress className="cm-progress" aria-label="선택한 서류의 입력률" value={answered} max={cells.length}/>
                        <div className="cm-help">1 찬성　2 반대　3 기권　4 보류　5 무효　Enter 다음 칸</div>
                        {blind && <p role="status">원본을 보고 다시 입력하세요. 비교 결과는 저장된 응답을 변경하지 않습니다.</p>}
                        {cells.map(c=>{
                            const picked=choiceFor(c);
                            const enabled=blind ? !busy : canWrite && !c.frozen;
                            return <div key={c.key} role="group" aria-label={c.label} className="cm-entry" data-entry={enabled?'':undefined}
                                tabIndex={enabled?0:-1} onKeyDown={e=>keys(e,c)}>
                                <strong>{c.label}</strong>
                                <div className="cm-group">{options.map(([value,label])=><button key={value}
                                    disabled={!enabled} aria-pressed={picked===value} onClick={()=>choose(c,value)}>{label}</button>)}</div>
                                <small className={picked==='hold'||!picked?'cm-warn':''}>{blind ? (compared ? picked===c.choice ? '일치' : '불일치' : picked?'입력':'대기')
                                    : c.frozen ? '확정' : draft[c.key] ? picked==='clear'?'삭제 예정':'저장 전' : picked==='hold'?'보류':picked?'저장됨':'미입력'}</small>
                                <button disabled={!enabled || (!draft[c.key] && (blind || !c.choice))} onClick={()=>choose(c,draft[c.key]?null:'clear')}>{draft[c.key]?'되돌리기':'취소'}</button>
                            </div>;
                        })}
                        <footer className="cm-actions"><b>판독 완료 {answered} / {cells.length}</b>
                            {blind ? <><span>{compared && ('불일치 '+different+'건')}</span><button className="cm-primary" disabled={!comparisonComplete || !!warning} onClick={()=>setCompared(true)}>원본 대조</button></> :
                            <><button className="cm-btn" disabled={!canWrite || !dirty} onClick={()=>save()}>변경 {changes.length}건 저장</button>
                            <button className="cm-primary" disabled={!canWrite || !dirty} onClick={()=>save(upcoming)}>{upcoming?'저장 후 다음 항목':'저장 후 목록'}</button></>}
                        </footer>
                    </div>}
                </>}
            </main>
        </div>;
    }

    return <dialog ref={dialog} aria-modal="true" aria-labelledby="written-heading"
        onCancel={e => { e.preventDefault(); leave(true); }}
        className="m-auto w-[min(94vw,680px)] rounded-2xl bg-white text-slate-800 shadow-xl backdrop:bg-slate-950/60">
        <div className="flex max-h-[90dvh] flex-col text-sm">
            <header className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
                <div><h2 id="written-heading" className="text-lg font-bold">{registering ? '서면 명단 접수' : '서면 개표'}</h2>
                    <p className="mt-1 text-slate-600">{meeting.title} · 서면 {registered.length}명</p></div>
                <button aria-label="닫기" disabled={busy} onClick={() => leave(true)}><X size={20}/></button>
            </header>
            {notice && <p role="status" className="flex items-center gap-1 bg-emerald-50 px-5 py-2 font-semibold text-emerald-800"><Check size={16}/>{notice}</p>}
            {warning && <p role="alert" className="px-5 py-2 text-rose-700">{warning}</p>}
            {!target ? <>
                <div className="space-y-3 p-4">
                    {registering ? <p>{admission ? report.aggregate ? '서면 제출자만 접수합니다.' : '접수 후 안건별 응답은 서면 개표에서 입력하세요.' : '접수가 마감되었습니다.'}</p> :
                        <div className="flex flex-wrap items-center gap-2">
                            {['agenda','member'].map(key => <button key={key} aria-pressed={axis === key}
                                className={axis === key ? primary : secondary}
                                onClick={() => { setAxis(key); setQuery(''); setNotice(''); }}>
                                {key === 'agenda' ? '안건별' : '조합원별'}
                            </button>)}
                            <label className="ml-auto flex items-center gap-1.5">
                                <input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)}/>미입력만 보기
                            </label>
                        </div>}
                    <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-blue-600">
                        <Search size={17}/>
                        <input ref={search} aria-label="검색" placeholder={registering || axis === 'member' ? '조합원 번호 또는 성명' : '안건명 검색'}
                            className="w-full py-3 outline-none" value={query} onChange={e => setQuery(e.target.value)}/>
                    </label>
                </div>
                <div className="h-[50dvh] divide-y divide-slate-100 overflow-y-auto px-4 pb-4">
                    {!matches.length && <p className="p-5 text-center text-slate-500">조건에 맞는 항목이 없습니다.</p>}
                    {matches.map(r => <button key={r.id} disabled={blocked || r.disabled}
                        onClick={r.select || (() => { setTarget(r); setNotice(''); setError(''); })}
                        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-3 text-left enabled:hover:bg-blue-50 disabled:text-slate-500">
                        <strong>{r.label}</strong>
                        <span className={'shrink-0 font-medium ' + (r.disabled ? '' : r.missing ? 'text-amber-800' : 'text-blue-700')}>{r.detail}</span>
                    </button>)}
                </div>
            </> : <>
                <div className="flex items-center justify-between gap-3 px-5 pt-4">
                    <strong className="text-base">{target.label}</strong>
                    <button className="shrink-0 text-blue-700" disabled={busy} onClick={() => leave(false)}>목록으로</button>
                </div>
                <p className="px-5 py-2 text-slate-600">{counting ? '입력한 항목만 저장합니다. 미입력은 기권에 포함되지 않습니다.' : '개표 마감 · 조회만 가능합니다.'}</p>
                <div className="divide-y divide-slate-200 overflow-y-auto px-5" key={target.id}>
                    {fill}
                    {cells.map(c => <fieldset key={c.key} disabled={!canWrite || c.frozen} className="min-w-0 py-3">
                        <legend className="float-left mb-2 w-full font-semibold">
                            {c.label}
                            <span className="ml-2 text-xs text-slate-600">{c.frozen ? '확정됨' : draft[c.key] ?
                                choiceFor(c) === 'clear' ? '취소 예정' : '저장 전' : !c.choice ? '미입력' : ''}</span>
                        </legend>
                        <div className="clear-both flex gap-1">
                            {options.map(([value, label, color]) => {
                                const selected = choiceFor(c) === value;
                                return <button key={value} aria-pressed={selected}
                                    className={'flex-1 rounded-lg py-2.5 font-semibold ' + (selected ? color : 'bg-slate-100 text-slate-600 enabled:hover:bg-slate-200')}
                                    onClick={() => choose(c,value)}>{label}</button>;
                            })}
                            <button className="w-16 rounded-lg border border-slate-200 text-xs disabled:opacity-40"
                                disabled={!choiceFor(c)} onClick={() => choose(c,draft[c.key] ? null : 'clear')}>
                                {draft[c.key] ? '되돌리기' : '입력 취소'}
                            </button>
                        </div>
                    </fieldset>)}
                </div>
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 p-4">
                    <span>응답 {answered} / {cells.length} · 미입력 {cells.filter(c => !c.frozen && (!choiceFor(c) || choiceFor(c)==='clear')).length}</span>
                    <button className={primary} disabled={!canWrite || !dirty} onClick={()=>save()}>
                        {busy ? '저장 중…' : '변경 ' + changes.length + '건 저장'}
                    </button>
                </footer>
            </>}
        </div>
    </dialog>;
}
