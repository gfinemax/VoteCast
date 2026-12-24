import { onsite } from './paperIssue.js';
import { getExcludedMemberIds } from './storeHelpers.js';
import { getMeetingAgendas, buildTallyAudit, getThresholdLabel } from './tallyCalculations.js';
import { deriveBallots } from './storeWrittenVoteReconciliation.js';
import { configuredRule, evaluateQuorum } from './quorum.js';
import { buildDefaultDeclaration } from './voteCalculations.js';
import { electionGroups } from './electionManagement.js';
import { inspectCount } from './countSheet.js';
import { initialApproval, candidates } from './jointApproval.js';

// Whitelist only configuration. Never import a real snapshot, count, ballot or declaration.
export function rehearsalConfig(id, agendas, members, data) {
    const folder = agendas.find(a => a.id === id && a.type === 'folder');
    if (!folder) return null;
    const excluded = new Set(getExcludedMemberIds(data,id,agendas));
    return {
        meeting: { id, title:folder.title, type:'folder', order_index:folder.order_index,
            meeting_date:folder.meeting_date, quorum_rules:folder.quorum_rules,
            ...(folder.aggregate_written && {aggregate_written:true}) },
        items: getMeetingAgendas(agendas,id).map(({id,title,type,order_index,election_method,secret_ballot}) =>
            ({id,title,type,order_index,election_method,secret_ballot:!!secret_ballot})),
        members: members.filter(m => m.is_active !== false && !excluded.has(m.id))
            .map(({id,name,unit}) => ({id,name,unit})),
        positions: data.electionPositions?.[id] || []
    };
}

export function emptyPractice() {
    return { open:true, records:{}, papers:{}, counts:{}, confirmed:{}, current:null, submissions:{}, history:[] };
}

export function practiceAudit(config, practice) {
    const { meeting, members, items, positions } = config;
    const meetingId = meeting.id;
    const attendance = [], writtenVotes = [], mailElectionVotes = [];
    for (const { id } of members) {
        const entry = practice.records[id];
        if (!entry) continue;
        attendance.push({id,member_id:id,meeting_id:meetingId,type:entry.type,
            ballot_issued:practice.deskAt?entry.ballotIssued:entry.type==='direct' && entry.election,
            ratification_issued:practice.deskAt?entry.ratification:onsite(entry.type),
            proxy_name:entry.type==='proxy'?(practice.deskAt ? entry.proxyName || '' : '연습 대리인'):'',has_election:entry.election});
        for (const item of items) {
            const choice = practice.papers[item.id]?.[id];
            if (!choice || item.secret_ballot || (meeting.aggregate_written && item.type!=='election')) continue;
            const election = item.type === 'election';
            if (election ? (!entry.election || entry.type==='direct') : entry.type!=='written') continue;
            (election ? mailElectionVotes : writtenVotes).push({meeting_id:meetingId,member_id:id,agenda_id:item.id,choice});
        }
    }
    const agendas = [meeting,...items.map(item => {
        const counts = practice.counts[item.id];
        const decision=practice.confirmed[item.id];
        return {...item, onsite_yes:counts?.yes || 0, onsite_no:counts?.no || 0, onsite_abstain:counts?.abstain || 0,
            vote_snapshot:decision?.votes ? decision : null};
    })];
    const data = {agendas,meetingId,members,attendance,writtenVotes,mailElectionVotes,
        voteData:{electionPositions:{[meetingId]:positions}}};
    const derived = deriveBallots(data);
    const audit = buildTallyAudit({...data,...derived});
    for (const row of audit.agendaResults) {
        // The desk counts mail participants before any practice responses exist.
        // Keep the missing-ballot error so attendance alone cannot confirm a result.
        if (practice.deskAt && row.isElection && !row.frozen && derived.ballotErrors[row.id]) {
            row.attendanceCount=audit.meetingStats.election;
            row.thresholdLabel=getThresholdLabel(row.agenda,row.attendanceCount,audit.electionAgendas);
            row.mismatch=row.totalVotes!==row.attendanceCount;
            row.result='대기';
        }
        // Lock legacy manual confirmations without inventing a field review.
        if (practice.confirmed[row.id]===true) {
            row.frozen=true;
            row.agenda={...row.agenda,vote_snapshot:{stats:{total:row.attendanceCount}}};
        }
    }
    const opening = evaluateQuorum('folder',audit.meetingStats,members.length,configuredRule(meeting));
    return {...audit,opening,errors:derived.ballotErrors};
}

