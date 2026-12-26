'use client';

import React, { useState, useEffect, useRef } from 'react';
import { usesPaperDesk } from './paperIssue';
import AdmissionCloseReview from '@/components/admin/AdmissionCloseReview';
import { programSettings } from './broadcast';
import { createMaterialRefresh } from './materialSync';
import { announceAttendance } from './attendanceSignals';
import { configuredRule, evaluateQuorum } from './quorum';
import { notifyProgramSaved, useProjectorFeed } from './useProjectorFeed';
import { buildDefaultDeclaration, calculateAgendaPass } from './voteCalculations';
import {
    getVoteDataSyncVersion,
    INITIAL_DATA,
    normalizeProjectorModeValue,
    stampVoteDataWithSyncVersion
} from './storeState';
import {
    fetchSystemSettingsWithRetry,
    queryWithRetry,
    updateSystemSettingsWithRetry
} from './storeSupabase';
import { electionGroups, mixedBallotGroup } from './electionManagement';
import { deriveBallots } from './storeWrittenVoteReconciliation';
import {
    useAttendancePollingFallback,
} from './storeLifecycleEffects';
import { useInitialStoreData } from './storeInitialLoad';
import { useBallotRefresh } from './useBallotRefresh';
import { useStoreRealtimeSubscriptions } from './storeRealtimeEffects';
import { createAttendanceActions } from './storeAttendanceActions';
import {
    broadcastAgendaRowsMessage,
    broadcastSystemSettingsMessage,
    notifySettingsChange,
    useAgendaRowsWindowSync,
    useSystemSettingsWindowSync
} from './storeWindowSync';
import {
    getInactiveMemberIds,
    getMeetingAdmissionStatus,
    getExcludedMemberIds
} from './storeHelpers';
import {
    getAgendaTypeLocks,
    getAgendaIdsForMeeting,
    getKeyboardNavigableAgendaIds
} from './storeAgendaUtils';
import {
    areAgendaListsEqual,
    areAgendaRecordsEqual,
    normalizeMemberPayload,
    upsertMemberInList
} from './storeNormalizers';
import {
    requestAgendaDeletion,
    deleteMemberById,
    trackRevision,
    fetchAgendaOrderRowsFrom,
    fetchAgendas,
    fetchMaxAgendaId,
    fetchMaxAgendaOrder,
    fetchMaxMemberId,
    insertAgenda,
    insertMember,
    updateAgendaFields,
    updateAgendaOrderIndex,
    updateMemberFields,
    updateSystemSettings, committeeDocument
} from './votecastRepository';
import {
    getAgendaAttendanceDisplayStats,
    getAgendaVoteBuckets,
    getAllowedElectionModesForMeetingType,
    getAttendanceQuorumTarget,
    getDefaultElectionModeForMeetingType,
    getMajorityThreshold,
    getMailElectionVoteStats,
    getMeetingAttendanceStats,
    normalizeAgendaRecord,
    normalizeAgendaType,
    normalizeAgendaTypeForDb,
    sanitizeElectionModeForMeetingType,
    withLegacyVoteTotals
} from './storeSelectors';

export {
    buildDefaultDeclaration,
    calculateAgendaPass
} from './voteCalculations';
export {
    getAgendaAttendanceDisplayStats,
    getAgendaVoteBuckets,
    getAllowedElectionModesForMeetingType,
    getAttendanceQuorumTarget,
    getDefaultElectionModeForMeetingType,
    getElectionAgendaValidationStats,
    getMajorityThreshold,
    getMailElectionVoteStats,
    getMeetingAttendanceStats,
    getUniqueAttendanceRecords,
    isElectionModeAllowedForMeetingType,
    normalizeAgendaType,
    sanitizeElectionModeForMeetingType,
    withLegacyVoteTotals
} from './storeSelectors';
export { getKeyboardNavigableAgendaIds } from './storeAgendaUtils';

// Re-export getInactiveMemberIds for consumer pages
export { getInactiveMemberIds, getExcludedMemberIds } from './storeHelpers';

import { StoreContext } from './storeContext';
export { useStore } from './storeContext';
export { useProjectorFeed };

