'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getExcludedMemberIds, useStore } from '@/lib/store';
import { buildTallyAudit } from '@/lib/tallyCalculations';
import { createCountSync } from '@/lib/attendanceSignals';
import { studioCountPreview } from '@/lib/studioCount';
import { cancelDecisionFields } from '@/lib/committee';
import { getMeetingAdmissionStatus } from '@/lib/storeHelpers';
import { attendanceMatches, countStorageKey, duties, modes } from '@/lib/countSheet';
import { usesPaperDesk, paperTotals } from '@/lib/paperIssue';
import CountGrid from './CountGrid';
import ChairAccountButton from './ChairAccountButton';

async function request(mid, action='read', data={}) {
    const result = await supabase.rpc('votecast_count_sheet',{p_mid:mid,p_action:action,p_data:data});
    if (result.error) throw new Error(result.error.code==='PGRST202'
        ? '개표 집계 입력용 DB 업데이트가 필요합니다. (20261223133203)' : result.error.message);
    return result.data;
}

export function changeWrittenMode(meeting,board,aggregate) {
    return request(meeting.id,'written_mode',{aggregate,revision:meeting.vote_revision,
        generation:board.generation,version:board.version});
}

function useCountAudit(mid,state) {
    const {agendas,members,attendance,writtenVotes,mailElectionVotes,voteData}=state;
    return useMemo(()=>mid && buildTallyAudit({meetingId:mid,agendas,members,attendance,writtenVotes,mailElectionVotes,
        inactiveMemberIds:getExcludedMemberIds(voteData,mid,agendas)}),
    [mid,agendas,members,attendance,writtenVotes,mailElectionVotes,voteData]);
}

