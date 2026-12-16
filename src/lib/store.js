'use client';

import React, { useState, useEffect, useRef, createContext, useContext } from 'react';
import { programSettings } from './broadcast';
import { configuredRule, evaluateQuorum } from './quorum';
import { supabase } from './supabase';
import { buildDefaultDeclaration, calculateAgendaPass } from './voteCalculations';
import {
    getVoteDataSyncVersion,
    INITIAL_DATA,
    WINDOW_SYNC_STORAGE_KEY,
    normalizeProjectorModeValue,
    stampVoteDataWithSyncVersion
} from './storeState';
import {
    fetchSystemSettingsWithRetry,
    queryWithRetry,
    updateSystemSettingsWithRetry
} from './storeSupabase';
import { deriveBallots } from './storeWrittenVoteReconciliation';
import {
    useAttendancePollingFallback,
} from './storeLifecycleEffects';
import { useInitialStoreData } from './storeInitialLoad';
import { useStoreRealtimeSubscriptions } from './storeRealtimeEffects';
import { createAttendanceActions } from './storeAttendanceActions';
import {
    broadcastAgendaRowsMessage,
    broadcastSystemSettingsMessage,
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
    areAttendanceListsEqual,
    normalizeAttendanceRecord,
    normalizeMemberPayload,
    upsertMemberInList
} from './storeNormalizers';
import {
    requestAgendaDeletion,
    deleteMemberById,
    fetchProjectorState,
    fetchWrittenVotes,
    trackRevision,
    fetchAgendaOrderRowsFrom,
    fetchAgendas,
    fetchAttendance,
    fetchMailElectionVotes,
    fetchMaxAgendaId,
    fetchMaxAgendaOrder,
    fetchMaxMemberId,
    insertAgenda,
    insertMember,
    updateAgendaFields,
    updateAgendaOrderIndex,
    updateMemberFields,
    updateSystemSettings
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

// Create Context
const StoreContext = createContext(null);

export function DeskSessionProvider({ value, children }) {
    return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

// Provider Component
export function StoreProvider({ children, role }) {
    const [state, setState] = useState(INITIAL_DATA);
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

        setState((prev) => ({
            ...prev,
            currentMeetingId: preserveCurrentMeetingId
                ? prev.currentMeetingId
                : (defaultMeetingId ?? prev.currentMeetingId),
            voteData: { ...INITIAL_DATA.voteData, ...(settings.vote_data || {}) },
            currentAgendaId: settings.current_agenda_id || 1,
            activeMeetingId: settings.active_meeting_id || null,
            projectorMode: normalizedProjectorMode,
            projectorData,
            masterPresentationSource: settings.master_presentation_source
        }));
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

    const broadcastSystemSettingsSync = React.useCallback((overrides = {}) => {
        broadcastSystemSettingsMessage({
            overrides,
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

    const inFlight = useRef(null);
    const refreshBallots = React.useCallback(async () => {
        // Coalesce event bursts but always fetch once more after an overlapping commit.
        if (inFlight.current) {
            inFlight.current.again = true;
            return inFlight.current.promise;
        }
        const job = { again: false };
        inFlight.current = job;
        job.promise = (async () => {
            let result;
            do {
                job.again = false;
                const [agendas, rows, mailElectionVotes, writtenVotes] = await Promise.all([
                    queryWithRetry(fetchAgendas, '안건 조회 실패'),
                    queryWithRetry(fetchAttendance, '출석 조회 실패'),
                    queryWithRetry(fetchMailElectionVotes, '우편투표 조회 실패'),
                    queryWithRetry(fetchWrittenVotes, '서면투표 조회 실패')
                ]);
                if (!agendas || !rows || !mailElectionVotes || !writtenVotes) {
                    result = null;
                    setState(prev => ({ ...prev, dataConnectionError: '출석·투표 원본을 확인할 수 없어 확정을 중지했습니다.' }));
                    continue;
                }
                const next = { attendance: rows.map(normalizeAttendanceRecord), mailElectionVotes, writtenVotes };
                result = { ...next, agendas };
                if (!isReorderingAgendasRef.current) applyAgendaRowsToState(agendas);
                setState(prev => {
                    if (!prev.dataConnectionError && areAttendanceListsEqual(prev.attendance, next.attendance)
                        && areAgendaListsEqual(prev.mailElectionVotes, next.mailElectionVotes)
                        && areAgendaListsEqual(prev.writtenVotes, next.writtenVotes)) return prev;
                    return { ...prev, ...next, dataConnectionError: null, lastDataSyncAt: new Date().toISOString() };
                });
            } while (job.again);
            return result;
        })().finally(() => { inFlight.current = null; });
        return job.promise;
    }, [applyAgendaRowsToState]);

    useInitialStoreData({ setState, setIsInitialized, refreshBallots, refreshSystemSettingsFromDb });

    useStoreRealtimeSubscriptions({
        windowSyncIdRef,
        systemSettingsChannelRef,
        attendanceSyncChannelRef,
        isReorderingAgendasRef,
        stateRef,
        setState,
        applySystemSettingsToState,
        refreshAgendasFromDb,
        refreshBallots,
        refreshSystemSettingsFromDb
    });
    const syncNotice = useAttendancePollingFallback({
        isInitialized, refreshBallots, refreshSystemSettingsFromDb, setState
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
            getState: () => stateRef.current,
            getPending: () => pendingAttendanceOpsRef.current,
            getChannel: () => attendanceSyncChannelRef.current,
            refreshBallots
        });
        return handlers[method](...args);
    }, [refreshBallots]);

    // Actions
    const actions = React.useMemo(() => ({
        // Local Admin View Switcher
        setMeetingId: (id) => {
            setState(prev => ({ ...prev, currentMeetingId: id }));
        },

        // Global Admission Control (Admin Only)
        setMeetingAdmissionStatus: async (meetingId, status) => {
            // status: 'idle' | 'open' | 'closed'
            if (!meetingId) return;

            const currentVoteData = stateRef.current.voteData || {};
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
                const { data: allAgendas } = await fetchAgendaOrderRowsFrom(newOrderIndex);

                if (allAgendas && allAgendas.length > 0) {
                    for (const item of allAgendas) {
                        const { error: moveError } = await updateAgendaOrderIndex(item.id, item.order_index + 1);
                        if (moveError) console.error("Failed to shift agenda:", item.id, moveError);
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
            const { data: maxIdResult } = await fetchMaxAgendaId();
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
                    agendas: prev.agendas.map(a => a.id === tempId ? insertedData : a)
                }));
            } else if (error) {
                console.error("Failed to add agenda:", JSON.stringify(error, null, 2));
                // Rollback optimistic update
                setState(prev => ({
                    ...prev,
                    agendas: prev.agendas.filter(a => a.id !== tempId)
                }));
            }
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
            if (currentAgenda.vote_snapshot && fields.vote_snapshot === null) {
                window.dispatchEvent(new Event('votecast-program-saved'));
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

        updateVoteData: async (field, value) => {
            const currentVoteData = stateRef.current.voteData;
            const newVoteData = createStampedVoteData({ ...currentVoteData, [field]: value });

            const { error, data } = await updateSystemSettings({ vote_data: newVoteData });
            if (error || !data) throw error || new Error('저장된 설정을 확인할 수 없습니다.');
            setState(prev => ({ ...prev, voteData: newVoteData }));
            broadcastSystemSettingsSync({ vote_data: newVoteData });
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
            window.dispatchEvent(new Event('votecast-program-saved'));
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
            return editState || { isEditing: false, isAutoCalc: true };
        },

        resetHelper: async () => { }
    }), [runAttendance, broadcastSystemSettingsSync, createStampedVoteData, refreshAgendasFromDb, setAgendaById]); // Actions are stable because they use stateRef to access current state values

    const { agendas, members, attendance, writtenVotes, mailElectionVotes, voteData } = state;
    const resolved = React.useMemo(() => deriveBallots({
        agendas, members, attendance, writtenVotes, mailElectionVotes, voteData
    }), [agendas, members, attendance, writtenVotes, mailElectionVotes, voteData]);

    if (!isInitialized) return <div className="p-8 text-center">{state.dataConnectionError || '총회 자료를 확인하고 있습니다…'}</div>;
    return (
        <StoreContext.Provider value={{ state: { ...state, ...resolved, role, dataConnectionError: syncNotice || state.dataConnectionError }, actions }}>
            {state.saveWarning && <button className="fixed top-0 inset-x-0 z-[200] bg-rose-700 text-white p-3" onClick={() => setState(prev => ({ ...prev, saveWarning: null }))}>{state.saveWarning} ×</button>}
            {children}
        </StoreContext.Provider>
    );
}

// Hook to consume the store
export function useStore() {
    const context = useContext(StoreContext);
    if (!context) {
        throw new Error('useStore must be used within a StoreProvider');
    }
    return context;
}

// The projector never subscribes to individual ballots or the member directory.
export function useProjectorFeed({ standalone = false } = {}) {
    const [state, setState] = useState(null);
    const [offline, setOffline] = useState(false);
    useEffect(() => {
        let disposed = false;
        let timer;
        let previous;
        let busy = false;
        let pending = false;
        const refresh = async () => {
            if (disposed) return;
            clearTimeout(timer);
            if (busy) {
                pending = true;
                return;
            }
            busy = true;
            const result = await queryWithRetry(fetchProjectorState, '송출 정보 조회 실패', { retries: 0 });
            busy = false;
            if (disposed) return;
            setOffline(!result);
            if (result) {
                const serialized = JSON.stringify(result);
                if (previous !== serialized) {
                    previous = serialized;
                    setState({ ...result, projectorMode: normalizeProjectorModeValue(result.projectorMode) });
                }
            }
            timer = setTimeout(refresh, pending ? 0 : 1000);
            pending = false;
        };
        // The admin preview already has an attendance subscription via StoreProvider.
        // Never use a broadcast payload for counts; only the filtered server feed is authoritative.
        let wakeTimer;
        const onAttendance = () => {
            if (disposed || wakeTimer) return;
            wakeTimer = setTimeout(() => { wakeTimer = null; refresh(); }, 100);
        };
        const channel = standalone ? supabase.channel('attendance_sync')
            .on('broadcast', { event: 'changed' }, onAttendance)
            .subscribe(status => { if (status === 'SUBSCRIBED') onAttendance(); }) : null;
        const wake = e => { if (e.key === WINDOW_SYNC_STORAGE_KEY && e.newValue) refresh(); };
        window.addEventListener('votecast-attendance-changed', onAttendance);
        window.addEventListener('storage',wake);
        window.addEventListener('votecast-program-saved',refresh);
        refresh();
        return () => {
            disposed = true;
            clearTimeout(timer);
            clearTimeout(wakeTimer);
            if (channel) supabase.removeChannel(channel);
            window.removeEventListener('votecast-attendance-changed', onAttendance);
            window.removeEventListener('storage',wake);
            window.removeEventListener('votecast-program-saved',refresh);
        };
    }, [standalone]);
    return { state, offline };
}

export function ProjectorStoreProvider({ children }) {
    const { state, offline } = useProjectorFeed({ standalone: true });
    if (!state) return <div className="p-6">{offline ? '송출 권한과 네트워크를 확인하세요.' : '송출 준비 중…'}</div>;
    return <StoreContext.Provider value={{ state }}>
        {offline && <div className="fixed top-0 z-[200] bg-amber-200 p-2">연결 끊김 · 마지막 수신 화면</div>}
        {children}
    </StoreContext.Provider>;
}
