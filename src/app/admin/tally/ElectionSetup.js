'use client';

import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Settings2, UserPlus, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { ELECTION_METHOD_SETTING_OPTIONS, candidateDetails } from '@/lib/electionRules';
import { candidateFields, positionError } from '@/lib/electionManagement';

const methods = ELECTION_METHOD_SETTING_OPTIONS.filter(item => item.value !== 'auto');
const methodName = method => methods.find(option => option.value === method)?.label;
export const field = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 disabled:bg-slate-100';
export const primary = 'inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-sm text-white hover:bg-blue-700 disabled:opacity-40';
export const secondary = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-40';

export function ElectionDialog({ title, close, children, busy }) {
    const ref = useRef(null);
    useEffect(() => {
        const node = ref.current;
        node.showModal();
        return () => node.close();
    }, []);
    return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close(); }}
        className="m-auto w-[min(94vw,540px)] max-h-[90dvh] overflow-y-auto rounded-2xl bg-white text-slate-800 shadow-xl backdrop:bg-slate-950/50">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
            <h2 className="font-bold">{title}</h2>
            <button aria-label="닫기" disabled={busy} onClick={close}><X size={20}/></button>
        </div>
        {children}
    </dialog>;
}

export default function ElectionSetup({ audit, groups, confirmation, onTab }) {
    const { state, actions } = useStore();
    const { meetingId, meeting, meetingAgendas, electionAgendas } = audit;
    const positions = state.voteData.electionPositions?.[meetingId] || [];
    const [draft, setDraft] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const locked = !!confirmation || state.attendance.some(a => a.meeting_id === meetingId && a.has_election) ||
        electionAgendas.some(a => a.vote_snapshot || a.onsite_yes || a.onsite_no || a.onsite_abstain);
    const disabled = !!state.dataConnectionError || busy;
    function open(group, candidate, setup = false) {
        setError('');
        setNotice('');
        setDraft({
            setup, original: group?.position, position: group?.position || '', seats: group?.seats || 1,
            method: candidate?.method || group?.method || 'approval_majority', name: candidate?.name || '',
            agenda: candidate?.agenda, previous: JSON.stringify(positions)
        });
    }
    function change(patch) {
        setDraft({ ...draft, ...patch });
        setError('');
    }
    async function save(e) {
        e.preventDefault();
        if (disabled) return;
        const position = draft.position.trim();
        const { method, agenda } = draft;
        const seats = Number(draft.seats);
        const name = draft.name.trim();
        const group = groups.find(g => g.position === position);
        if (JSON.stringify(positions) !== draft.previous) return setError('선거 설정이 변경되었습니다. 다시 열어 주세요.');
        const warning = positionError({ position, seats, method });
        if (warning) return setError(warning);
        if (draft.setup) {
            if (!draft.original && group) return setError('이미 등록된 직책입니다. 해당 직책에서 설정을 변경하세요.');
            if (confirmation || (locked && group?.seats)) return setError('투표가 있는 직책은 변경할 수 없습니다.');
        } else {
            if (locked || !group) return setError('총회와 선거 참여 내역을 다시 확인하세요.');
            if (!name) return setError('후보자 이름을 입력하세요.');
            if (group.candidates.some(c => c.name === name && c.agenda.id !== agenda?.id)) return setError('같은 직책에 이미 등록된 이름입니다. 기호를 함께 입력하세요.');
            if (agenda && !electionAgendas.some(a => a.id === agenda.id && a.vote_revision === agenda.vote_revision)) {
                return setError('후보자가 변경되었습니다. 다시 열어 주세요.');
            }
        }
        setBusy(true);
        try {
            if (draft.setup) {
                const next = positions.filter(p => p.position !== position);
                await actions.updateVoteData('electionPositions', {
                    ...state.voteData.electionPositions, [meetingId]: [...next, { position, seats, method }]
                });
                setNotice(position + ' 선거 설정을 저장했습니다.');
            } else {
                const fields = candidateFields(meeting, position, name, method);
                const last = meetingAgendas.at(-1) || meeting;
                const result = agenda
                    ? await actions.updateAgenda({ id: agenda.id, ...fields }, agenda.vote_revision)
                    : await actions.addAgenda({ ...fields, type: 'election' }, last.order_index);
                if (!result?.ok) throw result?.error || new Error('후보자 저장에 실패했습니다.');
                setNotice(fields.title + (agenda ? ' 정보를 수정했습니다.' : ' 등록을 완료했습니다.'));
            }
            setDraft(null);
        } catch (err) {
            setError(err.message?.includes('election_method') ? '선거 방식 저장을 위해 add_election_method_to_agendas.sql을 적용하세요.' : err.message || '저장하지 못했습니다.');
        } finally { setBusy(false); }
    }
    return <div className="space-y-4">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div><h2 className="text-lg font-bold">선거 설정 · 후보자</h2>
                    <p className="mt-1 text-sm text-slate-600">직책 {groups.length}개 · 후보 및 선거 안건 {electionAgendas.length}건</p></div>
                <button className={primary} disabled={disabled || locked} onClick={() => open(null, null, true)}><Plus size={16}/>직책 추가</button>
            </div>
            <p className="mt-3 text-sm leading-6 text-slate-600">{locked
                ? '선거 참여 또는 확정 내역이 있어 후보 등록과 수정을 잠갔습니다. 기존 선거의 미설정 정원은 확인서 확정 전에 지정할 수 있습니다.'
                : '직책과 선출 인원을 설정한 다음 후보자를 등록하세요. 후보자마다 출석 접수와 총회 운영에 사용할 선거 안건이 한 건씩 생성됩니다.'}</p>
            {!Object.hasOwn(meeting, 'election_method') && <p className="mt-2 text-sm text-slate-600">이 총회에서는 선거 방식이 후보자 안건 제목에 함께 표시됩니다.</p>}
            {notice && <p role="status" className="mt-3 text-sm font-semibold text-emerald-700">{notice}</p>}
        </section>
        {groups.map(group => <section key={group.position} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
                <h3 className="font-bold">{group.position}</h3>
                <span className="mr-auto text-sm text-slate-600">{group.seats ? group.seats + '명 선출' : '정원 미설정'} · {methodName(group.method)} · 후보 {group.candidates.length}명</span>
                <button className={secondary} disabled={disabled || !!confirmation || (locked && !!group.seats)}
                    onClick={() => open(group, null, true)}><Settings2 size={15}/>설정</button>
                <button className={secondary} disabled={disabled || locked} onClick={() => open(group)}><UserPlus size={15}/>후보 등록</button>
            </div>
            {group.candidates.some(c => c.method !== group.method) && <p className="bg-amber-50 px-5 py-3 text-sm text-amber-800">직책의 기본 방식과 다른 후보가 있습니다. 선거 전에 후보별 방식을 확인하세요.</p>}
            {!group.candidates.length && <p className="px-5 py-6 text-sm text-slate-500">등록된 후보가 없습니다.</p>}
            {group.candidates.map(({ agenda, name, method }) => <div key={agenda.id} className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4 text-sm last:border-0">
                <span className="mr-auto font-semibold">{name}</span>
                <span className="text-slate-600">{methodName(method)}</span>
                <button className={secondary} disabled={disabled || locked} onClick={() => open(group, { agenda, name, method })}><Pencil size={14}/>수정</button>
            </div>)}
        </section>)}
        {electionAgendas.length > 0 && <button className={secondary} onClick={() => onTab('mail')}>우편투표 관리 →</button>}
        {draft && <ElectionDialog title={draft.setup ? '선거 설정' : draft.agenda ? '후보자 수정' : '후보자 등록'} close={() => setDraft(null)} busy={busy}>
            <form onSubmit={save} className="space-y-4 p-5 text-sm font-semibold">
                <p className="text-blue-700">{meeting.title}</p>
                {draft.setup ? <>
                    <label className="block">선출 직책<input className={field} required maxLength={30} disabled={!!draft.original} placeholder="예) 조합장, 이사, 감사" value={draft.position} onChange={e => change({ position: e.target.value })}/></label>
                    <label className="block">선출 인원<input className={field} required type="number" min={1} step={1} value={draft.seats} onChange={e => change({ seats: e.target.value })}/></label>
                </> : <>
                    <label className="block">선출 직책<select className={field} value={draft.position} onChange={e => {
                        const group = groups.find(g => g.position === e.target.value);
                        change({ position: group.position, seats: group.seats || 1, method: group.method });
                    }}>{groups.map(g => <option key={g.position}>{g.position}</option>)}</select></label>
                    <label className="block">후보자 이름<input className={field} required maxLength={100} value={draft.name} onChange={e => change({ name: e.target.value })}/></label>
                    {draft.agenda && !candidateDetails(draft.agenda) && <p className="text-xs text-slate-600">기존 선거 안건 제목을 아래 표시 형식으로 변경합니다.</p>}
                    <p className="text-sm text-slate-600">안건 제목 · {candidateFields(meeting, draft.position.trim(), draft.name.trim(), draft.method).title}</p>
                </>}
                <label className="block">{draft.setup ? '신규 후보 기본 선거 방식' : '선거 방식'}
                    <select className={field} value={draft.method} disabled={locked} onChange={e => change({ method: e.target.value })}>
                        {methods.map(m => <option value={m.value} key={m.value}>{m.label}</option>)}
                    </select>
                </label>
                {draft.setup && draft.original && <p className="text-xs text-slate-600">기존 후보의 방식은 후보별 수정에서 변경합니다.</p>}
                {error && <p role="alert" className="text-rose-700">{error}</p>}
                <button className={primary + ' w-full'} disabled={disabled}>{busy ? '저장 중…' : draft.setup ? '설정 저장' : '후보자 저장'}</button>
            </form>
        </ElectionDialog>}
    </div>;
}
