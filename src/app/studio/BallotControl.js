'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Vote, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { writtenReport } from '@/lib/writtenCounting';
import { ballotRoster } from '@/lib/ballotDesk';
import { useBallotWindow } from '../checkin/useBallotWindow';
import BallotDesk from '../checkin/BallotDesk';

export default function BallotControl({meeting,saving}) {
    const {state,actions}=useStore();
    const {phase,refresh}=useBallotWindow(true);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [show,setShow]=useState(false);
    const dialog=useRef(null);
    const report=useMemo(()=>writtenReport(state,meeting.id),[state,meeting.id]);
    const {counts}=ballotRoster(report.roster,report.byMember,phase);
    const blocked=!!state.dataConnectionError || !phase?.available || busy || saving;
    const manage=!!phase?.supervisor;
    const open=phase?.open;
    useEffect(()=>{
        if (show && manage && phase?.available) dialog.current.showModal();
    },[show,manage,phase?.available]);
    async function toggle() {
        if (blocked || state.role!=='admin') return;
        const question=open?'교부를 마감할까요? 미교부 '+counts.ready+'명입니다. 모든 안내데스크의 교부와 취소가 중지됩니다.':
            '승인된 모든 안내데스크에서 선거용지 교부를 시작할까요? 참석 접수 상태는 그대로 유지됩니다.';
        if (!window.confirm(meeting.title+'\n'+question)) return;
        setBusy(true);
        setError('');
        try {
            const result=await actions.saveBallot(meeting.id,open?'close':'open',{revision:phase.revision});
            if (!result.ok) throw result.error;
        } catch (err) {
            setError(err?.message || '교부 상태를 다시 확인하세요.');
        } finally {
            await refresh();
            setBusy(false);
        }
    }
    return <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-blue-200 bg-blue-50 px-4 py-1.5 text-sm text-blue-950 tabular-nums">
        <strong className="flex items-center gap-2"><Vote size={18}/>선거용지 교부
            <span className={open?'text-blue-700':'text-slate-600'}>
                {!phase?'확인 중':phase.failed?'연결 확인 필요':open?'진행 중':phase.revision==='idle'?'대기':'마감'}</span></strong>
        <span>직접 참석 {counts.direct}명　교부 {counts.issued}명　미교부 {counts.ready}명　선거 참여 {counts.election}명</span>
        {counts.unknown>0 && <span className="text-amber-900">확인 필요 {counts.unknown}명</span>}
        <div className="ml-auto flex gap-2">
            {manage && <button className="rounded-lg border border-blue-300 bg-white px-3 py-2 font-semibold" disabled={blocked}
                onClick={()=>setShow(true)}>교부대장 · 정정</button>}
            {state.role==='admin' && <button className={'rounded-lg px-4 py-2 font-bold text-white '+(open?'bg-red-700':'bg-blue-700')}
                onClick={toggle} disabled={blocked}>{busy?'처리 중…':open?'교부 마감':phase?.revision && phase.revision!=='idle'?'교부 재개':'교부 시작'}</button>}
        </div>
        {error && <p className="w-full text-red-700" role="alert">{error}</p>}
        {show && manage && phase?.available && <dialog ref={dialog} onClose={()=>setShow(false)} aria-label="선거용지 교부대장"
            className="m-auto w-[96vw] max-w-xl rounded-2xl bg-slate-50 p-0">
            <div className="flex h-[min(90dvh,800px)] flex-col">
                <div className="flex items-center justify-between p-3 pl-5">
                    <strong className="text-lg">선거용지 교부대장 · 정정</strong>
                    <button aria-label="교부대장 닫기" className="rounded-full bg-slate-200 p-2" onClick={()=>dialog.current.close()}><X size={20}/></button>
                </div>
                <BallotDesk key={phase.revision} members={report.roster} records={report.byMember} manage
                    {...{phase,actions,refresh,blocked}}/>
            </div>
        </dialog>}
    </div>;
}
