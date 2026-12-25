'use client';

import { useEffect } from 'react';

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
        // The public QR entry can start its cookie check before the auth SDK is parsed.
        let disposed = false, subscription;
        import('@/lib/supabase').then(({supabase}) => {
            if (disposed) return;
            subscription = supabase.auth.onAuthStateChange((event, session) => {
                if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session)) {
                    clearPrivateData();
                    if (event === 'SIGNED_OUT' && location.pathname !== '/login') location.replace('/login');
                }
            }).data.subscription;
        }).catch(() => console.warn('세션 상태를 확인하지 못했습니다.'));
        return () => {
            disposed = true;
            subscription?.unsubscribe();
        };
    }, []);
    return null;
}
