'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import { StoreProvider, ProjectorStoreProvider } from '@/lib/store';
import { ProjectorProvider } from '@/components/admin/ProjectorContext';

export default function OperatorProviders({ area, role, children }) {
    const segment = useSelectedLayoutSegment();
    // Managing access does not require loading meeting rosters or individual ballots.
    if (area === 'admin' && segment === 'operators') return children;
    if (area === 'projector') return <ProjectorStoreProvider>{children}</ProjectorStoreProvider>;
    return <StoreProvider role={role}><ProjectorProvider>{children}</ProjectorProvider></StoreProvider>;
}
