import test from 'node:test';
import assert from 'node:assert/strict';
import { canEnter, canDecide, canSetWrittenMode, certificateAccess, editCountField, inspectCount } from '../src/lib/countSheet.js';

test('admins can review solo decisions and issue certificates', () => {
    const solo = { enabled:true, mode:'solo', duty:'admin' };
    assert.deepEqual(certificateAccess(solo,'admin'), {view:true,issue:true});
    assert.equal(canDecide(solo),true);
    assert.deepEqual(certificateAccess({...solo,mode:'dual'},'admin'), {view:true,issue:true});
    assert.deepEqual(certificateAccess({...solo,duty:'chair'},'commission'), {view:true,issue:true});
    for (const duty of ['observer','first','second']) {
        assert.deepEqual(certificateAccess({...solo,duty},'commission'), {view:false,issue:false});
    }
    for (const board of [null,{enabled:false,unavailable:true}]) {
        assert.deepEqual(certificateAccess(board,'admin'), {view:true,issue:false});
        assert.deepEqual(certificateAccess(board,'commission'), {view:false,issue:false});
    }
});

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
    assert.match(check({writtenNo:6}).issue,/서면 무효표 수 초과/);
    assert.match(check({writtenNo:6,writtenInvalid:1,writtenAbstain:1}).issue,/서면 1표 초과/);
    assert.equal(check({writtenNo:4,no:9}).submission,false);
    assert.equal(check({writtenNo:'-1'}).submission,false);
    const saved=inspect({...change,counts:check().submission.counts});
    assert.deepEqual(saved.decision.vote_snapshot.onsite,{yes:26,no:8,abstain:0});
    assert.equal(saved.decision.vote_snapshot.writtenInvalid,2);
    assert.match(saved.decision.vote_snapshot.declaration,/기권·무효 2표/);
});

const separated={counts:null,stats:{...stats,aggregateWritten:true,fixedAttendanceCount:30,onsite:22,total:52}};
function enter(item,key,value,papers=false) {
    const next={basis:item.server.basis,seq:item.server.seq,...editCountField(item,key,value)};
    return inspectCount(item.row,item.server,JSON.parse(JSON.stringify(next)),[],null,papers);
}

test('written auto-fill and manual onsite votes calculate independent combined remainders',()=>{
    let item=enter(inspect(separated),'writtenYes','25');
    assert.equal(item.values.writtenNo,5);
    assert.equal(item.writtenOther,0);
    assert.equal(item.writtenDiff,0);
    assert.equal(item.automatic.writtenNo,true);
    item=enter(item,'writtenNo','3');
    assert.equal(item.automatic.writtenNo,undefined);
    assert.equal(item.writtenOther,2);
    assert.equal(item.values.writtenInvalid,0);
    assert.equal(item.values.writtenAbstain,2);
    item=enter(item,'no','4');
    assert.equal(item.values.yes,undefined);
    assert.equal(item.onsiteDiff,null);
    item=enter(item,'yes','15');
    assert.equal(item.values.abstain,3);
    assert.equal(item.values.invalid,0);
    assert.equal(item.basisLabel,'현장 참석자');
    assert.equal(item.values.issued,22);
    assert.equal(item.values.returned,22);
    assert.ok(item.submission);
    item=enter(item,'returned','21');
    assert.equal(item.values.abstain,2);
    assert.equal(item.writtenOther,2);
    assert.match(item.issue,/현장 참석자 대비 투표수 1표 부족/);
    assert.ok(!item.submission);
    item=enter(item,'returned','');
    assert.equal(item.values.abstain,'');
    assert.ok(!item.submission);
    item=enter(item,'returned','22');
    assert.deepEqual(item.submission.counts,{writtenYes:25,writtenNo:3,writtenInvalid:0,writtenAbstain:2,
        issued:22,returned:22,yes:15,no:4,invalid:0,abstain:3});
    item=enter(enter(item,'writtenInvalid','1'),'invalid','2');
    assert.equal(item.writtenOther,2);
    assert.equal(item.values.abstain,3);
    assert.deepEqual(item.submission.counts,{writtenYes:25,writtenNo:3,writtenInvalid:1,writtenAbstain:1,
        issued:22,returned:22,yes:15,no:4,invalid:2,abstain:3});
    const saved=inspect({...separated,counts:item.submission.counts});
    assert.deepEqual(saved.decision.vote_snapshot.votes,{yes:40,no:7,abstain:5});
    assert.equal(saved.decision.vote_snapshot.writtenInvalid,1);
    assert.equal(saved.decision.vote_snapshot.sheet.invalid,2);
    const corrected=enter(enter(saved,'yes','16'),'writtenYes','24');
    assert.equal(corrected.values.no,4);
    assert.equal(corrected.values.writtenNo,3);
    assert.equal(corrected.submission.counts.abstain,2);
    assert.equal(corrected.submission.counts.invalid,2);
    assert.equal(corrected.submission.counts.writtenInvalid,1);
    assert.equal(corrected.submission.counts.writtenAbstain,2);
});

