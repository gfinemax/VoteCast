'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FilePenLine, Search, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { getMeetingAdmissionStatus, isWrittenCountingOpen } from '@/lib/storeHelpers';
import { meetingReportStats, quorumReport } from '@/lib/quorum';
import { writtenCells, writtenKey, writtenReport } from '@/lib/writtenCounting';

const options = [
    ['yes', '찬성', 'bg-emerald-700 text-white'],
    ['no', '반대', 'bg-rose-700 text-white'],
    ['abstain', '기권', 'bg-slate-700 text-white']
];
const primary = 'flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const secondary = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const memberLabel = m => [m.unit, m.name].filter(Boolean).join(' · ');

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
    const { rows, message } = quorumReport(meetingReportStats(meeting, items, stats, roster.length));
    const admin = state.role === 'admin';
    const reason = dataConnectionError || (!items.length ? '서면결의 대상 안건이 없습니다.' : '');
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
            <span>서면 개표 · {complete}/{stats.written}명 완료</span>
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
            </div>
            {(reason || error) && <p role="alert" className="text-rose-700">{reason || error}</p>}
        </>}
        {view && <WrittenDialog {...{ meeting, report, view, admission, counting }} onClose={() => setView(null)}/>}
    </section>;
}

function WrittenDialog({ meeting, report, view, admission, counting, onClose }) {
    const { state, actions } = useStore();
    const dialog = useRef(null);
    const search = useRef(null);
    const [query, setQuery] = useState('');
    const [axis, setAxis] = useState('agenda');
    const [target, setTarget] = useState(null);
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
    const choiceFor = c => draft[c.key]?.choice ?? c.choice;
    const answered = cells.filter(c => choiceFor(c) && choiceFor(c) !== 'clear').length;

    useEffect(() => {
        const node = dialog.current;
        node.showModal();
        return () => node.close();
    }, []);
    useEffect(() => {
        if (!target) search.current?.focus();
    }, [target, axis]);

    function leave(close) {
        if (busy || (dirty && !window.confirm('저장하지 않은 응답을 버릴까요?'))) return;
        if (close) return onClose();
        setTarget(null);
        setDraft({});
        setError('');
        setNotice('');
    }

    async function submit(request, message) {
        if (blocked) return;
        setBusy(true);
        setNotice('');
        setError('');
        try {
            const result = await request();
            if (!result.ok) throw result.error;
            setNotice(message);
            setQuery('');
            setDraft({});
            setTarget(null);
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
        if (cell.choice === value || !value) delete next[cell.key];
        else next[cell.key] = { version: cell.version, choice: value, entry: cell.entry };
        setDraft(next);
    }

    function save() {
        const entries = changes.map(([, edit]) => ({ ...edit.entry, choice: edit.choice }));
        const corrections = entries.filter(v => v.expected_vote).length;
        if (corrections && !window.confirm('기존 응답 ' + corrections + '건을 변경합니다. 원본과 대조하셨나요?')) return;
        submit(() => actions.saveWrittenCount(meeting.id, entries), target.label + ' · ' + entries.length + '건 저장 완료');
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
        const missing = registered.filter(m => !ballots.has(writtenKey(a.id, m.id))).length;
        return { id: a.id, label: a.title, missing: !a.vote_snapshot && missing,
            detail: a.vote_snapshot ? '확정됨' : missing ? '미입력 ' + missing + '명' : '입력 완료' };
    }) : registered.map(m => ({
        id: m.id, label: memberLabel(m), missing: pending.get(m.id),
        detail: pending.get(m.id) ? '미입력 ' + pending.get(m.id) + '건' : '입력 완료'
    }));
    const matches = rows.filter(r => r.label.includes(query.trim()) && (registering || !onlyMissing || r.missing));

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
                    {registering ? <p>{admission ? '접수 후 안건별 응답은 서면 개표에서 입력하세요.' : '접수가 마감되었습니다.'}</p> :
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
                    <button className={primary} disabled={!canWrite || !dirty} onClick={save}>
                        {busy ? '저장 중…' : '변경 ' + changes.length + '건 저장'}
                    </button>
                </footer>
            </>}
        </div>
    </dialog>;
}
