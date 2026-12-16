'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, FilePenLine, Search, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { getExcludedMemberIds, getMeetingAdmissionStatus } from '@/lib/storeHelpers';
import { getAgendaIdsForMeeting, getMeetingAttendanceStats, getUniqueAttendanceRecords } from '@/lib/voteCalculations';

const options = [
    ['yes', '찬성', 'bg-emerald-700 text-white'],
    ['no', '반대', 'bg-rose-700 text-white'],
    ['abstain', '기권', 'bg-slate-700 text-white']
];
const primary = 'flex items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50';
const memberLabel = member => [member.unit, member.name].filter(Boolean).join(' · ');

export default function WrittenAdmission({ meetingId }) {
    const { state } = useStore();
    const { agendas, members, voteData, attendance, activeMeetingId } = state;
    const [show, setShow] = useState(false);
    const meeting = agendas.find(a => a.type === 'folder' && a.id === meetingId);
    if (!meeting) return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
        관리자가 총회 접수를 시작하면 서면결의서를 입력할 수 있습니다.
    </p>;

    const excluded = new Set(getExcludedMemberIds(voteData, meetingId, agendas));
    const roster = members.filter(m => m.is_active !== false && !excluded.has(m.id));
    const records = getUniqueAttendanceRecords(attendance, meetingId, new Set(roster.map(m => m.id)));
    const stats = getMeetingAttendanceStats(records, meetingId);
    const ids = new Set(getAgendaIdsForMeeting(agendas, meetingId));
    const items = agendas.filter(a => ids.has(a.id) && a.type !== 'election');
    const open = activeMeetingId === meetingId && getMeetingAdmissionStatus(voteData, meetingId) === 'open';
    const reason = !open ? '이 총회의 접수를 시작하면 입력할 수 있습니다.'
        : !items.length ? '서면결의 대상 안건이 없습니다.' : state.dataConnectionError;

    return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800 shadow-sm">
        <h2 className="font-semibold text-base">성원 보고 · {meeting.title}</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 tabular-nums">
            <span>본인 <b>{stats.direct}</b></span><span>대리 <b>{stats.proxy}</b></span>
            <span className="text-blue-700">서면 <b>{stats.written}</b></span>
            <strong className="ml-auto">총 {stats.total} / {roster.length}명</strong>
        </div>
        <button className={primary} disabled={!!reason} onClick={() => setShow(true)}>
            <FilePenLine size={17}/>서면결의서 입력
        </button>
        {reason && <p className="text-slate-600">{reason}</p>}
        {open && show && <WrittenDialog {...{ meeting, roster, records, items }} onClose={() => setShow(false)}/>}
    </section>;
}

