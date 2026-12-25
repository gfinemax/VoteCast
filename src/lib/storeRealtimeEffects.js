'use client';

import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { queryWithRetry } from './storeSupabase';
import { fetchMembers } from './votecastRepository';
import { listenForAttendance } from './attendanceSignals';

export const useStoreRealtimeSubscriptions = ({
    enabled = true, deskOnly = false,
    windowSyncIdRef,
    systemSettingsChannelRef,
    attendanceSyncChannelRef,
    isReorderingAgendasRef,
    stateRef,
    setState,
    applySystemSettingsToState,
    refreshMaterials,
    refreshSystemSettingsFromDb,
    refreshBallots
}) => {
    useEffect(() => {
        if (!enabled) return;
        let timer;
        let memberTimer;
        const changes = new Set();
        function flush() {
            timer = null;
            if (!changes.size) return;
            const batch = [...changes];
            changes.clear();
            window.dispatchEvent(new Event('votecast-attendance-changed'));
            void refreshBallots(batch);
        }
        const schedule = (change = 'all') => {
            changes.add(change);
            if (timer) return;
            // Fetch the first admission now, then coalesce any burst from phones.
            if (change==='attendance' || change==='election') flush();
            timer = setTimeout(flush,120);
        };
        const channel = supabase.channel('room_common')
            .on('broadcast', { event: 'system_settings_sync' }, ({payload}) => {
                if (payload?.materials === true && refreshMaterials) {
                    void refreshMaterials();
                    return;
                }
                refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true });
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'system_settings' }, (payload) => {
                if (payload.new && payload.new.id === 1) {
                    window.dispatchEvent(new Event('votecast-program-saved'));
                    applySystemSettingsToState(payload.new, {
                        preserveCurrentMeetingId: true,
                        projectorData: payload.new.projector_data ?? null
                    });
                }
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'agendas' }, () => {
                if (!isReorderingAgendasRef.current) schedule('agenda');
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => {
                clearTimeout(memberTimer);
                memberTimer = setTimeout(async () => {
                    const data = await queryWithRetry(fetchMembers, 'Failed to refresh members after realtime change');
                    if (data) setState((prev) => ({ ...prev, members: data }));
                }, 120);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, () => schedule('attendance'))
            .on('postgres_changes', { event: '*', schema: 'public', table: 'written_votes' }, () => schedule('written'))
            .on('postgres_changes', { event: '*', schema: 'public', table: 'mail_election_votes' }, () => schedule('election'))
            .subscribe(async (status) => {
                console.log('[Realtime] Subscription Status:', status);

                if (status === 'SUBSCRIBED') {
                    schedule();
                    await refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true });
                }
            });
        systemSettingsChannelRef.current = channel;

        const presenceChannel = !deskOnly && supabase.channel('room_presence', {
            config: {
                presence: {
                    key: 'admin'
                }
            }
        });

        if (presenceChannel) presenceChannel
            .on('presence', { event: 'sync' }, () => {
                const newState = presenceChannel.presenceState();
                const projectorUsers = Object.values(newState)
                    .flat()
                    .filter((user) => user?.type === 'projector');
                const projectorConnectedCount = projectorUsers.length;
                const isConnected = projectorConnectedCount > 0;

                setState((prev) => {
                    if (
                        prev.projectorConnected === isConnected
                        && prev.projectorConnectedCount === projectorConnectedCount
                    ) {
                        return prev;
                    }

                    return {
                        ...prev,
                        projectorConnected: isConnected,
                        projectorConnectedCount
                    };
                });
            })
            .subscribe();

        let connected = false;
        const reportConnection = () => window.dispatchEvent(new CustomEvent('votecast-feed-connected', { detail: connected }));
        window.addEventListener('votecast-feed-status', reportConnection);
        const signals = listenForAttendance(payload=>{
            if (payload?.change==='count') {
                // Only invalidate the board. Never broadcast submitted numbers.
                window.dispatchEvent(new CustomEvent('votecast-attendance-changed',{detail:{meetingId:payload.meetingId}}));
            } else schedule(payload?.change);
        });
        const attendanceSyncChannel = supabase.channel('attendance_sync')
            .on('broadcast', { event: 'changed' }, ({payload}) => signals.receive(payload))
            .on('broadcast', { event: 'program' }, () => window.dispatchEvent(new Event('votecast-program-saved')))
            .subscribe(status => {
                connected = status === 'SUBSCRIBED';
                reportConnection();
            });
        attendanceSyncChannelRef.current = attendanceSyncChannel;

        return () => {
            window.removeEventListener('votecast-feed-status', reportConnection);
            signals.close();
            clearTimeout(timer);
            clearTimeout(memberTimer);
            supabase.removeChannel(channel);
            if (systemSettingsChannelRef.current === channel) {
                systemSettingsChannelRef.current = null;
            }
            if (presenceChannel) supabase.removeChannel(presenceChannel);
            supabase.removeChannel(attendanceSyncChannel);
            attendanceSyncChannelRef.current = null;
        };
    }, [
        deskOnly, enabled,
        applySystemSettingsToState,
        attendanceSyncChannelRef,
        isReorderingAgendasRef,
        refreshBallots,
        refreshMaterials,
        refreshSystemSettingsFromDb,
        setState,
        stateRef,
        systemSettingsChannelRef,
        windowSyncIdRef
    ]);
};
