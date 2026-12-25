'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Search } from 'lucide-react';
import Card from '@/components/ui/Card';
import { ATTENDANCE_TYPE_LABELS, VOTE_CHOICE_LABELS } from '@/lib/tallyCalculations';
import { getElectionRule } from '@/lib/electionRules';
import { formatNumber } from './formatNumber';

const getChoiceLabel = (choice) => VOTE_CHOICE_LABELS[choice] || '-';

const getChoiceClass = (choice) => {
    if (choice === 'yes') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (choice === 'no') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (choice === 'abstain') return 'bg-slate-100 text-slate-700 border-slate-200';
    if (choice === 'onsite') return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
};

const getAttendanceClass = (type, isIssued) => {
    if (isIssued) return 'bg-blue-600 text-white border-blue-700 shadow-md ring-1 ring-blue-400 ring-offset-0';
    if (type === 'direct') return 'bg-cyan-50 text-cyan-700 border-cyan-200';
    if (type === 'proxy') return 'bg-blue-50 text-blue-700 border-blue-200';
    if (type === 'written') return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    return 'bg-slate-50 text-slate-500 border-slate-200';
};

const getElectionStatusClass = (status) => {
    if (status === 'mail') return 'bg-indigo-600 text-white border-indigo-700 shadow-sm';
    if (status === 'onsite') return 'border-cyan-200 bg-cyan-50 text-cyan-700';
    if (status === 'none') return 'bg-slate-100/50 text-slate-400 border-slate-100';
    return 'bg-amber-50 text-amber-600 border-amber-200';
};

const ELECTION_STATUS_LABELS = {
    none: '투표권없음',
    mail: '우편투표',
    onsite: '현장투표',
    missing: '미투표'
};

