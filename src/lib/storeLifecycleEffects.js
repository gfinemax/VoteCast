'use client';

import { useEffect, useState } from 'react';
import { queryWithRetry } from './storeSupabase';
import { fetchMembers } from './votecastRepository';
import { areAgendaListsEqual } from './storeNormalizers';

// A suspended mobile tab can miss the admission status, roster and ballot broadcasts.
export function useAttendancePollingFallback({ isInitialized, refreshBallots, refreshSystemSettingsFromDb, setState, trackMaterials }) {
    const [notice, setNotice] = useState(null);
    useEffect(() => {
        if (!isInitialized) return;
        let disposed = false;
        let busy = false;
        let repeat = false;
        const offline = () => setNotice('연결이 끊겼습니다. 다시 연결되면 최신 접수 내역을 확인합니다.');
        const refresh = async (resume = false) => {
            if (document.hidden || disposed) return;
            if (!navigator.onLine) return offline();
            if (resume) setNotice('총회와 접수 내역을 다시 확인하고 있습니다…');
            if (busy) {
                if (resume) repeat = true;
                return;
            }
            busy = true;
            try {
                const [settings, members, ballots] = await Promise.all([
                    refreshSystemSettingsFromDb({ preserveCurrentMeetingId: true, retries: 0 }),
                    queryWithRetry(fetchMembers, '명부 재조회 실패', { retries: 0 }),
                    refreshBallots()
                ]);
                if (disposed || repeat || !navigator.onLine) return;
                if (!settings || !members || !ballots) {
                    setNotice('최신 총회 정보를 확인할 수 없습니다. 연결을 확인하세요. 자동 재시도 중입니다.');
                    return;
                }
                const checkedAt = Date.now();
                setState(prev => {
                    const same = areAgendaListsEqual(prev.members, members);
                    const checked = trackMaterials && ballots.agendas && !prev.materialSync?.busy;
                    if (same && !checked) return prev;
                    return { ...prev, members: same ? prev.members : members,
                        materialSync: checked ? { checkedAt } : prev.materialSync };
                });
                setNotice(null);
            } finally {
                busy = false;
                if (repeat && !disposed) {
                    repeat = false;
                    refresh(true);
                }
            }
        };
        const resume = () => refresh(true);
        const show = event => { if (event.persisted) resume(); };
        const id = setInterval(() => refresh(), 15000);
        document.addEventListener('visibilitychange', resume);
        window.addEventListener('pageshow', show);
        window.addEventListener('online', resume);
        window.addEventListener('offline', offline);
        return () => {
            disposed = true;
            clearInterval(id);
            document.removeEventListener('visibilitychange', resume);
            window.removeEventListener('pageshow', show);
            window.removeEventListener('online', resume);
            window.removeEventListener('offline', offline);
        };
    }, [isInitialized, refreshBallots, refreshSystemSettingsFromDb, setState, trackMaterials]);
    return notice;
}
