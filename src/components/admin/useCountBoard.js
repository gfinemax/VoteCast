'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getExcludedMemberIds, useStore } from '@/lib/store';
import { buildTallyAudit } from '@/lib/tallyCalculations';
import { createCountSync } from '@/lib/attendanceSignals';
import { studioCountPreview } from '@/lib/studioCount';

export async function request(mid, action='read', data={}) {
    const result = await supabase.rpc('votecast_count_sheet',{p_mid:mid,p_action:action,p_data:data});
    if (result.error) throw new Error(result.error.code==='PGRST202'
        ? '개표 집계 입력용 DB 업데이트가 필요합니다. (20261223133203)' : result.error.message);
    return result.data;
}

export function changeWrittenMode(meeting,board,aggregate) {
    return request(meeting.id,'written_mode',{aggregate,revision:meeting.vote_revision,
        generation:board.generation,version:board.version});
}

export function useCountAudit(mid,state) {
    const {agendas,members,attendance,writtenVotes,mailElectionVotes,voteData}=state;
    return useMemo(()=>mid && buildTallyAudit({meetingId:mid,agendas,members,attendance,writtenVotes,mailElectionVotes,
        inactiveMemberIds:getExcludedMemberIds(voteData,mid,agendas)}),
    [mid,agendas,members,attendance,writtenVotes,mailElectionVotes,voteData]);
}

export function watchCounts(mid,read) {
    const sync=createCountSync(read);
    const changed=event=>{
        if (!event.detail?.meetingId || event.detail.meetingId===mid) void sync.wake();
    };
    const connection=event=>sync.connection(event.detail);
    window.addEventListener('votecast-attendance-changed',changed);
    window.addEventListener('votecast-feed-connected',connection);
    window.addEventListener('online',sync.refresh);
    document.addEventListener('visibilitychange',sync.refresh);
    window.dispatchEvent(new Event('votecast-feed-status'));
    void sync.refresh();
    return ()=>{
        sync.stop();
        window.removeEventListener('votecast-attendance-changed',changed);
        window.removeEventListener('votecast-feed-connected',connection);
        window.removeEventListener('online',sync.refresh);
        document.removeEventListener('visibilitychange',sync.refresh);
    };
}

// A missing response must not briefly enable manual entry in a managed meeting.
export function useStudioCount(mid,version,id) {
    const {state,actions}=useStore();
    const [current,setCurrent]=useState(null);
    const board=current && current.mid===mid && current.version===version ? current.board : null;
    const audit=useCountAudit(board?.enabled ? mid : null,state);
    useEffect(()=>{
        if (!mid) return;
        let disposed=false;
        const stop=watchCounts(mid,async()=>{
            if (document.hidden) return;
            try {
                const next=await request(mid);
                if (!disposed) setCurrent({mid,version,board:next});
            } catch {
                if (!disposed) setCurrent({mid,version,board:{unavailable:true}});
            }
        });
        return ()=>{disposed=true;stop();};
    },[mid,version]);
    const revision=board?.rows?.[id]?.revision;
    const localRevision=audit?.agendaResults.find(r=>r.id===id)?.agenda.vote_revision;
    useEffect(()=>{
        if (revision!=null && revision!==localRevision) void actions.refreshAgendas();
    },[revision,localRevision,actions]);
    if (!mid) return null;
    if (!board) return studioCountPreview({loading:true});
    if (board.enabled===false) return null;
    if (state.dataConnectionError || board.version!==String(version)) return studioCountPreview({unavailable:true});
    return studioCountPreview(board,audit,id,state.ballotErrors[id]);
}

export function useCountStatus(mid,tab,progress=false) {
    const [status,setStatus]=useState(null);
    useEffect(()=>{
        if (!mid || (progress ? tab==='entry' : !['start','register','verify','certificate','manual'].includes(tab))) return;
        let cancelled=false,timer;
        async function load() {
            try {
                const data=await request(mid,progress?'read':'status');
                if (!cancelled) setStatus({mid,...data});
            } catch {
                if (!cancelled) setStatus(prev=>({...((prev?.mid===mid && prev) || {mid,enabled:false}),unavailable:true}));
            } finally {
                if (progress && !cancelled) timer=setTimeout(load,15000);
            }
        }
        load();
        return ()=>{ cancelled=true; clearTimeout(timer); };
    },[mid,tab,progress]);
    return status?.mid===mid ? status : null;
}
