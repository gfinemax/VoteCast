import test from 'node:test';
import assert from 'node:assert/strict';
import { CANCEL_REASON, cancelDecisionFields, certificateDraft, decisionDeclaration, currentCertificate, checkSheet, openingSummary } from '../src/lib/committee.js';
import { electionGroups, isSecretElection, mixedBallotGroup, mailPayload, mailProblem, mailStatus } from '../src/lib/electionManagement.js';
import { deriveBallots } from '../src/lib/storeWrittenVoteReconciliation.js';
import { writtenReport, writtenCells } from '../src/lib/writtenCounting.js';
import { getElectionAgendaValidationStats } from '../src/lib/voteCalculations.js';
import { buildTallyAudit } from '../src/lib/tallyCalculations.js';

test('cancellation records an automatic note without reusing a previous explanation',()=>{
    const basic={id:27,vote_snapshot:null};
    const logged={...basic,correction_reason:CANCEL_REASON};
    assert.match(CANCEL_REASON,/사유 미입력/);
    assert.deepEqual(cancelDecisionFields({id:27,correction_reason:'이전 기록'}),logged);
    assert.deepEqual(cancelDecisionFields({id:27,correction_reason:null},'dual'),logged);
    assert.deepEqual(cancelDecisionFields({id:27},'solo'),logged);
    assert.deepEqual(cancelDecisionFields({id:27}),basic);
});

test('meeting certificate defaults update stale drafts without changing results or signed copies',()=>{
    const date='2026년 12월 26일';
    const defaults={revision:1,committeeMembers:[{role:'선거관리위원장',name:'새 위원장'}],certificateDate:date,heldAt:date};
    const draft={committeeMembers:[{name:'이전 위원장'}],manualResults:{26:{yes:0}},
        meetingDetails:{location:'회의실',certificateDate:'2026년 12월 23일',heldAt:'2026년 12월 23일'}};
    const fresh=certificateDraft(null,null,defaults);
    assert.equal(fresh.meetingDetails.certificateDate,date);
    const updated=certificateDraft(null,draft,defaults);
    assert.deepEqual(updated.committeeMembers,defaults.committeeMembers);
    assert.deepEqual(updated.meetingDetails,{location:'회의실',certificateDate:date,heldAt:date});
    assert.equal(updated.manualResults,draft.manualResults);
    const edited={...updated,committeeMembers:[{name:'수정한 위원장'}]};
    assert.equal(certificateDraft(null,edited,defaults),edited);
    assert.equal(certificateDraft(draft,null,defaults),draft);
    assert.equal(certificateDraft(null,draft,undefined),draft);
});

test('opening recognition uses the meeting rule and preserves the earlier denominator',()=>{
    const stats={totalMembers:85,direct:37,proxy:5,fixedAttendanceCount:37};
    assert.equal(openingSummary(stats).included,79);
    const result=openingSummary({...stats,quorumRule:{target:'majority',direct:20,proxy:false,written:false}});
    assert.equal(result.included,37);
    assert.doesNotMatch(result.text,/성원이 되었/);
    const opening={confirmedAt:'now'};
    const snapshot={number:1,stats:{total:71},declaration:'reports 71',timestamp:'then'};
    const doc={opening,finalResults:[{id:2,snapshot}]};
    assert.ok(currentCertificate(doc,[{id:2,vote_snapshot:snapshot}],opening));
    assert.ok(!currentCertificate(doc,[{id:2,vote_snapshot:{...snapshot,number:2}}],opening));
    assert.ok(!currentCertificate(doc,[{id:2,vote_snapshot:null}],opening));
});

test('special declarations include the reason without a stale normal outcome',()=>{
    const text=status=>decisionDeclaration(status,'조건','안건',71,{yes:63,no:8,abstain:0},'원안');
    assert.equal(text('normal'),'원안');
    assert.match(text('withdrawn'),/철회.*\n사유: 조건/);
    assert.match(text('adjourned'),/71명.*유회/);
    assert.match(text('conditional_approved'),/찬성 63표, 반대 8표.*조건부 가결.*\n조건 및 사유: 조건/);
});

