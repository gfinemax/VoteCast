'use client';

import { useState } from 'react';
import { Mail, Search } from 'lucide-react';
import { useStore } from '@/lib/store';
import { getMeetingAdmissionStatus } from '@/lib/storeHelpers';
import { getElectionChoiceLabel, isChairContestAgenda } from '@/lib/electionRules';
import { isSecretElection, mailPayload, mailProblem, mailStatus, secretMailNotice } from '@/lib/electionManagement';
import { ATTENDANCE_TYPE_LABELS } from '@/lib/tallyCalculations';
import { ElectionDialog, field, primary, secondary } from './ElectionSetup';

function signature(row, groups) {
    return JSON.stringify([row.record?.id, row.electionVotes.map(v => [v.agendaId, v.agenda.title, v.agenda.election_method, v.agenda.secret_ballot, v.choice]),
        groups.map(g => [g.position, g.seats])]);
}

export default function MailVoting({ audit, groups, onTab }) {
    const { state, actions } = useStore();
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState('전체');
    const [draft, setDraft] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const { meetingId, electionAgendas, memberRows } = audit;
    if (!electionAgendas.length) return <button className={secondary} onClick={() => onTab('setup')}>선거 안건을 먼저 등록하세요 →</button>;
    const open = meetingId === state.activeMeetingId && getMeetingAdmissionStatus(state.voteData, meetingId) === 'open';
    const secret=isSecretElection(electionAgendas);
    const named=electionAgendas.filter(a=>!a.secret_ballot);
    const rows = memberRows.map(row => ({ ...row, status: mailStatus(row, groups) }));
    const recorded = rows.filter(row => row.hasElection && row.attendanceType !== 'direct');
    const issues = rows.filter(row => row.status.endsWith('확인'));
    const visible = rows.filter(row => (filter === '전체' || (filter === '확인 필요' ? row.status.endsWith('확인') : row.status === filter))
        && [row.member.unit, row.member.name].some(v => String(v || '').toLowerCase().includes(query.trim().toLowerCase())));
    const target = draft && rows.find(row => row.member.id === draft.id);
    const stale = draft && (!target || signature(target, groups) !== draft.signature);
    const warning = state.dataConnectionError || (!open ? '현재 접수 중인 총회에서만 우편투표를 저장할 수 있습니다.'
        : stale ? '접수 내역이나 후보자가 변경되었습니다. 다시 열어 주세요.' : '');
    const problem = draft && mailProblem(groups, draft.choices);

    function edit(row) {
        setNotice('');
        setError('');
        setDraft({ id: row.member.id, signature: signature(row, groups), name: [row.member.unit, row.member.name].join(' '),
            choices: Object.fromEntries(row.electionVotes.map(v => [v.agendaId, v.choice])) });
    }
    function choose(agenda, choice) {
        const choices = { ...draft.choices, [agenda.id]: choice };
        if (choice === 'yes' && isChairContestAgenda(agenda, electionAgendas)) {
            for (const item of electionAgendas) {
                if (!item.secret_ballot && item.id !== agenda.id && isChairContestAgenda(item, electionAgendas)) choices[item.id] = 'no';
            }
        }
        setDraft({ ...draft, choices });
        setError('');
    }
    async function save() {
        if (busy || warning || problem || !target || target.attendanceType === 'direct') return;
        if (!window.confirm(draft.name + (secret ? ' 조합원의 우편투표 참여만 접수할까요?' : ' 조합원의 우편투표를 저장할까요?')+' 기존 총회 참석 방식은 유지됩니다.')) return;
        setBusy(true);
        try {
            const commit = target.record ? actions.replaceCheckInMember : actions.checkInMember;
            const saved = await commit(draft.id, mailPayload(target, meetingId, draft.choices));
            if (!saved?.ok) throw saved?.error || new Error('우편투표 저장에 실패했습니다.');
            setNotice(draft.name + ' 조합원의 우편투표를 저장했습니다.');
            setDraft(null);
        } catch (err) { setError(err.message || '접수 내역을 다시 확인하세요.'); }
        finally { setBusy(false); }
    }
    return <div className="space-y-4">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="flex items-center gap-2 text-lg font-bold"><Mail size={20}/>우편투표 관리</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[['대상 조합원', rows.length], ['우편 접수', recorded.length], secret ? ['현장 참여',rows.filter(r=>r.hasElection && r.attendanceType==='direct').length] : ['응답 완료', recorded.filter(r => r.status === '접수 완료').length], ['확인 필요', issues.length]].map(([label, value]) =>
                    <div key={label} className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">{label}<b className="mt-1 block text-xl text-slate-900">{value}명</b></div>)}
            </div>
            {secret && <p className="mt-3 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">{secretMailNotice}</p>}
            <p className="mt-3 text-sm text-slate-600">{open ? '본인 참석자는 우편투표와 중복 접수할 수 없습니다. 참석 방식 변경이나 접수 취소는 출석 접수에서 진행하세요.' : '접수가 닫혀 있어 접수 내역만 조회할 수 있습니다.'}</p>
            {electionAgendas.some(a => a.vote_snapshot) && <p className="mt-2 text-sm text-amber-800">확정된 안건의 결과에는 이후 변경한 응답이 반영되지 않습니다.</p>}
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-3">
                <label className="relative min-w-44 flex-1"><Search size={16} className="absolute left-3 top-3 text-slate-400"/>
                    <input type="search" className={field + ' pl-9'} aria-label="조합원 검색" placeholder="조합원 번호 또는 이름" value={query} onChange={e => setQuery(e.target.value)}/></label>
                <select className={field + ' max-w-40'} aria-label="우편 접수 상태" value={filter} onChange={e => setFilter(e.target.value)}>
                    {['전체','미접수','접수 완료','확인 필요','본인 참석'].map(s => <option key={s}>{s}</option>)}
                </select>
                <span className="text-sm font-semibold">{visible.length}명</span>
            </div>
            {notice && <p role="status" className="mt-3 text-sm text-emerald-700">{notice}</p>}
            <div className="mt-3 max-h-[54vh] overflow-auto">
                <table className="w-full whitespace-nowrap text-left text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-xs text-slate-600"><tr>
                        {['조합원', '총회 참석', '우편투표', ...(secret ? [] : ['기명 응답']), '관리'].map(t => <th key={t} className="p-3">{t}</th>)}
                    </tr></thead>
                    <tbody>{visible.map(row => {
                        const count = row.electionVotes.filter(v => !v.agenda.secret_ballot && v.choice).length;
                        const writable = open && row.attendanceType !== 'direct' && !state.dataConnectionError;
                        return <tr key={row.member.id} className="border-t border-slate-100">
                            <td className="p-3 font-semibold">{[row.member.unit, row.member.name].filter(Boolean).join(' · ')}</td>
                            <td className="p-3">{ATTENDANCE_TYPE_LABELS[row.attendanceType]}</td>
                            <td className={row.status.endsWith('확인') ? 'p-3 text-rose-700' : 'p-3'}>{row.status}</td>
                            {!secret && <td className="p-3">{count} / {named.length}</td>}
                            <td className="p-2">{secret && (row.hasElection || !writable) ? '—' :
                                <button className={secondary} disabled={!count && !writable}
                                onClick={() => edit(row)}>{writable ? count ? '응답 수정' : '우편 접수' : '내역 보기'}</button>}</td>
                        </tr>;
                    })}</tbody>
                </table>
                {!visible.length && <p className="p-6 text-center text-sm text-slate-500">검색 결과가 없습니다.</p>}
            </div>
        </section>
        {draft && <ElectionDialog title={draft.name + ' · 우편투표'} busy={busy} close={() => setDraft(null)}>
            <div className="space-y-4 p-5 text-sm">
                <p className="font-semibold text-blue-700">{audit.meeting.title}</p>
                {secret ? <p>{secretMailNotice}</p> : electionAgendas.map(agenda => agenda.secret_ballot ? <p key={agenda.id}>{agenda.title} · 비밀투표는 참여만 접수합니다.</p> : <fieldset key={agenda.id} disabled={!!warning || busy || target?.attendanceType === 'direct'}>
                    <legend className="mb-2 font-semibold">{agenda.title}</legend>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
                        {['yes','no','abstain'].map(c => <button key={c} aria-pressed={draft.choices[agenda.id] === c} onClick={() => choose(agenda,c)}
                            className="rounded-md py-2 text-slate-600 aria-pressed:bg-blue-600 aria-pressed:font-semibold aria-pressed:text-white">
                            {getElectionChoiceLabel(agenda, c, electionAgendas)}
                        </button>)}
                    </div>
                </fieldset>)}
                {(error || warning || problem) && <p role="alert" className="text-amber-800">{error || warning || problem}</p>}
                {open && target?.attendanceType !== 'direct' && <button className={primary + ' w-full'} disabled={busy || !!warning || !!problem} onClick={save}>{busy ? '저장 중…' : secret ? '우편 참여 접수' : '우편투표 저장'}</button>}
            </div>
        </ElectionDialog>}
    </div>;
}
