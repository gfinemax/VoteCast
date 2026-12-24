import { usesPaperDesk } from './paperIssue.js';
import { fetchAllRows } from './pagination.js';
import { getUniqueAttendanceRecords } from './voteCalculations.js';

// Only active proxy attendance carries a name. Never load choices or contact details.
export async function readDeskAttendance(client, meetingId) {
    const papers=usesPaperDesk(meetingId)?',ballot_issued,ratification_issued':'';
    const { data, error } = await fetchAllRows(() => client.from('attendance')
        .select('id,meeting_id,member_id,type,has_election,proxy_name'+papers, { count: 'exact' })
        .eq('meeting_id', meetingId));
    if (error) return null;
    const records = {};
    for (const row of getUniqueAttendanceRecords(data, meetingId)) {
        // Mail-only participants have no general attendance type.
        if (!row.type && !row.has_election) continue;
        records[row.member_id] = { type: row.type || null, election: !!row.has_election };
        if (papers && 'ratification_issued' in row) {
            records[row.member_id].ballotIssued=!!row.ballot_issued;
            records[row.member_id].ratification=row.ratification_issued;
        }
        if (row.type==='proxy') records[row.member_id].proxyName=row.proxy_name?.trim() || '';
    }
    return records;
}

export function deskSnapshot(config, data) {
    if (data?.meetingId !== config.meeting.id || !data.records || !data.at) {
        throw new Error('안내데스크 집계를 확인할 수 없습니다.');
    }
    const records = {};
    for (const { id } of config.members) {
        const entry = data.records[id];
        if (entry) records[id] = { type: entry.type, election: entry.election };
        if (entry && 'ratification' in entry) {
            records[id].ballotIssued=entry.ballotIssued;
            records[id].ratification=entry.ratification;
        }
        if (entry?.type==='proxy') records[id].proxyName=entry.proxyName || '';
    }
    return { records, deskAt: data.at, deskStatus:data.status || 'idle' };
}

export function nextDeskSnapshot(previous, latest) {
    // Continue polling for reopening while the closing roster stays fixed.
    if (previous?.deskStatus==='closed' && latest.deskStatus==='closed') return previous;
    return latest;
}

// Older tabs can have manual practice data but no explicit source.
export function followsDesk(practice) {
    if (practice.source) return practice.source==='live';
    if (!practice.open && practice.deskAt) return true;
    return practice.open && !practice.deskAt && practice.source !== 'manual'
        && ['records','papers','counts','submissions','confirmed','revisions'].every(key =>
            !Object.keys(practice[key] || {}).length) && !practice.history?.length;
}
