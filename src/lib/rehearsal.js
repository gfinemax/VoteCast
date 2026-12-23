import { getExcludedMemberIds } from './storeHelpers.js';
import { getMeetingAgendas, buildTallyAudit } from './tallyCalculations.js';
import { deriveBallots } from './storeWrittenVoteReconciliation.js';
import { configuredRule, evaluateQuorum } from './quorum.js';
import { buildDefaultDeclaration } from './voteCalculations.js';

// Whitelist only configuration. Never import a real snapshot, count, ballot or declaration.
export function rehearsalConfig(id, agendas, members, data) {
    const folder = agendas.find(a => a.id === id && a.type === 'folder');
    if (!folder) return null;
    const excluded = new Set(getExcludedMemberIds(data,id,agendas));
    return {
        meeting: { id, title:folder.title, type:'folder', order_index:folder.order_index,
            meeting_date:folder.meeting_date, quorum_rules:folder.quorum_rules },
        items: getMeetingAgendas(agendas,id).map(({id,title,type,order_index,election_method,secret_ballot}) =>
            ({id,title,type,order_index,election_method,secret_ballot:!!secret_ballot})),
        members: members.filter(m => m.is_active !== false && !excluded.has(m.id))
            .map(({id,name,unit}) => ({id,name,unit})),
        positions: data.electionPositions?.[id] || []
    };
}

export function emptyPractice() {
    return { open:true, records:{}, papers:{}, counts:{}, confirmed:{}, current:null };
}

export function practiceAudit(config, practice) {
    const { meeting, members, items, positions } = config;
    const meetingId = meeting.id;
    const attendance = [], writtenVotes = [], mailElectionVotes = [];
    for (const { id } of members) {
        const entry = practice.records[id];
        if (!entry) continue;
        attendance.push({id,member_id:id,meeting_id:meetingId,type:entry.type,
            proxy_name:entry.type==='proxy'?'연습 대리인':'',has_election:entry.election});
        for (const item of items) {
            const choice = practice.papers[item.id]?.[id];
            if (!choice || item.secret_ballot) continue;
            const election = item.type === 'election';
            if (election ? (!entry.election || entry.type==='direct') : entry.type!=='written') continue;
            (election ? mailElectionVotes : writtenVotes).push({meeting_id:meetingId,member_id:id,agenda_id:item.id,choice});
        }
    }
    const agendas = [meeting,...items.map(item => {
        const counts = practice.counts[item.id];
        return {...item, onsite_yes:counts?.yes || 0, onsite_no:counts?.no || 0, onsite_abstain:counts?.abstain || 0};
    })];
    const data = {agendas,meetingId,members,attendance,writtenVotes,mailElectionVotes,
        voteData:{electionPositions:{[meetingId]:positions}}};
    const derived = deriveBallots(data);
    const audit = buildTallyAudit({...data,...derived});
    const opening = evaluateQuorum('folder',audit.meetingStats,members.length,configuredRule(meeting));
    return {...audit,opening,errors:derived.ballotErrors};
}

export function practiceDeclaration(row, electionAgendas) {
    return buildDefaultDeclaration({
        agenda:row.agenda,effectiveTotalAttendance:row.attendanceCount,isElection:row.isElection,
        isSpecialVote:row.type==='twoThirds',isQuorumSatisfied:row.quorumSatisfied,
        votesYes:row.final.yes,votesNo:row.final.no,votesAbstain:row.final.abstain,electionAgendas
    });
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
