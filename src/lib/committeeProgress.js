import { meetingReportStats, quorumReport } from './quorum.js';
import { writtenKey } from './writtenCounting.js';
import { paperTotals, usesPaperDesk } from './paperIssue.js';
import { currentCertificate } from './committee.js';

export function writtenProgress(report,id) {
    const open=report.items.filter(a=>!a.vote_snapshot);
    const pending=report.pending.get(id);
    if (pending==null || !report.items.length) return null;
    if (!pending) return {kind:'complete',label:'개표 완료',pending};
    if (open.some(a=>report.ballots.get(writtenKey(a.id,id))?.choice==='hold')) {
        return {kind:'hold',label:'원본 확인',pending};
    }
    return pending===open.length ? {kind:'empty',label:'전부 미입력',pending}
        : {kind:'partial',label:'일부 미입력',pending};
}

export function admissionReview(meeting,report,attendance,mailVotes) {
    const {roster,stats,byMember}=report;
    const quorum=quorumReport(meetingReportStats(meeting,meeting.items,stats,roster.length));
    const records=[...byMember.values()];
    const papers=usesPaperDesk(meeting.id) ? paperTotals(records) : null;
    const electionIds=new Set(meeting.items.filter(a=>a.type==='election').map(a=>a.id));
    const eligible=new Set(roster.map(m=>m.id));
    const conflicts=new Set(), seen=new Set(), mail=new Set();
    const proxyMissing=records.filter(r=>r.type==='proxy' && !r.proxy_name?.trim()).length;
    for (const r of attendance) {
        if (r.meeting_id!==meeting.id || !eligible.has(r.member_id)) continue;
        if (seen.has(r.member_id) || (r.ballot_issued && r.type!=='direct')) conflicts.add(r.member_id);
        seen.add(r.member_id);
    }
    for (const v of mailVotes) {
        if (v.meeting_id!==meeting.id || !electionIds.has(v.agenda_id) || !eligible.has(v.member_id)) continue;
        const r=byMember.get(v.member_id);
        const key=v.agenda_id+':'+v.member_id;
        if (!r?.has_election || r.type==='direct' || r.ballot_issued || mail.has(key)) conflicts.add(v.member_id);
        mail.add(key);
    }
    const checks=[
        ['개회 성원',quorum.q.included+' / '+quorum.q.target+'명',quorum.q.ready],
        ['대리인 성명 누락',proxyMissing+'명',!proxyMissing],
        ...(electionIds.size?[['우편·현장 중복 의심',conflicts.size+'명',!conflicts.size]]:[]),
        ...(papers?[
            ['선거용지 교부 미확인',papers.electionUnknown+'명',!papers.electionUnknown],
            ['추인용지 교부 미확인',papers.unknown+'명',!papers.unknown]
        ]:[])
    ];
    return {quorum,papers,checks,issues:checks.filter(([, ,ok])=>!ok).length};
}

export function stageProgress(meeting,report,status,board,opening,certificate,reviews) {
    const items=meeting.items;
    const pending=items.filter(a=>!a.vote_snapshot);
    const left=pending.filter(a=>{
        const row=board?.rows?.[a.id];
        if (!board?.enabled) return !a.ballot_sheet;
        return !row || row.needsRecheck || !(board.mode==='solo'?row.chairSubmitted:row.matched);
    }).length;
    const done=currentCertificate(certificate,items,opening,reviews);
    const written=report.registered.length-report.complete;
    return {
        register:status==='closed'?'접수 마감':status==='open'?'접수 중':'준비 중',
        count:report.aggregate?'무기명 생략':!report.items.length || !report.registered.length?'대상 없음':written?written+'명 남음':'입력 완료',
        entry:!items.length?'안건 없음':board?.unavailable?'조회 필요':!board?'확인 중':left?left+'건 남음':'입력 확인 완료',
        verify:!items.length?'안건 없음':pending.length?pending.length+'건 남음':'확정 완료',
        certificate:done?'발급 완료':certificate?'재확인 필요':!opening?'성원 보고 대기':'미발급'
    };
}

export const returnFields=[
    ['election','현장 선거용지','electionUnknown'],
    ['mail','우편 선거용지',null],
    ['ratification','제7호 추인용지','unknown']
];

export function compareReturn(issued,unknown,raw) {
    const valid=/^[0-9]{1,6}$/.test(String(raw));
    const diff=valid && !unknown ? Number(raw)-issued : null;
    const label=unknown?'교부 미확인 '+unknown+'명':raw==='' || raw==null?'미입력':!valid?'숫자 확인':
        diff===0?'일치':diff<0?'회수 부족':'회수 초과';
    return {diff,label,matched:diff===0};
}
