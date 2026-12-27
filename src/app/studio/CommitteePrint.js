'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { currentCertificate, decisionKey, openingSummary } from '@/lib/committee';
import { getThresholdLabel } from '@/lib/tallyCalculations';
import { meetingGroups } from '@/lib/broadcast';
import { fetchAgendas, fetchSystemSettings } from '@/lib/votecastRepository';
import { approvalReportRows } from '@/lib/jointApproval';
import preview from './CommitteePrint.module.css';

export const koreanTime = value => value ? new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}) : '기록 없음';

const styles = `
*{box-sizing:border-box}
body{margin:0;color:#111827;font:12pt/1.5 "Malgun Gothic",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
article{margin:auto;padding:0;break-after:page}
article:last-child{break-after:auto}
header,footer{display:flex;justify-content:space-between;gap:10mm;font-size:10pt;font-weight:600}
header{border-bottom:2px solid;padding-bottom:3mm}
footer{border-top:1px solid #64748b;margin-top:7mm;padding-top:3mm;break-inside:avoid}
h1{font-size:22pt;line-height:1.3;margin:6mm 0;text-align:center}
h2{font-size:15pt;margin:6mm 0 2mm}
p{margin:3mm 0}
section{display:flex;border:1px solid #64748b;text-align:center;break-inside:avoid}
section div{flex:1;padding:2mm;border-right:1px solid #94a3b8}
section div:last-child{border:0}
section b{display:block;font-size:19pt}
blockquote{text-wrap:balance;white-space:pre-line;font-size:23pt;font-weight:600;line-height:1.55;margin:6mm 0}
.chair-script{border:1px solid #94a3b8;border-radius:3mm;padding:5mm 6mm;text-align:center;break-inside:avoid}
.chair-script h2{margin:0 0 4mm;font-size:14pt;color:#334155}
.chair-script blockquote{margin:0;font-size:19pt;line-height:1.5;font-weight:500}
.chair-script p{margin:0;text-wrap:balance}
.chair-script p span{display:inline-block;max-width:100%}
.chair-script p+p{margin-top:3mm}
.chair-script p:last-child{font-weight:700;font-size:20pt}
table{border-collapse:collapse;width:100%;font-size:10pt}
th,td{border:1px solid #64748b;padding:2mm;text-align:center}
td:first-child{text-align:left;width:37%}
tr,.sign{break-inside:avoid}
.sign{padding:3mm 0;text-align:right}
.sign p{margin:10mm 0}
.roster th{white-space:nowrap}
.roster td:last-child{white-space:nowrap}
.results{font-size:9pt;line-height:1.25}
.results small{font-size:8pt}
.results th,.results td{padding:1mm}
.results td:first-child{width:45%}
.results tr{break-inside:avoid}
.certificate blockquote{font-size:17pt}
small{display:block;font-size:9pt}
@media screen{
    body{background:#e9eef5;padding:12px}
    article{background:white;padding:12mm;zoom:var(--paper-scale,1);box-shadow:0 1px 5px #0f172a26}
    article+article{margin-top:12px}
}
@media print{article{width:100%!important;min-height:0!important}}
`;

function Figures({values}) {
    return <section>{Object.entries(values).map(([key,n])=><div key={key}>{key}<b>{n}</b></div>)}</section>;
}

function Opening({doc}) {
    const {stats:s}=doc;
    const q=openingSummary(s);
    return <>
        <Figures values={{재적:s.totalMembers,직접:s.direct,대리:s.proxy,서면:q.written,'인정 출석':q.included}}/>
        <p>개회 기준 {q.target}명 이상 · {q.ready?'충족':(q.target-q.included)+'명 부족'}</p>
        <blockquote>{q.text}</blockquote>
    </>;
}

function CertificateReview({doc}) {
    return <>
        <p>조회 시점의 검토 자료입니다. 공식 발급 및 서명·날인에는 사용할 수 없습니다.</p>
        <p>개최 일시　{doc.held || '미등록'}　　장소　{doc.place || '미등록'}</p>
        <p>{doc.members.map(m=>m.role+' '+(m.name || '미등록')).join('　')}</p>
        {doc.opening ? <Opening doc={doc.opening}/> : <p>개회 성원 보고 미저장</p>}
        <table className="results"><thead>
            <tr><th colSpan={6}>선관위 확인서 · 검토용 (공식 발급본 아님)</th></tr>
            <tr>{['안건','참석','찬성·득표','반대·미선택','기권·무효','결과'].map(h=><th key={h}>{h}</th>)}</tr>
        </thead><tbody>{doc.rows.map(r=><tr key={r.key??r.id}>
            <td>{r.title}</td>
            {r.frozen ? <>
                <td>{r.attendanceCount}</td><td>{r.final.yes}</td><td>{r.final.no}</td><td>{r.final.abstain}</td>
                <td>{r.result}{r.mismatch && ' · 검산 필요'}</td>
            </> : <td colSpan={5}>미확정</td>}
        </tr>)}</tbody></table>
    </>;
}

