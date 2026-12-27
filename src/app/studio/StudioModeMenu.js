'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, ClipboardCheck, ExternalLink, Home, Monitor, Presentation, UserCheck, UserRoundCog, Vote } from 'lucide-react';

export default function StudioModeMenu({admin,committee,meetingId,canSwitch,toggleDesk,openProjector,switchAccount}) {
    const [open,setOpen]=useState(false);
    const root=useRef(null);
    const trigger=useRef(null);
    const current=committee?'선관위':'총회관리';

    useEffect(()=>{
        if (!open) return;
        function outside(event) {
            if (!root.current?.contains(event.target)) setOpen(false);
        }
        document.addEventListener('pointerdown',outside);
        document.addEventListener('focusin',outside);
        return ()=>{
            document.removeEventListener('pointerdown',outside);
            document.removeEventListener('focusin',outside);
        };
    },[open]);

    function close() {
        setOpen(false);
        trigger.current?.focus();
    }
    function link(event) {
        const newWindow=event.currentTarget.target==='_blank' || event.ctrlKey || event.metaKey || event.shiftKey;
        if (!canSwitch({newWindow})) event.preventDefault();
        close();
    }
    function desk(label,Icon) {
        if (current===label) return <div className="vc-mode-item" aria-current="page">
            <Icon size={18}/>{label}<Check className="vc-mode-end" size={18} aria-label="현재 모드"/>
        </div>;
        return <button type="button" className="vc-mode-item" onClick={()=>{close();toggleDesk();}}>
            <Icon size={18}/>{label}
        </button>;
    }

    return <div className="vc-mode" ref={root}
        onKeyDown={event=>{if (open && event.key==='Escape') {event.preventDefault();close();}}}>
        <h1>
            <button type="button" ref={trigger} className="vc-mode-trigger" aria-expanded={open}
                aria-controls={open?'studio-modes':undefined} aria-label={'모드 전환, 실전 · '+current}
                onClick={()=>setOpen(!open)}>
                실전 · {current}<ChevronDown size={16}/>
            </button>
        </h1>
        {open && <div className="vc-mode-panel" id="studio-modes" role="group" aria-label="모드 전환">
            <p className="vc-mode-caption">모드 전환</p>
            {admin && <>
                <Link className="vc-mode-item" href="/" onClick={link}><Home size={18}/>메인 화면</Link>
                {desk('총회관리',Presentation)}
            </>}
            {desk('선관위',Vote)}
            {admin ? <>
                <div className="vc-mode-divider"/>
                <Link className="vc-mode-item" href="/checkin" target="_blank" rel="noopener noreferrer" onClick={link}>
                    <UserCheck size={18}/>안내데스크<ExternalLink className="vc-mode-end" size={15} aria-label="새 탭"/>
                </Link>
                <button type="button" className="vc-mode-item" onClick={()=>{close();openProjector();}}>
                    <Monitor size={18}/>송출 화면<ExternalLink className="vc-mode-end" size={15} aria-label="송출창 열기 또는 보기"/>
                </button>
                {meetingId && <Link className="vc-mode-item" href={'/admin/rehearsal?meeting='+meetingId+(committee?'&role=chair':'')}
                    target="_blank" rel="noopener noreferrer" onClick={link}>
                    <ClipboardCheck size={18}/>리허설<ExternalLink className="vc-mode-end" size={15} aria-label="새 탭"/>
                </Link>}
            </> : <>
                <p className="vc-mode-hint">현재 계정은 선관위 업무만 이용할 수 있습니다.</p>
                <div className="vc-mode-divider"/>
                <button type="button" className="vc-mode-item" onClick={()=>{close();switchAccount();}}>
                    <UserRoundCog size={18}/>다른 계정으로 로그인
                </button>
            </>}
        </div>}
    </div>;
}