function watchCounts(mid,read) {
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

function Assignment({board,names,save,busy,directoryVersion,reloadDirectory}) {
    const [directory,setDirectory]=useState(null);
    const [staff,setStaff]=useState(board.assignment || {});
    const [created,setCreated]=useState(null);
    const [mode,setMode]=useState(board.mode || 'solo');
    useEffect(()=>{
        let cancelled=false;
        async function load() {
            try {
                const {data,error}=await supabase.rpc('votecast_operators',{p_email:null});
                if (error || !Array.isArray(data)) throw new Error('목록 조회 실패');
                const operators=data.filter(u=>u.role==='commission' && u.verified && u.email);
                if (!cancelled) setDirectory({directoryVersion,operators});
            } catch {
                if (!cancelled) setDirectory({directoryVersion,operators:[],failed:true});
            }
        }
        void load();
        // A role can be granted in the operator management tab while this form stays open.
        window.addEventListener('focus',reloadDirectory);
        return ()=>{cancelled=true;window.removeEventListener('focus',reloadDirectory);};
    },[directoryVersion,reloadDirectory]);
    const loading=directory?.directoryVersion!==directoryVersion;
    const failed=!loading && directory?.failed;
    const operators=directory?.operators || [];
    const roles=mode==='solo'?['chair']:['chair','first','second'];
    const missing=roles.length-operators.length;
    const valid=!loading && !failed && roles.every(k=>operators.some(o=>o.id===staff[k])) && new Set(roles.map(k=>staff[k])).size===roles.length
        && (mode!==board.mode || roles.some(k=>staff[k]!==board.assignment?.[k]));
    return <details open={!board.enabled} className="cs-assign">
        <summary>총회별 집계 방식과 담당자 · {board.enabled?modes[board.mode]:'미배정'}</summary>
        <fieldset className="cs-modes">
            <legend>집계 방식</legend>
            {Object.entries(modes).map(([key,label])=><label key={key}>
                <input type="radio" name="count-mode" checked={mode===key} onChange={()=>setMode(key)}/>{label}
            </label>)}
        </fieldset>
        <p>{mode==='solo'?'위원장만 입력·확정하고, 주변 위원이 원본을 호명하고 화면과 대조합니다.':'두 위원이 제출한 표수가 일치해야 확정할 수 있습니다.'}</p>
        <div className="cs-directory" aria-busy={loading}>
            <div aria-live="polite">
            {loading ? <b>선관위 계정을 불러오는 중입니다.</b> :
                failed ? <p role="alert">계정 목록을 불러오지 못했습니다. 연결 상태와 관리자 권한을 확인한 후 다시 시도하세요.</p> :
                missing>0 ? <>
                    <b>{operators.length===0?'선택할 수 있는 선관위 계정이 없습니다.':'선관위 계정이 '+missing+'개 더 필요합니다.'} (현재 {operators.length}개 / 필요 {roles.length}개)</b>
                    <p>처음 사용하는 위원장은 일반 이메일과 비밀번호로 전용 계정을 만들 수 있습니다. 기존 계정은 운영자 권한 관리에서 이메일로 찾아 선관위 역할을 지정하세요.</p>
                </> : <b>인증된 선관위 계정 {operators.length}개 · 담당자의 로그인 이메일을 선택하세요.</b>}
            </div>
            <div className="cs-line">
                <ChairAccountButton disabled={busy || loading || failed} onCreated={account=>{
                    setStaff(previous=>({...previous,chair:account.id}));
                    setCreated(account);
                    reloadDirectory();
                }}/>
                <a href="/admin/operators#operator-add" target="_blank" rel="noopener noreferrer">운영자 권한 관리 열기 ↗</a>
                <button type="button" disabled={busy || loading} onClick={reloadDirectory}>계정 목록 새로고침</button>
            </div>
        </div>
        {created && <p role="status">{created.email} 계정에 선관위 권한을 부여했습니다. 위원장 이메일을 확인하고 ‘배정 저장’을 누르세요.</p>}
        <div className="cs-line">
            {roles.map((k,i)=><label key={k}>{duties[k]} {names?.[i]?.name}
                <select disabled={busy || loading || !operators.length}
                    value={operators.some(o=>o.id===staff[k])?staff[k]:''} onChange={e=>setStaff({...staff,[k]:e.target.value})}>
                    <option value="">{loading?'조회 중…':failed?'목록 조회 실패':operators.length?'계정 선택':'선관위 계정 없음'}</option>
                    {operators.map(o=><option key={o.id} value={o.id}>{o.email}</option>)}
                </select>
            </label>)}
            <button className="cs-primary" disabled={busy || !valid}
                onClick={()=>{if (confirm(modes[mode]+' 방식으로 배정할까요?'+(board.enabled?' 변경 시 미확정 안건은 다시 입력해야 합니다.':'')))
                    save('assign',{mode,...Object.fromEntries(roles.map(k=>[k,staff[k]])),generation:board.generation});}}>배정 저장</button>
        </div>
    </details>;
}

export default function CountSheet({mid,onBoard,focusId,entryStatus}) {
    return <MeetingCountSheet key={mid} mid={mid} onBoard={onBoard} focusId={focusId} entryStatus={entryStatus}/>;
}

function MeetingCountSheet({mid,onBoard,focusId,entryStatus}) {
    const {state,actions}=useStore();
    const {voteData,dataConnectionError}=state;
    const audit=useCountAudit(mid,state);
    const admissionStatus=getMeetingAdmissionStatus(voteData,mid);
    const [board,setBoard]=useState(null);
    useEffect(()=>{if (board) onBoard?.(board);},[board,onBoard]);
    const [directoryVersion,setDirectoryVersion]=useState(0);
    const reloadDirectory=useCallback(()=>setDirectoryVersion(v=>v+1),[]);
    const [error,setError]=useState('');
    const [sync,setSync]=useState('');
    const [notice,setNotice]=useState('');
    const [busy,setBusy]=useState(false);
    const mismatch=board?.enabled && !attendanceMatches(audit,board);
    const disconnected=!!sync || !!dataConnectionError || !!mismatch;
    const serial=useRef(0);
    const refresh=useCallback(async()=>{
        const id=++serial.current;
        try {
            const next=await request(mid);
            if (id===serial.current) {setBoard(next);setSync('');}
        } catch(e) {
            if (id===serial.current) setSync(e.message);
        }
    },[mid]);
    const synchronize=useCallback(()=>Promise.all([refresh(),actions.refreshAttendance()]),[refresh,actions]);
    useEffect(()=>{
        if (busy) return;
        // StoreProvider is already reading attendance on every change signal.
        // Start the count RPC alongside that read, without waiting for a render.
        return watchCounts(mid,signal=>{
            if (signal) return refresh();
            if (!document.hidden) return synchronize();
        });
    },[synchronize,refresh,mid,busy,admissionStatus]);
    // An independent roster refresh may arrive even when its signal was lost.
    // Allow the parallel RPC to finish first, then repair a lingering mismatch.
    useEffect(()=>{
        if (!mismatch || busy) return;
        const modeChanged=board && audit.agendaResults.some(row=>!row.isElection && !row.frozen && !row.agenda.secret_ballot &&
            !!board.rows[row.id]?.stats.aggregateWritten!==!!audit.meeting?.aggregate_written);
        const timer=setTimeout(()=>{
            if (modeChanged) void actions.refreshAgendas();
            void synchronize();
        },350);
        return ()=>clearTimeout(timer);
    },[mismatch,busy,synchronize,board,audit,actions]);
    async function save(action,data) {
        if (busy || (action==='submit' && disconnected)) return false;
        serial.current++;
        setBusy(true);setError('');setNotice('');
        try {
            const next=await request(mid,action,data);
            setBoard(next);setSync('');
            actions.notifyCountChange(mid);
            setNotice(action==='submit'?Object.keys(data).length+'건 제출 완료':'배정 완료 · 위원장은 본인 기기에서 VoteCast에 이메일과 비밀번호로 로그인한 후 개표 집계 입력을 여세요.');
            return true;
        } catch(e) { setError(e.message);return false; }
        finally { setBusy(false); }
    }
    async function decide({row,decision},checks) {
        const a=row.agenda;
        if (busy || disconnected) return;
        if (row.frozen) {
            const message=a.title+' 확정을 취소하면 '+(board.mode==='solo'?'위원장이':'두 위원이')+' 다시 입력해야 합니다.';
            if (!confirm(message+' 취소할까요?')) return;
            decision=cancelDecisionFields(a,board.mode);
        } else if (board.mode==='solo') {
            if (!decision || !checks?.original || !checks.witnessed) return;
            decision={...decision,vote_snapshot:{...decision.vote_snapshot,countReview:checks}};
        } else if (!decision || !confirm(decision.vote_snapshot.declaration+'\n\n이 결과를 최종 확정할까요?')) return;
        serial.current++;
        setBusy(true);setError('');setNotice('');
        try {
            const result=await actions.updateAgenda(decision,a.vote_revision);
            if (!result?.ok) throw result?.error || new Error('저장 실패');
            actions.notifyCountChange(mid);
            setNotice(a.title+' · '+(row.frozen?'확정 취소':'확정 완료'));
        } catch(e) { setError(e.message); }
        finally { setBusy(false); }
    }
    const stats=audit.meetingStats;
    const papers=!board?.enabled && usesPaperDesk(mid) && paperTotals(audit.memberRows.map(r=>r.record));
    const storageKey=countStorageKey(mid,board);
    const tools=<>
        {state.role==='admin' && <a className="cs-link" target="_blank" rel="noopener noreferrer" href={'/admin/rehearsal?meeting='+mid+'&role=chair'}>
            리허설 · 선관위원장 체험 ↗
        </a>}
        <button disabled={busy} onClick={()=>{reloadDirectory();void synchronize();}}>새로고침</button>
        {board?.admin && <Assignment key={board.generation || 'new'} names={voteData.certificateDefaults?.[mid]?.committeeMembers} {...{board,save,directoryVersion,reloadDirectory}} busy={busy || !!sync || !!dataConnectionError}/>}
    </>;
    return <section className="count-sheet" aria-label="개표 집계 입력">
        {!board?.enabled && <div className="cs-line">
            <h2>개표 집계 입력</h2>
            <span className="cs-members">재적 {audit.activeMembers.length}명</span>
            <span>직접 {stats.direct} · 대리 {stats.proxy} · 서면 {stats.written}</span>
            <b>일반 출석 {stats.total}명　선거 참여 {stats.election}명</b>
            {papers && <span>현장 배부　제6호 선거 {papers.election}부 · 제7호 추인 {papers.ratification}부
                {!!papers.electionUnknown && ' · 선거 배부 확인 필요 '+papers.electionUnknown+'명'}
                {!!papers.unknown && ' · 추인 미확인 '+papers.unknown+'명'}</span>}
            {tools}
        </div>}
        {(sync || dataConnectionError) && <p role="alert">{sync || dataConnectionError} {board?.enabled && '연결 상태를 확인하고 집계 관리에서 새로고침하세요.'}</p>}
        {mismatch && !sync && !dataConnectionError && <p role="status">접수 인원과 개표 기준을 맞추고 있습니다. 일치할 때까지 제출과 확정을 잠시 중지합니다.</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {!board && !sync && <p>검산 기록을 불러오는 중입니다.</p>}
        {board && !board.admin && !board.enabled && <p>관리자가 선거 관리 → 개표 집계 입력에서 집계 방식과 담당자를 배정하면 시작됩니다.</p>}
        {board?.enabled && <CountGrid focusId={focusId} key={storageKey} {...{storageKey,board,audit,save,decide,tools,entryStatus}} busy={busy}
            ballotErrors={state.ballotErrors} getHistory={id=>request(mid,'history',{id})}
            attendanceMode={admissionStatus} disconnected={disconnected}/>}
    </section>;
}
