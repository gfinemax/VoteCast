'use client';

import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { queryWithRetry } from './storeSupabase';
import { fetchMembers } from './votecastRepository';

export const useStoreRealtimeSubscriptions = ({
    windowSyncIdRef,
    systemSettingsChannelRef,
    attendanceSyncChannelRef,
    isReorderingAgendasRef,
    stateRef,
    setState,
    applySystemSettingsToState,
    refreshAgendasFromDb,
    refreshSystemSettingsFromDb,
    refreshBallots
}) => {
    useEffect(() => {
        let timer;
        let agendaTimer;
        let memberTimer;
        const schedule = () => {
            // Keep the first deadline even while multiple phones are registering people.
            if (timer) return;
            window.dispatchEvent(new Event('votecast-attendance-changed'));
            timer = setTimeout(() => { timer = null; refreshBallots(); }, 120);
        };
        const channel = supabase.channel('room_common')
            .on('broadcast', { event: 'system_settings_sync' }, () => {
                refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true });
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'system_settings' }, (payload) => {
                if (payload.new && payload.new.id === 1) {
                    applySystemSettingsToState(payload.new, {
                        preserveCurrentMeetingId: true,
                        projectorData: payload.new.projector_data ?? null
                    });
                }
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'agendas' }, () => {
                clearTimeout(agendaTimer);
                agendaTimer = setTimeout(() => {
                    if (!isReorderingAgendasRef.current && !timer) refreshAgendasFromDb();
                }, 100);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, () => {
                clearTimeout(memberTimer);
                memberTimer = setTimeout(async () => {
                    const data = await queryWithRetry(fetchMembers, 'Failed to refresh members after realtime change');
                    if (data) setState((prev) => ({ ...prev, members: data }));
                }, 120);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, schedule)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'written_votes' }, schedule)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'mail_election_votes' }, schedule)
            .subscribe(async (status) => {
                console.log('[Realtime] Subscription Status:', status);

                if (status === 'SUBSCRIBED') {
                    schedule();
                    await refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true });
                }
            });
        systemSettingsChannelRef.current = channel;

        const presenceChannel = supabase.channel('room_presence', {
            config: {
                presence: {
                    key: 'admin'
                }
            }
        });

        presenceChannel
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

        const attendanceSyncChannel = supabase.channel('attendance_sync')
            .on('broadcast', { event: 'changed' }, schedule)
            .subscribe();
        attendanceSyncChannelRef.current = attendanceSyncChannel;

        return () => {
            clearTimeout(timer);
            clearTimeout(agendaTimer);
            clearTimeout(memberTimer);
            supabase.removeChannel(channel);
            if (systemSettingsChannelRef.current === channel) {
                systemSettingsChannelRef.current = null;
            }
            supabase.removeChannel(presenceChannel);
            supabase.removeChannel(attendanceSyncChannel);
            attendanceSyncChannelRef.current = null;
        };
    }, [
        applySystemSettingsToState,
        attendanceSyncChannelRef,
        isReorderingAgendasRef,
        refreshAgendasFromDb,
        refreshBallots,
        refreshSystemSettingsFromDb,
        setState,
        stateRef,
        systemSettingsChannelRef,
        windowSyncIdRef
    ]);
};
