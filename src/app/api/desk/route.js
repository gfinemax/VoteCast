import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { APP_COMMIT_HASH } from '@/lib/appVersion';
import { deskResponse } from './deskResponse';

const production = process.env.NODE_ENV === 'production';
const cookie = production ? '__Host-vc-desk' : 'vc-desk';
const renewed = cookie + '-renewed';
const day = 24 * 3600;
const reply = (body, status = 200) => NextResponse.json(body, {
    status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
});

// An open desk can keep polling fresh records with a previous release's UI.
export function GET() {
    return reply({ build: APP_COMMIT_HASH });
}

export async function POST(request) {
    // NextURL normalizes loopback addresses and may use an internal host behind a proxy.
    const protocol = production ? 'https:' : request.nextUrl.protocol;
    if (!request.headers.get('host') || request.headers.get('origin') !== protocol + '//' + request.headers.get('host') ||
        request.headers.get('content-type') !== 'application/json') {
        return reply({ error: '접속 주소를 확인하세요.' }, 403);
    }
    const body = await request.json().catch(() => null);
    const action = body?.action;
    if (!['claim', 'read', 'detail', 'new', 'edit', 'cancel', 'issue', 'return'].includes(action)) {
        return reply({ error: '요청을 확인하세요.' }, 400);
    }
    const claim = action === 'claim';
    const secret = claim ? body.token : request.cookies.get(cookie)?.value;
    if (!secret || typeof secret !== 'string' || secret.length !== (claim ? 32 : 64)) {
        return reply({ status: 'ended' }, 401);
    }
    const ua = request.headers.get('user-agent') || '';
    const device = /Android|iPhone|iPad/.exec(ua)?.[0] || '브라우저';
    // Personal login cookies and administrator credentials never participate in a desk request.
    const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data, error } = await client.rpc('votecast_desk_request', {
        p_action: action, p_secret: secret, p_data: claim ? { device } : action === 'read' ? {} : (body.data || {})
    });
    if (error) {
        const known = ['VC001', 'P0001'].includes(error.code);
        return reply({ code: error.code, error: known ? error.message : '접속 상태를 확인할 수 없습니다. 다시 시도하세요.' }, known ? 409 : 503);
    }
    if (!data) return reply({ status: 'ended' }, 401);
    const { sessionKey, ...result } = data;
    const response = reply(action === 'read' ? deskResponse(result, body.data?.versions) : result);
    // Roll the browser lifetime once a day, including for previously approved
    // 13-hour cookies. The server verifies approval on every request.
    const refresh = action === 'read' && ['active','waiting'].includes(result.status) && !request.cookies.has(renewed);
    if (claim || refresh) {
        const options = { httpOnly: true, sameSite: 'strict', secure: production, path: '/' };
        response.cookies.set(cookie, claim ? sessionKey : secret, { ...options, maxAge: 365 * day });
        response.cookies.set(renewed, '1', { ...options, maxAge: day });
    }
    return response;
}
