'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { approvalReportRows } from '@/lib/jointApproval';
import {
    AlertTriangle,
    ArrowLeft,
    CheckCircle2,
    ClipboardCheck,
    FileText,
    PenLine,
    RotateCcw,
    Save,
    ShieldCheck,
    Table2,
    Ticket,
    Mail,
    Trophy,
    Vote,
    Users
} from 'lucide-react';
import { electionGroups, rankElection } from '@/lib/electionManagement';
import dynamic from 'next/dynamic';
import DashboardLayout from '@/components/admin/DashboardLayout';
import { formatNumber } from './formatNumber';
import { certificateSeal } from '@/lib/votecastRepository';
import { certificateDraft } from '@/lib/committee';
import AuthStatus from '@/components/ui/AuthStatus';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import { useStore, getExcludedMemberIds } from '@/lib/store';
import { useCountStatus } from '@/components/admin/useCountBoard';
import { normalizeAgendaType } from '@/lib/voteCalculations';
import {
    CONFIRMATION_SOURCE_LABELS,
    applyManualResults,
    buildAgendaGroups,
    buildManualResultsFromAgendaResults,
    buildTallyAudit,
    formatKoreanDate,
    getDefaultMeetingId
} from '@/lib/tallyCalculations';

const ElectionSetup = dynamic(() => import('./ElectionSetup'));
const ElectionResults = dynamic(() => import('./ElectionResults'));
const MailVoting = dynamic(() => import('./MailVoting'));
const CountSheet = dynamic(() => import('@/components/admin/CountSheet'), { loading: () => <p role="status">개표 자료 준비 중…</p> });
const MatrixTab = dynamic(() => import('./MatrixTab'));
const CertificatePreview = dynamic(() => import('./CertificatePreview'));

const EMPTY_INACTIVE_MEMBER_IDS = [];
const SELECTED_TALLY_MEETING_KEY = 'votecast_tally_selected_meeting_id';
const ACTIVE_TALLY_TAB_KEY = 'votecast_tally_active_tab';
const TALLY_DRAFTS_KEY = 'votecast_tally_drafts';
const DEFAULT_COMMITTEE_MEMBERS = [
    { role: '선거관리위원장', name: '한재호' },
    { role: '선거관리위원', name: '전경분' },
    { role: '선거관리위원', name: '최인순' }
];

const normalizeCommitteeMembers = (members = []) => {
    const sourceMembers = Array.isArray(members) ? members : [];
    const memberCount = Math.max(DEFAULT_COMMITTEE_MEMBERS.length, sourceMembers.length);

    return Array.from({ length: memberCount }, (_, index) => {
        const defaultMember = DEFAULT_COMMITTEE_MEMBERS[index] || { role: '선거관리위원', name: '' };
        return {
            role: sourceMembers[index]?.role || defaultMember.role,
            name: sourceMembers[index]?.name ?? defaultMember.name
        };
    });
};
const TAB_ITEMS = [
    { id: 'setup', label: '선거 설정 · 후보자', icon: Vote },
    { id: 'mail', label: '우편투표', icon: Mail },
    { id: 'entry', label: '개표 집계 입력', icon: PenLine },
    { id: 'results', label: '선거 결과', icon: Trophy },
    { id: 'summary', label: '집계 현황', icon: ClipboardCheck },
    { id: 'matrix', label: '조합원별 검산표', icon: Table2 },
    { id: 'manual', label: '수기 보정/확정', icon: PenLine },
    { id: 'certificate', label: '선관위 확인서', icon: FileText }
];

const getMeetingIdKey = (id) => (id == null ? '' : String(id));

const isSameMeetingId = (left, right) => (
    getMeetingIdKey(left) !== '' && getMeetingIdKey(left) === getMeetingIdKey(right)
);

const isValidTallyTab = (tabId) => TAB_ITEMS.some((tab) => tab.id === tabId);

const readTallyDrafts = () => {
    if (typeof window === 'undefined') return {};
    try {
        return JSON.parse(window.sessionStorage.getItem(TALLY_DRAFTS_KEY) || '{}');
    } catch (error) {
        console.error('Failed to read tally drafts:', error);
        return {};
    }
};

const readLocalStorageValue = (key) => {
    if (typeof window === 'undefined') return null;
    try {
        return window.localStorage.getItem(key);
    } catch (error) {
        console.error(`Failed to read localStorage key ${key}:`, error);
        return null;
    }
};

const writeLocalStorageValue = (key, value) => {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.setItem(key, value);
    } catch (error) {
        console.error(`Failed to save localStorage key ${key}:`, error);
    }
};

const writeTallyDrafts = (drafts) => {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage.setItem(TALLY_DRAFTS_KEY, JSON.stringify(drafts));
    } catch (error) {
        console.error('Failed to save tally drafts:', error);
    }
};

