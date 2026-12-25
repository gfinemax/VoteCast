'use client';

import { useSelectedLayoutSegment } from 'next/navigation';
import { StoreProvider } from '@/lib/store';
import { ProjectorProvider } from '@/components/admin/ProjectorContext';

export default function OperatorProviders({ area, role, children }) {
    const segment = useSelectedLayoutSegment();
    // Managing access does not require loading meeting rosters or individual ballots.
    // Rehearsals use a read-only configuration snapshot and never mount the live store.
    if (area === 'admin' && ['operators', 'rehearsal'].includes(segment)) return children;
    if (area === 'checkin') return <StoreProvider role={role} deskOnly>{children}</StoreProvider>;
    return <StoreProvider role={role}><ProjectorProvider>{children}</ProjectorProvider></StoreProvider>;
}
