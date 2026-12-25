'use client';

import { StoreContext } from '@/lib/storeContext';
import { useProjectorFeed } from '@/lib/useProjectorFeed';

export default function ProjectorStoreProvider({ children }) {
    const { state, offline } = useProjectorFeed({ standalone: true });
    if (!state) return <div className="p-6">{offline ? '송출 권한과 네트워크를 확인하세요.' : '송출 준비 중…'}</div>;
    return <StoreContext.Provider value={{ state }}>
        {offline && <div className="fixed top-0 z-[200] bg-amber-200 p-2">연결 끊김 · 마지막 수신 화면</div>}
        {children}
    </StoreContext.Provider>;
}
