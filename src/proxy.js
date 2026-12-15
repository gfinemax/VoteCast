import { updateSession } from '@/utils/supabase/middleware';

export const proxy = updateSession;
export const config = {
    matcher: ['/', '/login', '/admin/:path*', '/commission/:path*', '/projector/:path*', '/checkin/:path*']
};
