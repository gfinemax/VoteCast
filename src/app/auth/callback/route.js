import { createClient } from '@/utils/supabase/server';
import { NextResponse } from 'next/server';

export async function GET(request) {
    const code = request.nextUrl.searchParams.get('code');
    if (code) {
        const supabase = await createClient();
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        const target = request.nextUrl.searchParams.get('entry') === 'checkin' ? '/checkin' : '/';
        if (!error) return NextResponse.redirect(new URL(target, request.url));
    }
    return NextResponse.redirect(new URL('/login?error=auth_callback_error', request.url));
}