test('onsite opposition follows the vote count until manually edited, including a zero override',()=>{
    let item=enter(inspect(separated),'yes','2');
    assert.equal(Number(item.values.no),20);
    item=enter(item,'yes','21');
    assert.equal(Number(item.values.no),1);
    assert.equal(item.values.abstain,0);
    item=enter(item,'returned','21');
    assert.equal(Number(item.values.no),0);
    assert.ok(!item.submission);
    item=enter(item,'returned','22');
    assert.equal(Number(item.values.no),1);
    item=enter(item,'no','0');
    assert.equal(item.values.abstain,1);
    item=enter(item,'yes','20');
    assert.equal(item.values.no,'0');
    assert.equal(item.values.abstain,2);
    item=enter(item,'returned','21');
    assert.equal(item.values.no,'0');
    assert.equal(item.values.abstain,1);
    item=enter(item,'yes','');
    assert.equal(item.onsiteDiff,null);
    assert.ok(!item.submission);
});

test('automatic opposition reserves invalid ballots and never supplies an affirmative vote',()=>{
    let item=inspect(separated);
    assert.equal(item.values.yes,undefined);
    assert.equal(item.values.writtenYes,undefined);
    assert.ok(!item.submission);
    item=enter(enter(item,'yes','21'),'writtenYes','25');
    assert.deepEqual(item.submission.counts,{issued:22,returned:22,yes:21,no:1,invalid:0,abstain:0,
        writtenYes:25,writtenNo:5,writtenInvalid:0,writtenAbstain:0});
    item=enter(enter(item,'invalid','1'),'writtenInvalid','2');
    assert.deepEqual(item.submission.counts,{issued:22,returned:22,yes:21,no:0,invalid:1,abstain:1,
        writtenYes:25,writtenNo:3,writtenInvalid:2,writtenAbstain:0});
    item=enter(enter(item,'writtenNo','0'),'writtenYes','24');
    assert.equal(item.values.writtenNo,'0');
    assert.equal(item.writtenOther,6);
    assert.equal(item.submission.counts.writtenAbstain,4);
    assert.ok(!enter(item,'writtenYes','31').submission);
    assert.ok(!enter(item,'yes','23').submission);
    assert.ok(!enter(item,'yes','').submission);
    assert.ok(!enter(item,'writtenNo','').submission);
    const cleared=enter(item,'no','');
    assert.equal(cleared.values.no,'');
    assert.ok(!cleared.submission);
    assert.equal(enter(cleared,'yes','19').values.no,2);
});

test('restored regular drafts with blank invalid counts show 49 / 3 / 0 and can be submitted',()=>{
    const source={...server,...separated};
    const values={issued:22,returned:22,yes:22,no:0,abstain:0,invalid:'',
        writtenYes:27,writtenNo:3,writtenInvalid:'',writtenAbstain:''};
    const restored=inspectCount(row,source,{...draft,values},[],null,false);
    assert.deepEqual(restored.votes,{yes:49,no:3,abstain:0});
    assert.equal(restored.diff,0);
    assert.equal(restored.issue,'');
    assert.equal(restored.submission.counts.invalid,0);
    assert.equal(restored.submission.counts.writtenInvalid,0);
    assert.equal(restored.submission.counts.writtenAbstain,0);
    assert.equal(values.invalid,'');
    assert.ok(!inspect(separated,{...draft,values}).submission);
    assert.ok(!inspectCount(row,source,{...draft,values,basis:'old'},[],null,false).submission);
    assert.ok(!inspect({...separated,counts:values}).decision);
});

test('clearing optional invalid counts rebalances automatic opposition and preserves manual opposition',()=>{
    let item=enter(enter(inspect(separated),'writtenYes','25'),'yes','20');
    item=enter(enter(item,'writtenInvalid','2'),'invalid','1');
    item=enter(enter(item,'writtenInvalid',''),'invalid','');
    assert.equal(item.submission.counts.writtenNo,5);
    assert.equal(item.submission.counts.no,2);
    assert.equal(item.submission.counts.invalid,0);
    assert.equal(item.submission.counts.writtenInvalid,0);
    item=enter(enter(item,'writtenNo','3'),'no','0');
    item=enter(enter(item,'writtenInvalid','1'),'invalid','2');
    item=enter(enter(item,'writtenInvalid',''),'invalid','');
    assert.deepEqual(item.submission.counts,{issued:22,returned:22,yes:20,no:0,abstain:2,invalid:0,
        writtenYes:25,writtenNo:3,writtenAbstain:2,writtenInvalid:0});
    assert.ok(!enter(item,'no','').submission);
    assert.ok(!enter(item,'writtenNo','').submission);
    assert.ok(!enter(item,'invalid','3').submission);
});

