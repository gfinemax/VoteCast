'use client';

import { useEffect, useRef, useState } from 'react';
import { Calculator, Check, ChevronDown, ChevronRight, ChevronUp, Coffee, FileText, Flag, Folder, FolderOpen, Gavel, ImageIcon, Lock, Megaphone, Mic, Monitor, Pencil, PlaySquare, Plus, RefreshCw, Settings2, Users, Vote } from 'lucide-react';
import Link from 'next/link';
import { groupDecisionRows, isDecisionMaterial, pageRangeLabel, pastReportIds } from '@/lib/broadcast';

const icons = { intro:Megaphone, open:Gavel, greet:Mic, vote:Vote, count:Monitor, result:Monitor, quorum:Users, break:Coffee,
    end:Flag, slides:Monitor, video:PlaySquare, image:ImageIcon };

function MaterialStatus({ sync, syncError, refreshMaterials }) {
    const failed = sync?.failed || syncError;
    const time = sync?.checkedAt && new Date(sync.checkedAt).toLocaleTimeString('ko-KR',{hour12:false});
    return <div className="vc-row justify-between border-b border-slate-200 px-3 py-1.5 text-xs">
        <div>
            <span role="status" className={failed ? 'font-semibold text-rose-700' : 'font-semibold text-emerald-800'}>
                {sync?.busy ? '자료 동기화 중…' : failed ? '자료 동기화 확인 필요' : '자료 목록 동기화 완료'}
            </span>
            {time && <div className="tabular-nums text-slate-500">마지막 확인 {time}</div>}
        </div>
        <button className="vc-icon text-blue-700" type="button" aria-label="발표 자료 목록 새로고침"
            title="발표 자료 목록 새로고침" onClick={refreshMaterials} disabled={sync?.busy}>
            <RefreshCw size={16} className={sync?.busy ? 'animate-spin' : ''}/>
        </button>
    </div>;
}