// Provider Component
export function StoreProvider({ children, role, deskOnly = false }) {
    const [state, setState] = useState(INITIAL_DATA);
    const [closeReview,setCloseReview]=useState(null);
    const reviewing=useRef(false);
    const [isInitialized, setIsInitialized] = useState(false);
    const isReorderingAgendasRef = useRef(false);
    const stateRef = useRef(state);
    const pendingAttendanceOpsRef = useRef(new Set());
    const [windowId] = useState(() => crypto.randomUUID?.() || String(Math.random()));
    const windowSyncIdRef = useRef(windowId);
    const broadcastChannelRef = useRef(null);
    const systemSettingsChannelRef = useRef(null);
    const agendaBroadcastChannelRef = useRef(null);
    const attendanceSyncChannelRef = useRef(null);
    const lastAppliedSystemSyncVersionRef = useRef(getVoteDataSyncVersion(state.voteData));
    const nextSystemSyncVersionRef = useRef(getVoteDataSyncVersion(state.voteData));
    const lastAgendaSyncMessageAtRef = useRef(0);

    useEffect(() => {
        stateRef.current = state;
    }, [state]);

    const createNextSystemSyncVersion = React.useCallback(() => {
        const nextVersion = Math.max(
            Date.now(),
            lastAppliedSystemSyncVersionRef.current + 1,
            nextSystemSyncVersionRef.current + 1
        );

        nextSystemSyncVersionRef.current = nextVersion;
        return nextVersion;
    }, []);

    const createStampedVoteData = React.useCallback((voteData = {}, syncVersion = createNextSystemSyncVersion()) => {
        lastAppliedSystemSyncVersionRef.current = Math.max(lastAppliedSystemSyncVersionRef.current, syncVersion);
        nextSystemSyncVersionRef.current = Math.max(nextSystemSyncVersionRef.current, syncVersion);
        return trackRevision(stampVoteDataWithSyncVersion(voteData, syncVersion), getVoteDataSyncVersion(voteData));
    }, [createNextSystemSyncVersion]);

    const shouldApplySystemSettings = React.useCallback((settings, options = {}) => {
        const incomingVersion = getVoteDataSyncVersion(settings?.vote_data);
        const currentVersion = lastAppliedSystemSyncVersionRef.current;
        const { allowLegacyVersion = false } = options;

        if (incomingVersion === 0 && currentVersion > 0 && !allowLegacyVersion) {
            return false;
        }

        if (incomingVersion < currentVersion) {
            return false;
        }

        if (incomingVersion > 0) {
            lastAppliedSystemSyncVersionRef.current = incomingVersion;
            nextSystemSyncVersionRef.current = Math.max(nextSystemSyncVersionRef.current, incomingVersion);
        }

        return true;
    }, []);

    const applySystemSettingsToState = React.useCallback((settings, options = {}) => {
        if (!settings) return;
        if (!shouldApplySystemSettings(settings, options)) return;

        const {
            defaultMeetingId = null,
            preserveCurrentMeetingId = false,
            projectorData = Object.prototype.hasOwnProperty.call(settings, 'projector_data')
                ? settings.projector_data
                : null
        } = options;

        const normalizedProjectorMode = normalizeProjectorModeValue(settings.projector_mode);

        setState(prev => {
            const voteData = { ...INITIAL_DATA.voteData, ...(settings.vote_data || {}) };
            const updates = {
                currentMeetingId: preserveCurrentMeetingId ? prev.currentMeetingId : (defaultMeetingId ?? prev.currentMeetingId),
                voteData: JSON.stringify(prev.voteData) === JSON.stringify(voteData) ? prev.voteData : voteData,
                currentAgendaId: settings.current_agenda_id || 1,
                activeMeetingId: settings.active_meeting_id || null,
                projectorMode: normalizedProjectorMode,
                projectorData: JSON.stringify(prev.projectorData) === JSON.stringify(projectorData) ? prev.projectorData : projectorData,
                masterPresentationSource: settings.master_presentation_source
            };
            return Object.keys(updates).every(key => prev[key] === updates[key]) ? prev : { ...prev, ...updates };
        });
    }, [shouldApplySystemSettings]);

    const refreshSystemSettingsFromDb = React.useCallback(async (options = {}) => {
        const settings = await fetchSystemSettingsWithRetry('Failed to refresh system settings', { retries: options.retries });
        if (!settings) {
            return null;
        }

        if (options.recover) lastAppliedSystemSyncVersionRef.current = 0;
        applySystemSettingsToState(settings, options);
        return settings;
    }, [applySystemSettingsToState]);

    useEffect(() => {
        const recover = () => {
            refreshSystemSettingsFromDb({ recover: true, preserveCurrentMeetingId: true });
            setState(prev => ({ ...prev, saveWarning: '설정 저장 실패. 최신 자료를 다시 확인해 주세요.' }));
        };
        window.addEventListener('votecast-settings-conflict', recover);
        return () => window.removeEventListener('votecast-settings-conflict', recover);
    }, [refreshSystemSettingsFromDb]);

    const broadcastSystemSettingsSync = React.useCallback((overrides = {}, materials = false) => {
        broadcastSystemSettingsMessage({
            overrides,
            materials,
            windowSyncIdRef,
            stateRef,
            broadcastChannelRef,
            systemSettingsChannelRef
        });
    }, []);

    const broadcastAgendaRowsSync = React.useCallback((rows = []) => {
        broadcastAgendaRowsMessage({
            rows,
            windowSyncIdRef,
            agendaBroadcastChannelRef
        });
    }, []);

    useSystemSettingsWindowSync({
        windowSyncIdRef,
        lastAppliedSystemSyncVersionRef,
        broadcastChannelRef,
        applySystemSettingsToState
    });

    const applyAgendaRowsToState = React.useCallback((rows) => {
        if (!rows) return;

        setState((prev) => {
            const editingAgendaIds = Object.keys(prev.declarationEditState || {})
                .filter((id) => prev.declarationEditState[id]?.isEditing);

            const current = new Map(prev.agendas.map(item => [item.id, item]));
            const mergedAgendas = rows.map((agenda) => {
                const existing = current.get(agenda.id);
                if (agenda.vote_revision != null && existing?.vote_revision >= agenda.vote_revision) return existing;
                const normalizedAgenda = normalizeAgendaRecord(agenda, {
                    mailElectionVotes: stateRef.current.mailElectionVotes
                });
                if (editingAgendaIds.includes(String(agenda.id))) {
                    const existingAgenda = prev.agendas.find((item) => item.id === agenda.id);
                    if (existingAgenda) {
                        return { ...normalizedAgenda, declaration: existingAgenda.declaration };
                    }
                }

                return normalizedAgenda;
            });

            if (areAgendaListsEqual(prev.agendas, mergedAgendas)) {
                return prev;
            }

            return { ...prev, agendas: mergedAgendas };
        });
    }, []);

    useAgendaRowsWindowSync({
        windowSyncIdRef,
        lastAgendaSyncMessageAtRef,
        agendaBroadcastChannelRef,
        applyAgendaRowsToState
    });

    const refreshAgendasFromDb = React.useCallback(async () => {
        const data = await queryWithRetry(
            fetchAgendas,
            'Failed to refresh agendas'
        );

        if (!data) return null;
        applyAgendaRowsToState(data || []);
        return data;
    }, [applyAgendaRowsToState]);

    // The signed desk needs settings to scope its reads. Admin views reconcile all meetings.
    const scope = deskOnly ? state.activeMeetingId : null;
    const refreshBallots = useBallotRefresh(setState, applyAgendaRowsToState, isReorderingAgendasRef, scope);
    useInitialStoreData({ setState, setIsInitialized, refreshBallots: deskOnly ? null : refreshBallots, applySystemSettingsToState });
    const [loadedDesk, setLoadedDesk] = useState(null);
    useEffect(() => {
        if (!deskOnly || !isInitialized) return;
        let stopped = false, retry;
        async function loadDesk() {
            const result = await refreshBallots();
            if (stopped) return;
            if (result) setLoadedDesk({ reader: refreshBallots });
            else retry = setTimeout(loadDesk, 6000);
        }
        loadDesk();
        return () => { stopped = true; clearTimeout(retry); };
    }, [deskOnly, isInitialized, refreshBallots]);
    const ready = isInitialized && (!deskOnly || loadedDesk?.reader === refreshBallots);
    const trackMaterials = role === 'admin' && !deskOnly;
    const refreshMaterials = React.useMemo(() => {
        if (!trackMaterials) return null;
        const refresh = createMaterialRefresh();
        return () => refresh(
            () => refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true, retries: 0 }),
            () => refreshBallots(['agenda']),
            patch => setState(prev => ({ ...prev, materialSync: { ...prev.materialSync, ...patch } }))
        );
    }, [trackMaterials, refreshSystemSettingsFromDb, refreshBallots]);

    useStoreRealtimeSubscriptions({
        enabled: !deskOnly || isInitialized,
        deskOnly,
        windowSyncIdRef,
        systemSettingsChannelRef,
        attendanceSyncChannelRef,
        isReorderingAgendasRef,
        stateRef,
        setState,
        applySystemSettingsToState,
        refreshMaterials,
        refreshBallots,
        refreshSystemSettingsFromDb
    });
    const syncNotice = useAttendancePollingFallback({
        isInitialized: ready, refreshBallots, refreshSystemSettingsFromDb, setState, trackMaterials
    });

    const setAgendaById = React.useCallback(async (id) => {
        console.log('[setAgenda] Called with ID:', id);

        const ballotState = deriveBallots(stateRef.current);
        const targetAgenda = ballotState.agendas.find(a => a.id === id);
        if (!targetAgenda) {
            console.log('[setAgenda] ERROR: targetAgenda not found!');
            return;
        }

        let newType = targetAgenda.type || 'majority';
        if (newType === 'general') newType = 'majority';
        if (newType === 'special') newType = 'twoThirds';

        const vData = stateRef.current.voteData || {};
        const currentMembers = stateRef.current.members || [];
        let targetMeetingId = null;
        if (targetAgenda.type === 'folder') {
            targetMeetingId = targetAgenda.id;
        } else {
            const targetIndex = stateRef.current.agendas.findIndex((agenda) => agenda.id === targetAgenda.id);
            for (let i = targetIndex - 1; i >= 0; i -= 1) {
                if (stateRef.current.agendas[i].type === 'folder') {
                    targetMeetingId = stateRef.current.agendas[i].id;
                    break;
                }
            }
        }
        const inactiveMemberIdSet = new Set(getExcludedMemberIds(vData, targetMeetingId, stateRef.current.agendas));
        const activeMemberIdSet = new Set(
            currentMembers
                .filter((member) => member.is_active !== false && !inactiveMemberIdSet.has(member.id))
                .map((member) => member.id)
        );
        const meetingStats = getMeetingAttendanceStats(stateRef.current.attendance, targetMeetingId, activeMemberIdSet);
        const attendanceStats = getAgendaAttendanceDisplayStats({
            agenda: targetAgenda,
            meetingStats,
            meetingId: targetMeetingId,
            attendance: stateRef.current.attendance,
            mailElectionVotes: ballotState.mailElectionVotes,
            activeMemberIdSet
        });
        const total = attendanceStats.total;
        const voteBuckets = getAgendaVoteBuckets(targetAgenda, {
            mailElectionVotes: ballotState.mailElectionVotes,
            activeMemberIdSet
        });
        const votesYes = voteBuckets.final.yes;
        const votesNo = voteBuckets.final.no;
        const votesAbstain = voteBuckets.final.abstain;
        const isElectionStore = voteBuckets.fixedLabel === '우편투표';
        const activeMemberCount = activeMemberIdSet.size;
        const meeting = ballotState.agendas.find(a => a.id === targetMeetingId);
        const isQuorumSatisfied = evaluateQuorum(newType, attendanceStats, activeMemberCount,
            configuredRule(meeting, targetAgenda)).ready;

        const ids = new Set(getAgendaIdsForMeeting(ballotState.agendas, targetMeetingId));
        const defaultDecl = targetAgenda.vote_snapshot?.declaration ?? buildDefaultDeclaration({
            electionAgendas: ballotState.agendas.filter(a => ids.has(a.id) && a.type === 'election'),
            agenda: targetAgenda,
            effectiveTotalAttendance: total,
            isElection: isElectionStore,
            isSpecialVote: newType === 'twoThirds',
            isQuorumSatisfied,
            votesYes,
            votesNo,
            votesAbstain
        });

        const nextVoteDataPatch = {
            ...vData,
            voteType: newType,
            customDeclaration: defaultDecl,
            presentationPage: targetAgenda.start_page || 1
        };

        const newVoteData = createStampedVoteData(nextVoteDataPatch);

        const updates = { current_agenda_id: id, vote_data: newVoteData };
        const { error } = await updateSystemSettings(updates);
        if (error) return false;
        stateRef.current = { ...stateRef.current, currentAgendaId: id, voteData: newVoteData };
        setState(prev => ({ ...prev, currentAgendaId: id, voteData: newVoteData }));
        broadcastSystemSettingsSync(updates);
        return true;
    }, [broadcastSystemSettingsSync, createStampedVoteData]);

    const runAttendance = React.useCallback((method, args) => {
        const handlers = createAttendanceActions({
            role,
            getState: () => stateRef.current,
            getPending: () => pendingAttendanceOpsRef.current,
            getChannel: () => attendanceSyncChannelRef.current,
            refreshBallots
        });
        return handlers[method](...args);
    }, [refreshBallots, role]);

    // Actions
    const actions = React.useMemo(() => ({
        refreshAgendas: refreshAgendasFromDb,
        refreshMaterials,
        notifyCountChange: mid => announceAttendance(attendanceSyncChannelRef.current,mid,'count'),
        refreshAttendance: () => refreshBallots(['attendance']),
        // Local Admin View Switcher
        setMeetingId: (id) => {
            setState(prev => ({ ...prev, currentMeetingId: id }));
        },

        // Global Admission Control (Admin Only)
        setMeetingAdmissionStatus: async (meetingId, status) => {
            // Include the implicit close when opening a different meeting.
            if (!meetingId || reviewing.current) return null;
            const before=stateRef.current;
            const closing=status==='open' ? before.activeMeetingId : meetingId;
            if (closing && (status!=='open' || closing!==meetingId)
                && before.voteData.meetingAdmissionStatus?.[closing]==='open') {
                reviewing.current=true;
                try {
                    if (!await refreshBallots()) return false;
                    const approved=await new Promise(resolve=>setCloseReview({mid:closing,resolve}));
                    if (!approved || stateRef.current.activeMeetingId!==before.activeMeetingId ||
                        stateRef.current.voteData.meetingAdmissionStatus?.[closing]!=='open') return null;
                } finally { setCloseReview(null); reviewing.current=false; }
            }

            const currentVoteData = stateRef.current.voteData || {};
            if (status === 'open') {
                const agendas = stateRef.current.agendas;
                const ids = new Set(getAgendaIdsForMeeting(agendas, meetingId));
                const candidates = agendas.filter(a => ids.has(a.id) && a.type === 'election');
                const mixed = mixedBallotGroup(electionGroups(candidates, currentVoteData.electionPositions?.[meetingId]));
                if (mixed) {
                    window.alert(mixed.position + ' 후보의 비밀투표 설정을 동일하게 맞춘 뒤 접수를 시작하세요.');
                    return false;
                }
            }
            const meetingAdmissionStatus = currentVoteData.meetingAdmissionStatus || {};
            const newVoteData = createStampedVoteData({
                ...currentVoteData,
                meetingStartedAt: {
                    ...currentVoteData.meetingStartedAt,
                    [meetingId]: status === 'open' ? Date.now() : null
                },
                meetingAdmissionStatus: {
                    ...meetingAdmissionStatus,
                    [meetingId]: status
                }
            });

            const active = stateRef.current.activeMeetingId;
            // Persist the independent state even when closing a meeting opened by the old app.
            const counting = { ...currentVoteData.writtenCountingStatus };
            if (status === 'idle') delete counting[meetingId];
            else counting[meetingId] ??= 'open';
            const nextActive = status === 'open' ? meetingId : (active === meetingId ? null : active);
            if (status === 'open' && active && active !== meetingId && meetingAdmissionStatus[active] === 'open') {
                newVoteData.meetingAdmissionStatus[active] = 'closed';
                counting[active] ??= 'open';
            }
            newVoteData.writtenCountingStatus = counting;
            const updates = { active_meeting_id: nextActive, vote_data: newVoteData };
            const { error } = await updateSystemSettings(updates);
            if (error) return false;
            stateRef.current = { ...stateRef.current, activeMeetingId: nextActive, voteData: newVoteData };
            setState(prev => ({ ...prev, activeMeetingId: nextActive, voteData: newVoteData }));
            broadcastSystemSettingsSync(updates);
            announceAttendance(attendanceSyncChannelRef.current,meetingId,'attendance');
            if (status==='open' && active && active!==meetingId && meetingAdmissionStatus[active]==='open') {
                announceAttendance(attendanceSyncChannelRef.current,active,'attendance');
            }
            return true;
        },

        setRosterConfirmedStatus: async (meetingId, isConfirmed) => {
            if (!meetingId) return;

            const currentVoteData = stateRef.current.voteData || {};
            const rosterConfirmedStatus = currentVoteData.rosterConfirmedStatus || {};
            const newVoteData = createStampedVoteData({
                ...currentVoteData,
                rosterConfirmedStatus: {
                    ...rosterConfirmedStatus,
                    [meetingId]: isConfirmed
                }
            });

            setState(prev => ({ ...prev, voteData: newVoteData }));
            const { error } = await updateSystemSettings({ vote_data: newVoteData });
            if (error) console.error('Failed to set roster confirmed status:', error);
            else broadcastSystemSettingsSync({ vote_data: newVoteData });
        },

        checkInMember: (...args) => runAttendance('checkInMember', args),
        saveWrittenAdmission: (...args) => runAttendance('saveWrittenAdmission', args),
        saveWrittenCount: (...args) => runAttendance('saveWrittenCount', args),
        replaceCheckInMember: (...args) => runAttendance('replaceCheckInMember', args),
        cancelCheckInMember: (...args) => runAttendance('cancelCheckInMember', args),
        saveBallot: (...args) => runAttendance('saveBallot', args),
        getDeskReceipt: (...args) => runAttendance('getDeskReceipt', args),
        getCheckInDetails: (...args) => runAttendance('getCheckInDetails', args),
        addAgenda: async (newAgenda, insertAfterOrderIndex = null) => {
            // Optimistic ID (temp) - ensuring it doesn't collide with real IDs (usually small integers)
            const tempId = Date.now();

            let autoType = normalizeAgendaTypeForDb(newAgenda.type || 'majority');
            if (newAgenda.title && (newAgenda.title.includes('선출') || newAgenda.title.includes('선거'))) {
                autoType = 'election';
            }

            let newOrderIndex;

            if (insertAfterOrderIndex !== null) {
                // Insertion Mode
                newOrderIndex = insertAfterOrderIndex + 1;

                // 1. Optimistic Update: Shift local state
                setState(prev => {
                    const sorted = [...prev.agendas].sort((a, b) => a.order_index - b.order_index);
                    const updated = sorted.map(a => a.order_index >= newOrderIndex ? { ...a, order_index: a.order_index + 1 } : a);
                    updated.push({ ...newAgenda, type: autoType, id: tempId, order_index: newOrderIndex });
                    return { ...prev, agendas: updated.sort((a, b) => a.order_index - b.order_index) };
                });

                // 2. Client Side Shift in DB
                // Fetch all items that need shifting, ORDER BY DESC to avoid unique constraint collisions (shift last items first)
                const { data: allAgendas, error: orderError } = await fetchAgendaOrderRowsFrom(newOrderIndex);
                if (orderError) {
                    await refreshAgendasFromDb();
                    return { ok: false, error: orderError };
                }

                if (allAgendas && allAgendas.length > 0) {
                    for (const item of allAgendas) {
                        const { error: moveError } = await updateAgendaOrderIndex(item.id, item.order_index + 1);
                        if (moveError) {
                            await refreshAgendasFromDb();
                            return { ok: false, error: moveError };
                        }
                    }
                }
            } else {
                // Append Mode
                const { data: maxOrder } = await fetchMaxAgendaOrder();
                newOrderIndex = (maxOrder?.[0]?.order_index || 0) + 1;

                // Optimistic Append
                setState(prev => ({
                    ...prev,
                    agendas: [...prev.agendas, { ...newAgenda, type: autoType, id: tempId, order_index: newOrderIndex }]
                }));
            }

            // Generate Manual ID (DB missing sequence)
            const { data: maxIdResult, error: idError } = await fetchMaxAgendaId();
            if (idError) {
                await refreshAgendasFromDb();
                return { ok: false, error: idError };
            }
            const nextId = (maxIdResult?.[0]?.id || 0) + 1;

            // Insert into DB (Let DB handle ID)
            const { data: insertedData, error } = await insertAgenda({
                ...newAgenda,
                id: nextId,
                type: autoType,
                order_index: newOrderIndex
            });

            if (insertedData) {
                // Replace temp ID with real ID in local state to prevent "flash" or ref issues
                setState(prev => ({
                    ...prev,
                    agendas: [...prev.agendas.filter(a => a.id !== tempId && a.id !== insertedData.id), insertedData]
                        .sort((a, b) => a.order_index - b.order_index)
                }));
                return { ok: true, data: insertedData };
            }
            await refreshAgendasFromDb();
            return { ok: false, error };
        },

        updateAgenda: async (updatedAgenda, expectedRevision) => {
            const currentAgenda = stateRef.current.agendas.find(a => a.id === updatedAgenda.id) || {};
            if (expectedRevision != null && expectedRevision !== currentAgenda.vote_revision) {
                return { ok: false, error: new Error('총회가 변경되었습니다. 설정을 다시 열어 주세요.') };
            }
            const normalizedUpdatedAgenda = Object.prototype.hasOwnProperty.call(updatedAgenda, 'type')
                ? { ...updatedAgenda, type: normalizeAgendaTypeForDb(updatedAgenda.type) }
                : updatedAgenda;
            const mergedAgenda = { ...currentAgenda, ...normalizedUpdatedAgenda };
            const normalizedAgenda = withLegacyVoteTotals(mergedAgenda, {
                mailElectionVotes: stateRef.current.mailElectionVotes
            });
            if (areAgendaRecordsEqual(currentAgenda, normalizedAgenda)) {
                return { ok: true, skipped: true };
            }

            const { id, ...fields } = normalizedUpdatedAgenda;
            const { data, error } = await updateAgendaFields(id, fields, currentAgenda);
            if (error || !data) {
                await refreshAgendasFromDb();
                return { ok: false, error: error?.code === 'PGRST116'
                    ? new Error('다른 단말에서 안건을 수정했습니다. 최신 값을 확인하세요.') : error };
            }
            setState(prev => ({
                ...prev,
                agendas: prev.agendas.map(a => a.id === id ? data : a)
            }));
            if (Object.hasOwn(fields, 'vote_snapshot')) {
                notifyProgramSaved(attendanceSyncChannelRef.current);
            }
            if (Object.hasOwn(fields, 'report_items') || Object.hasOwn(fields, 'presentation_source')) {
                notifySettingsChange(systemSettingsChannelRef.current, true);
            }
            return { ok: true, data };
        },

        deleteAgenda: async (target, pin) => {
            const result = await requestAgendaDeletion('delete', { target, pin });
            if (result === 'deleted') {
                setState(prev => ({ ...prev, agendas: prev.agendas.filter(a => a.id !== target.id) }));
            } else if (result === 'stale') {
                await refreshAgendasFromDb();
            }
            return result;
        },

        setAgenda: setAgendaById,

        moveAgendaSelection: async (delta) => {
            const navigableAgendaIds = getKeyboardNavigableAgendaIds(stateRef.current.agendas);
            if (!navigableAgendaIds.length || !delta) return;

            const currentIndex = navigableAgendaIds.indexOf(stateRef.current.currentAgendaId);
            const normalizedDelta = delta > 0 ? 1 : -1;
            const nextIndex = currentIndex === -1
                ? (normalizedDelta > 0 ? 0 : navigableAgendaIds.length - 1)
                : Math.min(
                    navigableAgendaIds.length - 1,
                    Math.max(0, currentIndex + normalizedDelta)
                );

            if (currentIndex === nextIndex) return;

            await setAgendaById(navigableAgendaIds[nextIndex]);
        },

        reorderAgendas: async (nextAgendaIds) => {
            if (!Array.isArray(nextAgendaIds) || !nextAgendaIds.length) {
                throw new Error('정렬할 안건 순서가 비어 있습니다.');
            }

            const currentAgendas = [...stateRef.current.agendas].sort((a, b) => a.order_index - b.order_index);
            if (currentAgendas.length !== nextAgendaIds.length) {
                throw new Error('안건 순서 정보가 현재 목록과 일치하지 않습니다.');
            }

            const agendaMap = new Map(currentAgendas.map((agenda) => [agenda.id, agenda]));
            const nextAgendas = nextAgendaIds.map((id, index) => {
                const agenda = agendaMap.get(id);
                if (!agenda) {
                    throw new Error(`존재하지 않는 안건 ID입니다: ${id}`);
                }

                return {
                    ...agenda,
                    order_index: index + 1
                };
            });

            const unchanged = nextAgendas.every((agenda) => {
                const currentAgenda = agendaMap.get(agenda.id);
                return currentAgenda?.order_index === agenda.order_index;
            });

            if (unchanged) return;

            setState(prev => ({
                ...prev,
                agendas: nextAgendas
            }));

            isReorderingAgendasRef.current = true;

            try {
                const tempOffset = nextAgendas.length + 1000;
                const changedAgendas = nextAgendas.filter((agenda) => {
                    const currentAgenda = agendaMap.get(agenda.id);
                    return currentAgenda?.order_index !== agenda.order_index;
                });

                for (const agenda of changedAgendas) {
                    const { error } = await updateAgendaOrderIndex(agenda.id, agenda.order_index + tempOffset);

                    if (error) throw error;
                }

                for (const agenda of changedAgendas) {
                    const { error } = await updateAgendaOrderIndex(agenda.id, agenda.order_index);

                    if (error) throw error;
                }
            } catch (error) {
                await refreshAgendasFromDb();
                throw error;
            } finally {
                isReorderingAgendasRef.current = false;
                await refreshAgendasFromDb();
            }
        },

        addMember: async (member) => {
            const payload = normalizeMemberPayload(member);

            if (!payload.unit || !payload.name) {
                throw new Error('동/호수와 성명은 필수입니다.');
            }

            const { data: maxIdResult, error: maxIdError } = await fetchMaxMemberId();

            if (maxIdError) throw maxIdError;

            const nextId = (maxIdResult?.[0]?.id || 0) + 1;
            const nextMember = { id: nextId, ...payload };

            const hasActiveField = Object.prototype.hasOwnProperty.call(stateRef.current.members?.[0] || {}, 'is_active');
            if (hasActiveField) {
                nextMember.is_active = member?.is_active !== false;
            }

            const { data, error } = await insertMember(nextMember);

            if (error) throw error;
            if (data) {
                setState((prev) => ({
                    ...prev,
                    members: upsertMemberInList(prev.members, data)
                }));

                // Record which meeting this member was added during (for join tracking)
                const contextMeetingId = member?.contextMeetingId || null;
                if (contextMeetingId) {
                    const currentVoteData = stateRef.current.voteData || {};
                    const memberJoinedMeetingId = currentVoteData.memberJoinedMeetingId || {};
                    const newVoteData = createStampedVoteData({
                        ...currentVoteData,
                        memberJoinedMeetingId: {
                            ...memberJoinedMeetingId,
                            [data.id]: contextMeetingId
                        }
                    });
                    setState(prev => ({ ...prev, voteData: newVoteData }));
                    const { error: vdError } = await updateSystemSettings({ vote_data: newVoteData });
                    if (!vdError) broadcastSystemSettingsSync({ vote_data: newVoteData });
                }
            }
            return data;
        },

        setMemberActive: async (memberId, isActive, meetingId = null) => {
            if (!memberId) {
                throw new Error('대상 조합원이 올바르지 않습니다.');
            }

            const currentVoteData = stateRef.current.voteData || {};

            if (meetingId) {
                // Meeting-specific inactive member management
                const currentByMeeting = currentVoteData.inactiveMemberIdsByMeeting || {};
                const meetingInactiveIds = new Set(getInactiveMemberIds(currentVoteData, meetingId));

                if (isActive) {
                    meetingInactiveIds.delete(memberId);
                } else {
                    meetingInactiveIds.add(memberId);
                }

                const newVoteData = createStampedVoteData({
                    ...currentVoteData,
                    inactiveMemberIdsByMeeting: {
                        ...currentByMeeting,
                        [meetingId]: Array.from(meetingInactiveIds).sort((a, b) => a - b)
                    }
                });

                setState(prev => ({ ...prev, voteData: newVoteData }));
                const { error } = await updateSystemSettings({ vote_data: newVoteData });
                if (error) throw error;
                broadcastSystemSettingsSync({ vote_data: newVoteData });
            } else {
                // Legacy global inactive member management
                const inactiveMemberIds = new Set(getInactiveMemberIds(currentVoteData));

                if (isActive) {
                    inactiveMemberIds.delete(memberId);
                } else {
                    inactiveMemberIds.add(memberId);
                }

                const newVoteData = createStampedVoteData({
                    ...currentVoteData,
                    inactiveMemberIds: Array.from(inactiveMemberIds).sort((a, b) => a - b)
                });

                setState(prev => ({ ...prev, voteData: newVoteData }));
                const { error } = await updateSystemSettings({ vote_data: newVoteData });
                if (error) throw error;
                broadcastSystemSettingsSync({ vote_data: newVoteData });
            }
        },

        setAgendaTypeLock: async (agendaId, isLocked) => {
            if (!agendaId) {
                throw new Error('잠금 대상 안건이 올바르지 않습니다.');
            }

            const currentVoteData = stateRef.current.voteData || {};
            const currentLocks = getAgendaTypeLocks(currentVoteData);
            const nextLocks = { ...currentLocks };

            if (isLocked) {
                nextLocks[agendaId] = true;
            } else {
                delete nextLocks[agendaId];
            }

            const newVoteData = createStampedVoteData({
                ...currentVoteData,
                agendaTypeLocks: nextLocks
            });

            const { error, data } = await updateSystemSettings({ vote_data: newVoteData });
            if (error || !data) throw error || new Error('저장된 설정을 확인할 수 없습니다.');
            setState(prev => ({ ...prev, voteData: newVoteData }));
            broadcastSystemSettingsSync({ vote_data: newVoteData });
        },

        setAgendaOrderLock: async (isLocked) => {
            const currentVoteData = stateRef.current.voteData || {};
            const newVoteData = createStampedVoteData({
                ...currentVoteData,
                agendaOrderLocked: !!isLocked
            });

            setState(prev => ({ ...prev, voteData: newVoteData }));

            const { error } = await updateSystemSettings({ vote_data: newVoteData });

            if (error) throw error;
            broadcastSystemSettingsSync({ vote_data: newVoteData });
        },

        updateMember: async (member) => {
            if (!member?.id) {
                throw new Error('수정할 조합원 정보가 올바르지 않습니다.');
            }

            const updates = normalizeMemberPayload(member);

            if (!updates.unit || !updates.name) {
                throw new Error('동/호수와 성명은 비워둘 수 없습니다.');
            }

            if (Object.prototype.hasOwnProperty.call(member, 'is_active')) {
                updates.is_active = member.is_active;
            }

            const { data, error } = await updateMemberFields(member.id, updates);

            if (error) throw error;
            if (data) {
                setState((prev) => ({
                    ...prev,
                    members: upsertMemberInList(prev.members, data)
                }));
            }
        },

        deleteMember: async (id) => {
            if (!id) {
                throw new Error('삭제할 조합원이 선택되지 않았습니다.');
            }

            const currentVoteData = stateRef.current.voteData || {};
            const nextVoteData = createStampedVoteData({
                ...currentVoteData,
                inactiveMemberIds: getInactiveMemberIds(currentVoteData).filter((memberId) => memberId !== id)
            });

            const { error } = await deleteMemberById(id);

            if (error) throw error;

            const { error: settingsError } = await updateSystemSettings({ vote_data: nextVoteData });

            if (settingsError) throw settingsError;
            broadcastSystemSettingsSync({ vote_data: nextVoteData });

            setState((prev) => ({
                ...prev,
                members: prev.members.filter((member) => member.id !== id),
                voteData: nextVoteData
            }));
        },

        committeeDocument: async (meetingId, action, data) => {
            const result = await committeeDocument(meetingId, action, data);
            if (action !== 'history') await refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true });
            return result;
        },

        updateVoteData: async (field, value) => {
            const currentVoteData = stateRef.current.voteData;
            const newVoteData = createStampedVoteData({ ...currentVoteData, [field]: value });

            const { error, data } = await updateSystemSettings({ vote_data: newVoteData });
            if (error || !data) throw error || new Error('저장된 설정을 확인할 수 없습니다.');
            setState(prev => ({ ...prev, voteData: newVoteData }));
            broadcastSystemSettingsSync({ vote_data: newVoteData }, field === 'broadcastCues' || field === 'openingFolderNames');
        },

        publishProgram: async program => {
            const stamped = createStampedVoteData(stateRef.current.voteData);
            const updates = { ...programSettings({ ...program, sentAt: Date.now() }), vote_data: stamped };
            const { error, data } = await updateSystemSettings(updates);
            if (error || !data) throw new Error(error?.code === 'P0001' ? error.message : '송출 저장 실패 · 최신 화면과 연결 상태를 확인하세요.');
            const patch = { voteData: stamped, projectorMode: updates.projector_mode, projectorData: updates.projector_data };
            stateRef.current = { ...stateRef.current, ...patch };
            setState(prev => ({ ...prev, ...patch }));
            broadcastSystemSettingsSync(updates);
            notifyProgramSaved(attendanceSyncChannelRef.current);
        },

        updatePresentationPage: async (delta) => {
            const currentVoteData = stateRef.current.voteData;
            const currentProjectorMode = stateRef.current.projectorMode;
            const currentProjectorData = stateRef.current.projectorData;
            const currentPage = parseInt(currentVoteData.presentationPage) || 1;
            const newPage = Math.max(1, currentPage + delta);

            if (currentPage === newPage) return;

            const newVoteData = createStampedVoteData({ ...currentVoteData, presentationPage: newPage });
            stateRef.current = {
                ...stateRef.current,
                projectorMode: currentProjectorMode,
                projectorData: currentProjectorData,
                voteData: newVoteData
            };
            setState(prev => ({
                ...prev,
                projectorMode: currentProjectorMode,
                projectorData: currentProjectorData,
                voteData: newVoteData
            }));
            broadcastSystemSettingsSync({
                projector_mode: currentProjectorMode,
                projector_data: currentProjectorData,
                vote_data: newVoteData
            });

            await updateSystemSettingsWithRetry(
                {
                    projector_mode: currentProjectorMode,
                    projector_data: currentProjectorData,
                    vote_data: newVoteData
                },
                'Update Presentation Page Error'
            );
        },

        setPresentationPage: async (page) => {
            const normalizedPage = Math.max(1, parseInt(page, 10) || 1);
            const currentVoteData = stateRef.current.voteData;
            const currentProjectorMode = stateRef.current.projectorMode;
            const currentProjectorData = stateRef.current.projectorData;

            if ((parseInt(currentVoteData.presentationPage, 10) || 1) === normalizedPage) return;

            const newVoteData = createStampedVoteData({ ...currentVoteData, presentationPage: normalizedPage });
            stateRef.current = {
                ...stateRef.current,
                projectorMode: currentProjectorMode,
                projectorData: currentProjectorData,
                voteData: newVoteData
            };
            setState(prev => ({
                ...prev,
                projectorMode: currentProjectorMode,
                projectorData: currentProjectorData,
                voteData: newVoteData
            }));
            broadcastSystemSettingsSync({
                projector_mode: currentProjectorMode,
                projector_data: currentProjectorData,
                vote_data: newVoteData
            });

            await updateSystemSettingsWithRetry(
                {
                    projector_mode: currentProjectorMode,
                    projector_data: currentProjectorData,
                    vote_data: newVoteData
                },
                'Set Presentation Page Error'
            );
        },

        setProjectorMode: async (mode, data = null) => {
            const currentVoteData = stateRef.current.voteData || {};
            const nextVoteData = createStampedVoteData((mode === 'RESULT' && data?.declaration !== undefined)
                ? {
                    ...currentVoteData,
                    customDeclaration: data.declaration || '',
                    resultDeclaration: data.declaration || '',
                    resultAgendaId: data.agendaId || null,
                    resultVotesYes: data.votesYes ?? 0,
                    resultVotesNo: data.votesNo ?? 0,
                    resultVotesAbstain: data.votesAbstain ?? 0,
                    resultTotalAttendance: data.totalAttendance ?? 0,
                    resultIsPassed: !!data.isPassed
                }
                : currentVoteData);

            stateRef.current = {
                ...stateRef.current,
                projectorMode: mode,
                projectorData: data,
                voteData: nextVoteData
            };

            setState(prev => ({
                ...prev,
                projectorMode: mode,
                projectorData: data,
                voteData: nextVoteData
            }));

            broadcastSystemSettingsSync({
                projector_mode: mode,
                projector_data: data,
                vote_data: nextVoteData
            });

            await updateSystemSettingsWithRetry(
                {
                    projector_mode: mode,
                    projector_data: data,
                    vote_data: nextVoteData
                },
                'Set Projector Mode Error'
            );
        },

        updateProjectorData: async (data) => {
            const currentVoteData = stateRef.current.voteData || {};
            const nextVoteData = createStampedVoteData({
                ...currentVoteData,
                customDeclaration: data?.declaration || '',
                resultDeclaration: data?.declaration || '',
                resultAgendaId: data?.agendaId || currentVoteData.resultAgendaId || null,
                resultVotesYes: data?.votesYes ?? currentVoteData.resultVotesYes ?? 0,
                resultVotesNo: data?.votesNo ?? currentVoteData.resultVotesNo ?? 0,
                resultVotesAbstain: data?.votesAbstain ?? currentVoteData.resultVotesAbstain ?? 0,
                resultTotalAttendance: data?.totalAttendance ?? currentVoteData.resultTotalAttendance ?? 0,
                resultIsPassed: data?.isPassed ?? currentVoteData.resultIsPassed ?? false
            });

            stateRef.current = {
                ...stateRef.current,
                projectorData: data,
                voteData: nextVoteData
            };

            setState(prev => ({
                ...prev,
                projectorData: data,
                voteData: nextVoteData
            }));

            broadcastSystemSettingsSync({
                projector_data: data,
                vote_data: nextVoteData
            });

            await updateSystemSettingsWithRetry(
                {
                    projector_data: data,
                    vote_data: nextVoteData
                },
                'Update Projector Data Error'
            );
        },

        // Declaration Editing State Management (per-agenda, local only)
        setDeclarationEditMode: (agendaId, isEditing, isAutoCalc) => {
            setState(prev => ({
                ...prev,
                declarationEditState: {
                    ...prev.declarationEditState,
                    [agendaId]: { isEditing, isAutoCalc }
                }
            }));
        },

        getDeclarationEditState: (agendaId) => {
            const editState = stateRef.current.declarationEditState[agendaId];
            return editState || { isEditing: false, isAutoCalc: false };
        },

        resetHelper: async () => { }
    }), [runAttendance, refreshBallots, refreshMaterials, refreshSystemSettingsFromDb, broadcastSystemSettingsSync, createStampedVoteData, refreshAgendasFromDb, setAgendaById]); // Actions are stable because they use stateRef to access current state values

    const { agendas, members, attendance, writtenVotes, mailElectionVotes, voteData } = state;
    const { inactiveMemberIds, inactiveMemberIdsByMeeting, memberJoinedMeetingId, electionPositions } = voteData;
    const resolved = React.useMemo(() => deskOnly && usesPaperDesk(scope) ? null : deriveBallots({
        agendas, members, attendance, writtenVotes, mailElectionVotes,
        voteData: { inactiveMemberIds, inactiveMemberIdsByMeeting, memberJoinedMeetingId, electionPositions }
    }), [deskOnly, scope, agendas, members, attendance, writtenVotes, mailElectionVotes,
        inactiveMemberIds, inactiveMemberIdsByMeeting, memberJoinedMeetingId, electionPositions]);

    if (!ready) return <div className="p-8 text-center">{state.dataConnectionError || '총회 자료를 확인하고 있습니다…'}</div>;
    return (
        <StoreContext.Provider value={{ state: { ...state, ...resolved, role, dataConnectionError: syncNotice || state.dataConnectionError }, actions }}>
            {closeReview && <AdmissionCloseReview {...closeReview} state={state} disconnected={syncNotice || state.dataConnectionError}/>}
            {state.saveWarning && <button className="fixed top-0 inset-x-0 z-[200] bg-rose-700 text-white p-3" onClick={() => setState(prev => ({ ...prev, saveWarning: null }))}>{state.saveWarning} ×</button>}
            {children}
        </StoreContext.Provider>
    );
}
