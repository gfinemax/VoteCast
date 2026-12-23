import { createClient } from '@/utils/supabase/server';
import { getRole } from '@/lib/roles';
import { readDeskAttendance } from '@/lib/rehearsalAttendance';

const reply = (body, status = 200) => Response.json(body, {
    status, headers: { 'Cache-Control': 'private, no-store' }
});

export async function GET(request) {
    const meetingId = Number(request.nextUrl.searchParams.get('meeting'));
    if (!Number.isSafeInteger(meetingId) || meetingId < 1) return reply(null, 400);
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (getRole(user) !== 'admin') return reply(null, 403);
    const records = await readDeskAttendance(client, meetingId);
    if (!records) return reply(null, 503);
    return reply({ meetingId, records, at: new Date().toISOString() });
}