export default function Rundown({ meeting, rows, selected, work, live, connected, choose, edit, manage, tallyUrl, sync, syncError, refreshMaterials,
    manageReports, addMaterial, reorder, moving, renameFolder }) {
    const [expanded,setExpanded] = useState({});
    const [folded,setFolded] = useState({});
    const list = useRef(null);
    useEffect(()=>{
        const node = list.current;
        const target = node.querySelector('.vc-current') || node.querySelector('[aria-pressed=true]');
        if (!target) return;
        const box = target.getBoundingClientRect();
        const bounds = node.getBoundingClientRect();
        if (box.top < bounds.top || box.bottom > bounds.bottom) {
            node.scrollTop += box.top - bounds.top - bounds.height / 2;
        }
    },[live?.id,meeting?.id]);
    const current = selected?.ratificationIntro || selected?.memberNotice ? null : selected?.agenda?.id ?? rows.find(r=>r.id===selected?.after)?.agenda?.id ?? work?.id;
    const liveRow = rows.find(row=>row.id===live?.id);
    const past = pastReportIds(rows,live?.id);
    const materials = new Map();
    for (const row of rows) {
        if (!isDecisionMaterial(row)) continue;
        if (!materials.has(row.after)) materials.set(row.after,[]);
        materials.get(row.after).push(row);
    }
    function addButton(anchor) {
        return <button className="vc-row vc-add-material" disabled={moving} onClick={()=>addMaterial(anchor)}>
            <Plus size={15}/>발표 자료 추가
        </button>;
    }
    function renderCueFolder(row) {
        const id = row.id;
        const name = row.folderName || row.label;
        const children = row.folderName
            ? rows.filter(child=>child.id===id || child.after===id)
            : rows.filter(child=>child.report?.id===row.report.id);
        const active = children.some(child=>child.id===live?.id);
        const prepared = children.some(child=>child.id===selected?.id);
        const open = expanded[id] ?? (active || prepared);
        const files = children.filter(child=>child.kind==='slides').length;
        const state = active ? 'vc-current' : prepared ? 'vc-selected' : past.has(row.report?.id) ? 'vc-past' : '';
        return <div key={row.id}>
            <div className={'vc-group vc-report '+state}>
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left" title={name}
                    onClick={()=>{setExpanded({...expanded,[id]:true});choose(row);}}>
                    {open ? <FolderOpen size={16}/> : <Folder size={16}/>}
                    <span className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">{name}</span>
                    {!open && files>0 && <span className="shrink-0 text-xs text-blue-700">자료 {files}</span>}
                    {!open && active && <span className="vc-live-tag">{connected?'● LIVE':'선택됨'}</span>}
                    {!open && !active && prepared && <span className="shrink-0 text-xs text-blue-700">준비</span>}
                </button>
                {row.folderName && <button className="p-1 text-slate-500" title="폴더 이름 변경" aria-label={name+' 폴더 이름 변경'}
                    aria-haspopup="dialog" onClick={()=>renameFolder(row)}><Pencil size={15}/></button>}
                <button className="p-1" aria-expanded={open} aria-label={(row.folderName || row.body)+(open?' 접기':' 펼치기')}
                    onClick={()=>setExpanded({...expanded,[id]:!open})}>
                    {open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}
                </button>
            </div>
            {open && <>
                {children.map(renderRow)}
                {addButton(row)}
            </>}
        </div>;
    }
    function renderFolder({id,label,children,count,unit='건'}) {
        const intro = children.find(row=>row.memberIntro && !row.custom);
        const open = !(folded[id] ?? (id==='member-notices' && !selected?.memberNotice && !liveRow?.memberNotice));
        const active = !open && children.some(row=>row.id===live?.id);
        const prepared = !open && children.some(row=>row.id===selected?.id);
        return <div key={id}>
            <div className={'vc-group '+(active?'vc-current':prepared?'vc-selected':'')}>
                <button className="vc-row min-w-0 flex-1 text-left" aria-expanded={intro?undefined:open}
                    onClick={()=>{
                        setFolded({...folded,[id]:intro?false:open});
                        if (intro) choose(intro);
                    }}>
                    {open?<FolderOpen size={17}/>:<Folder size={17}/>}
                    <span className="break-keep font-semibold">{label}</span>
                    <span className="mr-auto shrink-0 text-xs text-slate-500">{count>0 && count+unit}</span>
                    {active ? <span className="vc-live-tag">{connected?'● LIVE':'선택됨'}</span>
                        : prepared && <span className="text-xs text-blue-700">준비</span>}
                    {!intro && <span className="p-1">{open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}</span>}
                </button>
                {intro && <button className="p-1" aria-expanded={open} aria-label={label+(open?' 접기':' 펼치기')}
                    onClick={()=>setFolded({...folded,[id]:open})}>
                    {open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}
                </button>}
            </div>
            {open && <div className="ml-3 border-l border-slate-200">{children.map(renderRow)}</div>}
        </div>;
    }
    function renderRow(row) {
        const item = row.agenda;
        const reportTitle = row.report && !row.custom && row.kind==='notice';
        const intro = (row.ratificationIntro || row.memberIntro) && !row.custom;
        const isGroup = item && !row.custom && row.kind==='slides';
        const files = materials.get(isGroup || intro ? row.id : row.after);
        const material = isDecisionMaterial(row);
        const addAfter = (isGroup || intro) && !files ? row : material && row===files.at(-1) ? rows.find(r=>r.id===row.after) : null;
        const isChild = item || (row.custom && rows.find(r=>r.id===row.after)?.agenda);
        const key = row.custom || row.report || row.memberNotice ? row.kind : row.id.split(':').at(-1);
        const Icon = material ? FileText : intro ? Monitor : icons[key] || Megaphone;
        const active = row.id === live?.id;
        const prepared = selected?.id===row.id;
        const attachment = row.custom && row.kind==='slides';
        const status = active ? <span className="vc-live-tag">{connected?'● LIVE':'선택됨'}</span>
            : prepared ? <span className="ml-auto shrink-0 text-xs text-blue-700">준비</span> : null;
        const open = isChild && (expanded[isChild.id] ?? (current===isChild.id || live?.agendaId===isChild.id));
        return <div key={row.id}>
            {isGroup && <div className={'vc-group '+(current===item.id?'vc-selected':'')}>
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={()=>{
                    setExpanded({...expanded,[item.id]:true});
                    choose(row);
                }}>
                    {open?<FolderOpen size={17}/>:<Folder size={17}/>}
                    <span className="vc-agenda-title">{item.title}</span>
                    {item.vote_snapshot && <Check className="ml-auto text-emerald-600" size={15}/>}
                </button>
                <button className="p-1" aria-label={open?'안건 접기':'안건 펼치기'} onClick={()=>setExpanded({...expanded,[item.id]:!open})}>
                    {open?<ChevronDown size={15}/>:<ChevronRight size={15}/>}
                </button>
            </div>}
            {(!isChild || open) && <div className={'vc-cue '+(material?'vc-material ':'')+(isChild || row.report || row.ratificationIntro || row.section==='opening'?'vc-child ':'')+(active?'vc-current':prepared?'vc-selected':past.has(row.report?.id)?'vc-past':'')}>
                <button className={'flex min-w-0 flex-1 text-left '+(attachment?'flex-col gap-1':'items-center gap-2.5')} onClick={()=>choose(row)} aria-pressed={prepared} title={row.label}>
                    {attachment ? <>
                        <span className="line-clamp-2 break-keep [overflow-wrap:anywhere]">{row.label}</span>
                        <span className="flex flex-wrap items-center gap-1 text-xs tabular-nums">
                            <span className="inline-flex items-center gap-1 whitespace-nowrap"><Icon size={14}/>{pageRangeLabel(row.page || 1,row.endPage)}</span>
                            {status}
                        </span>
                    </> : <>
                        {row.kind==='result' && !item?.vote_snapshot ? <Lock size={15}/> : <Icon size={16}/>}
                        <span className={row.report || row.memberNotice?'break-keep [overflow-wrap:anywhere]':'truncate'}>{reportTitle?'보고 제목':intro?'안건 설명':row.folderName?row.label+' 화면':row.label}</span>
                        {status}
                    </>}
                </button>
                {row.custom && <button aria-label="자료 편집" title="자료 편집" disabled={moving} className="p-1 text-slate-500" onClick={()=>edit(row)}><Pencil size={14}/></button>}
                {material && files.length>1 && <div className="vc-row w-full justify-end pb-1 text-xs text-slate-500">
                    <button aria-label={row.title+' 위로 이동'} title="위로 이동" disabled={moving || row===files[0]}
                        onClick={()=>reorder(row.id,-1)}><ChevronUp size={16}/></button>
                    <button aria-label={row.title+' 아래로 이동'} title="아래로 이동" disabled={moving || row===files.at(-1)}
                        onClick={()=>reorder(row.id,1)}><ChevronDown size={16}/></button>
                </div>}
            </div>}
            {(open || row.ratificationIntro || row.memberIntro) && addAfter && addButton(addAfter)}
        </div>;
    }
    return <aside className="vc-rundown">
        <div className="vc-row px-4 py-3">
            <h2 className="mr-auto text-lg font-semibold">진행 순서</h2>
            <button className="vc-icon" title="총회 및 안건 관리" aria-label="총회 및 안건 관리" onClick={manage}><Settings2 size={18}/></button>
            <button className="vc-icon text-blue-700" title="안내 및 자료 추가" aria-label="안내 및 자료 추가" disabled={!meeting} onClick={()=>edit()}><Plus size={20}/></button>
        </div>
        {refreshMaterials && <MaterialStatus {...{sync,syncError,refreshMaterials}}/>}
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-2">
            {!meeting && <button className="vc-small w-full" onClick={manage}>총회 추가</button>}
            {['opening','reports','decisions','closing'].map(section=>{
                const group = rows.filter(row=>row.section===section);
                const reports = section==='reports';
                const heading = reports ? '보고안건' : section==='decisions' ? '의결안건' : null;
                const items = reports ? meeting?.report_items || [] : group.filter(row=>row.agenda && !row.custom && row.kind==='slides');
                if (!meeting || (!heading && !group.length)) return null;
                const entries = section==='decisions' ? groupDecisionRows(meeting.id,group) : group;
                return <div key={section}>
                    {heading && <div className="vc-row mt-1 rounded-md bg-slate-100 px-2 py-1 font-bold text-slate-700">
                        <button className="vc-row flex-1 py-2" aria-expanded={!folded[section]}
                            onClick={()=>setFolded({...folded,[section]:!folded[section]})}>
                            {folded[section]?<ChevronRight size={15}/>:<ChevronDown size={15}/>}
                            {heading} <span className="text-xs text-slate-500">{items.length}</span>
                            {folded[section] && group.some(row=>row.id===live?.id) && <span className="vc-live-tag">{connected?'● LIVE':'선택됨'}</span>}
                        </button>
                        <button className="rounded px-2 py-1 text-xs text-blue-700 hover:bg-blue-100" aria-label={heading+' 관리'}
                            onClick={reports?manageReports:manage}>관리</button>
                    </div>}
                    {!folded[section] && entries.map(row=>{
                        if (row.children) return renderFolder(row);
                        if (section==='opening') return row.custom ? null : renderCueFolder(row);
                        if (!row.report) return renderRow(row);
                        return !row.custom && row.kind==='notice' ? renderCueFolder(row) : null;
                    })}
                </div>;
            })}
        </div>
        <div className="space-y-2 p-3">
            <button className="vc-small w-full justify-center" onClick={manage}><Settings2 size={15}/>총회 · 안건 관리</button>
            <Link target="_blank" href={tallyUrl} className="vc-tally"><Calculator size={18}/>선거 관리 · 검산 및 확인서<ChevronRight size={16} className="ml-auto"/></Link>
        </div>
    </aside>;
}
