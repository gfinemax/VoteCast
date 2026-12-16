'use client';

import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { createProjectorRefresh } from './projectorRefresh';
import { queryWithRetry } from './storeSupabase';
import { WINDOW_SYNC_STORAGE_KEY, normalizeProjectorModeValue } from './storeState';
import { fetchProjectorState } from './votecastRepository';

export function notifyProgramSaved(channel) {
    window.dispatchEvent(new Event('votecast-program-saved'));
    channel?.send({ type: 'broadcast', event: 'program', payload: { changed: true } }).catch(() => {});
}

export function useProjectorFeed({ standalone = false } = {}) {
    const [state, setState] = useState(null);
    const [offline, setOffline] = useState(false);
    useEffect(() => {
        const feed = createProjectorRefresh(
            () => queryWithRetry(fetchProjectorState, '송출 정보 조회 실패', { retries: 0 }),
            result => {
                setOffline(!result);
                if (result) setState({ ...result, projectorMode: normalizeProjectorModeValue(result.projectorMode) });
            }
        );
        // The admin already owns the attendance channel. Its events are forwarded
        // locally; standalone projectors never subscribe to private tables.
        const channel = standalone ? supabase.channel('attendance_sync')
            .on('broadcast', { event: 'changed' }, feed.wake)
            .on('broadcast', { event: 'program' }, feed.wake)
            .subscribe(status => feed.connection(status === 'SUBSCRIBED')) : null;
        const connection = e => feed.connection(e.detail);
        const storage = e => { if (e.key === WINDOW_SYNC_STORAGE_KEY && e.newValue) feed.wake(); };
        const resume = () => { if (!document.hidden) feed.wake(); };
        const listeners = {
            'votecast-attendance-changed': feed.wake,
            'votecast-program-saved': feed.wake,
            'votecast-feed-connected': connection,
            storage, online: resume, pageshow: resume
        };
        for (const [name, handler] of Object.entries(listeners)) window.addEventListener(name, handler);
        document.addEventListener('visibilitychange', resume);
        if (!standalone) window.dispatchEvent(new Event('votecast-feed-status'));
        feed.refresh();
        return () => {
            feed.stop();
            if (channel) supabase.removeChannel(channel);
            for (const [name, handler] of Object.entries(listeners)) window.removeEventListener(name, handler);
            document.removeEventListener('visibilitychange', resume);
        };
    }, [standalone]);
    return { state, offline };
}