test('only active regular entry drafts can fill a missing opposition count',()=>{
    const old={...draft,values:{issued:22,returned:22,yes:'21',invalid:0,writtenYes:'25',writtenInvalid:0}};
    const source={...server,...separated};
    const restored=inspectCount(row,source,old,[],null,false);
    assert.equal(restored.values.no,1);
    assert.equal(restored.values.writtenNo,5);
    assert.equal(old.values.no,undefined);
    assert.ok(!inspect(separated,old).submission);
    assert.ok(!inspectCount(row,source,{...old,basis:'old'},[],null,false).submission);
    const manual=enter(restored,'no','0');
    assert.equal(manual.values.abstain,1);
    const submitted=inspect({...separated,counts:manual.submission.counts});
    assert.deepEqual(submitted.automatic,{});
    assert.equal(enter(submitted,'yes','20').values.no,0);
    const candidate={...row,isElection:true,type:'election'};
    const election=enter(inspectCount(candidate,{...server,counts:null},null,[candidate.agenda]),'yes','21');
    assert.equal(election.values.no,undefined);
});

test('only election rows use packet counts, with mail included once in a secret election',()=>{
    const papers={ratification:20,unknown:1,election:17,electionUnknown:0,mail:5};
    const source={...server,...separated};
    const entry=(r,totals=papers)=>inspectCount(r,source,null,[r.agenda],null,totals);
    for (let id=26;id<=46;id++) {
        const item=entry({...row,id});
        assert.equal(item.basisLabel,'현장 참석자');
        assert.equal(item.values.issued,22);
        assert.equal(item.values.returned,22);
        assert.equal(item.reference,null);
    }
    assert.equal(entry({...row,id:32},false).basisLabel,'현장 참석자');
    const election={...row,isElection:true,id:50,type:'election'};
    assert.equal(entry(election).values.issued,17);
    const combined=entry({...election,agenda:{...row.agenda,secret_ballot:true}});
    assert.equal(combined.basisLabel,'배부+우편');
    assert.equal(combined.values.issued,22);
    assert.equal(combined.values.returned,22);
});

test('live attendance corrections update defaults, preserve manual votes and leave submitted and stale sheets alone',()=>{
    const r={...row,id:32};
    const source={...server,...separated};
    const original={election:1,mail:0,electionUnknown:0};
    const before={...source,stats:{...source.stats,onsite:20,total:50}};
    const item=inspectCount(r,before,null,[],null,original);
    let entry=enter(enter(item,'yes','15',original),'no','3',original);
    assert.equal(entry.values.abstain,2);
    assert.ok(!entry.submission);
    const update=changes=>inspectCount(r,source,{...draft,...changes},[],null,original);
    const changed=update({values:entry.values,autoReturned:entry.autoReturned});
    assert.equal(changed.values.returned,22);
    assert.equal(changed.values.abstain,4);
    entry=enter(entry,'returned','19',original);
    const manual=update({values:entry.values,autoReturned:entry.autoReturned});
    assert.equal(manual.values.issued,22);
    assert.equal(manual.values.returned,'19');
    assert.equal(manual.values.abstain,1);
    assert.ok(!manual.submission);
    const stale=update({values:entry.values,autoReturned:true,basis:'stale'});
    assert.equal(stale.values.issued,20);
    assert.ok(!stale.submission);
    const saved={...counts,issued:22,returned:22,yes:18,no:4,writtenYes:25,writtenNo:3,writtenInvalid:0,writtenAbstain:2};
    const stored=inspectCount(r,{...source,counts:saved},null,[],null,original);
    assert.equal(stored.values.issued,22);
    assert.equal(stored.values.returned,22);
    assert.equal(stored.decision.vote_snapshot.sheet.issued,22);
    const missing=inspectCount(r,source,{...draft,values:{...saved,issued:undefined}},[]);
    assert.ok(!missing.submission);
});