export function practiceDeclaration(row, electionAgendas) {
    if (row.agenda.vote_snapshot?.declaration) return row.agenda.vote_snapshot.declaration;
    return buildDefaultDeclaration({
        agenda:row.agenda,effectiveTotalAttendance:row.attendanceCount,isElection:row.isElection,
        isSpecialVote:row.type==='twoThirds',isQuorumSatisfied:row.quorumSatisfied,
        votesYes:row.final.yes,votesNo:row.final.no,votesAbstain:row.final.abstain,electionAgendas
    });
}

// Keep the attendance and the result that were reviewed, even as the desk changes.
export function practiceSnapshot(row,audit) {
    const {direct,proxy,written}=audit.meetingStats;
    const onsite=audit.memberRows.filter(r=>r.hasElection && r.attendanceType==='direct').length;
    const total=row.attendanceCount;
    return {votes:row.final,onsite:row.onsite,fixed:row.fixed,resultLabel:row.result,
        declaration:practiceDeclaration(row,audit.electionAgendas),totalMembers:audit.activeMembers.length,
        stats:{total,direct:row.isElection?onsite:direct,proxy:row.isElection?0:proxy,
            fixedAttendanceCount:row.isElection?total-onsite:written,quorumRule:configuredRule(audit.meeting,row.agenda)}};
}

export function restorePractice(config,practice) {
    if (!Object.values(practice.confirmed).includes(true)) return practice;
    const audit=practiceAudit(config,practice);
    const confirmed={...practice.confirmed};
    for (const row of audit.agendaResults) {
        if (confirmed[row.id]===true) confirmed[row.id]=practiceSnapshot(row,audit);
    }
    return {...practice,confirmed};
}

// Scale the 40 direct / 5 proxy / 15 written example to the selected roster.
export function sampleAttendance({members,items}) {
    const size=members.length;
    const direct=Math.ceil(size*40/85);
    const written=Math.min(size-direct,Math.round(size*15/85));
    const proxy=Math.min(size-direct-written,Math.round(size*5/85));
    const hasElection=items.some(item=>item.type==='election');
    return Object.fromEntries(members.slice(0,direct+proxy+written).map(({id},i)=>{
        const type=i<direct?'direct':i<direct+proxy?'proxy':'written';
        return [id,{type,election:hasElection && type!=='proxy'}];
    }));
}

function contestOrder(config) {
    const map=new Map();
    const groups=electionGroups(config.items.filter(a=>a.type==='election'),config.positions);
    for (const group of groups) {
        const candidates=group.candidates.filter(c=>c.method!=='approval_majority');
        candidates.forEach((c,index)=>map.set(c.agenda.id,{index,size:candidates.length}));
    }
    return map;
}

export function samplePapers(config,practice) {
    const contests=contestOrder(config);
    const papers={...practice.papers};
    for (const [index,item] of config.items.entries()) {
        if (item.secret_ballot || (config.meeting.aggregate_written && item.type!=='election') || practice.confirmed[item.id]) continue;
        const contest=contests.get(item.id);
        const responses={...papers[item.id]};
        let ballot=0;
        for (const {id} of config.members) {
            const record=practice.records[id];
            if (!record || (item.type==='election' ? !record.election || record.type==='direct' : record.type!=='written')) continue;
            const yes=contest ? ballot%contest.size===contest.index : (ballot+index)%5!==4;
            if (!responses[id]) responses[id]=yes?'yes':'no';
            ballot++;
        }
        papers[item.id]=responses;
    }
    return papers;
}

export function sampleOnsite(row,stats) {
    if (row.jointApproval) {
        const counts=initialApproval(stats);
        for (const source of ['written','onsite']) candidates.forEach(({id},i)=>{
            const n=source==='written'?stats.fixedAttendanceCount:stats.onsite;
            const yes=Math.round(n*(0.8-i*0.17));
            counts[source+'_'+id+'_yes']=yes;
            counts[source+'_'+id+'_no']=n-yes;
        });
        return counts;
    }
    const n=stats.onsite;
    const contest=stats.contest;
    const yes=contest ? Math.floor(n/contest.size)+Number(n%contest.size>contest.index) : Math.round(n*0.8);
    const abstain=!contest && n>=10 ? 1 : 0;
    const writtenYes=Math.round(stats.fixedAttendanceCount*0.8);
    return {issued:n,returned:n,yes,no:n-yes-abstain,abstain,invalid:0,
        ...(stats.aggregateWritten && {writtenYes,writtenNo:stats.fixedAttendanceCount-writtenYes,writtenInvalid:0,writtenAbstain:0})};
}

