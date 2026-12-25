'use client';

import { createContext, useContext } from 'react';

export const StoreContext = createContext(null);

export function DeskSessionProvider({ value, children }) {
    return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
    const context = useContext(StoreContext);
    if (!context) {
        throw new Error('useStore must be used within a StoreProvider');
    }
    return context;
}
