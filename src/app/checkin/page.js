'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useStore } from '@/lib/store';
import {
    getElectionAgendaValidationStats,
    getExcludedMemberIds,
    getMajorityThreshold,
    getMeetingAttendanceStats,
    getUniqueAttendanceRecords,
    isElectionModeAllowedForMeetingType,
    normalizeAgendaType,
    sanitizeElectionModeForMeetingType
} from '@/lib/store';
import {
    getElectionChoiceLabel,
    getElectionRule,
    isChairContestAgenda
} from '@/lib/electionRules';
import { Search, UserCheck, AlertCircle, Clock, Check, RotateCcw, ChevronDown, ChevronUp, User, FileText, Pencil, Loader2, Settings } from 'lucide-react';
import FlipNumber from '@/components/ui/FlipNumber';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import AuthStatus from '@/components/ui/AuthStatus';
import { getMeetingIdForAgenda } from '@/lib/storeAgendaUtils';
import { isAbortError } from '@/lib/storeSupabase';

const EMPTY_INACTIVE_MEMBER_IDS = [];
const MEETING_TYPE_LABELS = {
    direct: '본인 참석',
    proxy: '대리 참석',
    written: '서면결의',
    none: '총회 불참'
};
const ELECTION_MODE_LABELS = {
    onsite: '현장투표',
    mail: '우편투표 제출',
    none: '선거 불참'
};
const MEETING_TYPE_OPTIONS = [
    { value: 'direct', label: '본인', description: '직접 참석', icon: User, tone: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
    { value: 'proxy', label: '대리', description: '대리 참석', icon: Clock, tone: 'bg-sky-50 text-sky-700 border-sky-200' },
    { value: 'written', label: '서면결의', description: '서면 의결권', icon: FileText, tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
    { value: 'none', label: '없음', description: '총회 불참', icon: Check, tone: 'bg-slate-100 text-slate-700 border-slate-200' }
];
const ELECTION_MODE_OPTIONS = [
    { value: 'onsite', label: '현장투표', description: '현장 선거 참여', tone: 'bg-amber-50 text-amber-700 border-amber-200' },
    { value: 'mail', label: '우편투표', description: '우편투표 고정표 입력', tone: 'bg-orange-50 text-orange-700 border-orange-200' },
    { value: 'none', label: '없음', description: '선거 불참', tone: 'bg-slate-100 text-slate-700 border-slate-200' }
];

const countVotes = (votes = {}) => Object.keys(votes || {}).length;
const toCheckInStateFromDetail = (detail = null) => ({
    meetingType: detail?.meetingType || 'none',
    electionMode: detail?.electionMode || 'none',
    proxyName: detail?.proxyName || '',
    writtenVoteCount: countVotes(detail?.writtenVotes),
    electionVoteCount: countVotes(detail?.electionVotes)
});
const toCheckInStateFromPayload = (payload = {}) => ({
    meetingType: payload?.meetingType || 'none',
    electionMode: payload?.electionMode || 'none',
    proxyName: payload?.proxyName || '',
    writtenVoteCount: Array.isArray(payload?.writtenVotes) ? payload.writtenVotes.length : 0,
    electionVoteCount: Array.isArray(payload?.electionVotes) ? payload.electionVotes.length : 0
});
const hasRemoteSubmission = (state = {}) => (
    state.meetingType === 'written'
    || state.electionMode === 'mail'
    || (state.writtenVoteCount || 0) > 0
    || (state.electionVoteCount || 0) > 0
);
const hasOnsiteAttendance = (state = {}) => ['direct', 'proxy'].includes(state.meetingType);
const formatCheckInSummary = (state = {}, options = {}) => {
    const lines = [`총회 상태: ${MEETING_TYPE_LABELS[state.meetingType] || '미등록'}`];

    if (options.hasElectionAgenda) {
        lines.push(`선거 상태: ${ELECTION_MODE_LABELS[state.electionMode] || '미등록'}`);
    }

    if (state.proxyName) {
        lines.push(`대리인: ${state.proxyName}`);
    }
    if ((state.writtenVoteCount || 0) > 0) {
        lines.push(`서면결의 응답: ${state.writtenVoteCount}건`);
    }
    if (options.hasElectionAgenda && (state.electionVoteCount || 0) > 0) {
        lines.push(`우편투표 응답: ${state.electionVoteCount}건`);
    }

    return lines.join('\n');
};
const buildTransitionPrompt = ({ member, currentState, nextState, hasElectionAgenda = true }) => {
    const existingHasRemote = hasRemoteSubmission(currentState);
    const existingHasOnsite = hasOnsiteAttendance(currentState);
    const nextHasRemote = hasRemoteSubmission(nextState);
    const nextHasOnsite = hasOnsiteAttendance(nextState);
    const memberLabel = `${member?.unit || ''} ${member?.name || ''}`.trim();
    const remoteSubmissionLabel = hasElectionAgenda ? '서면결의 또는 우편투표' : '서면결의';

    if (existingHasRemote && nextHasOnsite) {
        return {
            title: '기존 제출 내역이 있습니다',
            message: `${memberLabel} 조합원은 이미 ${remoteSubmissionLabel}가 접수되어 있습니다.\n현재 입력값을 적용하면 기존 제출 내역과 현장 상태가 함께 정리되어 최종값으로 다시 반영됩니다.\n\n현재 저장 상태\n${formatCheckInSummary(currentState, { hasElectionAgenda })}\n\n변경 예정 상태\n${formatCheckInSummary(nextState, { hasElectionAgenda })}`,
            confirmLabel: '현재 입력값으로 변경',
            keepLabel: '기존 제출 유지',
            requestLabel: '관리자 확인 필요'
        };
    }

    if (existingHasOnsite && nextHasRemote) {
        return {
            title: '이미 현장 접수된 조합원입니다',
            message: `${memberLabel} 조합원은 이미 현장 접수되어 있습니다.\n현재 입력값을 적용하면 현장 접수와 원격 제출 상태가 함께 정리되어 최종값으로 다시 반영됩니다.\n\n현재 저장 상태\n${formatCheckInSummary(currentState, { hasElectionAgenda })}\n\n변경 예정 상태\n${formatCheckInSummary(nextState, { hasElectionAgenda })}`,
            confirmLabel: '현장 무효 후 변경',
            keepLabel: '현장 유지',
            requestLabel: '관리자 확인 필요'
        };
    }

    return null;
};

const getAttendanceBadges = (record, options = {}) => {
    if (!record) return [];

    const badges = [];
    const electionMode = options.electionMode || record.electionMode || (record.has_election ? 'onsite' : 'none');
    if ((options.showElectionBadge ?? true) && (record.has_election || electionMode !== 'none')) {
        const electionLabel = electionMode === 'mail'
            ? '우편투표'
            : electionMode === 'onsite'
                ? '직접투표'
                : '선거';
        badges.push({
            key: 'election',
            label: electionLabel,
            icon: Check,
            className: electionMode === 'mail'
                ? 'bg-orange-100 text-orange-700'
                : electionMode === 'onsite'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-orange-100 text-orange-700'
        });
    }

    if (record.type === 'direct') {
        badges.push({
            key: 'direct',
            label: '본인',
            icon: User,
            className: 'bg-cyan-100 text-cyan-700'
        });
    }

    if (record.type === 'proxy') {
        badges.push({
            key: 'proxy',
            label: '대리',
            icon: Clock,
            className: 'bg-sky-100 text-sky-700'
        });
    }

    if (record.type === 'written') {
        badges.push({
            key: 'written',
            label: '서면결의',
            icon: FileText,
            className: 'bg-indigo-100 text-indigo-700'
        });
    }

    return badges;
};

export default function CheckInPage() {
    const { state } = useStore();
    const id = state.activeMeetingId;
    // Close any pending dialog if the operator closes or switches the meeting.
    return <CheckInSession key={String(id) + '/' + state.voteData?.meetingAdmissionStatus?.[id]} />;
}

function CheckInSession() {
    const { state, actions } = useStore();
    const { members, attendance, activeMeetingId, agendas, voteData, mailElectionVotes, currentAgendaId, dataConnectionError, lastDataSyncAt } = state; // activeMeetingId is Global

    const [searchTerm, setSearchTerm] = useState("");
    const [counterMode, setCounterMode] = useState("general"); // 'general' | 'election'

    const [isStatsOpen, setIsStatsOpen] = useState(false);
    const [isCheckInModalOpen, setIsCheckInModalOpen] = useState(false);
    const [checkInModalMode, setCheckInModalMode] = useState('create');
    const [isCheckInModalLoading, setIsCheckInModalLoading] = useState(false);
    const [isCheckInSubmitting, setIsCheckInSubmitting] = useState(false);
    const [checkInDetail, setCheckInDetail] = useState(null);
    const [transitionModal, setTransitionModal] = useState({
        isOpen: false,
        title: '',
        message: '',
        confirmLabel: '',
        keepLabel: '',
        requestLabel: '',
        payload: null
    });
    const [checkInForm, setCheckInForm] = useState({
        memberId: null,
        meetingType: 'direct',
        electionMode: 'none',
        ballotIssued: false,
        proxyName: '',
        writtenVotes: {},
        electionVotes: {}
    });


    // Identify Folders (General Meetings)
    const folders = useMemo(() => agendas.filter(a => a.type === 'folder'), [agendas]);

    const displayMeetingId = useMemo(() => {
        if (activeMeetingId) return activeMeetingId;

        const currentAgendaMeetingId = getMeetingIdForAgenda(agendas, currentAgendaId);
        if (currentAgendaMeetingId) return currentAgendaMeetingId;

        return folders[0]?.id || null;
    }, [activeMeetingId, agendas, currentAgendaId, folders]);

    const displayAdmissionStatus = displayMeetingId
        ? voteData?.meetingAdmissionStatus?.[displayMeetingId] || 'idle'
        : 'idle';
    const isDisplayedMeetingOpen = !!displayMeetingId && activeMeetingId === displayMeetingId && displayAdmissionStatus === 'open';
    const displayMeetingStatusLabel = isDisplayedMeetingOpen
        ? '진행 중'
        : displayAdmissionStatus === 'closed'
            ? '총회 종료'
            : '총회 시작 전';
    const canRegisterForDisplayedMeeting = isDisplayedMeetingOpen && !dataConnectionError;

    const inactiveMemberIds = useMemo(
        () => getExcludedMemberIds(voteData, displayMeetingId, agendas),
        [voteData, displayMeetingId, agendas]
    );
    const activeMemberIdSet = useMemo(() => {
        const inactiveMemberIdSet = new Set(inactiveMemberIds);
        return new Set(
            members
                .filter(member => member.is_active !== false && !inactiveMemberIdSet.has(member.id))
                .map(member => member.id)
        );
    }, [inactiveMemberIds, members]);
    const activeMembers = useMemo(() => {
        return members.filter(member => activeMemberIdSet.has(member.id));
    }, [activeMemberIdSet, members]);

    // Use the active meeting for edits, or a display meeting for read-only summary.
    const currentMeeting = useMemo(() => {
        return folders.find(f => f.id === displayMeetingId);
    }, [folders, displayMeetingId]);

    const meetingAttendanceRecords = useMemo(
        () => getUniqueAttendanceRecords(attendance, displayMeetingId, activeMemberIdSet),
        [displayMeetingId, activeMemberIdSet, attendance]
    );
    const attendanceRecordByMemberId = useMemo(
        () => new Map(meetingAttendanceRecords.map((record) => [record.member_id, record])),
        [meetingAttendanceRecords]
    );

    // Derive Active Agendas (Items inside the current Active Meeting Folder)
    // Assumption: Agendas are ordered. Meeting is a folder. Items follow it until next folder.
    const activeAgendas = useMemo(() => {
        if (!displayMeetingId || agendas.length === 0) return [];

        const folderIndex = agendas.findIndex(a => a.id === displayMeetingId);
        if (folderIndex === -1) return [];

        const items = [];
        for (let i = folderIndex + 1; i < agendas.length; i++) {
            if (agendas[i].type === 'folder') break; // Stop at next folder
            items.push(agendas[i]);
        }
        return items;
    }, [displayMeetingId, agendas]);
    const writtenAgendas = useMemo(
        () => activeAgendas.filter((agenda) => normalizeAgendaType(agenda?.type) !== 'election'),
        [activeAgendas]
    );
    const electionAgendas = useMemo(
        () => activeAgendas.filter((agenda) => normalizeAgendaType(agenda?.type) === 'election'),
        [activeAgendas]
    );
    const hasElectionAgenda = electionAgendas.length > 0;

    // Filter Stats by Active Meeting
    const stats = useMemo(() => {
        // If no display meeting, stats are 0
        if (!displayMeetingId) return {
            total: activeMembers.length, // Show total anyway
            checkedIn: 0,
            participantCount: 0,
            directCount: 0,
            proxyCount: 0,
            writtenCount: 0,
            electionCount: 0,
            rate: 0,
            participantRate: 0,
            electionRate: 0,
            directTarget: Math.ceil(activeMembers.length * 0.2),
            majorityTarget: getMajorityThreshold(activeMembers.length),
            twoThirdsTarget: Math.ceil(activeMembers.length * (2 / 3)),
            isDirectMet: false,
            isMajorityMet: false,
            isTwoThirdsMet: false
        };

        const meetingStats = getMeetingAttendanceStats(attendance, displayMeetingId, activeMemberIdSet);
        const directCount = meetingStats.direct;
        const proxyCount = meetingStats.proxy;
        const writtenCount = meetingStats.written;
        const electionValidation = hasElectionAgenda
            ? getElectionAgendaValidationStats({
                agenda: electionAgendas.find(agenda => agenda.id === currentAgendaId) || electionAgendas[0],
                meetingId: displayMeetingId,
                attendance,
                mailElectionVotes,
                activeMemberIdSet
            })
            : null;
        const electionCount = electionValidation
            ? electionValidation.expectedTotalVotes
            : meetingStats.election;
        const checkedInCount = meetingStats.total;
        const participantCount = meetingStats.participantTotal;

        // Total Members in DB
        const total = activeMembers.length;
        const rate = total > 0 ? ((checkedInCount / total) * 100).toFixed(1) : 0;
        const participantRate = total > 0 ? ((participantCount / total) * 100).toFixed(1) : 0;
        const electionRate = total > 0 ? ((electionCount / total) * 100).toFixed(1) : 0;

        // Targets
        const directTarget = Math.ceil(total * 0.2);
        const majorityTarget = getMajorityThreshold(total);
        const twoThirdsTarget = Math.ceil(total * (2 / 3));

        return {
            total,
            checkedIn: checkedInCount,
            participantCount,
            directCount,
            proxyCount,
            writtenCount,
            electionCount,
            electionDirect: electionValidation?.directCount ?? 0,
            rate,
            participantRate,
            electionRate,
            directTarget,
            majorityTarget,
            twoThirdsTarget,
            isDirectMet: directCount >= directTarget,
            isMajorityMet: checkedInCount >= majorityTarget,
            isTwoThirdsMet: checkedInCount >= twoThirdsTarget
        };
    }, [displayMeetingId, activeMemberIdSet, activeMembers.length, attendance, electionAgendas, hasElectionAgenda, mailElectionVotes, currentAgendaId]);
    const showingElection = hasElectionAgenda && counterMode === 'election';
    const displayedTotal = showingElection ? stats.electionCount : stats.checkedIn;
    const displayedDirect = showingElection ? stats.electionDirect : stats.directCount;

    const filteredMembers = useMemo(() => {
        if (!searchTerm) return activeMembers;
        return activeMembers.filter(m =>
            String(m.name || '').includes(searchTerm) ||
            String(m.unit || '').includes(searchTerm) ||
            String(m.proxy || '').includes(searchTerm)
        );
    }, [activeMembers, searchTerm]);


    const closeCheckInModal = () => {
        setIsCheckInModalOpen(false);
        setCheckInModalMode('create');
        setIsCheckInModalLoading(false);
        setIsCheckInSubmitting(false);
        setCheckInDetail(null);
        setTransitionModal({
            isOpen: false,
            title: '',
            message: '',
            confirmLabel: '',
            keepLabel: '',
            requestLabel: '',
            payload: null
        });
        setCheckInForm({
            memberId: null,
            meetingType: 'direct',
            electionMode: 'none',
            proxyName: '',
            writtenVotes: {},
            electionVotes: {}
        });
    };

    const handleOpenCheckInModal = (member) => {
        if (!displayMeetingId) {
            alert("⚠️ 등록할 총회가 없습니다.\n관리자에게 문의하세요.");
            return;
        }
        if (!canRegisterForDisplayedMeeting) {
            alert("⚠️ 총회가 종료되어 입장 등록을 할 수 없습니다.");
            return;
        }
        setCheckInModalMode('create');
        setIsCheckInModalLoading(false);
        setCheckInDetail(null);
        setCheckInForm({
            memberId: member.id,
            meetingType: 'direct',
            electionMode: hasElectionAgenda ? 'onsite' : 'none',
            ballotIssued: false,
            proxyName: member.proxy || "",
            writtenVotes: {},
            electionVotes: {}
        });
        setIsCheckInModalOpen(true);
    };

    const handleOpenEditCheckInModal = async (member, record) => {
        if (!canRegisterForDisplayedMeeting || !displayMeetingId || !record) return;

        setCheckInModalMode('edit');
        setIsCheckInModalLoading(true);
        setCheckInDetail(null);
        setCheckInForm({
            memberId: member.id,
            meetingType: record.type || 'none',
            electionMode: hasElectionAgenda && record.has_election ? 'onsite' : 'none',
            ballotIssued: !!record.ballot_issued,
            proxyName: record.proxy_name || member.proxy || '',
            writtenVotes: {},
            electionVotes: {}
        });
        setIsCheckInModalOpen(true);

        try {
            const detail = await actions.getCheckInDetails(member.id, displayMeetingId);
            if (!detail) {
                throw new Error('기존 접수 정보를 불러오지 못했습니다.');
            }

            setCheckInDetail(detail);
            setCheckInForm({
                memberId: member.id,
                meetingType: detail.meetingType || 'none',
                electionMode: hasElectionAgenda ? (detail.electionMode || 'none') : 'none',
                ballotIssued: !!detail.ballotIssued,
                proxyName: detail.proxyName || member.proxy || '',
                writtenVotes: detail.writtenVotes || {},
                electionVotes: hasElectionAgenda ? (detail.electionVotes || {}) : {}
            });
        } catch (error) {
            if (isAbortError(error)) {
                closeCheckInModal();
                return;
            }
            console.error('Failed to load check-in detail:', error);
            alert(error.message || '기존 접수 정보를 불러오지 못했습니다.');
            closeCheckInModal();
        } finally {
            setIsCheckInModalLoading(false);
        }
    };

    const handleCancelCheckIn = (memberId) => {
        if (!canRegisterForDisplayedMeeting) return;
        setCancelRecord(attendanceRecordByMemberId.get(memberId));
        setIsCancelModalOpen(true);
    };
    const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
    const [cancelRecord, setCancelRecord] = useState(null);
    const cancelMemberId = cancelRecord?.member_id;
    const staleCancel = !!cancelRecord && attendanceRecordByMemberId.get(cancelMemberId)?.id !== cancelRecord.id;

    const electionAgendaIdSet = useMemo(
        () => new Set(electionAgendas.map((agenda) => agenda.id)),
        [electionAgendas]
    );
    const electionModeByMemberId = useMemo(() => {
        const nextMap = new Map();

        meetingAttendanceRecords.forEach((record) => {
            nextMap.set(record.member_id, record.has_election ? 'onsite' : 'none');
        });

        mailElectionVotes.forEach((vote) => {
            if (!electionAgendaIdSet.has(vote?.agenda_id)) return;
            if (!activeMemberIdSet.has(vote?.member_id)) return;
            nextMap.set(vote.member_id, 'mail');
        });

        return nextMap;
    }, [activeMemberIdSet, electionAgendaIdSet, mailElectionVotes, meetingAttendanceRecords]);

    const selectedCheckInMember = members.find((member) => member.id === checkInForm.memberId) || null;
    const chairContestAgendas = useMemo(
        () => electionAgendas.filter((agenda) => isChairContestAgenda(agenda, electionAgendas)),
        [electionAgendas]
    );
    const isChairContestSelectionValid = (
        checkInForm.electionMode !== 'mail'
        || chairContestAgendas.length < 2
        || chairContestAgendas.filter((agenda) => checkInForm.electionVotes?.[agenda.id] === 'yes').length === 1
    );
    const isWrittenComplete = (
        checkInForm.meetingType !== 'written'
        || writtenAgendas.every((agenda) => ['yes', 'no', 'abstain'].includes(checkInForm.writtenVotes?.[agenda.id]))
    );
    const isMailElectionComplete = (
        checkInForm.electionMode !== 'mail'
        || electionAgendas.every((agenda) => ['yes', 'no', 'abstain'].includes(checkInForm.electionVotes?.[agenda.id]))
        && isChairContestSelectionValid
    );

    const latestRecord = attendanceRecordByMemberId.get(checkInForm.memberId);
    const staleForm = !isCheckInModalLoading && !!checkInForm.memberId && (
        !activeMemberIdSet.has(checkInForm.memberId)
        || (checkInModalMode === 'edit' ? !latestRecord || checkInDetail?.attendanceRecord.id !== latestRecord.id : !!latestRecord)
    );
    const formWarning = dataConnectionError || (staleForm ? '다른 단말에서 접수 또는 명부가 변경되었습니다. 창을 닫고 다시 확인하세요.' : null);
    const isSubmitDisabled = (
        !canRegisterForDisplayedMeeting || staleForm
        || !checkInForm.memberId
        || (checkInForm.electionMode === 'none' && checkInForm.meetingType === 'none')
        || !isElectionModeAllowedForMeetingType(checkInForm.meetingType, checkInForm.electionMode)
        || !isWrittenComplete
        || !isMailElectionComplete
        || isCheckInModalLoading
        || isCheckInSubmitting
    );

    const handleElectionModeSelect = (nextElectionMode) => {
        setCheckInForm((prev) => {
            let nextMeetingType = prev.meetingType;

            if (nextElectionMode === 'onsite') {
                nextMeetingType = 'direct';
            } else if (nextElectionMode === 'mail' && prev.meetingType === 'direct') {
                nextMeetingType = 'none';
            }

            return {
                ...prev,
                meetingType: nextMeetingType,
                electionMode: nextElectionMode,
                electionVotes: nextElectionMode === 'mail'
                    ? (Object.keys(prev.electionVotes || {}).length ? prev.electionVotes : {})
                    : prev.electionVotes
            };
        });
    };

    const handleElectionVoteChoice = (agenda, choice) => {
        setCheckInForm((prev) => {
            const nextVotes = { ...prev.electionVotes, [agenda.id]: choice };

            if (choice === 'yes' && isChairContestAgenda(agenda, electionAgendas)) {
                chairContestAgendas.forEach((chairAgenda) => {
                    if (chairAgenda.id !== agenda.id) {
                        nextVotes[chairAgenda.id] = 'no';
                    }
                });
            }

            return { ...prev, electionVotes: nextVotes };
        });
    };

    const executeCheckInSave = async (payload) => {
        if (isSubmitDisabled || payload.meetingId !== displayMeetingId) return;
        setIsCheckInSubmitting(true);
        try {
            const result = checkInModalMode === 'edit'
                ? await actions.replaceCheckInMember(checkInForm.memberId, payload)
                : await actions.checkInMember(checkInForm.memberId, payload);

            if (result?.ok === false) {
                throw (result.error || new Error(checkInModalMode === 'edit' ? '접수 수정에 실패했습니다.' : '접수 처리에 실패했습니다.'));
            }

            closeCheckInModal();
        } catch (error) {
            if (isAbortError(error)) return;
            console.error('Failed to save check-in:', error);
            alert(error.message || (checkInModalMode === 'edit' ? '접수 수정에 실패했습니다.' : '접수 처리에 실패했습니다.'));
        } finally {
            setIsCheckInSubmitting(false);
        }
    };

    const closeTransitionModal = () => {
        setTransitionModal((prev) => ({
            ...prev,
            isOpen: false,
            payload: null
        }));
    };

    const handleConfirmTransition = async () => {
        const payload = transitionModal.payload;
        closeTransitionModal();
        if (!payload) return;
        await executeCheckInSave(payload);
    };

    const handleRequestTransitionReview = () => {
        closeTransitionModal();
        alert('관리자 확인이 필요한 변경입니다.\n조합원 또는 대리인 의사를 다시 확인한 뒤 관리자와 함께 처리해주세요.');
    };

    const handleConfirmCheckIn = async () => {
        if (isSubmitDisabled) return;
        if (!displayMeetingId) {
            alert("⚠️ 등록할 총회가 없습니다.\n관리자에게 문의하세요.");
            return;
        }
        if (!canRegisterForDisplayedMeeting) {
            alert("⚠️ 총회가 종료되어 입장 등록을 할 수 없습니다.");
            return;
        }

        const writtenAgendaIdSet = new Set(writtenAgendas.map((agenda) => agenda.id));
        const electionAgendaIdSet = new Set(electionAgendas.map((agenda) => agenda.id));
        const votesArray = Object.entries(checkInForm.writtenVotes || {})
            .filter(([agendaId, choice]) => writtenAgendaIdSet.has(parseInt(agendaId, 10)) && ['yes', 'no', 'abstain'].includes(choice))
            .map(([agendaId, choice]) => ({
                agenda_id: parseInt(agendaId, 10),
                choice
            }));
        const electionVotesArray = Object.entries(checkInForm.electionVotes || {})
            .filter(([agendaId]) => electionAgendaIdSet.has(parseInt(agendaId, 10)))
            .filter(([, choice]) => ['yes', 'no', 'abstain'].includes(choice))
            .map(([agendaId, choice]) => ({
                agenda_id: parseInt(agendaId, 10),
                choice
            }));

        const payload = {
            meetingId: displayMeetingId,
            expectedId: checkInDetail?.attendanceRecord.id,
            meetingType: checkInForm.meetingType === 'none' ? null : checkInForm.meetingType,
            electionMode: checkInForm.electionMode,
            ballotIssued: checkInForm.ballotIssued,
            proxyName: checkInForm.meetingType === 'proxy' ? checkInForm.proxyName.trim() : null,
            writtenVotes: checkInForm.meetingType === 'written' ? votesArray : [],
            electionVotes: checkInForm.electionMode === 'mail' ? electionVotesArray : []
        };

        if (checkInModalMode === 'edit' && checkInDetail && selectedCheckInMember) {
            const prompt = buildTransitionPrompt({
                member: selectedCheckInMember,
                currentState: toCheckInStateFromDetail(checkInDetail),
                nextState: toCheckInStateFromPayload(payload),
                hasElectionAgenda
            });

            if (prompt) {
                setTransitionModal({
                    isOpen: true,
                    ...prompt,
                    payload
                });
                return;
            }
        }

        await executeCheckInSave(payload);
    };

    const handleConfirmCancelCheckIn = async () => {
        if (!cancelRecord || !canRegisterForDisplayedMeeting || staleCancel || isCheckInSubmitting) return;
        setIsCheckInSubmitting(true);
        try {
            const result = await actions.cancelCheckInMember(cancelMemberId, cancelRecord.meeting_id, cancelRecord.id);
            if (!result.ok) return alert(result.error?.message || '접수 취소에 실패했습니다.');
            setIsCancelModalOpen(false);
            setCancelRecord(null);
        } finally {
            setIsCheckInSubmitting(false);
        }
    };

    const cancelMember = useMemo(
        () => members.find((member) => member.id === cancelMemberId) || null,
        [cancelMemberId, members]
    );

    return (
        <div className="flex flex-col h-dvh bg-slate-100 font-sans">
            {/* 1. Header & Active Meeting Banner (Compact) */}
            <header className="bg-white border-b border-slate-200 sticky top-0 z-20 shadow-sm">
                <div className="max-w-4xl mx-auto">
                    {/* Top Bar: Title + Status */}
                    <div className="flex justify-start items-center gap-3 px-3 py-1 bg-slate-50 border-b border-slate-100">
                        {currentMeeting ? (
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="relative flex h-2.5 w-2.5">
                                    {isDisplayedMeetingOpen && (
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                    )}
                                    <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isDisplayedMeetingOpen ? 'bg-emerald-500' : 'bg-slate-400'}`}></span>
                                </span>
                                <span className={`text-lg font-bold truncate max-w-[200px] md:max-w-[320px] ${isDisplayedMeetingOpen ? 'text-emerald-700' : 'text-slate-700'}`}>{currentMeeting.title}</span>
                                <span className={`hidden sm:inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${isDisplayedMeetingOpen ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                                    {displayMeetingStatusLabel}
                                </span>
                                {state.role === 'admin' && <Link
                                    href="/admin"
                                    className="hidden md:inline-flex shrink-0 items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 hover:text-blue-800"
                                >
                                    <Settings size={14} />
                                    총회관리자
                                </Link>}
                            </div>
                        ) : (
                            <span className="text-xs font-bold text-red-500 flex items-center gap-1"><AlertCircle size={12} /> 입장 중단됨</span>
                        )}

                        <div className="flex-grow"></div>
                        <FullscreenToggle />
                        <div className="w-px h-4 bg-slate-300 mx-2 hidden md:block"></div>
                        <AuthStatus />
                    </div>

                    {!isDisplayedMeetingOpen && currentMeeting && (
                        <div role="status" className="sm:hidden bg-slate-100 px-4 py-1 text-xs font-semibold text-slate-700">
                            {displayMeetingStatusLabel} · 접수 중지
                        </div>
                    )}
                    {dataConnectionError && (
                        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800">
                            <AlertCircle size={14} className="shrink-0" />
                            <span className="min-w-0 flex-1">{dataConnectionError}</span>
                            {lastDataSyncAt && (
                                <span className="hidden shrink-0 text-amber-700 sm:inline">
                                    최근 변경 확인 {new Date(lastDataSyncAt).toLocaleString('ko-KR')}
                                </span>
                            )}
                        </div>
                    )}

                    {/* Compact Stats Bar (Always Visible) */}
                    {displayMeetingId && (
                        <div className="px-4 py-2 bg-white">
                            <div className="relative flex flex-col py-1 md:py-2 px-1 md:px-2 gap-2 cursor-pointer max-w-xl mx-auto" onClick={() => setIsStatsOpen(!isStatsOpen)}>
                                
                                {/* Row 1: Total Context & Detail Button */}
                                <div className="flex items-center justify-between w-full">
                                    <div className="flex items-center gap-2 text-[13px] md:text-sm font-black text-slate-500 tracking-tighter leading-none font-sans">
                                        <span>전체 {stats.total}명</span>
                                        <div className="w-1 h-1 rounded-full bg-slate-300 hidden md:block"></div>
                                        <span className={showingElection ? "text-orange-600" : "text-emerald-600"}>
                                            <span className="hidden md:inline">{showingElection ? '선거투표율' : '총회출석률'}</span> {showingElection ? stats.electionRate : stats.rate}%
                                        </span>
                                    </div>
                                    
                                    <div className="flex items-center gap-1 text-[11px] font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-full transition-colors shrink-0 shadow-inner">
                                        {isStatsOpen ? (
                                            <>접기 <ChevronUp size={12} strokeWidth={3} className="text-slate-400" /></>
                                        ) : (
                                            <>통계 <ChevronDown size={12} strokeWidth={3} className="text-slate-400" /></>
                                        )}
                                    </div>
                                </div>

                                {/* Row 2: Toggle & Flip Counter */}
                                <div className="flex flex-row items-center justify-between w-full">
                                    {/* Segmented Control */}
                                    <div className="flex flex-col items-start gap-1">
                                        {hasElectionAgenda ? (
                                            <div className="flex bg-slate-100 p-0.5 rounded-lg border border-slate-200/60 shadow-inner">
                                                <button 
                                                    onClick={(e) => { e.stopPropagation(); setCounterMode('general'); }}
                                                    className={`px-2.5 py-1 text-[11px] font-black tracking-tight rounded-md transition-all whitespace-nowrap ${counterMode === 'general' ? 'bg-white text-emerald-700 shadow-sm ring-1 ring-slate-200/50' : 'text-slate-400'}`}
                                                >
                                                    총회 성원
                                                </button>
                                                <button 
                                                    onClick={(e) => { e.stopPropagation(); setCounterMode('election'); }}
                                                    className={`px-2.5 py-1 text-[11px] font-black tracking-tight rounded-md transition-all whitespace-nowrap flex items-center gap-1 ${counterMode === 'election' ? 'bg-white text-orange-600 shadow-sm ring-1 ring-slate-200/50' : 'text-slate-400'}`}
                                                >
                                                    선거권자
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="text-[13px] md:text-sm font-black text-slate-700 tracking-wide bg-slate-100 px-3 py-1.5 rounded-lg border border-slate-200/50">
                                                출석 현황
                                            </div>
                                        )}
                                        
                                        {hasElectionAgenda && stats.participantCount !== stats.checkedIn && counterMode === 'general' && (
                                            <div className="text-[10px] font-bold text-amber-600 ml-1">
                                                *선거참여 포함 {stats.participantCount}명
                                            </div>
                                        )}
                                    </div>

                                    {/* Flip Counter */}
                                    <div className="transform scale-[0.80] origin-right shrink-0" role="status" aria-label={(showingElection ? '선거 참여 ' : '총회 성원 ') + displayedTotal + '명'}>
                                        <FlipNumber 
                                            value={displayedTotal}
                                            colorTheme={showingElection ? 'orange' : 'emerald'}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Collapsible Detail Stats */}
                            {isStatsOpen && (
                                <div className="mt-1 space-y-3 border-t border-slate-100 pt-2 animate-in slide-in-from-top-2 duration-200">
                                    <div className={`grid grid-cols-2 ${hasElectionAgenda ? 'md:grid-cols-4' : 'md:grid-cols-3'} gap-2 text-center`}>
                                        <div className="bg-cyan-50 border border-cyan-100 rounded-xl p-2">
                                            <div className="text-sm text-cyan-700 font-bold mb-1">직접</div>
                                            <div className="text-3xl font-black text-cyan-800 leading-none">{stats.directCount}</div>
                                        </div>
                                        <div className="bg-sky-50 border border-sky-100 rounded-xl p-2">
                                            <div className="text-sm text-sky-700 font-bold mb-1">대리</div>
                                            <div className="text-3xl font-black text-sky-800 leading-none">{stats.proxyCount}</div>
                                        </div>
                                        <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-2">
                                            <div className="text-sm text-indigo-700 font-bold mb-1">서면결의</div>
                                            <div className="text-3xl font-black text-indigo-800 leading-none">{stats.writtenCount}</div>
                                        </div>
                                        {hasElectionAgenda && (
                                            <div className="bg-amber-50 border border-amber-100 rounded-xl p-2">
                                                <div className="text-sm text-amber-700 font-bold mb-1">선거</div>
                                                <div className="text-3xl font-black text-amber-800 leading-none">{stats.electionCount}</div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-600 flex items-center justify-between">
                                        <span>{hasElectionAgenda ? '총회/선거 전체 처리' : '총회 전체 처리'}</span>
                                        <span className="text-slate-900">{hasElectionAgenda ? stats.participantCount : stats.checkedIn}명</span>
                                    </div>

                                    {/* Progress Bars (Target) */}
                                    <div className="space-y-4">
                                        <div className="space-y-1.5">
                                            <div className="flex justify-between text-sm font-bold text-slate-700">
                                                <span>{showingElection ? '선거 현장 참여' : '직접참석'} <span className="text-xs font-medium text-slate-500">({stats.directTarget}명 목표)</span></span>
                                                <span className={displayedDirect >= stats.directTarget ? "text-cyan-600" : ""}>{displayedDirect}/{stats.directTarget}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                                <div className={`h-full ${displayedDirect >= stats.directTarget ? 'bg-cyan-500' : 'bg-slate-300'}`} style={{ width: `${Math.min(100, (displayedDirect / (stats.directTarget || 1)) * 100)}%` }}></div>
                                            </div>
                                        </div>
                                        <div className="space-y-1.5">
                                            <div className="flex justify-between text-sm font-bold text-slate-700">
                                                <span>{showingElection ? '선거 참여' : '전체 성원'} <span className="text-xs font-medium text-slate-500">(과반 {stats.majorityTarget})</span></span>
                                                <span className={displayedTotal >= stats.majorityTarget ? "text-blue-600" : ""}>{displayedTotal}/{stats.majorityTarget}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden relative">
                                                <div className="absolute top-0 bottom-0 w-[1px] bg-slate-300 left-1/2"></div>
                                                <div className="h-full bg-blue-500" style={{ width: `${Math.min(100, (displayedTotal / (stats.total || 1)) * 100)}%` }}></div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </header>

            {/* 2. Search & List */}
            <main className="flex-1 overflow-hidden flex flex-col max-w-4xl mx-auto w-full px-4 pt-2 pb-4">
                <div className="relative mb-2">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                    <input
                        className="w-full pl-9 pr-4 py-3 md:py-2.5 rounded-lg border border-slate-300 shadow-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-base bg-white text-slate-900 placeholder:text-slate-400"
                        placeholder="조합원넘버 또는 성명..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        disabled={!displayMeetingId}
                    />
                </div>

                <div className="flex-1 overflow-y-auto space-y-2 pb-40">
                    {filteredMembers.map(member => {
                        const record = displayMeetingId ? attendanceRecordByMemberId.get(member.id) : null;
                        const isCheckedIn = !!record;
                        const checkInType = record?.type;
                        const displayProxyName = record?.proxy_name || member.proxy;
                        const badges = getAttendanceBadges(record, {
                            electionMode: electionModeByMemberId.get(member.id),
                            showElectionBadge: hasElectionAgenda
                        });

                        return (
                            <div key={member.id} className="p-2 rounded-xl border border-slate-200 bg-white shadow-sm transition-all hover:border-blue-300">
                                <div className="flex justify-between items-center">
                                    {/* Member Info (Compact Left) */}
                                    <div className="flex flex-col">
                                        <div className="flex flex-wrap items-center gap-2 mb-1">
                                            <div className={`text-2xl font-black leading-none ${isCheckedIn ? 'text-emerald-700' : 'text-slate-700'}`}>
                                                {member.unit}
                                            </div>
                                            {isCheckedIn && badges.map((badge) => {
                                                const Icon = badge.icon;
                                                return (
                                                    <span key={badge.key} className={`px-1.5 py-0.5 rounded text-[11px] font-bold flex items-center gap-1 ${badge.className}`}>
                                                        <Icon size={12} /> {badge.label}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                        <div className="text-base font-bold text-slate-800 flex items-center flex-wrap gap-x-1 gap-y-0.5 leading-tight mt-0.5">
                                            <span>{member.name}</span>
                                            {displayProxyName && (isCheckedIn ? checkInType === 'proxy' : true) && (
                                                <>
                                                    <span className="text-slate-800 ml-0.5 text-sm md:text-base">({displayProxyName})</span>
                                                    {hasElectionAgenda && (
                                                        <span className="ml-1 text-[10px] md:text-xs font-bold text-red-600 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                                            ❌ 선거권 없음
                                                        </span>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    {/* Actions (Right) */}
                                    <div className="flex gap-1.5 shrink-0">
                                        {!isCheckedIn ? (
                                            <button
                                                onClick={() => handleOpenCheckInModal(member)}
                                                disabled={!canRegisterForDisplayedMeeting}
                                                className="min-w-[4.25rem] h-10 md:h-12 px-3 rounded-lg bg-slate-600 hover:bg-slate-700 active:bg-slate-800 text-white shadow-sm disabled:opacity-30 disabled:cursor-not-allowed transition-all active:scale-95 flex items-center justify-center gap-1.5"
                                            >
                                                <UserCheck size={16} className="md:w-[18px] md:h-[18px]" />
                                                <span className="text-[11px] md:text-sm font-bold leading-none">접수</span>
                                            </button>
                                        ) : (
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    aria-label={member.unit + ' 접수 수정'}
                                                    onClick={() => handleOpenEditCheckInModal(member, record)}
                                                    disabled={!canRegisterForDisplayedMeeting}
                                                    className="w-10 h-10 md:w-12 md:h-12 rounded-lg bg-white border border-slate-200 text-slate-400 active:text-blue-600 active:bg-blue-50 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors shadow-sm"
                                                >
                                                    <Pencil size={18} className="md:w-5 md:h-5" />
                                                </button>
                                                <button
                                                    aria-label={member.unit + ' 접수 취소'}
                                                    onClick={() => handleCancelCheckIn(member.id)}
                                                    disabled={!canRegisterForDisplayedMeeting}
                                                    className="w-10 h-10 md:w-12 md:h-12 rounded-lg bg-white border border-slate-200 text-slate-400 active:text-red-500 active:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors shadow-sm"
                                                >
                                                    <RotateCcw size={18} className="md:w-5 md:h-5" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </main>
            {isCheckInModalOpen && selectedCheckInMember && (
                <div className="fixed inset-0 z-50 bg-black/60 flex items-end md:items-center justify-center animate-in fade-in duration-200">
                    <div className="bg-white rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-in slide-in-from-bottom-8 md:zoom-in-95 duration-200 flex flex-col max-h-[92dvh]">
                        <div className="p-5 border-b border-slate-100 bg-slate-50">
                            <div className="flex items-start justify-between gap-3">
                                <div>
                                    <h3 className="text-lg font-bold text-slate-800">{checkInModalMode === 'edit' ? (hasElectionAgenda ? '입장 및 선거 수정' : '입장 수정') : (hasElectionAgenda ? '입장 및 선거 접수' : '입장 접수')}</h3>
                                    <p className="text-sm text-slate-500">
                                        {selectedCheckInMember.unit} {selectedCheckInMember.name}
                                    </p>
                                </div>
                                {hasElectionAgenda && (
                                    <div className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-700">
                                        선거 복합 지원
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-5 space-y-5">
                            {isCheckInModalLoading && (
                                <section className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-5 flex items-center gap-3 text-sm font-semibold text-slate-600">
                                    <Loader2 size={18} className="animate-spin" />
                                    기존 접수 정보를 불러오는 중입니다.
                                </section>
                            )}
                            <section className="space-y-3">
                                <div>
                                    <div className="text-sm font-bold text-slate-800">총회 의결권</div>
                                    <p className="text-xs text-slate-500">본인, 대리, 서면 중 하나를 선택하거나 총회 불참으로 둘 수 있습니다.</p>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    {MEETING_TYPE_OPTIONS.map((option) => {
                                        const Icon = option.icon;
                                        const isActive = checkInForm.meetingType === option.value;
                                        return (
                                            <button
                                                key={option.value}
                                                onClick={() => setCheckInForm((prev) => {
                                                    const nextMeetingType = option.value;
                                                    const nextElectionMode = sanitizeElectionModeForMeetingType(nextMeetingType, prev.electionMode);
                                                    const nextProxyName = nextMeetingType === 'proxy'
                                                        ? (prev.proxyName || selectedCheckInMember?.proxy || '')
                                                        : prev.proxyName;
                                                    return {
                                                        ...prev,
                                                        meetingType: nextMeetingType,
                                                        electionMode: nextElectionMode,
                                                        proxyName: nextProxyName,
                                                        writtenVotes: nextMeetingType === 'written'
                                                            ? (Object.keys(prev.writtenVotes || {}).length ? prev.writtenVotes : {})
                                                            : prev.writtenVotes,
                                                        electionVotes: nextElectionMode === 'mail'
                                                            ? (Object.keys(prev.electionVotes || {}).length ? prev.electionVotes : {})
                                                            : prev.electionVotes
                                                    };
                                                })}
                                                className={`rounded-2xl border px-4 py-3 text-left transition-all ${isActive ? option.tone + ' ring-2 ring-offset-1 ring-slate-300 shadow-sm' : 'border-slate-200 bg-white text-slate-600'}`}
                                            >
                                                <div className="flex items-center justify-between mb-2">
                                                    <Icon size={18} />
                                                    {isActive && <Check size={16} />}
                                                </div>
                                                <div className="text-sm font-black">{option.label}</div>
                                                <div className="text-[11px] font-semibold opacity-80">{option.description}</div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </section>

                            {checkInForm.meetingType === 'proxy' && hasElectionAgenda && (
                                <div className="rounded-xl border border-red-200 bg-red-50 p-3 mx-1">
                                    <p className="text-[13px] font-bold text-red-700 flex items-start gap-2 leading-snug">
                                        <span>🚨</span>
                                        <span>대리 참석이므로 <strong className="text-red-800">선거권이 없습니다 (직접선거)</strong>.<br/>일반안건 투표용지만 1장 교부하고, <strong className="text-red-800">선거 투표용지는 지급하지 마세요.</strong></span>
                                    </p>
                                </div>
                            )}

                            {hasElectionAgenda && (
                                <section className="space-y-3">
                                    <div>
                                        <div className="text-sm font-bold text-slate-800">선거 참여</div>
                                        <p className="text-xs text-slate-500">현장투표 또는 우편투표 중 하나를 선택할 수 있습니다.</p>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                        {ELECTION_MODE_OPTIONS.map((option) => {
                                            const isActive = checkInForm.electionMode === option.value;
                                            return (
                                                <button
                                                    key={option.value}
                                                    onClick={() => handleElectionModeSelect(option.value)}
                                                    className={`rounded-2xl border px-3 py-3 text-left transition-all ${
                                                        isActive ? option.tone + ' ring-2 ring-offset-1 ring-slate-300 shadow-sm' : 'border-slate-200 bg-white text-slate-600'
                                                    }`}
                                                >
                                                    <div className="flex items-center justify-between mb-2">
                                                        <span className="text-sm font-black">{option.label}</span>
                                                        {isActive && <Check size={16} />}
                                                    </div>
                                                    <div className="text-[11px] font-semibold opacity-80 break-keep">{option.description}</div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <p className="text-xs text-slate-500">
                                        현장투표를 선택하면 본인 참석으로 맞춰지고, 본인 참석 상태에서 우편투표를 선택하면 총회 불참으로 전환됩니다.
                                    </p>
                                    {checkInForm.electionMode === 'onsite' && (
                                        <div className="flex items-center justify-between p-4 rounded-2xl bg-amber-50 border border-amber-200">
                                            <div>
                                                <div className="text-sm font-bold text-amber-900">현장 투표용지 수령</div>
                                                <p className="text-xs text-amber-700">현장에서 선거 투표용지를 지급한 경우 체크하세요.</p>
                                            </div>
                                            <button
                                                onClick={() => setCheckInForm(prev => ({ ...prev, ballotIssued: !prev.ballotIssued }))}
                                                className={`w-14 h-8 rounded-full transition-all relative ${checkInForm.ballotIssued ? 'bg-amber-500' : 'bg-slate-300'}`}
                                            >
                                                <div className={`absolute top-1 w-6 h-6 rounded-full bg-white transition-all ${checkInForm.ballotIssued ? 'left-7' : 'left-1'}`} />
                                            </button>
                                        </div>
                                    )}
                                </section>
                            )}

                            {checkInForm.meetingType === 'proxy' && (
                                <section className="space-y-2">
                                    <div className="text-sm font-bold text-slate-800">대리인 성명</div>
                                    <input
                                        autoFocus
                                        className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 focus:border-blue-500 focus:ring-0 outline-none text-base font-bold text-slate-800 placeholder:text-slate-300 transition-colors"
                                        placeholder="대리인 성명 입력 (선택)"
                                        value={checkInForm.proxyName}
                                        onChange={(e) => setCheckInForm((prev) => ({ ...prev, proxyName: e.target.value }))}
                                    />
                                </section>
                            )}

                            {checkInForm.meetingType === 'written' && (
                                <section className="space-y-3">
                                    <div className="flex items-center justify-between gap-3">
                                        <div>
                                            <div className="text-sm font-bold text-slate-800">서면결의</div>
                                            <p className="text-xs text-slate-500">선거 안건을 제외한 총회 안건만 반영됩니다.</p>
                                        </div>
                                        <button
                                            onClick={() => setCheckInForm((prev) => ({ ...prev, writtenVotes: {} }))}
                                            className="px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded-lg text-xs font-bold hover:bg-emerald-200 transition-colors"
                                        >
                                            선택 초기화
                                        </button>
                                    </div>

                                    <div className="space-y-4">
                                        {writtenAgendas.length === 0 ? (
                                            <p className="text-center text-slate-400 py-6">서면결의 대상 총회 안건이 없습니다.</p>
                                        ) : (
                                            writtenAgendas.map((agenda) => (
                                                <div key={agenda.id} className="flex flex-col gap-2">
                                                    <span className="text-sm font-bold text-slate-700 break-keep leading-tight">
                                                        {agenda.title}
                                                    </span>
                                                    <div className="flex bg-slate-100 rounded-lg p-1">
                                                        <button
                                                            onClick={() => setCheckInForm((prev) => ({ ...prev, writtenVotes: { ...prev.writtenVotes, [agenda.id]: 'yes' } }))}
                                                            className={`flex-1 py-2 rounded-md text-sm font-bold transition-all ${checkInForm.writtenVotes[agenda.id] === 'yes' ? 'bg-white text-emerald-600 shadow-sm ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                                        >
                                                            찬성
                                                        </button>
                                                        <button
                                                            onClick={() => setCheckInForm((prev) => ({ ...prev, writtenVotes: { ...prev.writtenVotes, [agenda.id]: 'no' } }))}
                                                            className={`flex-1 py-2 rounded-md text-sm font-bold transition-all ${checkInForm.writtenVotes[agenda.id] === 'no' ? 'bg-white text-red-500 shadow-sm ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                                        >
                                                            반대
                                                        </button>
                                                        <button
                                                            onClick={() => setCheckInForm((prev) => ({ ...prev, writtenVotes: { ...prev.writtenVotes, [agenda.id]: 'abstain' } }))}
                                                            className={`flex-1 py-2 rounded-md text-sm font-bold transition-all ${checkInForm.writtenVotes[agenda.id] === 'abstain' ? 'bg-white text-slate-600 shadow-sm ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                                        >
                                                            기권
                                                        </button>
                                                    </div>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </section>
                            )}

                            {hasElectionAgenda && checkInForm.electionMode === 'mail' && (
                                <section className="space-y-3">
                                    <div className="flex items-center justify-between gap-3">
                                        <div>
                                            <div className="text-sm font-bold text-slate-800">우편투표 입력</div>
                                            <p className="text-xs text-slate-500">경선은 후보 선택, 찬반 선거는 찬성·반대 기준으로 입력합니다.</p>
                                        </div>
                                        <button
                                            onClick={() => setCheckInForm((prev) => {
                                                const nextVotes = {};
                                                return { ...prev, electionVotes: nextVotes };
                                            })}
                                            className="px-3 py-1.5 bg-amber-100 text-amber-700 rounded-lg text-xs font-bold hover:bg-amber-200 transition-colors"
                                        >
                                            선택 초기화
                                        </button>
                                    </div>

                                    <div className="space-y-4">
                                        {electionAgendas.length === 0 ? (
                                            <p className="text-center text-slate-400 py-6">우편투표 대상 선거 안건이 없습니다.</p>
                                        ) : (
                                            electionAgendas.map((agenda) => {
                                                const rule = getElectionRule(agenda, electionAgendas);
                                                return (
                                                    <div key={agenda.id} className="flex flex-col gap-2">
                                                        <div>
                                                            <span className="text-sm font-bold text-slate-700 break-keep leading-tight">
                                                                {agenda.title}
                                                            </span>
                                                            <span className="ml-2 align-middle text-[10px] font-black text-amber-700">
                                                                {rule.label}
                                                            </span>
                                                        </div>
                                                        <div className="flex bg-slate-100 rounded-lg p-1">
                                                            <button
                                                                onClick={() => handleElectionVoteChoice(agenda, 'yes')}
                                                                className={`flex-1 py-2 rounded-md text-sm font-bold transition-all ${checkInForm.electionVotes[agenda.id] === 'yes' ? 'bg-white text-emerald-600 shadow-sm ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                                            >
                                                                {getElectionChoiceLabel(agenda, 'yes', electionAgendas)}
                                                            </button>
                                                            <button
                                                                onClick={() => handleElectionVoteChoice(agenda, 'no')}
                                                                className={`flex-1 py-2 rounded-md text-sm font-bold transition-all ${checkInForm.electionVotes[agenda.id] === 'no' ? `bg-white ${rule.isContest ? 'text-slate-600' : 'text-red-500'} shadow-sm ring-1 ring-slate-200` : 'text-slate-400 hover:text-slate-600'}`}
                                                            >
                                                                {getElectionChoiceLabel(agenda, 'no', electionAgendas)}
                                                            </button>
                                                            <button
                                                                onClick={() => handleElectionVoteChoice(agenda, 'abstain')}
                                                                className={`flex-1 py-2 rounded-md text-sm font-bold transition-all ${checkInForm.electionVotes[agenda.id] === 'abstain' ? 'bg-white text-slate-600 shadow-sm ring-1 ring-slate-200' : 'text-slate-400 hover:text-slate-600'}`}
                                                            >
                                                                {getElectionChoiceLabel(agenda, 'abstain', electionAgendas)}
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                </section>
                            )}

                            <section className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                                <div className="text-sm font-bold text-slate-800">저장 결과</div>
                                <div className="flex flex-wrap gap-2">
                                    {getAttendanceBadges({
                                        type: checkInForm.meetingType === 'none' ? null : checkInForm.meetingType,
                                        has_election: checkInForm.electionMode !== 'none'
                                    }, {
                                        electionMode: checkInForm.electionMode,
                                        showElectionBadge: hasElectionAgenda
                                    }).map((badge) => {
                                        const Icon = badge.icon;
                                        return (
                                            <span key={badge.key} className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 ${badge.className}`}>
                                                <Icon size={12} /> {badge.label}
                                            </span>
                                        );
                                    })}
                                    {hasElectionAgenda && !isMailElectionComplete && (
                                        <span className="text-xs font-semibold text-red-500">우편투표를 선택한 경우 모든 선거 안건에 응답해야 합니다.</span>
                                    )}
                                    {hasElectionAgenda && checkInForm.electionMode === 'mail' && !isChairContestSelectionValid && (
                                        <span className="text-xs font-semibold text-red-500">조합장 경선 우편투표는 후보 1명만 선택해야 합니다.</span>
                                    )}
                                    {!isWrittenComplete && (
                                        <span className="text-xs font-semibold text-red-500">서면결의를 선택한 경우 모든 총회 안건에 응답해야 합니다.</span>
                                    )}
                                    {checkInForm.electionMode === 'none' && checkInForm.meetingType === 'none' && (
                                        <span className="text-xs font-semibold text-red-500">{hasElectionAgenda ? '총회 상태 또는 선거 참여를 하나 이상 선택해야 합니다.' : '총회 상태를 선택해야 합니다.'}</span>
                                    )}
                                </div>
                            </section>
                        </div>

                        {formWarning && !isCheckInSubmitting && <p role="status" className="bg-amber-50 text-amber-900 text-sm px-4 py-2">{formWarning}</p>}
                        <div className="flex items-center gap-3 border-t border-slate-200/60 bg-white/90 backdrop-blur-2xl px-5 py-4 pb-5 md:pb-4 w-full shadow-[0_-12px_36px_-6px_rgba(0,0,0,0.12)] relative z-10">
                            <button
                                disabled={isCheckInSubmitting || isCheckInModalLoading}
                                onClick={closeCheckInModal}
                                className="flex-1 rounded-2xl border-none bg-slate-100/80 px-4 py-4 text-[15px] font-bold text-slate-600 shadow-sm transition-all hover:bg-slate-200/80 active:bg-slate-300 active:scale-95 flex items-center justify-center"
                            >
                                취소
                            </button>
                            <button
                                onClick={handleConfirmCheckIn}
                                disabled={isSubmitDisabled}
                                className="flex-[2] rounded-2xl border-none bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-4 text-[16px] font-black text-white shadow-[0_8px_16px_-6px_rgba(79,70,229,0.5)] transition-all hover:from-blue-500 hover:to-indigo-500 hover:shadow-[0_12px_20px_-6px_rgba(79,70,229,0.6)] active:scale-95 disabled:pointer-events-none disabled:from-slate-200 disabled:to-slate-200 disabled:text-slate-400 disabled:shadow-none flex items-center justify-center"
                            >
                                {isCheckInSubmitting ? '저장 중...' : (checkInModalMode === 'edit' ? '확인 (수정 완료)' : '확인 (접수 완료)')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {transitionModal.isOpen && (
                <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center px-4 animate-in fade-in duration-200">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="p-5 border-b border-slate-100">
                            <h3 className="text-lg font-bold text-slate-800 mb-1">{transitionModal.title}</h3>
                            <p className="text-sm text-slate-500 whitespace-pre-wrap leading-relaxed">
                                {transitionModal.message}
                            </p>
                            {formWarning && <p role="status" className="text-amber-900 text-sm mt-2">{formWarning}</p>}
                        </div>
                        <div className="p-4 bg-slate-50 flex flex-col gap-2">
                            <button
                                disabled={isSubmitDisabled}
                                onClick={handleConfirmTransition}
                                className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 transition-colors"
                            >
                                {transitionModal.confirmLabel}
                            </button>
                            <button
                                onClick={closeTransitionModal}
                                className="w-full rounded-xl bg-white hover:bg-slate-100 text-slate-700 font-bold py-3 border border-slate-200 transition-colors"
                            >
                                {transitionModal.keepLabel}
                            </button>
                            <button
                                onClick={handleRequestTransitionReview}
                                className="w-full rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold py-3 border border-amber-200 transition-colors"
                            >
                                {transitionModal.requestLabel}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {isCancelModalOpen && cancelMember && (
                <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center px-4 animate-in fade-in duration-200">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xs overflow-hidden animate-in zoom-in-95 duration-200">
                        <div className="p-5">
                            <h3 className="text-lg font-bold text-slate-800 mb-1">입장 취소</h3>
                            <p className="text-sm text-slate-500 mb-4 break-keep">
                                {cancelMember.unit} {cancelMember.name} 조합원의 입장을 취소하시겠습니까?
                            </p>
                        </div>
                        {(dataConnectionError || staleCancel) && !isCheckInSubmitting && (
                            <p role="status" className="bg-amber-50 text-amber-900 text-sm px-4 py-2">{dataConnectionError || '접수가 변경되었습니다. 창을 닫고 다시 확인하세요.'}</p>
                        )}
                        <div className="flex border-t border-slate-100">
                            <button
                                disabled={isCheckInSubmitting}
                                onClick={() => {
                                    setIsCancelModalOpen(false);
                                    setCancelRecord(null);
                                }}
                                className="flex-1 py-4 text-base font-bold text-slate-500 hover:bg-slate-50 active:bg-slate-100 transition-colors"
                            >
                                닫기
                            </button>
                            <div className="w-[1px] bg-slate-100"></div>
                            <button
                                disabled={!canRegisterForDisplayedMeeting || staleCancel || isCheckInSubmitting}
                                onClick={handleConfirmCancelCheckIn}
                                className="flex-1 py-4 text-base font-bold text-red-600 hover:bg-red-50 active:bg-red-100 disabled:opacity-40 transition-colors"
                            >
                                확인
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
