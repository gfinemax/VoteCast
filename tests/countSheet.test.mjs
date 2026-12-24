import test from 'node:test';
import assert from 'node:assert/strict';
import { canEnter, canDecide, canSetWrittenMode, inspectCount } from '../src/lib/countSheet.js';

const counts={issued:34,returned:34,yes:26,no:8,abstain:0,invalid:0};
const stats={onsite:34,fixed:{yes:37,no:0,abstain:0},total:71,totalMembers:85,complete:true};
const row={id:26,type:'twoThirds',agenda:{vote_revision:2,title:'규약 변경',ballot_sheet:null}};
const server={revision:2,seq:3,basis:'current',stats,quorum:true,first:true,second:true,matched:true,counts};
const draft={seq:3,basis:'current',values:counts};
const inspect=(change={},draft,issue)=>inspectCount(row,{...server,...change},draft,[],issue);

test('an aggregate delegate can only enable the mode, without acquiring chair duties',()=>{
    const board={enabled:true,active:true,duty:'observer',mode:'solo',canEnableAggregate:true};
    assert.equal(canSetWrittenMode(board,true),true);
    assert.equal(canSetWrittenMode(board,false),false);
    assert.equal(canSetWrittenMode({...board,canEnableAggregate:undefined},true),false);
    assert.equal(canSetWrittenMode({...board,unavailable:true},true),false);
    assert.equal(canEnter(board),false);
    assert.equal(canDecide(board),false);
    for (const duty of ['chair','admin']) {
        assert.equal(canSetWrittenMode({enabled:true,duty},false),true);
        assert.equal(canSetWrittenMode({enabled:true,duty},true),true);
    }
});

test('independent written and onsite checks never offset each other or turn blanks into votes',()=>{
    const change={stats:{...stats,aggregateWritten:true,fixedAttendanceCount:37,fixed:{yes:0,no:0,abstain:0}}};
    const values={...counts,writtenYes:'30',writtenNo:'5',writtenInvalid:'2'};
    const check=overrides=>inspect(change,{...draft,values:{...values,...overrides}});
    assert.equal(check().submission.counts.writtenAbstain,0);
    assert.deepEqual(check().votes,{yes:56,no:13,abstain:2});
    assert.equal(check({writtenInvalid:''}).submission,false);
    assert.equal(check({writtenAbstain:''}).submission,false);
    assert.equal(check({writtenInvalid:'0',writtenAbstain:2}).writtenDiff,0);
    assert.equal(check({writtenNo:4,no:9}).diff,0);
    assert.match(check({writtenNo:4,no:9}).issue,/서면 1표 부족/);
    assert.match(check({writtenNo:6}).issue,/서면 1표 초과/);
    assert.equal(check({writtenNo:4,no:9}).submission,false);
    assert.equal(check({writtenNo:'-1'}).submission,false);
    const saved=inspect({...change,counts:check().submission.counts});
    assert.deepEqual(saved.decision.vote_snapshot.onsite,{yes:26,no:8,abstain:0});
    assert.equal(saved.decision.vote_snapshot.writtenInvalid,2);
    assert.match(saved.decision.vote_snapshot.declaration,/기권·무효 2표/);
});

