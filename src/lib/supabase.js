import { createClient } from '@/utils/supabase/client';

// Share the SSR cookie session with login and logout.
export const supabase = createClient();
