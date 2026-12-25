'use client';

import { useEffect, useMemo } from 'react';
import { createBallotRefresh, loadMeetingTable } from './ballotRefresh';
import { reuseRows } from './deskSnapshot';
import { areAgendaListsEqual, areAttendanceListsEqual, normalizeAttendanceRecord } from './storeNormalizers';
import { fetchAgendas, fetchAttendance, fetchMailElectionVotes, fetchWrittenVotes } from './votecastRepository';
import { queryWithRetry } from './storeSupabase';

const sources = {
    agendas: [fetchAgendas, '안건 조회 실패'],
    attendance: [fetchAttendance, '출석 조회 실패'],
    writtenVotes: [fetchWrittenVotes, '서면투표 조회 실패'],
    mailElectionVotes: [fetchMailElectionVotes, '우편투표 조회 실패']
};

async function load(key, scope) {
    const [query, label] = sources[key];
    const rows = await loadMeetingTable(key, scope, mid => queryWithRetry(() => query(mid), label));
    return key === 'attendance' && rows ? rows.map(normalizeAttendanceRecord) : rows;
}

export function useBallotRefresh(setState, applyAgendaRowsToState, reordering, scope = null) {
    const reader = useMemo(() => {
        const refresh = createBallotRefresh(key => load(key, scope), ({ agendas, ...batch }) => {
            if (agendas && !reordering.current) applyAgendaRowsToState(agendas);
            setState(prev => {
                const updates = {};
                for (const [key, rows] of Object.entries(batch)) {
                    const equal = key === 'attendance' ? areAttendanceListsEqual : areAgendaListsEqual;
                    if (!equal(prev[key], rows)) updates[key] = key === 'attendance' ? reuseRows(prev[key],rows) : rows;
                }
                if (!prev.dataConnectionError && !Object.keys(updates).length) return prev;
                return { ...prev, ...updates, dataConnectionError: null, lastDataSyncAt: new Date().toISOString() };
            });
        }, () => setState(prev => ({
            ...prev, dataConnectionError: '출석·투표 원본을 확인할 수 없어 확정을 중지했습니다.'
        })));
        return refresh;
    }, [setState, applyAgendaRowsToState, reordering, scope]);
    useEffect(() => reader.activate(), [reader]);
    return reader;
}