test('excess invalid votes, blank choices and totals above attendance block submission',()=>{
    const values={writtenYes:25,writtenNo:3,writtenInvalid:1,writtenAbstain:1,
        issued:22,returned:22,yes:18,no:2,invalid:1,abstain:2};
    const saved=inspect({...separated,counts:values});
    for (const key of ['yes','no','writtenYes','writtenNo']) {
        const item=enter(saved,key,'');
        assert.ok(!item.submission);
        assert.equal(key.startsWith('written')?item.writtenOther:item.onsiteDiff,null);
    }
    for (const key of ['invalid','writtenInvalid']) {
        const item=enter(saved,key,'3');
        assert.ok(!item.submission);
        assert.match(item.issue,/무효/);
        assert.equal(item.writtenOther,2);
        assert.equal(item.values.abstain,2);
        assert.ok(enter(item,key,'0').submission);
    }
    assert.ok(!enter(saved,'writtenNo','6').submission);
    assert.ok(!enter(saved,'yes','23').submission);
    assert.ok(!enter(saved,'writtenYes','27').submission);
    const allYes=enter(enter(enter(saved,'writtenInvalid','0'),'writtenNo','0'),'writtenYes','30');
    assert.equal(allYes.writtenOther,0);
    assert.ok(allYes.submission);
});

test('legacy drafts keep explicit totals but require re-entry of old automatic opposition counts',()=>{
    const old={...draft,values:{writtenYes:'25',writtenNo:5,writtenInvalid:0,writtenAbstain:0,
        issued:22,returned:22,yes:18,no:2,invalid:1,onsiteAbstain:1,abstain:0},autoKeys:['writtenNo']};
    const item=inspect(separated,old);
    assert.equal(item.values.writtenNo,'');
    assert.equal(item.writtenOther,null);
    assert.equal(item.values.abstain,2);
    assert.ok(!item.submission);
    const next=enter(item,'writtenNo','3');
    assert.equal(next.submission.counts.writtenAbstain,2);
    assert.equal(next.submission.counts.invalid,1);
    assert.equal(enter(next,'yes','17').values.abstain,3);
    assert.equal(inspect(separated,{...old,autoKeys:['no']}).values.no,'');
});

test('named written votes, election sheets and combined ballot boxes keep their own rules',()=>{
    const named=enter(enter(inspect({counts:null}),'yes','31'),'no','1');
    assert.equal(named.values.abstain,2);
    assert.equal(named.values.writtenNo,undefined);
    assert.deepEqual(named.fixed,stats.fixed);
    for (const other of [{...row,isElection:true},{...row,agenda:{...row.agenda,secret_ballot:true}}]) {
        const item=enter(enter(inspectCount(other,{...server,counts:null},null,[other.agenda]),'yes','31'),'no','1');
        assert.equal(item.values.abstain,undefined);
        assert.equal(item.values.invalid,undefined);
    }
});

test('count entry distinguishes the two clerks from decision makers',()=>{
    for (const duty of ['first','second','chair','admin','observer']) {
        assert.equal(canEnter({active:true,duty}),['first','second'].includes(duty));
        assert.equal(canDecide({duty}),['chair','admin'].includes(duty));
        assert.equal(canEnter({active:false,duty}),false);
        assert.equal(canEnter({active:true,mode:'solo',duty}),['chair','admin'].includes(duty));
        assert.equal(canEnter({active:false,mode:'solo',duty}),false);
        assert.equal(canDecide({mode:'solo',duty}),['chair','admin'].includes(duty));
    }
});
test('a solo submission waits for a field review and every new edit requires submission',()=>{
    const solo={matched:false,first:false,second:false,chairSubmitted:true};
    assert.equal(inspect(solo).status,'현장 검산 대기');
    assert.equal(inspect(solo).submitted,true);
    assert.equal(inspect(solo).hasDraft,false);
    assert.equal(inspect(solo,draft).status,'수정 중');
    assert.equal(inspect(solo,draft).hasDraft,true);
    assert.equal(inspect(solo).decision.vote_snapshot.votes.yes,63);
    assert.equal(inspect(solo).decision.vote_snapshot.countReview,undefined);
    assert.equal(inspect(solo,draft).decision,null);
    assert.equal(inspect({...solo,quorum:false}).decision,null);
    assert.equal(inspect({...solo,counts:null}).decision,null);
});
test('submission lock follows visible submitted counts, not the other clerk or retained practice values',()=>{
    const firstOnly={matched:false,first:true,second:false};
    const secondOnly={matched:false,first:false,second:true};
    for (const receipt of [firstOnly,secondOnly]) {
        assert.equal(inspect(receipt).submitted,true);
        assert.equal(inspect({...receipt,counts:null}).submitted,false);
        assert.equal(inspect({...receipt,counts:null},draft).status,'입력 중');
    }
    assert.equal(inspect({matched:false}).submitted,true);
    assert.equal(inspect().submitted,true);
    const practice={rehearsal:true,first:false,second:false,matched:false,chairSubmitted:false,needsRecheck:true};
    assert.equal(inspect(practice).submitted,false);
    assert.equal(inspect({...practice,chairSubmitted:true,needsRecheck:false}).submitted,true);
    const outdated=inspect(firstOnly,{...draft,seq:2});
    assert.equal(outdated.stale,true);
    assert.ok(!outdated.submission);
    assert.equal(outdated.decision,null);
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
