import { updateSession } from '@/utils/supabase/middleware';

export const proxy = updateSession;
export const config = {
    matcher: ['/', '/login', '/studio/:path*', '/admin/:path*', '/commission/:path*', '/projector/:path*', '/checkin/:path*']
};
