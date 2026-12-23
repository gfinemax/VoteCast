'use client';

import { useEffect } from 'react';
import { supabase } from '@/lib/supabase';

export default function SessionCleanup() {
    useEffect(() => {
        function clearPrivateData() {
            try {
                localStorage.removeItem('votecast_initial_data_cache');
                localStorage.removeItem('votecast_tally_drafts');
                sessionStorage.removeItem('votecast_tally_drafts');
                sessionStorage.removeItem('__votecast_projector_session__');
                for (const key of Object.keys(sessionStorage)) {
                    if (key.startsWith('votecast:rehearsal:')) sessionStorage.removeItem(key);
                }
            } catch { /* Storage may be disabled. */ }
        }
        try {
            localStorage.removeItem('votecast_initial_data_cache');
            localStorage.removeItem('votecast_tally_drafts');
        } catch { /* Storage may be disabled. */ }
        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session)) {
                clearPrivateData();
                if (event === 'SIGNED_OUT' && location.pathname !== '/login') location.replace('/login');
            }
        });
        return () => subscription.unsubscribe();
    }, []);
    return null;
}
