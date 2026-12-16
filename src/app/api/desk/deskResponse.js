import { createHash } from 'node:crypto';

// The RPC always validates the cookie and returns the current authorized view.
// A version can only suppress an unchanged array, never grant access to one.
export function deskResponse(result, known) {
    if (result.status !== 'active' || !known) return result;
    const versions = {};
    const response = { ...result, versions };
    for (const key of ['members', 'agendas', 'attendance', 'mailElectionVotes']) {
        versions[key] = createHash('sha256')
            .update(JSON.stringify([result.id, result.mid, key, result[key]])).digest('base64url');
        if (known[key] === versions[key]) delete response[key];
    }
    return response;
}
