'use client';

import { useRef, useState } from 'react';
import { UserRoundCheck } from 'lucide-react';
import { generalLabels } from '@/lib/admissionRoster';
import { attendanceLookup } from './deskView';

// Use the committee's live meeting roster even after entrance registration closes.
export default function AttendanceLookup({meeting,report,disconnected}) {
    const dialog=useRef(null);
    const input=useRef(null);
    const [search,setSearch]=useState('');
    const matches=disconnected ? [] : attendanceLookup(report.roster,report.byMember,search);
    return <>
        <button className="cm-btn" onClick={()=>{
            dialog.current.showModal();
            input.current.focus();
        }}><UserRoundCheck size={18}/>선거 참석 확인</button>
        <dialog ref={dialog} className="cm-admission-dialog" aria-labelledby="attendance-title"
            onClose={()=>setSearch('')}>
            <div className="cm-row">
                <h2 id="attendance-title">선거 참석 확인</h2>
                <button className="cm-btn" onClick={()=>dialog.current.close()}>닫기</button>
            </div>
            <p className="break-keep text-sm leading-relaxed text-slate-600">{meeting.title} · 조회 전용<br/>
                본인과 교부대장을 확인하세요. 교부 처리는 안내데스크의 선거용지 교부 화면에서 진행하세요.</p>
            <div className="flex gap-2">
                <input ref={input} type="search" autoComplete="off" enterKeyHint="search"
                    className="flex-1 text-base" aria-label="조합원 번호 또는 성명" placeholder="번호 또는 성명"
                    disabled={disconnected} value={search} onChange={e=>setSearch(e.target.value)}/>
                <button className="cm-btn" disabled={disconnected} onClick={()=>{setSearch('');input.current.focus();}}>
                    다음 조회</button>
            </div>
            {disconnected ? <p role="alert">연결이 끊겨 출석을 확인할 수 없습니다. 연결 후 다시 조회하세요.</p> :
                search.trim() && <div className="min-h-0 overflow-y-auto" aria-live="polite">
                    {!matches.length && <p className="cm-warn">일치하는 조합원이 없습니다.</p>}
                    {matches.length>1 && <p className="cm-warn">{matches.length}명 검색됨 · 조합원 번호를 대조하세요.</p>}
                    {matches.map(({member,type,warning})=><div key={member.id} className="border-b border-slate-200 py-3">
                        <div className="cm-row text-lg">
                            <strong className="mr-auto">{member.unit}　{member.name}</strong>
                            <b className={warning?'cm-warn':'cm-good'}>{generalLabels[type] || '출석 미접수'}</b>
                        </div>
                        {warning && <p className="mt-1 text-sm font-bold text-amber-900">{warning}</p>}
                    </div>)}
                </div>}
        </dialog>
    </>;
}