// Adapt the rehearsal's local data to the same grid used by the live chair.
// This module never imports a session, repository or server action.
export function practiceBoard(config,practice,audit) {
    const contests=contestOrder(config);
    const attendance=audit.meetingStats;
    const electionDirect=audit.memberRows.filter(r=>r.hasElection && r.attendanceType==='direct').length;
    const rows={};
    for (const row of audit.agendaResults) {
        const {id,agenda,isElection}=row;
        const total=isElection?attendance.election:attendance.total;
        const direct=isElection?electionDirect:attendance.direct;
        const onsite=agenda.secret_ballot?total:isElection?direct:direct+attendance.proxy;
        const stats={total,direct,onsite,totalMembers:config.members.length,fixed:row.fixed,complete:!audit.errors[id],
            proxy:isElection?0:attendance.proxy,fixedAttendanceCount:isElection?total-direct:attendance.written,
            quorumRule:configuredRule(config.meeting,agenda),contest:contests.get(id)};
        if (config.meeting.aggregate_written && !isElection && !agenda.secret_ballot) stats.aggregateWritten=true;
        const basis=JSON.stringify([id,stats,practice.revisions?.[id] || 0]);
        const submitted=practice.submissions?.[id];
        const valid=submitted?.basis===basis && !row.frozen;
        rows[id]={rehearsal:true,jointApproval:row.jointApproval,revision:agenda.vote_revision,stats,basis,quorum:row.quorumSatisfied,
            needsRecheck:!!submitted && !valid && !row.frozen,
            seq:valid?submitted.seq:null,chairSubmitted:valid,counts:practice.counts[id] || null};
    }
    return {mode:'solo',active:true,duty:'chair',rows};
}

export function submitPractice(practice,audit,board,entries) {
    if (practice.open) throw new Error('출석 접수를 마감한 후 제출하세요.');
    const counts={...practice.counts}, submissions={...practice.submissions}, history=[...(practice.history || [])];
    for (const [id,entry] of Object.entries(entries)) {
        const row=audit.agendaResults.find(r=>String(r.id)===id);
        const server=board.rows[id];
        const checked=row && server && inspectCount(row,server,{...entry,values:entry.counts},audit.electionAgendas,audit.errors[id]);
        if (!checked?.submission) throw new Error('기준 또는 입력값이 바뀌었습니다. 표수를 확인하세요.');
        counts[id]=checked.submission.counts;
        const seq=history.length+1;
        submissions[id]={basis:server.basis,seq};
        history.push({id:seq,aid:row.id,at:new Date().toISOString(),actor:'리허설',duty:'chair',details:counts[id]});
    }
    return {counts,submissions,history};
}

export function decidePractice(practice,audit,board,id,checks,reason) {
    const row=audit.agendaResults.find(r=>r.id===id);
    const server=board.rows[id];
    const confirmed={...practice.confirmed}, history=[...(practice.history || [])], counts={...practice.counts};
    const revisions={...practice.revisions}, submissions={...practice.submissions};
    const event={id:history.length+1,aid:id,at:new Date().toISOString(),actor:'리허설'};
    if (row.frozen) {
        if (!reason?.trim()) throw new Error('취소 사유를 입력하세요.');
        if (confirmed[id]?.countReview) delete counts[id];
        delete confirmed[id];
        delete submissions[id];
        revisions[id]=(revisions[id] || 0)+1;
        history.push({...event,duty:'cancel',details:{reason:reason.trim(),votes:row.final}});
    } else {
        const {decision}=inspectCount(row,server,null,audit.electionAgendas,audit.errors[id]);
        if (practice.open || !decision || !checks?.original || !checks.witnessed || checks.sequence!==server.seq)
            throw new Error('최근 제출값의 원본 대조와 현장 검산을 확인하세요.');
        confirmed[id]={...decision.vote_snapshot,countReview:checks,number:(revisions[id] || 0)+1};
        history.push({...event,duty:'confirm',details:{votes:confirmed[id].votes,review:checks}});
    }
    return {confirmed,history,revisions,submissions,counts};
}

export function changeAttendance(practice, id, entry) {
    if (!practice.open || Object.keys(practice.confirmed).length) return practice;
    const records = {...practice.records};
    if (entry) records[id] = entry;
    else delete records[id];
    const papers = {};
    for (const [agendaId, choices] of Object.entries(practice.papers)) {
        papers[agendaId] = {...choices};
        delete papers[agendaId][id];
    }
    return {...practice,records,papers};
}
