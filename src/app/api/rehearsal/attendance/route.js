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
    // Read status first so the first closed snapshot includes the last admission.
    const {data,error}=await client.from('system_settings')
        .select('statuses:vote_data->meetingAdmissionStatus').eq('id',1).single();
    if (error || !data) return reply(null,503);
    const status=data.statuses?.[meetingId] || 'idle';
    const records = await readDeskAttendance(client, meetingId);
    if (!records) return reply(null, 503);
    return reply({ meetingId, records, status, at: new Date().toISOString() });
}
