'use client';

import { useEffect } from 'react';
import { fetchSystemSettingsWithRetry, queryWithRetry } from './storeSupabase';
import { fetchMembers } from './votecastRepository';

export function useInitialStoreData({ setState, setIsInitialized, refreshBallots, applySystemSettingsToState }) {
    useEffect(() => {
        let cancelled = false;
        let retry;
        const load = async () => {
            const [members, ballots, settings] = await Promise.all([
                queryWithRetry(fetchMembers, '명부 조회 실패'),
                refreshBallots?.(),
                fetchSystemSettingsWithRetry('Failed to load system settings')
            ]);
            if (cancelled) return;
            if (!settings || !members || (refreshBallots && !ballots)) {
                setState(prev => ({ ...prev, dataConnectionError: '총회 자료를 불러올 수 없습니다. 권한과 연결을 확인하세요. 자동 재시도 중입니다.' }));
                retry = setTimeout(load, 6000);
                return;
            }
            const defaultMeetingId = ballots?.agendas?.find(a => a.type === 'folder')?.id;
            applySystemSettingsToState(settings, { defaultMeetingId, allowLegacyVersion: true });
            const checkedAt = Date.now();
            setState(prev => ({ ...prev, members, dataConnectionError: null,
                materialSync: ballots?.agendas ? { checkedAt } : prev.materialSync }));
            setIsInitialized(true);
        };
        load();
        return () => { cancelled = true; clearTimeout(retry); };
    }, [setState, setIsInitialized, refreshBallots, applySystemSettingsToState]);
}
