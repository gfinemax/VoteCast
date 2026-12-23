'use client';

import { useState } from 'react';
import { CheckCircle2, Trophy } from 'lucide-react';
import { useStore } from '@/lib/store';
import { reviewError } from '@/lib/electionManagement';
import { ElectionDialog, field, primary, secondary } from './ElectionSetup';

export default function ElectionResults({ meetingId, rankings, onTab, confirmation }) {
    const { state, actions } = useStore();
    const [draft, setDraft] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const reviews = state.voteData.electionReviews?.[meetingId] || [];
    const group = draft && rankings.find(g => g.position === draft.position);
    const stale = draft && (group?.fingerprint !== draft.fingerprint ||
        draft.previous !== JSON.stringify(group?.saved));
    const problem = draft && (state.dataConnectionError || (stale
        ? '집계 또는 판정이 바뀌었습니다. 창을 닫고 다시 확인하세요.' : reviewError(group, draft.decisions)));
    function edit(item) {
        setError('');
        setDraft({ position: item.position, fingerprint: item.fingerprint, previous: JSON.stringify(item.saved),
            decisions: item.saved?.decisions || {}, note: item.saved?.note || '' });
    }
    async function save() {
        if (problem || busy || !draft.note.trim()) return;
        setBusy(true);
        try {
            const { position, fingerprint, decisions, note } = draft;
            await actions.updateVoteData('electionReviews', {
                ...state.voteData.electionReviews,
                [meetingId]: [...reviews.filter(r => r.position !== position),
                    { position, fingerprint, decisions, note: note.trim(), savedAt: new Date().toISOString() }]
            });
            setDraft(null);
        } catch (err) { setError(err.message || '판정을 저장하지 못했습니다.'); }
        finally { setBusy(false); }
    }
    return <div className="space-y-4">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center gap-3">
                <h2 className="mr-auto flex items-center gap-2 text-lg font-bold"><Trophy size={20}/>직책별 개표 결과</h2>
                <button className={secondary} onClick={() => onTab('manual')}>검산 · 최종 확정</button>
                <button className={secondary} onClick={() => onTab('certificate')}>확인서 열기</button>
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-600">득표순으로 표시하며 같은 표수는 공동 순위입니다. 경선과 다득표 선거는 각 안건을 확정한 뒤 선관위가 확인한 당락을 기록하세요. 판정은 송출 화면에 자동으로 공개되지 않습니다.</p>
            {confirmation && <p className="mt-2 text-sm text-amber-800">이미 저장된 확인서에 변경한 판정을 반영하려면 수기 보정/확정에서 최종 확정 저장을 다시 누르세요.</p>}
            {!rankings.length && <button className={secondary + ' mt-4'} onClick={() => onTab('setup')}>후보 등록하기</button>}
        </section>
        {rankings.map(item => <section key={item.position} className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center gap-3 p-4">
                <h3 className="font-bold">{item.position}</h3>
                <span className="mr-auto text-sm text-slate-600">{item.seats ? item.seats + '명 선출' : '정원 미설정'} · {item.rows.length}명</span>
                {item.saved && <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700"><CheckCircle2 size={16}/>판정 기록 완료</span>}
                {item.method !== 'approval_majority' && <button className={secondary} onClick={() => edit(item)}
                    disabled={!item.canReview || !!state.dataConnectionError}>{item.saved ? '판정 수정' : '선관위 판정 기록'}</button>}
            </div>
            <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-center text-sm tabular-nums">
                    <thead className="bg-slate-50 text-xs text-slate-600"><tr>
                        {['순위','후보자 / 안건','우편','현장','득표 합계','참여','검산','판정'].map(t => <th className="p-3" key={t}>{t}</th>)}
                    </tr></thead>
                    <tbody>{item.rows.map(r => <tr key={r.id} className="border-t border-slate-100">
                        <td className="p-3 font-bold">{r.rank ? r.rank + '위' : '–'}</td>
                        <td className="p-3 text-left font-semibold">{r.title}<span className="ml-2 text-xs font-normal text-slate-500">{r.frozen ? '확정' : '집계 중'}</span></td>
                        {r.agenda.secret_ballot ? <td className="p-3 text-indigo-800" colSpan={2}>무기명 통합</td> :
                            <><td className="p-3">{r.fixed.yes}</td><td className="p-3">{r.onsite.yes}</td></>}
                        <td className="p-3 text-base font-bold text-blue-700">{r.final.yes}표</td>
                        <td className="p-3">{r.attendanceCount}명</td>
                        <td className="p-3">{r.prediction}</td>
                        <td className="p-3 font-semibold">{r.decision || (r.frozen && item.method === 'approval_majority' ? r.result : '대기')}</td>
                    </tr>)}</tbody>
                </table>
            </div>
            {item.excluded.map(r => <p className="px-4 py-2 text-sm text-slate-600" key={r.id}>{r.title} · {r.result}</p>)}
            <div className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
                {item.problem || (!item.seats ? '선거 설정에서 선출 인원을 지정하세요.' : !item.canReview ? '총회 운영에서 개표 결과를 먼저 확정하세요.' :
                    item.saved ? '선관위 확인 · ' + item.saved.note : item.method === 'approval_majority' ? '각 후보의 확정된 찬반투표 결과를 표시합니다.' : '선관위 판정을 기다리고 있습니다.')}
                {!item.saved && reviews.some(r => r.position === item.position) && <p className="text-amber-800">기존 판정과 집계가 달라졌습니다. 다시 확인하세요.</p>}
            </div>
        </section>)}
        {draft && <ElectionDialog title={draft.position + ' · 선관위 판정 기록'} close={() => setDraft(null)} busy={busy}>
            <div className="space-y-4 p-5 text-sm">
                {group?.rows.map(row => <label key={row.id} className="flex items-center gap-3">
                    <span className="flex-1">{row.title} · {row.final.yes}표</span>
                    <select className={field + ' max-w-36'} value={draft.decisions[row.id] || ''} onChange={e => setDraft({ ...draft, decisions: { ...draft.decisions, [row.id]: e.target.value } })}>
                        <option value="">판정 선택</option><option>당선</option><option>미선출</option>
                        {group.method === 'chair_runoff' && <option>결선 대상</option>}
                    </select>
                </label>)}
                <label className="block">확인자 및 판정 근거<textarea className={field} rows={3} maxLength={500} value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })}/></label>
                {(error || problem) && <p role="alert" className="text-amber-800">{error || problem}</p>}
                <button className={primary + ' w-full'} disabled={busy || !!problem || !draft.note.trim()} onClick={save}>선관위 판정 저장</button>
            </div>
        </ElectionDialog>}
    </div>;
}