const toNumber = (value) => {
    const parsed = parseInt(value, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
};

const getStatusClass = (hasProblem) => (
    hasProblem
        ? 'border-amber-200 bg-amber-50 text-amber-700'
        : 'border-emerald-200 bg-emerald-50 text-emerald-700'
);

const getResultClass = (result) => {
    if (result === '상정 철회') return 'bg-slate-100 text-slate-700 border-slate-300';
    if (result === '조건부 가결') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (['가결', '당선', '1차 당선권', '다득표 확인'].includes(result)) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (result === '결선 확인') return 'bg-amber-50 text-amber-700 border-amber-200';
    if (result?.includes('성원 미달') || result?.includes('유회')) return 'bg-amber-50 text-amber-600 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
};

function NumberInput({ value, onChange }) {
    return (
        <input
            type="number"
            min="0"
            value={value ?? 0}
            onChange={(event) => onChange(toNumber(event.target.value))}
            className="h-10 w-24 rounded-lg border border-slate-300 bg-white px-3 text-right text-sm font-semibold text-slate-900 outline-none focus:border-blue-500"
        />
    );
}

function SidebarContent({ groups, selectedMeetingId, setSelectedMeetingId, audit, confirmation, isMounted }) {
    const meetingGroups = groups.filter((group) => group.folder);

    return (
        <div className="space-y-3 p-4">
            <Card className="space-y-3 p-4">
                <div>
                    <div className="text-sm font-bold text-slate-900">총회 선택</div>
                    <div className="text-xs text-slate-500">선거와 검산을 진행할 총회를 선택하세요.</div>
                </div>
                <div className="space-y-1.5">
                    {meetingGroups.map((group) => {
                        const standardCount = group.items.filter((item) => normalizeAgendaType(item?.type) !== 'election').length;
                        const electionCount = group.items.filter((item) => normalizeAgendaType(item?.type) === 'election').length;
                        const isSelected = isSameMeetingId(selectedMeetingId, group.folder.id);

                        return (
                            <button
                                key={group.folder.id}
                                type="button"
                                onClick={() => setSelectedMeetingId(group.folder.id)}
                                className={`w-full rounded-xl border px-3 py-3 text-left transition-colors ${
                                    isSelected
                                        ? 'border-blue-200 bg-blue-50 text-blue-800'
                                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <div className="truncate text-sm font-bold">{group.folder.title}</div>
                                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                        isSelected ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-500'
                                    }`}>
                                        총 {group.items.length}건
                                    </span>
                                </div>
                                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                                    <span className={`rounded-full px-2 py-0.5 ${isSelected ? 'bg-white/70 text-blue-700' : 'bg-slate-50 text-slate-500'}`}>
                                        일반 안건 {standardCount}
                                    </span>
                                    <span className={`rounded-full px-2 py-0.5 ${isSelected ? 'bg-indigo-100 text-indigo-700' : 'bg-indigo-50 text-indigo-600'}`}>
                                        선거 {electionCount}
                                    </span>
                                </div>
                            </button>
                        );
                    })}
                    {meetingGroups.length === 0 && (
                        <div className="rounded-xl border border-dashed border-slate-300 px-3 py-6 text-center text-xs text-slate-400">
                            등록된 총회 폴더가 없습니다.
                        </div>
                    )}
                </div>
            </Card>

            <Card className="space-y-3 p-4">
                <div>
                    <div className="text-sm font-bold text-slate-900">검산 상태</div>
                    <div className="mt-2 text-2xl font-black text-slate-900">{isMounted ? formatNumber(audit.activeMembers.length) : '-'}</div>
                    <div className="text-xs text-slate-500">검산 대상 조합원</div>
                </div>
                <div className={`rounded-xl border px-3 py-2.5 text-xs font-bold ${isMounted ? getStatusClass(audit.hasIssues) : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
                    {isMounted
                        ? (audit.hasIssues ? `확인 필요 ${audit.issueList.length}건` : '현재 감지된 문제 없음')
                        : '검산 상태 확인 중'}
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-500">
                    최종 확정: {isMounted && confirmation?.confirmedAt ? formatKoreanDate(confirmation.confirmedAt) : '아직 없음'}
                </div>
            </Card>
        </div>
    );
}

function TallyStats({ audit }) {
    const stats = audit.meetingStats;
    const hasElection = audit.electionAgendas?.length > 0;
    let mailVoteCount = 0;
    
    if (hasElection) {
        const uniqueMailVoteMembers = new Set();
        audit.memberRows?.forEach((row) => {
            if (row.electionVotes?.some(vote => !!vote.choice || (vote.agenda.secret_ballot && row.hasElection && row.attendanceType !== 'direct'))) {
                uniqueMailVoteMembers.add(row.member.id);
            }
        });
        mailVoteCount = uniqueMailVoteMembers.size;
    }

    return (
        <div className="flex flex-col xl:flex-row gap-4">
            {/* 기초 데이터 영역 - 형광 파랑 */}
            <Card className="flex flex-col items-center justify-center p-6 border-cyan-400 bg-cyan-50 shadow-md xl:w-48 shrink-0 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-16 h-16 bg-cyan-200 rounded-bl-full -mr-8 -mt-8 opacity-50 pointer-events-none"></div>
                <div className="text-sm font-extrabold text-cyan-700 relative z-10">전체 조합원</div>
                <div className="mt-2 text-4xl font-black text-cyan-900 relative z-10">{formatNumber(audit.activeMembers.length)}</div>
            </Card>

            <div className="flex-1 flex flex-col md:flex-row gap-4">
                {/* 의결 안건 성원 영역 */}
                <Card className="flex-1 p-4 border-slate-200 bg-white flex flex-col">
                    <div className="flex items-center gap-2 mb-3 px-1">
                        <div className="w-1.5 h-4 bg-slate-400 rounded-full"></div>
                        <h3 className="text-sm font-bold text-slate-700">일반 안건 성원 집계</h3>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 flex-1">
                        <Card className="p-4 text-center border-lime-400 bg-[#f4ffcc] shadow-sm col-span-2 md:col-span-1 flex flex-col justify-center relative overflow-hidden">
                            <div className="absolute bottom-0 right-0 w-16 h-16 bg-lime-200 rounded-tl-full -mr-6 -mb-6 opacity-40 pointer-events-none"></div>
                            <div className="text-[11px] font-extrabold text-lime-700 relative z-10">성원(의결)</div>
                            <div className="mt-1 text-3xl font-black text-lime-900 relative z-10">{formatNumber(stats.total)}</div>
                        </Card>
                        <Card className="p-4 text-center border-slate-100 bg-slate-50 flex flex-col justify-center">
                            <div className="text-[11px] font-bold text-slate-400">직접 출석</div>
                            <div className="mt-1 text-xl font-black text-slate-700">{formatNumber(stats.direct)}</div>
                        </Card>
                        <Card className="p-4 text-center border-slate-100 bg-slate-50 flex flex-col justify-center">
                            <div className="text-[11px] font-bold text-slate-400">대리 참석</div>
                            <div className="mt-1 text-xl font-black text-slate-700">{formatNumber(stats.proxy)}</div>
                        </Card>
                        <Card className="p-4 text-center border-slate-100 bg-slate-50 flex flex-col justify-center">
                            <div className="text-[11px] font-bold text-slate-400">서면결의서</div>
                            <div className="mt-1 text-xl font-black text-slate-700">{formatNumber(stats.written)}</div>
                        </Card>
                    </div>
                </Card>

                {/* 선거 안건 성원 영역 */}
                {hasElection && (
                    <Card className="flex-[0.75] p-4 border-slate-200 bg-white flex flex-col">
                        <div className="flex items-center gap-2 mb-3 px-1">
                            <div className="w-1.5 h-4 bg-slate-400 rounded-full"></div>
                            <h3 className="text-sm font-bold text-slate-700">선거 안건 성원 집계</h3>
                        </div>
                        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 flex-1">
                            <Card className="p-4 text-center border-fuchsia-400 bg-fuchsia-50 shadow-sm col-span-2 lg:col-span-1 flex flex-col justify-center relative overflow-hidden">
                                <div className="absolute top-0 left-0 w-16 h-16 bg-fuchsia-200 rounded-br-full -ml-8 -mt-8 opacity-40 pointer-events-none"></div>
                                <div className="text-[11px] font-extrabold text-fuchsia-700 relative z-10">성원(선거)</div>
                                <div className="mt-1 text-3xl font-black text-fuchsia-900 relative z-10">{formatNumber(stats.election)}</div>
                            </Card>
                            <Card className="p-4 text-center border-slate-100 bg-slate-50 flex flex-col justify-center">
                                <div className="text-[11px] font-bold text-slate-400">우편투표</div>
                                <div className="mt-1 text-xl font-black text-slate-700">{formatNumber(mailVoteCount)}</div>
                            </Card>
                            <Card className="p-4 text-center border-slate-100 bg-slate-50 flex flex-col justify-center">
                                <div className="text-[11px] font-bold text-slate-400">현장 투표</div>
                                <div className="mt-1 text-xl font-black text-slate-700">{formatNumber(stats.election - mailVoteCount)}</div>
                            </Card>
                        </div>
                    </Card>
                )}
            </div>
        </div>
    );
}

function SummaryTab({ audit, finalResults }) {
    const hasElection = audit.electionAgendas?.length > 0;
    const standardResults = finalResults.filter((r) => !r.isElection);
    const electionResults = finalResults.filter((r) => r.isElection);

    const renderTable = (results, isElection) => (
        <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
                <thead className={`text-left text-xs font-bold uppercase tracking-[0.12em] ${isElection ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-50 text-slate-500'}`}>
                    <tr>
                        <th className="px-5 py-3">{isElection ? '후보자/선거' : '안건'}</th>
                        <th className="px-5 py-3 text-center">출석</th>
                        <th className="px-5 py-3 text-center">{isElection ? '득표/찬성' : '찬성'}</th>
                        <th className="px-5 py-3 text-center">{isElection ? '미선택/반대' : '반대'}</th>
                        <th className="px-5 py-3 text-center">기권/무효</th>
                        <th className="px-5 py-3 text-center">결과</th>
                        <th className="px-5 py-3 text-center">상태</th>
                    </tr>
                </thead>
                <tbody>
                    {results.flatMap(approvalReportRows).map((result) => (
                        <tr key={result.key??result.id} className="border-t border-slate-100">
                            <td className="px-5 py-3">
                                <div className="font-bold text-slate-900">{result.title}</div>
                                <div className="mt-1 text-xs text-slate-500">{result.attendanceCount ? result.thresholdLabel : '기준 인원 대기'}</div>
                                {result.resultReason && (
                                    <div className="mt-1 text-xs font-semibold text-slate-600">사유: {result.resultReason}</div>
                                )}
                            </td>
                            <td className="px-5 py-3 text-center font-semibold">{formatNumber(result.attendanceCount)}</td>
                            <td className="px-5 py-3 text-center font-semibold text-emerald-700">{formatNumber(result.final.yes)}</td>
                            <td className="px-5 py-3 text-center font-semibold text-rose-700">{formatNumber(result.final.no)}</td>
                            <td className="px-5 py-3 text-center font-semibold text-slate-700">{formatNumber(result.final.abstain)}</td>
                            <td className="px-5 py-3 text-center">
                                <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${getResultClass(result.result)}`}>
                                    {!result.frozen && !result.totalVotes ? '—' : result.result}
                                </span>
                            </td>
                            <td className="px-5 py-3 text-center">
                                <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${getStatusClass(result.mismatch)}`}>
                                    {!result.frozen && !result.totalVotes ? '대기' : result.mismatch ? '불일치' : result.frozen ? '확정' : '검산 중'}
                                </span>
                            </td>
                        </tr>
                    ))}
                    {results.length === 0 && (
                        <tr>
                            <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-400">
                                해당되는 안건이 없습니다.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );

    return (
        <div className="space-y-4">
            <TallyStats audit={audit} />

            <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                    <div>
                        <div className="text-sm font-bold text-slate-900">일반 의결 안건 집계 현황</div>
                        <div className="text-xs text-slate-500">프로그램 집계와 수기 확정값을 비교합니다. (기준: 일반 안건 출석)</div>
                    </div>
                    <span className={`rounded-full border px-3 py-1 text-xs font-bold ${getStatusClass(audit.hasIssues)}`}>
                        {audit.hasIssues ? '확인 필요' : '정상'}
                    </span>
                </div>
                {renderTable(standardResults, false)}
            </Card>

            {hasElection && (
                <Card className="overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-4">
                        <div className="text-sm font-bold text-slate-900">임원 선거 투표 결과 현황</div>
                        <div className="text-xs text-slate-500">프로그램 집계와 수기 확정값을 비교합니다. (기준: 선거 참여 출석)</div>
                    </div>
                    {renderTable(electionResults, true)}
                </Card>
            )}

            <Card className="overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-4">
                    <div className="text-sm font-bold text-slate-900">문제 감지 목록</div>
                    <div className="text-xs text-slate-500">입력 누락, 중복, 집계 불일치를 먼저 확인합니다.</div>
                </div>
                <div className="divide-y divide-slate-100">
                    {audit.issueList.map((issue, index) => (
                        <div key={`${issue.title}-${index}`} className="flex items-start gap-3 px-5 py-4">
                            <AlertTriangle size={18} className={issue.level === 'danger' ? 'mt-0.5 text-rose-500' : 'mt-0.5 text-amber-500'} />
                            <div>
                                <div className="text-sm font-bold text-slate-900">{issue.title}</div>
                                <div className="mt-1 text-xs text-slate-500">{issue.detail}</div>
                            </div>
                        </div>
                    ))}
                    {audit.issueList.length === 0 && (
                        <div className="flex items-center gap-3 px-5 py-6 text-emerald-700">
                            <CheckCircle2 size={18} />
                            <div className="text-sm font-bold">현재 감지된 문제가 없습니다.</div>
                        </div>
                    )}
                </div>
            </Card>
        </div>
    );
}

function ManualTab({
    sourceType,
    setSourceType,
    manualResults,
    setManualResults,
    finalResults,
    overrideReason,
    setOverrideReason,
    onConfirm,
    isSaving
}) {
    const updateManualResult = (agendaId, field, value) => {
        setManualResults((prev) => ({
            ...prev,
            [agendaId]: {
                ...(prev[agendaId] || {}),
                [field]: value
            }
        }));
    };

    const standardResults = finalResults.filter((r) => !r.isElection);
    const electionResults = finalResults.filter((r) => r.isElection);
    const hasElection = electionResults.length > 0;
    const handleRestoreAutoValues = () => {
        setManualResults(buildManualResultsFromAgendaResults(finalResults));
    };

    const renderTable = (results, isElection) => (
        <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
                <thead className={`text-left text-xs font-bold uppercase tracking-[0.12em] ${isElection ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-50 text-slate-500'}`}>
                    <tr>
                        <th className="px-5 py-3">{isElection ? '후보자/선거' : '안건'}</th>
                        <th className="px-5 py-3 text-center">출석</th>
                        <th className="px-5 py-3 text-center">{isElection ? '득표/찬성' : '찬성'}</th>
                        <th className="px-5 py-3 text-center">{isElection ? '미선택/반대' : '반대'}</th>
                        <th className="px-5 py-3 text-center">기권/무효</th>
                        <th className="px-5 py-3 text-center">결과</th>
                    </tr>
                </thead>
                <tbody>
                    {results.flatMap(approvalReportRows).map((result) => {
                        const manual = manualResults[result.id] || {};
                        const editable = sourceType === 'manual' && !result.frozen && !result.jointApproval;

                        return (
                            <tr key={result.key??result.id} className="border-t border-slate-100">
                                <td className="px-5 py-3">
                                    <div className="font-bold text-slate-900">{result.title}</div>
                                    {result.resultReason && (
                                        <div className="mt-1 text-xs font-semibold text-slate-600">사유: {result.resultReason}</div>
                                    )}
                                </td>
                                {['attendanceCount', 'yes', 'no', 'abstain'].map((field) => (
                                    <td key={field} className="px-5 py-3 text-center">
                                        {editable ? (
                                            <NumberInput
                                                value={manual[field]}
                                                onChange={(value) => updateManualResult(result.id, field, value)}
                                            />
                                        ) : (
                                            <span className="font-semibold text-slate-800">
                                                {formatNumber(field === 'attendanceCount' ? result.attendanceCount : result.final[field])}
                                            </span>
                                        )}
                                    </td>
                                ))}
                                <td className="px-5 py-3 text-center">
                                    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${getResultClass(result.result)}`}>
                                        {result.result}
                                    </span>
                                </td>
                            </tr>
                        );
                    })}
                    {results.length === 0 && (
                        <tr>
                            <td colSpan={6} className="px-5 py-12 text-center text-sm text-slate-400">
                                해당되는 안건이 없습니다.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </div>
    );

    return (
        <div className="space-y-4">
            <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="text-sm font-bold text-slate-900">집계 방식 선택</div>
                        <div className="mt-1 text-xs text-slate-500">수기 입력값은 이 탭의 최종 확정표에만 적용됩니다.</div>
                    </div>
                    <Button
                        variant="secondary"
                        className="h-8 px-3 text-xs"
                        onClick={handleRestoreAutoValues}
                        disabled={sourceType !== 'manual'}
                        title={sourceType !== 'manual' ? '수기 확정 모드에서 사용할 수 있습니다.' : '현재 자동 집계값으로 수기 입력값을 복원합니다.'}
                    >
                        <RotateCcw size={14} />
                        자동 집계로 복원
                    </Button>
                </div>
                <div className="mt-4 grid gap-3 lg:grid-cols-3">
                    {Object.entries(CONFIRMATION_SOURCE_LABELS).map(([value, label]) => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => setSourceType(value)}
                            className={`rounded-xl border px-4 py-4 text-left transition-colors ${sourceType === value ? 'border-blue-300 bg-blue-50 ring-2 ring-blue-100' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                        >
                            <div className="text-sm font-bold text-slate-900">{label}</div>
                            <div className="mt-1 text-xs leading-relaxed text-slate-500">
                                {value === 'auto' && '안내데스크와 관리자 입력 합산값을 그대로 사용합니다.'}
                                {value === 'matrix' && '검산표를 눈으로 확인한 뒤 동일 집계값으로 확정합니다.'}
                                {value === 'manual' && '안건별 숫자를 직접 입력해 최종값으로 사용합니다.'}
                            </div>
                        </button>
                    ))}
                </div>
            </Card>

            <Card className="overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-4">
                    <div className="text-sm font-bold text-slate-900">일반 의결 안건 최종 확정 현황</div>
                    <div className="text-xs text-slate-500">일반 안건의 수기 확정 모드에서만 숫자를 직접 수정할 수 있습니다.</div>
                </div>
                {renderTable(standardResults, false)}
            </Card>

            {hasElection && (
                <Card className="overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-4">
                        <div className="text-sm font-bold text-slate-900">임원 선거 투표 최종 확정 현황</div>
                        <div className="text-xs text-slate-500">선거 안건의 수기 확정 모드에서만 숫자를 직접 수정할 수 있습니다.</div>
                    </div>
                    {renderTable(electionResults, true)}
                </Card>
            )}

            <Card className="p-5 space-y-4">
                <div>
                    <label className="mb-2 block text-xs font-bold uppercase tracking-[0.14em] text-slate-400">보정 및 확인 메모</label>
                    <textarea
                        value={overrideReason}
                        onChange={(event) => setOverrideReason(event.target.value)}
                        rows={4}
                        placeholder="예: 제2호 안건 서면결의서 1건을 원본 확인 후 기권으로 수기 확정"
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-3 text-sm text-slate-900 outline-none focus:border-blue-500"
                    />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                        variant="primary"
                        className="bg-blue-600 hover:bg-blue-700"
                        onClick={onConfirm}
                        disabled={isSaving || !onConfirm}
                    >
                        <Save size={16} />
                        {isSaving ? '저장 중...' : '최종 확정 저장'}
                    </Button>
                </div>
            </Card>
        </div>
    );
}

export default function AdminTallyPage() {
    const { state: { agendas, activeMeetingId, currentMeetingId, currentAgendaId, voteData } } = useStore();
    const groups = useMemo(() => buildAgendaGroups(agendas), [agendas]);
    const meetingGroups = useMemo(() => groups.filter((group) => group.folder), [groups]);
    const initialMeetingId = useMemo(() => getDefaultMeetingId({
        agendas,
        activeMeetingId,
        currentMeetingId,
        currentAgendaId
    }), [activeMeetingId, agendas, currentAgendaId, currentMeetingId]);

    const [preferredMeeting, setSelectedMeetingId] = useState(() =>
        (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('meeting'))
        || readLocalStorageValue(SELECTED_TALLY_MEETING_KEY) || initialMeetingId);
    const selectedMeetingId = meetingGroups.find(group => isSameMeetingId(group.folder.id, preferredMeeting))?.folder.id
        ?? meetingGroups.find(group => isSameMeetingId(group.folder.id, initialMeetingId))?.folder.id
        ?? meetingGroups[0]?.folder.id ?? null;
    const [activeTab, setActiveTab] = useState(() => {
        const requested = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab');
        const saved = readLocalStorageValue(ACTIVE_TALLY_TAB_KEY);
        return isValidTallyTab(requested) ? requested : isValidTallyTab(saved) ? saved : 'setup';
    });
    const dataVersion = voteData.meetingDataVersions?.[selectedMeetingId];
    const certificateRevision = voteData.certificateDefaults?.[selectedMeetingId]?.revision;
    return <MeetingTally key={[selectedMeetingId, dataVersion, certificateRevision].join(':')} {...{ selectedMeetingId, dataVersion, setSelectedMeetingId, groups, activeTab, setActiveTab }} />;
}

function MeetingTally({ selectedMeetingId, dataVersion, setSelectedMeetingId, groups, activeTab, setActiveTab }) {
    const countStatus = useCountStatus(selectedMeetingId, activeTab);
    const { state, actions } = useStore();
    const { agendas, members, attendance, mailElectionVotes, voteData, writtenVotes, dataConnectionError, ballotErrors } = state;
    const selectedMeeting = agendas.find(agenda => agenda.id === selectedMeetingId);
    const confirmation = voteData?.tallyConfirmations?.[selectedMeetingId]
        || (voteData?.tallyConfirmation && isSameMeetingId(voteData.tallyConfirmation.meetingId, selectedMeetingId) ? voteData.tallyConfirmation : null);
    const [initial] = useState(() => {
        const draft = readTallyDrafts()[getMeetingIdKey(selectedMeetingId)];
        return certificateDraft(confirmation, draft?.dataVersion === dataVersion ? draft : null,
            voteData.certificateDefaults?.[selectedMeetingId]);
    });
    const inactiveMemberIds = useMemo(
        () => getExcludedMemberIds(voteData, selectedMeetingId, agendas),
        [voteData, selectedMeetingId, agendas]
    );

    const [sourceType, setSourceType] = useState(initial.sourceType || 'auto');
    const [manualEdits, setManualResults] = useState(initial.manualResults || {});
    const [overrideReason, setOverrideReason] = useState(initial.overrideReason || '');
    const [isSaving, setIsSaving] = useState(false);
    const [meetingDetails, setMeetingDetails] = useState(() => ({
        title: selectedMeeting?.title || '', heldAt: formatKoreanDate(), location: '',
        certificateDate: formatKoreanDate(), ...initial.meetingDetails
    }));
    const [committeeMembers, setCommitteeMembers] = useState(() => normalizeCommitteeMembers(initial.committeeMembers));

    useEffect(() => {
        writeLocalStorageValue(ACTIVE_TALLY_TAB_KEY, activeTab);
    }, [activeTab]);

    useEffect(() => {
        if (!selectedMeetingId) return;
        const meetingKey = getMeetingIdKey(selectedMeetingId);
        writeLocalStorageValue(SELECTED_TALLY_MEETING_KEY, meetingKey);
        const drafts = readTallyDrafts();
        writeTallyDrafts({
            ...drafts,
            [meetingKey]: {
                dataVersion,
                certificateRevision: initial.certificateRevision,
                sourceType,
                manualResults: manualEdits,
                overrideReason,
                meetingDetails,
                committeeMembers
            }
        });
    }, [committeeMembers, dataVersion, initial.certificateRevision, manualEdits, meetingDetails, overrideReason, selectedMeetingId, sourceType]);

    const audit = useMemo(() => buildTallyAudit({
        agendas,
        members,
        attendance,
        mailElectionVotes,
        writtenVotes,
        meetingId: selectedMeetingId,
        inactiveMemberIds
    }), [agendas, attendance, inactiveMemberIds, mailElectionVotes, members, selectedMeetingId, writtenVotes]);

    const manualResults = useMemo(() => {
        const defaults = buildManualResultsFromAgendaResults(audit.agendaResults);
        for (const id of Object.keys(defaults)) defaults[id] = { ...defaults[id], ...manualEdits[id] };
        return defaults;
    }, [audit.agendaResults, manualEdits]);

    const positions = voteData.electionPositions?.[selectedMeetingId];
    const reviews = voteData.electionReviews?.[selectedMeetingId];
    const contests = useMemo(() => electionGroups(audit.electionAgendas, positions), [audit, positions]);
    const rankings = useMemo(() => contests.filter(group => group.candidates.length).map(group =>
        rankElection(group, audit.agendaResults, ballotErrors, reviews?.find(r => r.position === group.position))
    ), [contests, audit, ballotErrors, reviews]);
    const finalResults = useMemo(() => {
        const decisions = new Map(rankings.flatMap(group => group.rows.filter(row => row.decision)
            .map(row => [row.id, { result: row.decision, resultReason: row.rank + '위 · 선관위 확인' }])));
        return applyManualResults(audit.agendaResults, manualResults, sourceType)
            .map(row => decisions.has(row.id) ? { ...row, ...decisions.get(row.id) } : row);
    }, [audit.agendaResults, manualResults, sourceType, rankings]);



    const validationError = dataConnectionError
        || (countStatus?.mode==='solo' && activeTab==='manual' && '위원장 단독 입력 총회입니다. 관리자는 선관위 확인서에서 확정된 결과로 확인서를 저장할 수 있습니다.')
        || (selectedMeeting && 'secret_ballot' in selectedMeeting && !voteData.openingReports?.[selectedMeetingId] && '선관위 업무에서 성원 보고를 먼저 저장하세요.')
        || (rankings.some(g=>!g.saved && g.rows.some(r=>r.agenda.vote_snapshot?.result==='PENDING')) && '확정된 선거의 판정을 먼저 기록하세요.')
        || ((countStatus?.enabled || (selectedMeeting && 'secret_ballot' in selectedMeeting)) && finalResults.some(r=>!r.frozen) && '모든 안건을 확정한 뒤 최종 확인서를 저장하세요.')
        || finalResults.find(row => !row.frozen && !row.isWithdrawn && ballotErrors[row.id]) && '서면·우편투표 원본을 확인하세요.'
        || (finalResults.flatMap(approvalReportRows).some(row => row.mismatch || [row.attendanceCount, row.final.yes, row.final.no, row.final.abstain]
            .some(count => !Number.isSafeInteger(count) || count < 0)) && '출석 인원과 유효한 표수를 확인하세요.');
    const currentSealId = async previewId => {
        const { id } = await certificateSeal('status');
        if (previewId !== undefined && previewId !== id) {
            throw new Error('다른 창에서 기본 직인이 변경되었습니다. 직인을 다시 불러온 후 확인하세요.');
        }
        return id;
    };

    const saveCertificate = payload => actions.updateVoteData('tallyConfirmations', {
        ...(voteData.tallyConfirmations || {}),
        [selectedMeetingId]: payload
    });

    const handleApplySeal = async id => {
        if (!confirmation || isSaving || !window.confirm(id
            ? '이 확인서에 현재 기본 직인을 적용하고 저장할까요?'
            : '이 확인서에서 직인을 제거하고 저장할까요?')) return;
        setIsSaving(true);
        try {
            await saveCertificate({ ...confirmation, sealId: await currentSealId(id) });
            alert('이 확인서의 직인을 변경했습니다.');
        } catch (error) {
            alert(error.message || '확인서 직인 변경에 실패했습니다.');
        } finally {
            setIsSaving(false);
        }
    };

    const handleConfirm = async (metadataOnly = false, previewSealId) => {
        if (countStatus?.mode==='solo' && metadataOnly!==true) return alert('위원장만 개표 결과를 확정할 수 있습니다.');
        const preserve = metadataOnly === true && !!confirmation?.finalResults;
        if (!selectedMeetingId || !finalResults.length || isSaving) return;
        if (!preserve && validationError) return alert(validationError);
        setIsSaving(true);
        try {
            const opening = voteData.openingReports?.[selectedMeetingId];
            if (countStatus?.mode==='solo') {
                if (validationError) return alert(validationError);
                if (!committeeMembers[0]?.name?.trim()) return alert('위원장 성명을 입력하세요.');
                await actions.committeeDocument(selectedMeetingId, 'certificate', {
                    version: dataVersion, previous: confirmation?.confirmedAt,
                    opening: opening?.confirmedAt, reviews: reviews || [],
                    title: meetingDetails.title, location: meetingDetails.location,
                    heldAt: meetingDetails.heldAt, certificateDate: meetingDetails.certificateDate,
                    committeeMembers, sealId: confirmation ? confirmation.sealId ?? null : previewSealId,
                    results: Object.fromEntries(audit.agendaResults.map(row => [row.id, {
                        snapshot: row.agenda.vote_snapshot, thresholdLabel: row.thresholdLabel
                    }]))
                });
                alert('확정된 개표 결과로 확인서 정보를 저장했습니다.');
                return;
            }
            const payload = {
                opening,
                meetingId: selectedMeetingId,
                sourceType,
                manualResults,
                finalResults: finalResults.map((result) => ({
                    id: result.id,
                    snapshot: result.agenda.vote_snapshot,
                    title: result.title,
                    type: result.type,
                    isElection: result.isElection,
                    attendanceCount: result.attendanceCount,
                    final: result.final,
                    result: result.result,
                    resultReason: result.resultReason || '',
                    isWithdrawn: !!result.isWithdrawn,
                    thresholdLabel: result.thresholdLabel
                })),
                electionReviews: reviews || [],
                electionMailCount: audit.memberRows.filter(row => row.hasElection && row.attendanceType !== 'direct').length,
                meetingStats: opening ? { ...audit.meetingStats,...opening.stats, written: opening.stats.fixedAttendanceCount } : audit.meetingStats,
                activeMemberCount: opening?.stats.totalMembers ?? audit.activeMembers.length,
                overrideReason,
                ...(preserve ? confirmation : {}),
                meetingDetails,
                committeeMembers,
                sealId: confirmation ? confirmation.sealId ?? null : await currentSealId(previewSealId),
                certificateDate: new Date().toISOString(),
                confirmedAt: new Date().toISOString()
            };

            await saveCertificate(payload);
            alert('검산 결과와 확인서 정보가 최종 확정 저장되었습니다.');
        } catch (error) {
            console.error('Failed to save tally confirmation:', error);
            alert(error.message || '최종 확정 저장에 실패했습니다.');
        } finally {
            setIsSaving(false);
        }
    };

    const handlePrint = async () => {
        if (!confirmation?.finalResults) return alert('확인서 정보를 먼저 저장하세요.');
        if ((confirmation.opening && JSON.stringify(confirmation.electionReviews || [])!==JSON.stringify(reviews || []))
            || confirmation.finalResults.some(r=>r.snapshot && !finalResults.some(f=>f.id===r.id && f.agenda.vote_snapshot?.timestamp===r.snapshot.timestamp))
            || confirmation.finalResults.length!==finalResults.length || confirmation.opening?.confirmedAt !== voteData.openingReports?.[selectedMeetingId]?.confirmedAt) {
            return alert('확정 기록이 바뀌었습니다. 최신 자료로 확인서를 다시 저장하세요.');
        }
        if (confirmation.sealId) {
            const image = document.querySelector('#certificate-print-area img[alt="직인"]');
            try {
                await image.decode();
            } catch {
                return alert('직인을 표시할 수 없습니다. 다시 불러온 후 인쇄하세요.');
            }
        }
        window.print();
    };

    const headerContent = (
        <>
            <h2 className="hidden min-w-0 items-center gap-2 text-lg font-bold text-slate-800 md:flex">
                <ShieldCheck size={20} className="text-blue-500" />
                <span className="truncate">{selectedMeeting?.title || '선거 관리'}</span>
            </h2>
            <select className="min-w-0 flex-1 truncate text-sm font-semibold md:hidden" aria-label="총회 선택" value={selectedMeetingId || ''}
                onChange={e => setSelectedMeetingId(e.target.value)}>
                {groups.filter(g => g.folder).map(g => <option key={g.folder.id} value={g.folder.id}>{g.folder.title}</option>)}
            </select>
            <div className="flex shrink-0 items-center gap-2 md:grow">
                <div className="flex-grow"></div>
                <Link
                    href="/studio"
                    className="flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                    <ArrowLeft size={14} />
                    총회 운영
                </Link>
                <FullscreenToggle />
                <AuthStatus />
            </div>
        </>
    );

    return (
        <DashboardLayout
            mobileMeetingSelect
            title="선거 관리"
            subtitle="후보자 등록 · 개표 검산 · 확인서 발급"
            sidebarContent={(
                <SidebarContent
                    groups={groups}
                    selectedMeetingId={selectedMeetingId}
                    setSelectedMeetingId={setSelectedMeetingId}
                    audit={audit}
                    confirmation={confirmation}
                    isMounted={true}
                />
            )}
            headerContent={headerContent}
        >

            <div className="space-y-4">
                <label className="block text-sm font-semibold md:hidden">선거 관리
                    <select className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5" value={activeTab}
                        onChange={event => setActiveTab(event.target.value)}>
                        {TAB_ITEMS.map(tab => <option key={tab.id} value={tab.id}>{tab.label}</option>)}
                    </select>
                </label>
                <div className="hidden flex-wrap items-center gap-2 md:flex">
                    {TAB_ITEMS.map((tab) => {
                        const Icon = tab.icon;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                aria-pressed={activeTab === tab.id}
                                onClick={() => setActiveTab(tab.id)}
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-bold transition-colors ${activeTab === tab.id ? 'border-blue-200 bg-blue-600 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                            >
                                <Icon size={16} />
                                {tab.label}
                            </button>
                        );
                    })}
                </div>

                {dataConnectionError && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{dataConnectionError}</p>}
                {!selectedMeeting && <div className="rounded-xl bg-white p-6 text-sm">총회 운영의 총회 · 안건 관리에서 먼저 총회를 등록하세요.</div>}
                {selectedMeeting && activeTab === 'setup' && <ElectionSetup audit={audit} groups={contests} confirmation={confirmation} onTab={setActiveTab}/>}
                {selectedMeeting && activeTab === 'mail' && <MailVoting audit={audit} groups={contests} onTab={setActiveTab}/>}
                {selectedMeeting && activeTab === 'entry' && <CountSheet mid={selectedMeetingId}/>}
                {selectedMeeting && activeTab === 'results' && <ElectionResults meetingId={selectedMeetingId} rankings={rankings} confirmation={confirmation} onTab={setActiveTab}/>}

                {!dataConnectionError && validationError && ['summary','manual','matrix','certificate'].includes(activeTab) && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-700">
                        {validationError}
                    </div>
                )}

                {activeTab === 'summary' && (
                    <SummaryTab audit={audit} finalResults={finalResults} />
                )}

                {activeTab === 'matrix' && (
                    <MatrixTab audit={audit} finalResults={finalResults} />
                )}

                {activeTab === 'manual' && (
                    <ManualTab
                        sourceType={sourceType}
                        setSourceType={setSourceType}
                        manualResults={manualResults}
                        setManualResults={setManualResults}
                        finalResults={finalResults}
                        overrideReason={overrideReason}
                        setOverrideReason={setOverrideReason}
                        onConfirm={countStatus?.mode==='solo' ? null : handleConfirm}
                        isSaving={isSaving}
                    />
                )}

                {activeTab === 'certificate' && (
                    <CertificatePreview
                        audit={confirmation?.finalResults ? { ...audit, meetingStats: confirmation.meetingStats || audit.meetingStats } : audit}
                        finalResults={confirmation?.finalResults?.map(row => ({ ...row, isElection: row.type === 'election' })) || finalResults}
                        sourceType={sourceType}
                        meetingDetails={meetingDetails}
                        setMeetingDetails={setMeetingDetails}
                        committeeMembers={committeeMembers}
                        setCommitteeMembers={setCommitteeMembers}
                        onApplySeal={handleApplySeal}
                        confirmation={confirmation}
                        onPrint={handlePrint}
                        onSave={countStatus && !countStatus.unavailable && !dataConnectionError ? sealId => handleConfirm(true, sealId) : null}
                        isSaving={isSaving}
                    />
                )}
            </div>
        </DashboardLayout>
    );
}
