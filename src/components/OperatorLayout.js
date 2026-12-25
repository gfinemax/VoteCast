import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { canAccess, homeFor, getRole } from '@/lib/roles';
import ProjectorStoreProvider from './ProjectorStoreProvider';
import OperatorProviders from './OperatorProviders';

export default async function OperatorLayout({ children, area }) {
    const client = await createClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) redirect('/login');
    if (!canAccess(user, area)) redirect(homeFor(user));
    if (area === 'projector') return <ProjectorStoreProvider>{children}</ProjectorStoreProvider>;
    return <OperatorProviders area={area} role={getRole(user)}>{children}</OperatorProviders>;
}
