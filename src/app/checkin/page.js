'use client';

import { useCallback, useEffect, useState, useMemo } from 'react';
import { configuredRule, evaluateQuorum } from '@/lib/quorum';
import { electionMode, proxyKey, proxyOf } from '@/lib/admissionRoster';
import { useDeskViewport } from './useDeskViewport';
import Link from 'next/link';
import { useStore } from '@/lib/store';
import {
    getExcludedMemberIds,
    getMeetingAttendanceStats,
    getUniqueAttendanceRecords,
    isElectionModeAllowedForMeetingType,
    normalizeAgendaType,
    sanitizeElectionModeForMeetingType
} from '@/lib/store';
import { electionGroups, isSecretElection, mailProblem, secretMailNotice } from '@/lib/electionManagement';
import {
    getElectionChoiceLabel,
    getElectionRule,
    isChairContestAgenda
} from '@/lib/electionRules';
import { AlertCircle, Check, ChevronDown, ChevronUp, CircleMinus, User, Users, FileText, Loader2, Settings, X } from 'lucide-react';
import BallotDesk from './BallotDesk';
import { useBallotWindow } from './useBallotWindow';
import PaperDesk from './PaperDesk';
import { usesPaperDesk, paperTotals } from '@/lib/paperIssue';
import { deskAssignment } from '@/lib/deskAssignments';
import DeskUpdate from './DeskUpdate';
import DeskRoster from './DeskRoster';
import { deskChanges, deskElectionStats, meetingHeading } from './deskView';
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
    { value: 'direct', label: '본인', icon: User },
    { value: 'proxy', label: '대리', icon: Users },
    { value: 'written', label: '서면결의', icon: FileText },
    { value: 'none', label: '불참', icon: CircleMinus }
];
const ELECTION_MODE_OPTIONS = [
    { value: 'onsite', label: '현장투표', tone: 'bg-amber-50 text-amber-800 border-amber-600' },
    { value: 'mail', label: '우편투표', tone: 'bg-orange-50 text-orange-800 border-orange-600' },
    { value: 'none', label: '선거 불참', tone: 'bg-slate-100 text-slate-700 border-slate-600' }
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

function ChangeSummary({ detail, form, changes }) {
    const label = type => MEETING_TYPE_OPTIONS.find(option => option.value === type)?.label;
    const issued = value => value ? '용지 수령' : '용지 미수령';
    const entries = {
        meeting: [label(detail.meetingType), label(form.meetingType)],
        proxy: [detail.proxyName || '대리인 미입력', form.proxyName.trim() || '대리인 미입력'],
        election: [ELECTION_MODE_LABELS[detail.electionMode], ELECTION_MODE_LABELS[form.electionMode]],
        ballot: [issued(detail.ballotIssued), issued(form.ballotIssued)],
    };
    return <div role="status" className="flex min-h-12 items-center justify-between gap-3 rounded-xl bg-slate-100 px-3 py-2.5 text-sm font-bold text-slate-700 min-[375px]:text-base">
        <span className="shrink-0">변경 내용</span>
        <div className="text-right">
            {!changes.length && <span className="font-medium text-slate-600">변경 없음</span>}
            {changes.map(key => <div key={key}>
                {key === 'votes' ? '우편투표 응답 변경' : <>
                    <span className="text-indigo-700">{entries[key][0]}</span> → <span className="text-emerald-700">{entries[key][1]}</span>
                </>}
            </div>)}
        </div>
    </div>;
}

export default function CheckInPage() {
    const { state } = useStore();
    const id = state.activeMeetingId;
    const {phase,refresh}=useBallotWindow(!state.deskLabel && (!id || usesPaperDesk(id)) && state.agendas.some(a=>usesPaperDesk(a.id)));
    const windowState=state.deskLabel ? state.ballotWindow : phase;
    const issuing=!!windowState?.open;
    // Close any pending dialog if the operator closes or switches the meeting.
    return <CheckInSession key={String(id) + '/' + state.voteData?.meetingAdmissionStatus?.[id] + '/' + (!id && issuing)}
        phase={windowState} refreshPhase={refresh}/>;
}

function CheckInSession({phase,refreshPhase}) {
    const deskRef = useDeskViewport();
    const { state, actions } = useStore();
    const { members, attendance, activeMeetingId, agendas, voteData, mailElectionVotes, currentAgendaId, dataConnectionError, lastDataSyncAt } = state; // activeMeetingId is Global

    const [searchTerm, setSearchTerm] = useState("");
    const [receipt, setReceipt] = useState('');
    useEffect(() => {
        if (!receipt) return;
        const timer = window.setTimeout(() => setReceipt(''), 3000);
        return () => window.clearTimeout(timer);
    }, [receipt]);
    const [counterMode, setCounterMode] = useState("general"); // 'general' | 'election'

    const [isStatsOpen, setIsStatsOpen] = useState(false);
    const [isCheckInModalOpen, setIsCheckInModalOpen] = useState(false);
    const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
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
        electionVotes: {}
    });


    // Identify Folders (General Meetings)
    const folders = useMemo(() => agendas.filter(a => a.type === 'folder'), [agendas]);

    const displayMeetingId = useMemo(() => {
        if (activeMeetingId) return activeMeetingId;
        if (phase?.open) return 25;

        const currentAgendaMeetingId = getMeetingIdForAgenda(agendas, currentAgendaId);
        if (currentAgendaMeetingId) return currentAgendaMeetingId;

        return folders[0]?.id || null;
    }, [activeMeetingId, agendas, currentAgendaId, folders, phase?.open]);

    const displayAdmissionStatus = displayMeetingId
        ? voteData?.meetingAdmissionStatus?.[displayMeetingId] || 'idle'
        : 'idle';
    const isDisplayedMeetingOpen = !!displayMeetingId && activeMeetingId === displayMeetingId && displayAdmissionStatus === 'open';
    const displayMeetingStatusLabel = isDisplayedMeetingOpen
        ? '진행 중'
        : displayAdmissionStatus === 'closed'
            ? '접수 마감'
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

    const heading = meetingHeading(currentMeeting?.title || '');
    const meetingAttendanceRecords = useMemo(
        () => displayMeetingId ? getUniqueAttendanceRecords(attendance, displayMeetingId, activeMemberIdSet) : [],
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

    const paperDesk = usesPaperDesk(displayMeetingId);
    const papers = useMemo(() => paperDesk ? paperTotals(meetingAttendanceRecords) : null,
        [paperDesk, meetingAttendanceRecords]);
    const showingElection = hasElectionAgenda && counterMode === 'election';
    const stats = useMemo(() => {
        const total = activeMembers.length;
        const opening = getMeetingAttendanceStats(attendance, displayMeetingId, activeMemberIdSet);
        const agenda = electionAgendas.find(a=>a.id===currentAgendaId) || electionAgendas[0];
        const election = deskElectionStats(opening, papers, {
            agenda, meetingId:displayMeetingId, attendance, mailElectionVotes, activeMemberIdSet
        });
        const q = showingElection
            ? evaluateQuorum('election', {direct:election.directCount, fixedAttendanceCount:election.actualMailVoteCount},
                total, configuredRule(currentMeeting,agenda))
            : evaluateQuorum('folder', opening, total, configuredRule(currentMeeting));
        const displayed = showingElection && papers ? election.expectedTotalVotes : q.included;
        return {
            total, q, displayed, opening, checkedIn:opening.total, participantCount:opening.participantTotal,
            directCount:opening.direct, proxyCount:opening.proxy, writtenCount:opening.written,
            electionCount:election.expectedTotalVotes, rate:total ? (displayed * 100 / total).toFixed(1) : 0
        };
    }, [displayMeetingId, activeMemberIdSet, activeMembers.length, attendance, electionAgendas, showingElection, mailElectionVotes, currentAgendaId, currentMeeting, papers]);
    const displayedTotal = stats.displayed;
    const displayedDirect = stats.q.direct;


    const closeCheckInModal = useCallback(() => {
        setIsCancelModalOpen(false);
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
            electionVotes: {}
        });
    }, []);

    const handleOpenCheckInModal = useCallback((member) => {
        if (!displayMeetingId) {
            alert("⚠️ 등록할 총회가 없습니다.\n관리자에게 문의하세요.");
            return;
        }
        if (!canRegisterForDisplayedMeeting) {
            alert("⚠️ 접수가 마감되어 입장 등록을 할 수 없습니다.");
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
            electionVotes: {}
        });
        setIsCheckInModalOpen(true);
    }, [displayMeetingId, canRegisterForDisplayedMeeting, hasElectionAgenda]);

    const handleOpenEditCheckInModal = useCallback(async (member, record) => {
        if (!canRegisterForDisplayedMeeting || !displayMeetingId || !record) return;

        setCheckInModalMode('edit');
        setIsCheckInModalLoading(true);
        setCheckInDetail(null);
        setCheckInForm({
            memberId: member.id,
            meetingType: record.type || 'none',
            electionMode: hasElectionAgenda && record.has_election ? (record.type === 'direct' ? 'onsite' : 'mail') : 'none',
            ballotIssued: !!record.ballot_issued,
            proxyName: record.proxy_name || member.proxy || '',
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
                proxyName: detail.proxyName || '',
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
    }, [displayMeetingId, canRegisterForDisplayedMeeting, hasElectionAgenda, actions, closeCheckInModal]);

    const cancelRecord = checkInDetail?.attendanceRecord;
    const changes = deskChanges(checkInDetail, checkInForm, electionAgendas);

    const electionAgendaIdSet = useMemo(
        () => new Set(electionAgendas.map((agenda) => agenda.id)),
        [electionAgendas]
    );
    const electionModeByMemberId = useMemo(() => {
        const nextMap = new Map();

        meetingAttendanceRecords.forEach((record) => {
            nextMap.set(record.member_id, electionMode(record));
        });

        if (paperDesk) return nextMap;
        mailElectionVotes.forEach((vote) => {
            if (!electionAgendaIdSet.has(vote?.agenda_id)) return;
            if (!activeMemberIdSet.has(vote?.member_id)) return;
            nextMap.set(vote.member_id, 'mail');
        });

        return nextMap;
    }, [activeMemberIdSet, electionAgendaIdSet, mailElectionVotes, meetingAttendanceRecords, paperDesk]);

    const selectedCheckInMember = members.find((member) => member.id === checkInForm.memberId) || null;
    const [paperMember,setPaperMember]=useState(null);
    const [selectedWindow,selectWindow]=useState(null);
    const issuing=paperDesk && phase?.open && (!isDisplayedMeetingOpen || selectedWindow===phase.revision);
    const dialogOpen = paperDesk ? !!paperMember : isCheckInModalOpen && !!selectedCheckInMember;
    const chairContestAgendas = useMemo(
        () => electionAgendas.filter((agenda) => !agenda.secret_ballot && isChairContestAgenda(agenda, electionAgendas)),
        [electionAgendas]
    );
    const mailWarning = checkInForm.electionMode === 'mail'
        ? mailProblem(electionGroups(electionAgendas, voteData.electionPositions?.[displayMeetingId]), checkInForm.electionVotes || {})
        : '';
    const hasWrittenAgenda = checkInForm.meetingType !== 'written' || writtenAgendas.length > 0;
    const latestRecord = attendanceRecordByMemberId.get(checkInForm.memberId);
    const staleForm = !isCheckInModalLoading && !!checkInForm.memberId && (
        !activeMemberIdSet.has(checkInForm.memberId)
        || (checkInModalMode === 'edit' ? !latestRecord || checkInDetail?.attendanceRecord.id !== latestRecord.id : !!latestRecord)
    );
    const alreadyRegistered = checkInModalMode === 'create' && !!latestRecord;
    const formWarning = dataConnectionError || (alreadyRegistered
        ? '이미 접수된 조합원입니다. 먼저 저장된 접수 내역을 유지합니다.'
        : staleForm ? '다른 단말에서 접수 또는 명부가 변경되었습니다. 창을 닫고 다시 확인하세요.' : null);
    const isSubmitDisabled = (
        !canRegisterForDisplayedMeeting || staleForm
        || (checkInModalMode === 'edit' && !changes.length)
        || !checkInForm.memberId
        || (checkInForm.electionMode === 'none' && checkInForm.meetingType === 'none')
        || !isElectionModeAllowedForMeetingType(checkInForm.meetingType, checkInForm.electionMode)
        || !hasWrittenAgenda
        || !!mailWarning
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

            if (result?.error?.code === 'VC001') {
                // The store has already refreshed the shared list after the conflicting save.
                setReceipt(checkInModalMode === 'create'
                    ? `${selectedCheckInMember.unit} · 이미 접수됨`
                    : '접수 내역이 바뀌었습니다. 다시 확인하세요.');
                closeCheckInModal();
                return;
            }
            if (!result?.ok) {
                throw (result?.error || new Error(checkInModalMode === 'edit' ? '접수 수정에 실패했습니다.' : '접수 처리에 실패했습니다.'));
            }

            setReceipt(`${selectedCheckInMember.unit} · ${checkInModalMode === 'edit' ? '접수 수정 완료' : '접수 완료'}`);
            setSearchTerm('');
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
            alert("⚠️ 접수가 마감되어 입장 등록을 할 수 없습니다.");
            return;
        }

        const electionAgendaIdSet = new Set(electionAgendas.filter(a => !a.secret_ballot).map((agenda) => agenda.id));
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
        if (!cancelRecord || !selectedCheckInMember || !canRegisterForDisplayedMeeting || staleForm || isCheckInSubmitting) return;
        setIsCheckInSubmitting(true);
        try {
            const result = await actions.cancelCheckInMember(selectedCheckInMember.id, cancelRecord.meeting_id, cancelRecord.id);
            if (!result.ok) return alert(result.error?.message || '접수 취소에 실패했습니다.');
            setReceipt(`${selectedCheckInMember.unit} · 접수 취소 완료`);
            setSearchTerm('');
            closeCheckInModal();
        } finally {
            setIsCheckInSubmitting(false);
        }
    };

    return (
        <div ref={deskRef} className="checkin-desk flex flex-col bg-slate-50 font-sans">
            {/* 1. Header & Active Meeting Banner (Compact) */}
            <header inert={dialogOpen} className="z-20 shrink-0">
                <div className="max-w-4xl mx-auto">
                    {/* Top Bar: Title + Status */}
                    <div className="desk-heading flex items-center gap-1 px-3 py-2.5 sm:gap-3">
                        {currentMeeting ? (
                            <div className="flex min-w-0 items-center gap-1 min-[360px]:gap-1.5" title={currentMeeting.title}>
                                <span className="relative flex shrink-0 h-2.5 w-2.5">
                                    {isDisplayedMeetingOpen && (
                                        <span className="absolute inset-0 rounded-full ring-4 ring-emerald-100"></span>
                                    )}
                                    <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isDisplayedMeetingOpen ? 'bg-emerald-500' : 'bg-slate-400'}`}></span>
                                </span>
                                <span className="truncate text-sm font-bold text-slate-950 min-[360px]:text-base min-[390px]:text-lg">{heading.title}</span>
                                {heading.date && <span className="shrink-0 text-xs font-medium text-slate-600">{heading.date}</span>}
                                <span className={`hidden sm:inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${isDisplayedMeetingOpen ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                                    {displayMeetingStatusLabel}
                                </span>
                                {state.role === 'admin' && <Link
                                    href="/studio"
                                    className="hidden md:inline-flex shrink-0 items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100 hover:text-blue-800"
                                >
                                    <Settings size={14} />
                                    총회 운영
                                </Link>}
                            </div>
                        ) : (
                            <span className="text-xs font-bold text-red-500 flex items-center gap-1"><AlertCircle size={12} /> 입장 중단됨</span>
                        )}

                        <div className="flex-grow"></div>
                        <FullscreenToggle className="desk-fullscreen shrink-0" />
                        {state.deskLabel ? <span title={state.deskLabel} className={'max-w-24 shrink-0 rounded-lg px-2 py-1 text-center font-bold ' + deskAssignment(state.assignment).tone}>
                            <span className="block truncate text-sm">{state.deskLabel}</span>
                            <span className="block text-[11px]">{deskAssignment(state.assignment).label}</span>
                        </span> : <AuthStatus />}
                    </div>

                    <DeskUpdate />
                    {paperDesk && <div className="mx-2.5 mb-2 flex rounded-xl bg-slate-200 p-1 text-sm font-bold text-slate-700">
                        <button aria-pressed={!issuing} disabled={!isDisplayedMeetingOpen} onClick={()=>selectWindow(null)}
                            className="min-h-11 flex-1 rounded-lg aria-pressed:bg-emerald-800 aria-pressed:text-white disabled:opacity-60">
                            참석 접수{!isDisplayedMeetingOpen && ' · 마감'}</button>
                        <button aria-pressed={!!issuing} disabled={!phase?.open} onClick={()=>selectWindow(phase.revision)}
                            className="min-h-11 flex-[1.3] rounded-lg aria-pressed:bg-blue-800 aria-pressed:text-white disabled:opacity-65">
                            선거용지 교부{!issuing && (phase?.failed?' · 연결 확인':phase?.open?' · 진행 중':phase?.revision && phase.revision!=='idle'?' · 마감':' · 대기')}</button>
                    </div>}
                    {!isDisplayedMeetingOpen && !issuing && currentMeeting && (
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
                    {displayMeetingId && !issuing && (
                        <div className="desk-stats px-2.5">
                            <div className="desk-summary rounded-[18px] px-3 py-3 text-white">
                                <div className="flex flex-wrap items-center gap-1.5 font-bold tabular-nums min-[375px]:gap-2 sm:gap-4">
                                    <span>{showingElection ? '선거' : '출석'}</span>
                                    <div className="desk-counter" role="status" aria-label={(showingElection ? '선거 참여 ' : '총회 성원 ') + displayedTotal + '명'}>
                                        <FlipNumber value={displayedTotal} colorTheme={showingElection ? 'orange' : 'forest'} />
                                    </div>
                                    <span>/ {stats.total}명</span>
                                    <span className={`border-l border-white/40 pl-2 text-[1.14em] ${showingElection ? 'text-amber-200' : 'text-emerald-200'}`}>{stats.rate}%</span>
                                    <button aria-expanded={isStatsOpen} onClick={() => setIsStatsOpen(!isStatsOpen)}
                                        className="ml-auto flex min-h-11 items-center gap-0.5 rounded-xl border border-white/70 bg-white/5 px-1 active:bg-white/20 min-[375px]:px-2">
                                        {isStatsOpen ? '접기' : '통계'}
                                        {isStatsOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                    </button>
                                </div>
                                <div role="progressbar" aria-label={showingElection ? '선거 참여율' : '총회 출석률'}
                                    aria-valuenow={stats.rate} className="mt-2 h-2 overflow-hidden rounded-full bg-white/25">
                                    <div className={`h-full rounded-full motion-safe:transition-[width] ${showingElection ? 'bg-amber-200' : 'bg-emerald-200'}`}
                                        style={{ width: stats.rate + '%' }} />
                                </div>
                            </div>
                            {paperDesk && <div className="flex flex-wrap justify-between gap-1 px-1 pt-2 text-xs font-bold tabular-nums text-slate-700">
                                {!showingElection && <span className={displayedTotal>=stats.q.target?'text-emerald-800':'text-amber-800'}>
                                    개회 {displayedTotal>=stats.q.target?'충족':(stats.q.target-displayedTotal)+'명 부족'}</span>}
                                {showingElection ? <>
                                    <span>현장 {displayedDirect}명 + 우편 {papers.mail}명 = 선거 참여 {stats.electionCount}명</span>
                                    <span>용지 교부 {papers.election}부</span>
                                </> :
                                    <span>직접 참석 {stats.directCount}명</span>}
                                {!!papers.electionUnknown && <span className="w-full text-right text-amber-800">
                                    선거용지 교부 확인 필요 {papers.electionUnknown}명</span>}
                            </div>}
                            {hasElectionAgenda && (
                                <div className="flex items-center gap-1 text-xs font-bold">
                                    <button aria-pressed={!showingElection} onClick={() => setCounterMode('general')}
                                        className="min-h-10 rounded-lg px-3 text-slate-600 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-800">총회 성원</button>
                                    <button aria-pressed={showingElection} onClick={() => setCounterMode('election')}
                                        className="min-h-10 rounded-lg px-3 text-slate-600 aria-pressed:bg-orange-50 aria-pressed:text-orange-800">{paperDesk ? '선거 참여' : '선거권자'}</button>
                                    {stats.participantCount !== stats.checkedIn && !showingElection && (
                                        <span className="text-amber-800">선거 포함 {stats.participantCount}명</span>
                                    )}
                                </div>
                            )}

                            {/* Collapsible Detail Stats */}
                            {isStatsOpen && (
                                <div className="mt-1 max-h-[32cqh] overflow-y-auto overscroll-contain space-y-3 border-t border-slate-100 pt-2 animate-in slide-in-from-top-2 duration-200">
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
                                                <span>{showingElection ? '선거 현장 참여' : '직접참석'} <span className="text-xs font-medium text-slate-500">({stats.q.directTarget}명 목표)</span></span>
                                                <span className={displayedDirect >= stats.q.directTarget ? "text-cyan-600" : ""}>{displayedDirect}/{stats.q.directTarget}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                                <div className={`h-full ${displayedDirect >= stats.q.directTarget ? 'bg-cyan-500' : 'bg-slate-300'}`} style={{ width: `${Math.min(100, (displayedDirect / (stats.q.directTarget || 1)) * 100)}%` }}></div>
                                            </div>
                                        </div>
                                        <div className="space-y-1.5">
                                            <div className="flex justify-between text-sm font-bold text-slate-700">
                                                <span>{showingElection ? '선거 성원' : '전체 성원'} <span className="text-xs font-medium text-slate-500">({stats.q.label})</span></span>
                                                <span className={stats.q.included >= stats.q.target ? "text-blue-600" : ""}>{stats.q.included}/{stats.q.target}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden relative">
                                                <div className="absolute top-0 bottom-0 w-[1px] bg-slate-300" style={{left:100*stats.q.target/(stats.total||1)+'%'}}></div>
                                                <div className="h-full bg-blue-500" style={{ width: `${Math.min(100, (stats.q.included / (stats.total || 1)) * 100)}%` }}></div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </header>

            {issuing ? <BallotDesk key={phase.revision} members={activeMembers} records={attendanceRecordByMemberId}
                phase={phase} refresh={refreshPhase} actions={actions} blocked={!!dataConnectionError}/> : <DeskRoster
                members={activeMembers} records={attendanceRecordByMemberId}
                electionModes={electionModeByMemberId} hasElection={hasElectionAgenda}
                enabled={!!displayMeetingId} canRegister={canRegisterForDisplayedMeeting}
                paperDesk={paperDesk} onCreate={paperDesk?setPaperMember:handleOpenCheckInModal}
                onEdit={paperDesk?(member,existing)=>setPaperMember({...member,existing}):handleOpenEditCheckInModal}
                search={searchTerm} receipt={receipt} dialogOpen={dialogOpen}
                onSearch={value => { setSearchTerm(value); setReceipt(''); }}
                onFocus={() => { setIsStatsOpen(false); if (!paperDesk) setReceipt(''); }}
            />}
            {paperDesk && paperMember && <PaperDesk member={paperMember} meetingId={displayMeetingId}
                deskLabel={state.deskLabel} meeting={currentMeeting} size={stats.total} stats={stats.opening} hasElection={hasElectionAgenda}
                records={attendanceRecordByMemberId} enabled={canRegisterForDisplayedMeeting} actions={actions}
                close={()=>setPaperMember(null)} done={message=>{
                    setPaperMember(null); setReceipt(message); setSearchTerm(''); setIsStatsOpen(false);
                }}/>}
            {dialogOpen && !paperDesk && (
                <div role="dialog" aria-modal="true" aria-labelledby="desk-title" inert={isCancelModalOpen || transitionModal.isOpen}
                    className="desk-overlay z-50 flex items-end justify-center bg-slate-950/50 md:items-center">
                    <div className="flex w-full max-w-lg flex-col overflow-hidden rounded-t-[26px] bg-white shadow-2xl md:rounded-[26px]">
                        <div className="desk-dialog-header shrink-0 space-y-2 border-b border-slate-200 px-4 pb-3 pt-2">
                            <div className="mx-auto h-1 w-10 rounded-full bg-slate-300 md:hidden" />
                            <div className="flex items-center justify-between">
                                <h3 id="desk-title" className="text-[22px] font-bold text-slate-950">
                                    {hasElectionAgenda ? '입장 및 선거' : '입장'} {checkInModalMode === 'edit' ? '수정' : '접수'}
                                </h3>
                                <button aria-label="창 닫기" disabled={isCheckInSubmitting || isCheckInModalLoading}
                                    onClick={closeCheckInModal} className="-mr-1 grid size-11 place-items-center rounded-full bg-slate-100 text-slate-800 active:bg-slate-200"><X size={21} /></button>
                            </div>
                            <div className="flex items-center gap-2 text-xl font-bold text-slate-900">
                                <span className="text-slate-500">{selectedCheckInMember.unit}</span>
                                <span>{selectedCheckInMember.name}</span>
                                {checkInDetail && <span className="ml-auto shrink-0 rounded-lg bg-violet-100 px-2 py-1 text-xs text-violet-800 min-[375px]:text-sm">
                                    현재 {MEETING_TYPE_LABELS[checkInDetail.meetingType]}
                                </span>}
                            </div>
                        </div>

                        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
                            {isCheckInModalLoading && (
                                <section className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-5 flex items-center gap-3 text-sm font-semibold text-slate-600">
                                    <Loader2 size={18} className="animate-spin" />
                                    기존 접수 정보를 불러오는 중입니다.
                                </section>
                            )}
                            <fieldset disabled={isCheckInModalLoading || isCheckInSubmitting} className="min-w-0 space-y-3 disabled:opacity-50">
                                <section className="space-y-2">
                                    <h4 className="font-bold text-slate-900">참석 유형</h4>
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
                                                            electionVotes: nextElectionMode === 'mail'
                                                                ? (Object.keys(prev.electionVotes || {}).length ? prev.electionVotes : {})
                                                                : prev.electionVotes
                                                        };
                                                    })}
                                                    aria-pressed={isActive}
                                                    className="desk-button desk-choice flex min-h-14 items-center gap-1.5 px-2 text-sm min-[360px]:gap-2 min-[360px]:px-3 min-[360px]:text-base"
                                                >
                                                    <Icon size={20} aria-hidden className="text-emerald-900" />
                                                    {option.label}
                                                    {isActive && <Check size={20} strokeWidth={3} className="ml-auto rounded-full bg-emerald-700 p-1 text-white" />}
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
                                    <section className="space-y-2">
                                        <h4 className="text-sm font-bold text-slate-800">선거 참여</h4>
                                        <div className="grid grid-cols-3 gap-1.5">
                                            {ELECTION_MODE_OPTIONS.map((option) => {
                                                const isActive = checkInForm.electionMode === option.value;
                                                return (
                                                    <button
                                                        key={option.value}
                                                        onClick={() => handleElectionModeSelect(option.value)}
                                                        aria-pressed={isActive}
                                                        className={`flex min-h-11 items-center justify-center gap-1 rounded-xl border text-[13px] font-bold ${
                                                            isActive ? option.tone + ' ring-1 ring-inset ring-current' : 'border-slate-300 bg-white text-slate-700'
                                                        }`}
                                                    >
                                                        {option.label}
                                                        {isActive && <Check size={15} />}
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
                                                    aria-label="현장 투표용지 수령" aria-pressed={checkInForm.ballotIssued}
                                                    onClick={() => setCheckInForm(prev => ({ ...prev, ballotIssued: !prev.ballotIssued }))}
                                                    className={`w-14 h-8 shrink-0 rounded-full transition-all relative ${checkInForm.ballotIssued ? 'bg-amber-500' : 'bg-slate-300'}`}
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
                                            autoFocus={checkInModalMode === 'create' || checkInDetail?.meetingType !== 'proxy'}
                                            className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 focus:border-blue-500 focus:ring-0 outline-none text-base font-bold text-slate-800 placeholder:text-slate-300 transition-colors"
                                            aria-label="대리인 성명" autoComplete="off" autoCorrect="off" enterKeyHint="done"
                                            onKeyDown={event => {
                                                if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
                                            }}
                                            placeholder="대리인 성명 입력 (선택)" maxLength={100}
                                            value={checkInForm.proxyName}
                                            onChange={(e) => setCheckInForm((prev) => ({ ...prev, proxyName: e.target.value }))}
                                        />
                                        {!checkInForm.proxyName.trim() ? <p className="text-sm text-red-700">성명을 비워 두면 선관위 명부에 미입력으로 표시됩니다.</p> :
                                            meetingAttendanceRecords.some(r=>r.member_id!==checkInForm.memberId &&
                                                proxyKey(proxyOf(r))===proxyKey(checkInForm.proxyName)) &&
                                            <p className="text-sm text-amber-800">다른 조합원에게도 같은 대리인 이름이 있습니다. 위임장을 확인하세요.</p>}
                                    </section>
                                )}

                                {checkInForm.meetingType === 'written' && (
                                    <p className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">
                                        서면 명단만 접수합니다. 안건별 응답은 선관위에서 입력합니다.
                                    </p>
                                )}

                                {hasElectionAgenda && checkInForm.electionMode === 'mail' && (isSecretElection(electionAgendas) ?
                                    <p className="rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">{secretMailNotice}</p> :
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
                                                    if (agenda.secret_ballot) return <p key={agenda.id}>{agenda.title} · 비밀투표는 참여만 접수합니다.</p>;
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

                                {checkInDetail && <ChangeSummary detail={checkInDetail} form={checkInForm} changes={changes} />}
                                <div role="status" className="flex flex-col gap-1 empty:hidden">
                                    {hasElectionAgenda && mailWarning && (
                                        <span className="text-xs font-semibold text-red-700">{mailWarning}</span>
                                    )}
                                    {!hasWrittenAgenda && (
                                        <span className="text-xs font-semibold text-red-700">서면결의 대상 안건이 없습니다.</span>
                                    )}
                                    {checkInForm.electionMode === 'none' && checkInForm.meetingType === 'none' && (
                                        <span className="text-xs font-semibold text-red-700">
                                            {hasElectionAgenda ? '참석 유형 또는 선거 참여를 선택하세요.' : checkInDetail ? '불참으로 변경하려면 아래 접수 취소를 이용하세요.' : '참석 유형을 선택하세요. 불참인 경우 창을 닫으세요.'}
                                        </span>
                                    )}
                                </div>
                                {checkInDetail && <button className="desk-button desk-secondary min-h-11 px-3 text-sm text-red-700"
                                    disabled={!canRegisterForDisplayedMeeting || staleForm} onClick={() => setIsCancelModalOpen(true)}>
                                    접수 취소
                                </button>}
                            </fieldset>
                        </div>

                        {formWarning && !isCheckInSubmitting && <p role="status" className="bg-amber-50 text-amber-900 text-sm px-4 py-2">{formWarning}</p>}
                        <div className="desk-dialog-actions flex shrink-0 gap-2 bg-white px-3 pb-4 pt-1">
                            <button disabled={isCheckInSubmitting || isCheckInModalLoading} onClick={closeCheckInModal}
                                className="desk-button desk-secondary min-h-14 flex-1">닫기</button>
                            <button onClick={handleConfirmCheckIn} disabled={isSubmitDisabled}
                                className="desk-button desk-primary flex min-h-14 flex-[2] items-center justify-center gap-2 text-lg">
                                {!isSubmitDisabled && <Check size={21} strokeWidth={3} aria-hidden />}
                                {isCheckInSubmitting ? '저장 중…' : alreadyRegistered ? '이미 접수됨' : checkInModalMode === 'edit' ? '수정 완료' : '접수 완료'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {transitionModal.isOpen && (
                <div role="dialog" aria-modal="true" className="desk-overlay z-[60] bg-black/60 flex items-center justify-center px-4 animate-in fade-in duration-200">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-y-auto animate-in zoom-in-95 duration-200">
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

            {isCancelModalOpen && selectedCheckInMember && (
                <div role="dialog" aria-label="접수 취소 확인" aria-modal="true" className="desk-overlay z-[60] bg-black/60 flex items-center justify-center px-4 animate-in fade-in duration-200">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xs overflow-y-auto animate-in zoom-in-95 duration-200">
                        <div className="p-5">
                            <h3 className="text-lg font-bold text-slate-800 mb-1">접수 취소</h3>
                            <p className="text-sm text-slate-600 break-keep">
                                {selectedCheckInMember.unit} {selectedCheckInMember.name} 조합원의 접수를 취소하시겠습니까?
                            </p>
                        </div>
                        {formWarning && !isCheckInSubmitting && (
                            <p role="status" className="bg-amber-50 text-amber-900 text-sm px-4 py-2">{formWarning}</p>
                        )}
                        <div className="flex border-t border-slate-100">
                            <button
                                disabled={isCheckInSubmitting}
                                onClick={() => setIsCancelModalOpen(false)}
                                className="flex-1 py-4 text-base font-bold text-slate-500 hover:bg-slate-50 active:bg-slate-100 transition-colors"
                            >
                                닫기
                            </button>
                            <div className="w-[1px] bg-slate-100"></div>
                            <button
                                disabled={!canRegisterForDisplayedMeeting || staleForm || isCheckInSubmitting}
                                onClick={handleConfirmCancelCheckIn}
                                className="flex-1 py-4 text-base font-bold text-red-600 hover:bg-red-50 active:bg-red-100 disabled:opacity-40 transition-colors"
                            >
                                접수 취소 확인
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