function WrittenDialog({ meeting, roster, records, items, onClose }) {
    const { state, actions } = useStore();
    const dialog = useRef(null);
    const search = useRef(null);
    const [query, setQuery] = useState('');
    const [draft, setDraft] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    useEffect(() => {
        const node = dialog.current;
        node.showModal();
        return () => node.close();
    }, []);
    useEffect(() => {
        if (!draft) search.current?.focus();
    }, [draft]);

    const byMember = new Map(records.map(r => [r.member_id, r]));
    const matches = roster.filter(m => memberLabel(m).includes(query.trim()));
    const signature = JSON.stringify(items.map(a => [a.id, a.title]));
    const stale = draft && (byMember.get(draft.member.id)?.id !== draft.record?.id
        || !roster.some(m => m.id === draft.member.id && memberLabel(m) === memberLabel(draft.member))
        || draft.signature !== signature);
    const warning = state.dataConnectionError || (stale ? '접수 내역이나 안건이 변경됐습니다. 목록에서 다시 선택하세요.' : error);
    const answered = items.filter(a => draft?.choices[a.id]).length;
    const editing = draft?.record?.type === 'written';

    function select(member, record) {
        const votes = state.writtenVotes.filter(v => v.meeting_id === meeting.id && v.member_id === member.id);
        const choices = Object.fromEntries(votes.map(v => [v.agenda_id, v.choice]));
        setDraft({ member, record, signature, choices });
        setNotice('');
        setError('');
    }

    async function save(cancel) {
        if (busy || stale || state.dataConnectionError) return;
        const { member, record, choices } = draft;
        if (cancel && !window.confirm(memberLabel(member) + ' 조합원의 서면 접수와 모든 서면 응답을 취소할까요?')) return;
        const votes = cancel ? null : items.map(a => ({ agenda_id: a.id, choice: choices[a.id] }));
        setBusy(true);
        setError('');
        try {
            const result = await actions.saveWrittenAdmission(member.id, meeting.id, record?.id, votes);
            if (!result.ok) throw result.error;
            setNotice(memberLabel(member) + ' · 서면결의서 ' + (cancel ? '취소' : editing ? '수정' : '접수') + ' 완료');
            setQuery('');
            setDraft(null);
        } catch (err) {
            setError(err?.message || '서면결의서를 저장하지 못했습니다.');
        } finally {
            setBusy(false);
        }
    }

    return <dialog ref={dialog} aria-modal="true" aria-label="서면결의서 입력" onCancel={e => {
        e.preventDefault();
        if (!busy) onClose();
    }} className="m-auto w-[min(94vw,560px)] rounded-2xl bg-white text-slate-800 shadow-xl backdrop:bg-slate-950/60">
        <div className="flex max-h-[90dvh] flex-col text-sm">
            <header className="flex items-center justify-between gap-2 border-b border-slate-200 p-5">
                <div><h2 className="text-lg font-bold">서면결의서 입력</h2>
                    <p className="mt-1 text-slate-600">{meeting.title}</p></div>
                <button aria-label="닫기" disabled={busy} onClick={onClose}><X size={20}/></button>
            </header>
            {!draft ? <>
                <div className="p-4">
                    {notice && <p role="status" className="mb-3 flex items-center gap-1 font-semibold text-emerald-700"><Check size={16}/>{notice}</p>}
                    <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:ring-2 focus-within:ring-blue-600">
                        <Search size={17}/>
                        <input ref={search} aria-label="조합원 번호 또는 성명" placeholder="조합원 번호 또는 성명" className="w-full py-3 outline-none"
                            value={query} onChange={e => setQuery(e.target.value)}/>
                    </label>
                </div>
                <div className="h-[50dvh] divide-y divide-slate-100 overflow-y-auto px-4 pb-4">
                    {!matches.length && <p className="p-5 text-center text-slate-500">일치하는 조합원이 없습니다.</p>}
                    {matches.map(member => {
                        const record = byMember.get(member.id);
                        const blocked = record?.type === 'direct' || record?.type === 'proxy';
                        return <button key={member.id} disabled={blocked || !items.length} onClick={() => select(member, record)}
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-3 text-left enabled:hover:bg-blue-50 disabled:text-slate-400">
                            <strong>{memberLabel(member)}</strong>
                            <span className={blocked ? '' : 'font-medium text-blue-700'}>
                                {blocked ? (record.type === 'direct' ? '본인 접수됨' : '대리 접수됨')
                                    : record?.type === 'written' ? '서면 수정' : '서면 접수'}
                            </span>
                        </button>;
                    })}
                </div>
            </> : <>
                <div className="flex items-center justify-between gap-2 px-5 pt-4">
                    <strong className="text-base">{memberLabel(draft.member)}</strong>
                    <button className="text-blue-700" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>목록으로</button>
                </div>
                <p className="px-5 py-2 text-slate-600">선거를 제외한 모든 안건에 표시하세요. 기존 우편투표는 유지됩니다.</p>
                <div className="space-y-5 overflow-y-auto p-5" key={draft.member.id}>
                    {items.map(a => <fieldset key={a.id} disabled={busy || stale}>
                        <legend className="mb-2 font-semibold">{a.title}</legend>
                        <div className="grid grid-cols-3 gap-2">
                            {options.map(([value, label, color]) => {
                                const selected = draft.choices[a.id] === value;
                                return <button key={value} aria-pressed={selected}
                                    className={'rounded-lg py-2.5 font-semibold ' + (selected ? color : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}
                                    onClick={() => setDraft({ ...draft, choices: { ...draft.choices, [a.id]: value } })}>{label}</button>;
                            })}
                        </div>
                    </fieldset>)}
                </div>
                <footer className="space-y-3 border-t border-slate-200 p-4">
                    {items.some(a => a.vote_snapshot) && <p className="text-amber-800">이미 확정한 안건의 결과는 변경되지 않습니다.</p>}
                    {warning && <p role="alert" className="text-rose-700">{warning}</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        {editing && <button disabled={busy || !!stale || !!state.dataConnectionError} className="text-rose-700" onClick={() => save(true)}>접수 취소</button>}
                        <button className={primary + ' ml-auto'} disabled={busy || !!stale || !!state.dataConnectionError || !items.length || answered !== items.length}
                            onClick={() => save(false)}>{busy ? '저장 중…' : (editing ? '수정 저장' : '접수 완료') + ' (' + answered + '/' + items.length + ')'}</button>
                    </div>
                </footer>
            </>}
        </div>
    </dialog>;
}