test('count entry distinguishes the two clerks from decision makers',()=>{
    for (const duty of ['first','second','chair','admin','observer']) {
        assert.equal(canEnter({active:true,duty}),['first','second'].includes(duty));
        assert.equal(canDecide({duty}),['chair','admin'].includes(duty));
        assert.equal(canEnter({active:false,duty}),false);
        assert.equal(canEnter({active:true,mode:'solo',duty}),duty==='chair');
        assert.equal(canDecide({mode:'solo',duty}),duty==='chair');
    }
});
test('a solo submission waits for a field review and every new edit requires submission',()=>{
    const solo={matched:false,first:false,second:false,chairSubmitted:true};
    assert.equal(inspect(solo).status,'현장 검산 대기');
    assert.equal(inspect(solo).decision.vote_snapshot.votes.yes,63);
    assert.equal(inspect(solo).decision.vote_snapshot.countReview,undefined);
    assert.equal(inspect(solo,draft).decision,null);
    assert.equal(inspect({...solo,quorum:false}).decision,null);
    assert.equal(inspect({...solo,counts:null}).decision,null);
});
test('combined result uses actual attendance and preserves the on-site verification sheet',()=>{
    const checked=inspect();
    assert.equal(checked.status,'검산 완료');
    assert.equal(checked.diff,0);
    assert.equal(checked.resultLabel,'가결');
    assert.deepEqual(checked.decision.ballot_sheet,{issued:34,returned:34,invalid:0});
    assert.deepEqual(checked.decision.vote_snapshot.votes,{yes:63,no:8,abstain:0});
    assert.equal(checked.decision.vote_snapshot.stats.total,71);
    assert.equal(inspect({counts:{...counts,yes:10,no:24}}).resultLabel,'부결');
    assert.equal(inspect({counts:{...counts,yes:11,no:23}}).resultLabel,'가결');
});
test('missing originals, incomplete counts, stale revisions and disagreements prevent confirmation',()=>{
    for (const change of [{quorum:false},{stats:{...stats,complete:false}},{revision:3},
        {matched:false},{counts:null},{counts:{...counts,invalid:1}},{counts:{...counts,no:7}}])
        assert.equal(inspect(change).decision,null);
    assert.equal(inspect({},null,'보류').decision,null);
    assert.equal(inspect({},draft).decision,null);
    assert.equal(inspect({},draft).submission.counts.yes,26);
    for (const change of [{basis:'stale'},{seq:4},{values:{...counts,no:''}},{values:{...counts,returned:33}}])
        assert.ok(!inspect({},{...draft,...change}).submission);
    assert.equal(inspect({matched:false}).status,'검산 불일치');
});
test('mail participates only in election totals, contests wait for a separate decision',()=>{
    const candidate={...row,type:'election',isElection:true,agenda:{vote_revision:2,title:'감사 후보 (찬반투표) · A'}};
    const election={...server,stats:{...stats,total:51,fixed:{yes:0,no:17,abstain:0}}};
    const result=inspectCount(candidate,election,null,[candidate.agenda]);
    assert.equal(result.resultLabel,'당선');
    assert.equal(result.decision.vote_snapshot.votes.no,25);
    assert.ok(!Object.hasOwn(result.decision,'ballot_sheet'));
    const contest={...candidate,agenda:{...candidate.agenda,election_method:'plurality'}};
    assert.equal(inspectCount(contest,election,null,[contest.agenda]).decision.vote_snapshot.result,'PENDING');
});

test('secret election reconciles one combined count against mail plus onsite attendance',()=>{
    const candidate={...row,type:'election',isElection:true,agenda:{vote_revision:2,secret_ballot:true,title:'감사 후보 (찬반투표) · A'}};
    const stats={totalMembers:85,total:51,direct:34,fixedAttendanceCount:17,onsite:51,complete:true,fixed:{yes:0,no:0,abstain:0}};
    const counts={issued:51,returned:51,yes:37,no:11,abstain:3,invalid:1};
    const check=(patch={},values=counts,error)=>inspectCount(candidate,{...server,stats:{...stats,...patch},counts:values},null,[candidate.agenda],error);
    const result=check();
    assert.equal(result.issue,'');
    assert.equal(result.diff,0);
    assert.deepEqual(result.decision.vote_snapshot.votes,{yes:37,no:11,abstain:3});
    assert.equal(result.decision.vote_snapshot.sheet.invalid,1);
    assert.match(check({},{...counts,no:10}).issue,/통합 개표/);
    for (const change of [{fixed:{yes:17,no:0,abstain:0}},{onsite:34},{direct:33},{complete:false}]) {
        assert.equal(check(change).decision,null);
        const draftResult=inspectCount(candidate,{...server,stats:{...stats,...change}},{...draft,values:counts},[candidate.agenda]);
        assert.ok(!draftResult.submission);
    }
    assert.equal(check({},counts,'기명 응답 잔존').decision,null);
});
