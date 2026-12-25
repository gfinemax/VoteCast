import { useCallback, useEffect, useRef, useState } from 'react';
import { ballotOperation } from '@/lib/votecastRepository';

// QR sessions receive the same status in their approved roster response.
// Personal accounts also need to discover an open window after admission ends.
export function useBallotWindow(enabled) {
    const [value,setValue]=useState(null);
    const latest=useRef(null);
    const refresh=useCallback(async()=>{
        if (!enabled) return;
        const request={};
        latest.current=request;
        try {
            const {data,error}=await ballotOperation(25,'status');
            if (error || !data?.revision) throw error;
            if (request===latest.current) setValue(old=>JSON.stringify(old)===JSON.stringify(data)?old:data);
        } catch {
            if (request===latest.current) setValue({failed:true});
        }
    },[enabled]);
    useEffect(()=>{
        if (!enabled) return;
        const wake=()=>{if (!document.hidden) refresh();};
        wake();
        const timer=setInterval(wake,4000);
        document.addEventListener('visibilitychange',wake);
        window.addEventListener('online',wake);
        return ()=>{
            latest.current=null;
            clearInterval(timer);
            document.removeEventListener('visibilitychange',wake);
            window.removeEventListener('online',wake);
        };
    },[enabled,refresh]);
    return {phase:enabled?value:null,refresh};
}