export default function MatrixTab({ audit, finalResults = audit.agendaResults }) {
    const [searchTerm, setSearchTerm] = useState('');
    const normalizedSearchTerm = searchTerm.trim().toLowerCase();
    const [sortConfig, setSortConfig] = useState({ key: 'attendanceType', direction: null }); // null, 'asc', 'desc'

    const toggleSort = (key) => {
        setSortConfig((prev) => ({
            key,
            direction: prev.key === key && prev.direction === 'asc' ? 'desc' : (prev.key === key && prev.direction === 'desc' ? null : 'asc')
        }));
    };

    const rows = useMemo(() => {
        let filtered = audit.memberRows;
        if (normalizedSearchTerm) {
            filtered = filtered.filter((row) => (
                [
                    row.member.id,
                    row.member.unit,
                    row.member.name,
                    row.member.proxy,
                    row.proxyName
                ]
                    .map((value) => String(value || '').toLowerCase())
                    .join(' ')
                    .includes(normalizedSearchTerm)
            ));
        }

        if (!sortConfig.direction) return filtered;

        const ATTENDANCE_SORT_ORDER = {
            'written': 1,
            'direct': 2,
            'proxy': 3,
            'none': 4
        };

        const ELECTION_SORT_ORDER = {
            'mail': 1,
            'onsite': 2,
            'missing': 3,
            'none': 4
        };

        const getElectionStatus = (row) => {
            if (!row.hasElection) return 'none';
            if (row.electionVotes.some(v => !!v.choice || (v.agenda.secret_ballot && row.hasElection && row.attendanceType !== 'direct'))) return 'mail';
            if (row.record?.ballot_issued) return 'onsite';
            return 'missing';
        };

        return [...filtered].sort((left, right) => {
            if (sortConfig.key === 'attendanceType') {
                const leftOrder = ATTENDANCE_SORT_ORDER[left.attendanceType] || 99;
                const rightOrder = ATTENDANCE_SORT_ORDER[right.attendanceType] || 99;

                return sortConfig.direction === 'asc' ? leftOrder - rightOrder : rightOrder - leftOrder;
            }

            if (sortConfig.key === 'electionStatus') {
                const leftOrder = ELECTION_SORT_ORDER[getElectionStatus(left)] || 99;
                const rightOrder = ELECTION_SORT_ORDER[getElectionStatus(right)] || 99;

                return sortConfig.direction === 'asc' ? leftOrder - rightOrder : rightOrder - leftOrder;
            }

            if (sortConfig.key === 'unit') {
                const leftUnit = String(left.member.unit || '');
                const rightUnit = String(right.member.unit || '');
                return sortConfig.direction === 'asc'
                    ? leftUnit.localeCompare(rightUnit, undefined, { numeric: true })
                    : rightUnit.localeCompare(leftUnit, undefined, { numeric: true });
            }

            return 0;
        });
    }, [audit.memberRows, normalizedSearchTerm, sortConfig]);
    const agendaShortLabelById = useMemo(() => {
        const labels = new Map();
        audit.standardAgendas.forEach((agenda, index) => {
            labels.set(agenda.id, `제${index + 1}호`);
        });
        return labels;
    }, [audit.standardAgendas]);
    const visibleIssueCount = useMemo(() => rows.reduce((total, row) => total + row.issues.length, 0), [rows]);
    const resultByAgendaId = useMemo(() => {
        const resultMap = new Map();
        finalResults.forEach((result) => resultMap.set(result.id, result));
        return resultMap;
    }, [finalResults]);
    const renderVoteSourceRow = (label, counts = {}, className = 'text-slate-600') => (
        <div className={`flex items-center justify-between gap-1 ${className}`}>
            <span className="shrink-0 font-black">{label}</span>
            <span className="font-mono font-black tracking-tight">
                {formatNumber(counts.yes || 0)}/{formatNumber(counts.no || 0)}/{formatNumber(counts.abstain || 0)}
            </span>
        </div>
    );

    return (
        <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div>
                    <div className="text-sm font-bold text-slate-900">조합원별 검산표</div>
                    <div className="text-xs text-slate-500">서면결의서, 우편투표, 참석 방식의 조합원별 입력 상태를 확인합니다.</div>
                </div>
                <div className="relative w-full max-w-xs">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                        value={searchTerm}
                        onChange={(event) => setSearchTerm(event.target.value)}
                        placeholder="동호수, 성명, 대리인 검색"
                        className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-blue-500"
                    />
                </div>
            </div>
            <div className="max-h-[calc(100vh-240px)] overflow-auto">
                <table className="w-full table-fixed text-sm">
                    <thead className="sticky top-0 z-30 bg-slate-100 text-left text-[11px] font-black uppercase text-slate-600 shadow-lg">
                        <tr>
                            <th
                                onClick={() => toggleSort('unit')}
                                className="sticky left-0 top-0 z-40 w-10 cursor-pointer bg-slate-100 px-0.5 py-2 text-center whitespace-nowrap hover:bg-slate-200"
                            >
                                <div className="flex items-center justify-center gap-0.5">
                                    ID
                                    <div className="flex flex-col text-[10px] leading-[0.6]">
                                        <ChevronUp size={10} className={sortConfig.key === 'unit' && sortConfig.direction === 'asc' ? 'text-blue-600' : 'text-slate-400'} />
                                        <ChevronDown size={10} className={sortConfig.key === 'unit' && sortConfig.direction === 'desc' ? 'text-blue-600' : 'text-slate-400'} />
                                    </div>
                                </div>
                            </th>
                            <th className="sticky left-10 top-0 z-40 w-16 bg-slate-100 px-0.5 py-2 text-center whitespace-nowrap border-r border-slate-200/50">상태</th>
                            <th className="sticky left-[104px] top-0 z-40 w-[92px] bg-slate-100 px-0.5 py-2 text-center whitespace-nowrap">조합원(대리인)</th>
                            <th
                                onClick={() => toggleSort('attendanceType')}
                                className="sticky left-[196px] top-0 z-40 w-[72px] cursor-pointer bg-slate-100 px-0.5 py-2 text-center whitespace-nowrap hover:bg-slate-200"
                            >
                                <div className="flex items-center justify-center gap-0.5 text-[11px] font-black">
                                    안건의결
                                    <div className="flex flex-col text-[10px] leading-[0.6]">
                                        <ChevronUp size={10} className={sortConfig.key === 'attendanceType' && sortConfig.direction === 'asc' ? 'text-blue-600' : 'text-slate-400'} />
                                        <ChevronDown size={10} className={sortConfig.key === 'attendanceType' && sortConfig.direction === 'desc' ? 'text-blue-600' : 'text-slate-400'} />
                                    </div>
                                </div>
                            </th>
                            <th
                                onClick={() => toggleSort('electionStatus')}
                                className="sticky left-[268px] top-0 z-40 w-[72px] cursor-pointer bg-slate-100 px-0.5 py-2 text-center whitespace-nowrap hover:bg-slate-200"
                            >
                                <div className="flex items-center justify-center gap-0.5 text-[11px] font-black">
                                    선거
                                    <div className="flex flex-col text-[10px] leading-[0.6]">
                                        <ChevronUp size={10} className={sortConfig.key === 'electionStatus' && sortConfig.direction === 'asc' ? 'text-blue-600' : 'text-slate-400'} />
                                        <ChevronDown size={10} className={sortConfig.key === 'electionStatus' && sortConfig.direction === 'desc' ? 'text-blue-600' : 'text-slate-400'} />
                                    </div>
                                </div>
                            </th>
                            {audit.standardAgendas.map((agenda) => (
                                <th key={agenda.id} className="w-[72px] px-0.5 py-1 text-center text-[11px] font-black border-r border-slate-100 leading-tight">{agendaShortLabelById.get(agenda.id)}</th>
                            ))}
                            {audit.electionAgendas.map((agenda) => {
                                const fullLabel = agenda.title || getElectionRule(agenda, audit.electionAgendas).label;
                                const shortLabel = fullLabel.replace(/^(조합장후보|이사후보\d+)\s+.*\s+찬반투표$/, '$1');

                                return (
                                    <th key={agenda.id} className="w-[72px] bg-slate-100 px-0.5 py-1 text-center text-[11px] font-black text-indigo-700 border-r border-slate-200 leading-tight">
                                        <span className="block truncate font-black" title={fullLabel}>
                                            {shortLabel}
                                        </span>
                                    </th>
                                );
                            })}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, idx) => (
                            <tr key={row.member.id} className={`group border-t border-slate-100 hover:bg-blue-100/30 transition-colors ${idx % 2 === 1 ? 'bg-slate-50/20' : ''}`}>
                                <td className="sticky left-0 z-20 w-10 bg-slate-50 group-hover:bg-blue-100/40 px-0.5 py-2.5 text-center font-mono text-[11px] font-bold text-slate-600">
                                    {row.member.unit || '-'}
                                </td>
                                <td className="sticky left-10 z-20 w-16 bg-slate-50 group-hover:bg-blue-100/40 px-0.5 py-2.5 text-center border-r border-slate-200/30">
                                    {row.issues.length > 0 ? (
                                        <div className="space-y-0.5">
                                            {row.issues.map((issue) => (
                                                <div key={issue} className="mx-auto w-fit rounded-full border border-amber-200 bg-amber-50 px-1 py-0 text-[9px] font-bold text-amber-700 leading-none">
                                                    {issue}
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <span className="inline-flex rounded-full border border-lime-200 bg-lime-50 px-1.5 py-0 text-[9px] font-bold text-lime-700">
                                            정상
                                        </span>
                                    )}
                                </td>
                                <td className="sticky left-[104px] z-20 w-[92px] bg-slate-50 group-hover:bg-blue-100/40 px-0.5 py-2.5 text-center">
                                    <div className="mx-auto max-w-[84px] truncate whitespace-nowrap text-[12px] font-bold text-slate-800" title={row.proxyName ? `${row.member.name} (${row.proxyName})` : row.member.name}>
                                        {row.member.name}
                                        {row.proxyName && <span className="ml-0.5 text-[12px] font-normal text-slate-500">({row.proxyName})</span>}
                                    </div>
                                </td>
                                <td className="sticky left-[196px] z-20 w-[72px] bg-slate-50 group-hover:bg-blue-100/40 px-0.5 py-2.5 text-center">
                                    <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-black transition-all ${getAttendanceClass(row.attendanceType, false)}`}>
                                        {ATTENDANCE_TYPE_LABELS[row.attendanceType] || '-'}
                                    </span>
                                </td>
                                <td className="sticky left-[268px] z-20 w-[72px] bg-slate-50 group-hover:bg-blue-100/40 px-0.5 py-2.5 text-center">
                                    {(() => {
                                        const hasMail = row.electionVotes.some(v => !!v.choice || (v.agenda.secret_ballot && row.hasElection && row.attendanceType !== 'direct'));
                                        const isIssued = !!row.record?.ballot_issued;
                                        const status = !row.hasElection ? 'none' : (hasMail ? 'mail' : (isIssued ? 'onsite' : 'missing'));

                                        return (
                                            <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[9px] font-bold transition-all ${getElectionStatusClass(status)}`}>
                                                {ELECTION_STATUS_LABELS[status]}
                                            </span>
                                        );
                                    })()}
                                </td>
                                {row.standardVotes.map((vote) => {
                                    const isOnsite = row.attendanceType === 'direct' || row.attendanceType === 'proxy';
                                    const displayChoice = vote.agenda.secret_ballot ? 'secret' : vote.choice || (isOnsite ? 'onsite' : 'missing');
                                    const isOnlyOnsite = displayChoice === 'onsite';

                                    return (
                                        <td key={`${row.member.id}-${vote.agendaId}`} className="w-[72px] px-0.5 py-1.5 text-center bg-lime-50/20 group-hover:bg-lime-200/40 border-r border-lime-100/20 transition-colors">
                                            <span className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0 text-[10px] font-bold ${getChoiceClass(displayChoice)}`}>
                                                {getChoiceLabel(displayChoice)}
                                            </span>
                                        </td>
                                    );
                                })}
                                {row.electionVotes.map((vote) => {
                                    const hasMailVote = !!vote.choice;
                                    const hasOnsiteBallot = !!row.record?.ballot_issued;

                                    return (
                                        <td key={`${row.member.id}-${vote.agendaId}`} className="w-[72px] px-0.5 py-1.5 text-center bg-sky-50/30 group-hover:bg-sky-200/50 border-r border-sky-100/20 transition-colors">
                                            {vote.agenda.secret_ballot ? '비밀' : hasMailVote ? (
                                                <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-1 py-0 text-[10px] font-bold text-emerald-700">
                                                    우편✓
                                                </span>
                                            ) : hasOnsiteBallot ? (
                                                <span className="inline-flex items-center gap-0.5 rounded-full border border-cyan-200 bg-cyan-50 px-1 py-0 text-[10px] font-bold text-cyan-700">
                                                    현장✓
                                                </span>
                                            ) : (
                                                <span className="inline-flex rounded-full border border-slate-200 bg-slate-50 px-1 py-0 text-[10px] font-bold text-slate-400">
                                                    –
                                                </span>
                                            )}
                                        </td>
                                    );
                                })}
                            </tr>
                        ))}
                        {rows.length === 0 && (
                            <tr>
                                <td colSpan={5 + audit.standardAgendas.length + audit.electionAgendas.length} className="px-5 py-12 text-center text-sm text-slate-400">
                                    검색 결과가 없습니다.
                                </td>
                            </tr>
                        )}
                    </tbody>
                    <tfoot className="sticky bottom-0 z-30 bg-slate-50 font-bold text-slate-700 shadow-[0_-10px_18px_-10px_rgba(15,23,42,0.35)]">
                        <tr className="border-t-[3px] border-slate-300">
                            <td className="sticky left-0 z-40 bg-slate-50 px-0.5 py-2.5 align-top">
                                <div className="mx-auto h-full min-h-[78px] w-1 rounded-full bg-slate-300" />
                            </td>
                            <td colSpan={2} className="sticky left-10 z-40 bg-slate-50 px-2 py-2.5 text-left border-r border-slate-200 align-top">
                                <div className="space-y-1.5 leading-tight">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-[12px] font-black text-slate-950">검산 합계</span>
                                        <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-black ${visibleIssueCount > 0 ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                                            {visibleIssueCount > 0 ? `확인 ${visibleIssueCount}` : '정상'}
                                        </span>
                                    </div>
                                    <div className="text-[10px] font-semibold text-slate-500">
                                        표시 {formatNumber(rows.length)}명
                                        {rows.length !== audit.memberRows.length && (
                                            <span className="text-slate-400"> / 전체 {formatNumber(audit.memberRows.length)}명</span>
                                        )}
                                    </div>
                                    <div className="text-[9px] font-bold text-slate-400">
                                        숫자 순서: 찬성/반대/기권
                                    </div>
                                </div>
                            </td>
                            {(() => {
                                const stats = rows.reduce((acc, row) => {
                                    acc.agenda[row.attendanceType] = (acc.agenda[row.attendanceType] || 0) + 1;
                                    if (row.hasElection) {
                                        const hasMail = row.electionVotes.some(v => !!v.choice);
                                        const isAttending = row.attendanceType === 'direct' || row.attendanceType === 'proxy';

                                        if (hasMail) {
                                            acc.election.mail += 1;
                                        } else if (isAttending) {
                                            acc.election.onsite += 1;
                                        }
                                    }
                                    return acc;
                                }, { agenda: {}, election: { mail: 0, onsite: 0 } });

                                return (
                                    <>
                                        <td className="sticky left-[196px] z-40 bg-slate-50 px-1 py-2.5 text-center border-x border-slate-200 align-top">
                                            <div className="rounded-md border border-slate-200 bg-white px-1.5 py-1.5 text-[10px] leading-tight shadow-sm">
                                                <div className="mb-1 text-[9px] font-black text-slate-400">안건의결</div>
                                                <div className="mb-1 rounded border border-slate-200 bg-slate-100 px-1 py-0.5 text-[11px] font-black text-slate-800">
                                                    총 {formatNumber((stats.agenda.written || 0) + (stats.agenda.direct || 0) + (stats.agenda.proxy || 0))}
                                                </div>
                                                <div className="grid grid-cols-1 gap-0.5">
                                                    <span className="font-bold text-indigo-600">서면 {formatNumber(stats.agenda.written || 0)}</span>
                                                    <span className="font-bold text-cyan-600">직접 {formatNumber(stats.agenda.direct || 0)}</span>
                                                    <span className="font-bold text-blue-600">대리 {formatNumber(stats.agenda.proxy || 0)}</span>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="sticky left-[268px] z-40 bg-slate-50 px-1 py-2.5 text-center align-top">
                                            <div className="rounded-md border border-indigo-100 bg-white px-1.5 py-1.5 text-[10px] leading-tight shadow-sm">
                                                <div className="mb-1 text-[9px] font-black text-indigo-400">선거투표</div>
                                                <div className="mb-1 rounded border border-indigo-200 bg-indigo-50 px-1 py-0.5 text-[11px] font-black text-indigo-700">
                                                    총 {formatNumber(stats.election.mail + stats.election.onsite)}
                                                </div>
                                                <div className="grid grid-cols-1 gap-0.5 font-bold text-indigo-700">
                                                    <span>우편 {formatNumber(stats.election.mail)}</span>
                                                    <span>현장 {formatNumber(stats.election.onsite)}</span>
                                                </div>
                                            </div>
                                        </td>
                                        {audit.standardAgendas.map((agenda) => {
                                            const result = resultByAgendaId.get(agenda.id) || audit.agendaResults.find((r) => r.id === agenda.id);
                                            if (result?.final.candidates) return <td key={agenda.id} className="w-[72px] border-r border-slate-200 bg-slate-50 text-center align-top text-[10px]">
                                                <b>출석 {result.attendanceCount}명</b>
                                                {result.final.candidates.map(c=><div key={c.name} className="mt-1">
                                                    {c.name} · {c.elected?'당선':'미선출'}<br/>{c.yes} / {c.no} / {c.abstain}
                                                </div>)}
                                            </td>;
                                            const totalVoted = (result?.final.yes || 0) + (result?.final.no || 0) + (result?.final.abstain || 0);
                                            const auditGap = Math.max(0, (result?.attendanceCount || 0) - totalVoted);
                                            const fixedLabel = result?.fixedLabel || '서면';

                                            return (
                                                <td key={agenda.id} className="w-[72px] border-r border-slate-200 bg-slate-50 px-0.5 py-2.5 text-center align-top">
                                                    <div className={`mx-auto rounded-md border bg-white px-1 py-1 text-[9px] leading-tight shadow-sm ${auditGap > 0 ? 'border-amber-200' : 'border-slate-200'}`}>
                                                        <div className="mb-1 rounded border border-slate-200 bg-slate-100 px-0.5 py-0.5 text-[10px] font-black text-slate-800">
                                                            총 {formatNumber(result?.attendanceCount || 0)}
                                                        </div>
                                                        <div className="mb-0.5 grid grid-cols-4 border-b border-slate-100 pb-0.5 text-[8px] font-black text-slate-400">
                                                            <span></span>
                                                            <span>찬</span>
                                                            <span>반</span>
                                                            <span>기</span>
                                                        </div>
                                                        <div className="space-y-0.5 text-left">
                                                            {renderVoteSourceRow('최종', result?.final, 'text-slate-900')}
                                                            {!agenda.secret_ballot && renderVoteSourceRow(fixedLabel, result?.fixed, 'text-indigo-600')}
                                                            {renderVoteSourceRow(agenda.secret_ballot?'통합':'현장', result?.onsite, 'text-cyan-700')}
                                                            <div className={`mt-0.5 flex items-center justify-between gap-1 rounded px-0.5 ${auditGap > 0 ? 'bg-amber-50 font-black text-amber-700' : 'font-semibold text-slate-400'}`}>
                                                                <span>차이</span>
                                                                <span>{formatNumber(auditGap)}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                            );
                                        })}
                                        {audit.electionAgendas.map((agenda) => {
                                            const result = resultByAgendaId.get(agenda.id) || audit.agendaResults.find((r) => r.id === agenda.id);
                                            const totalVoted = (result?.final.yes || 0) + (result?.final.no || 0) + (result?.final.abstain || 0);
                                            const auditGap = Math.max(0, (result?.attendanceCount || 0) - totalVoted);
                                            const fixedLabel = result?.fixedLabel || '우편';

                                            return (
                                                <td key={agenda.id} className="w-[72px] border-r border-slate-200 bg-indigo-50/50 px-0.5 py-2.5 text-center align-top">
                                                    <div className={`mx-auto rounded-md border bg-white px-1 py-1 text-[9px] leading-tight shadow-sm ${auditGap > 0 ? 'border-amber-200' : 'border-indigo-100'}`}>
                                                        <div className="mb-1 rounded border border-indigo-200 bg-indigo-50 px-0.5 py-0.5 text-[10px] font-black text-indigo-700">
                                                            총 {formatNumber(result?.attendanceCount || 0)}
                                                        </div>
                                                        <div className="mb-0.5 grid grid-cols-4 border-b border-indigo-100 pb-0.5 text-[8px] font-black text-indigo-300">
                                                            <span></span>
                                                            <span>찬</span>
                                                            <span>반</span>
                                                            <span>기</span>
                                                        </div>
                                                        <div className="space-y-0.5 text-left">
                                                            {renderVoteSourceRow('최종', result?.final, 'text-indigo-800')}
                                                            {!agenda.secret_ballot && renderVoteSourceRow(fixedLabel, result?.fixed, 'text-indigo-600')}
                                                            {renderVoteSourceRow(agenda.secret_ballot?'통합':'현장', result?.onsite, 'text-cyan-700')}
                                                            <div className={`mt-0.5 flex items-center justify-between gap-1 rounded px-0.5 ${auditGap > 0 ? 'bg-amber-50 font-black text-amber-700' : 'font-semibold text-slate-400'}`}>
                                                                <span>차이</span>
                                                                <span>{formatNumber(auditGap)}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                            );
                                        })}
                                    </>
                                );
                            })()}
                        </tr>
                    </tfoot>
                </table>
            </div>
        </Card>
    );
}
