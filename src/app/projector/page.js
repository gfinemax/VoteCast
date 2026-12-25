'use client';

import { useEffect } from 'react';
import { useStore } from '@/lib/storeContext';
import { supabase } from '@/lib/supabase';
import ProgramScreen from '@/components/ProgramScreen';
import { publishedProgram } from '@/lib/broadcast';

export default function ProjectorPage() {
    const { state } = useStore();

    // Broadcast Presence
    useEffect(() => {
        const searchParams = new URLSearchParams(window.location.search);
        const windowId = searchParams.get('windowId') || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const presenceKey = `projector-${windowId}`;
        const channel = supabase.channel('room_presence', {
            config: {
                presence: {
                    key: presenceKey,
                },
            },
        });

        channel.subscribe(async (status) => {
            if (status === 'SUBSCRIBED') {
                await channel.track({
                    type: 'projector',
                    windowId,
                    online_at: new Date().toISOString()
                });
            }
        });

        return () => {
            supabase.removeChannel(channel);
        };
    }, []);

    // Listen for Remote Close Command
    useEffect(() => {
        const channel = supabase.channel('projector_control');
        channel
            .on('broadcast', { event: 'close_projector' }, () => {
                console.log('[Projector] Received Close Command');
                window.close();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, []);


    return (
        <main className="grid h-dvh w-full place-items-center overflow-hidden bg-black">
            <div className="aspect-video w-[min(100vw,177.778dvh)]">
                <ProgramScreen program={publishedProgram(state)} stats={state.displayStats} audience />
            </div>
        </main>
    );
}