function Certificate({doc,section}) {
    const changes=doc.finalResults.filter(r=>r.snapshot.number>1);
    if (section === 0) return <>
        <h2>{doc.meetingDetails.title}</h2>
        <p>개최 일시　{doc.meetingDetails.heldAt || '_________________'}</p>
        <p>개최 장소　{doc.meetingDetails.location || '_________________'}</p>
        <h2>개회 성원 · {koreanTime(doc.opening.confirmedAt)}</h2>
        <Opening doc={doc.opening}/>
        <h2>안건 처리 현황</h2>
        <p>총 {doc.finalResults.length}건 확정 · 정정 후 재확정 {changes.length}건</p>
        <p>안건별 참석 인원과 결과는 각 안건을 확정한 시점의 기록입니다.</p>
    </>;
    if (section === 1) return <>
        <table className="results"><thead><tr>{['안건 / 의결 기준','참석','찬성·득표','반대·미선택','기권·무효','결과'].map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{doc.finalResults.flatMap(approvalReportRows).map(r=><tr key={r.key??r.id}><td>{r.title}<small>{r.snapshot.result==='ADJOURNED'?'성원 미달':r.thresholdLabel}</small></td>
                <td>{r.attendanceCount}</td><td>{r.final.yes}</td><td>{r.final.no}</td><td>{r.final.abstain}</td>
                <td>{r.result} · {r.snapshot.number || 1}차<small>{koreanTime(r.snapshot.timestamp)}</small><small>{r.resultReason}</small></td></tr>)}</tbody></table>
    </>;
    return <>
        {doc.electionReviews?.map(r=><p key={r.position}><b>{r.position} 판정 근거</b>　{r.note}</p>)}
        {changes.length>0 && <h2>정정 내역</h2>}
        {changes.map(r=><p key={r.id}>{r.title} · {r.snapshot.number}차　{r.snapshot.correctionReason}</p>)}
        <div className="sign"><p>위 성원 및 개표 결과를 확인합니다.</p>
            {doc.committeeMembers.map((m,i)=><p key={i}>{m.role}　{m.name || '____________'}　　　 (서명 또는 인)</p>)}
            <p>선거관리위원회　　　 (직인)</p></div>
    </>;
}

function Decision({item,meeting}) {
    const s=item.vote_snapshot;
    if (s.result==='JOINT_APPROVAL') return <div className="chair-script">
        <h2>의장 선포문</h2>
        <blockquote>{s.declaration.split(/\r?\n/).map((line,i)=><p key={i}>
            {line.split(/(?<=\.) /).map((sentence,j)=><span key={j}>{j>0?' ':''}{sentence}</span>)}
        </p>)}</blockquote>
    </div>;
    const rule=getThresholdLabel(item,s.stats.total,meeting.items.filter(a=>a.type==='election'));
    return <>
        <Figures values={{'총 참석':s.stats.total,[item.type==='election'?'득표·찬성':'찬성']:s.votes.yes,
            [item.type==='election'?'미선택·반대':'반대']:s.votes.no,'기권 / 무효':s.votes.abstain}}/>
        {s.stats.aggregateWritten && <p>무기명 서면결의　찬성 {s.fixed.yes} · 반대 {s.fixed.no} · 무효 {s.writtenInvalid} · 기권 {s.fixed.abstain-s.writtenInvalid}
            <br/>현장　찬성 {s.onsite.yes} · 반대 {s.onsite.no} · 무효 {s.sheet.invalid} · 기권 {s.onsite.abstain-s.sheet.invalid}</p>}
        <p>{['ADJOURNED','WITHDRAWN'].includes(s.result)?'처리 결과':rule}　<b>{s.resultLabel}</b></p>
        <h2>의장 선포문</h2><blockquote style={{fontSize:(s.declaration || '').length>240?'15pt':(s.declaration || '').length>140?'19pt':'23pt'}}>{s.declaration}</blockquote>
    </>;
}

// Roster pages are optional, private point-in-time extracts, never part of saved documents.
export default function CommitteePrint({meeting,request,close}) {
    const {kind,doc,items=[],roster}=request;
    const review=kind==='review';
    const portrait=kind==='certificate' || review;
    const sections=['선관위 확인서','안건별 확정 기록','선거관리위원 확인'];
    const pages=roster ? Array.from({length:Math.ceil(roster.length/10)},(_,i)=>roster.slice(i*10,i*10+10)) :
        kind==='certificate' ? sections.map(()=>null) : items.length ? items : [null];
    const title={roster:'성원 보고서 상세 명부 · 내부용',opening:'성원 보고서',decision:'의결 결과 보고서',certificate:'선관위 확인서',review:'선관위 확인서 · 검토용'}[kind];
    const dialog=useRef(null);
    const [frame,setFrame]=useState(null);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [scale,setScale]=useState('page');
    useLayoutEffect(()=>{
        const node=dialog.current;
        node.showModal();
        return ()=>node.close();
    },[]);
    useLayoutEffect(()=>{
        if (!frame) return;
        const root=frame.contentDocument.documentElement;
        const sheet=frame.contentDocument.querySelector('article');
        if (!sheet) return;
        // Measure unscaled paper in the iframe. Only the screen stylesheet uses
        // this value, so changing the preview never scales the printed A4 sheet.
        function fit() {
            const width=(root.clientWidth-26)/sheet.offsetWidth;
            const height=(root.clientHeight-26)/sheet.offsetHeight;
            const ratio=scale==='page' ? Math.min(width,height) : scale==='width' ? width : Number(scale);
            root.style.setProperty('--paper-scale',String(Math.max(0.1,ratio)));
        }
        fit();
        const observer=new ResizeObserver(fit);
        observer.observe(root);
        observer.observe(frame);
        return ()=>observer.disconnect();
    },[frame,scale,portrait,pages.length]);
    async function print() {
        setBusy(true);
        try {
            const [agendas,settings]=await Promise.all([fetchAgendas(),fetchSystemSettings()]);
            if (agendas.error || settings.error) throw new Error('최신 확정 기록을 확인할 수 없습니다.');
            const latest=meetingGroups(agendas.data).find(m=>m.id===meeting.id);
            const data=settings.data.vote_data;
            const opening=data.openingReports?.[meeting.id];
            const certificate=data.tallyConfirmations?.[meeting.id];
            if (!latest || (kind==='opening' && opening?.confirmedAt!==doc.confirmedAt)
                || (review && (opening?.confirmedAt!==doc.opening?.confirmedAt || latest.items.length!==doc.items.length
                    || latest.items.some((item,i)=>decisionKey(item)!==decisionKey(doc.items[i]))))
                || (kind==='certificate' && (certificate?.confirmedAt!==doc.confirmedAt || !currentCertificate(doc,latest.items,opening,data.electionReviews?.[meeting.id] || [])))
                || items.some(a=>!latest.items.some(x=>decisionKey(x)===decisionKey(a)))) {
                throw new Error('확정 내용이 바뀌었습니다. 미리보기를 닫고 최신본을 선택하세요.');
            }
            frame.contentWindow.print();
        } catch(e) { setError(e.message); }
        finally {setBusy(false);}
    }
    return <dialog className={preview.dialog} ref={dialog} onCancel={close} aria-modal="true" aria-label={title}>
        <div className={preview.toolbar}>
            <h2>{title}</h2>
            <select aria-label="미리보기 배율" value={scale} onChange={e=>setScale(e.target.value)}>
                <option value="page">한 쪽 맞춤</option>
                <option value="width">너비 맞춤</option>
                <option value="1">100%</option>
                <option value="1.25">125%</option>
            </select>
            <button type="button" className={preview.print} disabled={!frame || busy || !!error} onClick={print}>
                <Printer size={17}/>{busy?'확정 기록 확인 중…':'인쇄 / PDF 저장'}
            </button>
            <button type="button" className={preview.close} aria-label="닫기" onClick={close}><X size={20}/></button>
        </div>
        {error && <p role="alert" className={preview.error}>{error}</p>}
        <iframe title={title} srcDoc={'<!doctype html><html lang="ko"><head><title>'+title+'</title></head><body></body></html>'}
            onLoad={e=>setFrame(e.currentTarget)}/>
        {frame && createPortal(<>
            <style>{styles+'@page{size:A4 '+(portrait?'portrait':'landscape')+';margin:12mm}'}</style>
            {pages.map((item,index)=>{
                const snap=item?.vote_snapshot;
                const number=review ? '미발급 자료' : roster ? (index+1)+' / '+pages.length : snap ? meeting.id+'-'+item.id+'-'+(snap.number||1) : doc.documentNumber || doc.confirmedAt;
                return <article key={number+'-'+index} className={portrait?'certificate':''} style={{width:portrait?'210mm':'297mm',minHeight:portrait?'297mm':'210mm'}}>
                    <header><span>{doc?.title || doc?.meetingDetails?.title || meeting.title}</span><span>{snap?.result==='JOINT_APPROVAL'?'투표 결과 보고 · 의장용':title} · {number}</span></header>
                    <h1>{review?title:portrait?sections[index]:snap?.title || item?.title || title}</h1>
                    {review ? <CertificateReview doc={doc}/> : roster ? <>
                        <p>조회 조건에 해당하는 {roster.length}명 · 개인정보 포함 · 외부 배포 금지</p>
                        <table className="roster"><thead><tr>{request.headers.map(h=><th key={h}>{h}</th>)}</tr></thead>
                            <tbody>{item.map((row,i)=><tr key={i}>{row.map((value,j)=><td key={j} style={{width:j===0?'21%':undefined}}>{value}</td>)}</tr>)}</tbody></table>
                    </> : snap ? <Decision item={item} meeting={meeting}/> : portrait ? <Certificate doc={doc} section={index}/> : <Opening doc={doc}/>}
                    <footer><span>선거관리위원회　{snap?.number>1?'정정본 · '+snap.number+'차 확정':''}</span>
                        <span>{roster || review?'조회':'확정'} {koreanTime(review ? doc.createdAt : snap?.timestamp || doc?.confirmedAt)}</span></footer>
                </article>;
            })}
        </>,frame.contentDocument.body)}
    </dialog>;
}