test('issued, returned and classified amounts are independently validated',()=>{
    const sheet={issued:42,returned:42,invalid:1};
    const votes={yes:33,no:7,abstain:2};
    assert.equal(checkSheet(sheet,42,votes),'');
    assert.match(checkSheet(sheet,42,{...votes,yes:32}),/1표 부족/);
    assert.match(checkSheet({...sheet,returned:41},42,votes),/회수/);
    assert.match(checkSheet({...sheet,invalid:3},42,votes),/무효/);
    assert.ok(checkSheet({...sheet,issued:''},42,votes));
});

test('all candidates for a position must share one privacy setting before admission',()=>{
    const candidates=[{agenda:{id:2,secret_ballot:true}},{agenda:{id:3,secret_ballot:false}}];
    const groups=[{position:'조합장',candidates}];
    assert.equal(mixedBallotGroup(groups).position,'조합장');
    assert.match(mailProblem(groups,{3:'yes'}),/비밀투표/);
    candidates[1].agenda.secret_ballot=true;
    assert.equal(mixedBallotGroup(groups),undefined);
    assert.equal(mailProblem(groups,{}),'');
});

test('secret and signed agendas can coexist without individual secret choices',()=>{
    const ballot={type:'majority',onsite_yes:0,onsite_no:0,onsite_abstain:0};
    const state={meetingId:1,agendas:[{id:1,type:'folder'}, {...ballot,id:2},{...ballot,id:3,secret_ballot:true},
        {...ballot,id:4,type:'election',secret_ballot:true}],voteData:{},members:[{id:1}],
        attendance:[{meeting_id:1,member_id:1,id:1,type:'written',has_election:true}],mailElectionVotes:[],
        writtenVotes:[{meeting_id:1,agenda_id:2,id:1,member_id:1,choice:'hold'}]};
    assert.equal(writtenReport(state,1).remaining,1);
    assert.match(deriveBallots(state).ballotErrors[2],/보류/);
    state.writtenVotes[0].choice='invalid';
    const report=writtenReport(state,1);
    assert.deepEqual(writtenCells(report,'member',1).map(c=>c.entry.agenda_id),[2]);
    assert.equal(report.remaining,0);
    const resolved=deriveBallots(state);
    assert.deepEqual(resolved.ballotErrors,{});
    assert.equal(resolved.agendas[1].votes_abstain,1);
    assert.equal(resolved.agendas[1].written_invalid,1);
    assert.equal(getElectionAgendaValidationStats({...state,agenda:state.agendas[3]}).expectedTotalVotes,1);
    const audit=buildTallyAudit({...state,...resolved});
    assert.deepEqual(audit.memberRows[0].issues,[]);
    assert.equal(audit.agendaResults[1].result,'대기');
});

test('secret mail registration counts participants only, without inflating opening quorum or exposing stale answers',()=>{
    const elections=[2,3,4].map(id=>({id,order_index:id,type:'election',title:'감사 후보 · '+id,secret_ballot:true}));
    const state={meetingId:1,agendas:[{id:1,type:'folder',order_index:1},...elections],
        members:[1,2,3,4].map(id=>({id})), writtenVotes:[], voteData:{},
        attendance:[null,'written','direct','proxy'].map((type,i)=>({id:i+1,member_id:i+1,meeting_id:1,type,has_election:i!==3})),
        mailElectionVotes:[]};
    assert.equal(isSecretElection(elections),true);
    assert.equal(isSecretElection([]),false);
    assert.equal(isSecretElection([...elections,{secret_ballot:false}]),false);
    const groups=electionGroups(elections);
    const audit=buildTallyAudit(state);
    assert.equal(audit.meetingStats.total,3);
    assert.equal(audit.meetingStats.election,3);
    assert.equal(mailStatus(audit.memberRows[0],groups),'접수 완료');
    assert.equal(mailStatus(audit.memberRows[2],groups),'본인 참석');
    assert.deepEqual(mailPayload(audit.memberRows[0],1,{2:'yes',3:'no'}).electionVotes,[]);
    assert.deepEqual(deriveBallots(state).ballotErrors,{});
    state.mailElectionVotes=[{meeting_id:1,member_id:4,agenda_id:2,choice:'yes'}];
    const stale=buildTallyAudit(state);
    assert.equal(stale.memberRows[3].electionVotes[0].choice,null);
    assert.equal(stale.agendaResults[0].attendanceCount,3);
    assert.equal(stale.agendaResults[0].final.yes,0);
    assert.ok(deriveBallots(state).ballotErrors[2]);
});
