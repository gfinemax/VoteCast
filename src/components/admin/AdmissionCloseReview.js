'use client';

import { useEffect, useRef, useState } from 'react';
import { meetingGroups } from '@/lib/broadcast';
import { writtenReport } from '@/lib/writtenCounting';
import { admissionReview } from '@/lib/committeeProgress';

export default function AdmissionCloseReview({state,mid,resolve,disconnected}) {
    const ref=useRef(null);
    useEffect(()=>{
        const dialog=ref.current;
        dialog.showModal();
        return ()=>dialog.close();
    },[]);
    const meeting=meetingGroups(state.agendas).find(a=>a.id===mid);
    const [reviewed,setReviewed]=useState(null);
    const report=writtenReport(state,mid);
    const {checks,issues}=meeting ? admissionReview(meeting,report,state.attendance,state.mailElectionVotes) : {checks:[],issues:0};
    const basis=JSON.stringify([checks,Array.from(report.byMember,([id,r])=>[id,r.id,r.type,r.proxy_name,r.has_election,r.ballot_issued,r.ratification_issued]),state.voteData.meetingDataVersions?.[mid]]);
    const unavailable=disconnected || !meeting || state.voteData.meetingAdmissionStatus?.[mid]!=='open';
    return <dialog ref={ref} aria-label="접수 마감 전 점검" onCancel={e=>{e.preventDefault();resolve(false);}}
        className="m-auto max-h-[92dvh] w-[min(94vw,520px)] overflow-auto rounded-2xl bg-white p-5 text-sm text-slate-900 shadow-xl backdrop:bg-slate-950/45">
        <h2 className="text-xl font-bold">접수 마감 전 점검</h2>
        <p className="mt-1 mb-4 text-slate-600">{meeting?.title} · 일반 출석 {report.stats.total}명</p>
        {checks.map(([label,detail,ok])=><div key={label} className="flex items-center gap-3 border-b border-slate-200 py-3">
            <span className="mr-auto">{label}</span><strong>{detail}</strong>
            <b className={ok?'text-emerald-800':'text-amber-800'}>{ok?'정상':'확인 필요'}</b>
        </div>)}
        <p className="my-3 rounded-lg bg-blue-50 p-3 leading-6">서면 접수 {report.stats.written}명 · 제출 원본과 접수 명부를 대조하세요. 서면 개표와 송출 상태는 유지됩니다.</p>
        {unavailable ? <p role="alert">접수 상태 또는 연결이 변경되었습니다. 창을 닫고 다시 확인하세요.</p> : <>
            {issues>0 && <p className="mb-3 font-bold text-amber-900">확인 필요 {issues}건 · 접수를 마감해도 미확인 기록은 그대로 남습니다.</p>}
            {reviewed && reviewed!==basis && <p role="alert">접수 내역이 바뀌었습니다. 다시 확인하세요.</p>}
            <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" className="size-5 shrink-0" checked={reviewed===basis}
                    onChange={e=>setReviewed(e.target.checked?basis:null)}/>서면 원본 대조와 위 점검 항목을 확인했습니다.
            </label>
        </>}
        <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="rounded-lg border border-slate-300 px-4 py-3" onClick={()=>resolve(false)}>돌아가기</button>
            <button type="button" className="rounded-lg bg-blue-700 px-4 py-3 font-bold text-white disabled:opacity-40"
                disabled={!!unavailable || reviewed!==basis} onClick={()=>resolve(true)}>접수 마감</button>
        </div>
    </dialog>;
}
