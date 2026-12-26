import test from 'node:test';
import assert from 'node:assert/strict';
import { admissionReview, compareReturn, stageProgress, writtenProgress } from '../src/lib/committeeProgress.js';
import { writtenReport } from '../src/lib/writtenCounting.js';

const meeting={id:25,title:'총회',type:'folder',order_index:1,items:[
    {id:26,type:'majority',title:'일반',order_index:2},
    {id:27,type:'twoThirds',title:'제1호 조합규약 변경의 건',order_index:3},
    {id:50,type:'election',title:'선거',order_index:4,secret_ballot:true}
]};
const attendance=['written','written','written','written','direct','proxy',null].map((type,i)=>({
    id:i+1,meeting_id:25,member_id:i+1,type,has_election:i===4 || i===6,ballot_issued:false,ratification_issued:i===5?false:null
}));
const writtenVotes=[[1,26,'yes'],[1,27,'invalid'],[2,26,'abstain'],[3,26,'hold']].map(([member_id,agenda_id,choice],i)=>({
    id:i+1,member_id,agenda_id,choice,meeting_id:25
}));
const state={attendance,writtenVotes,agendas:[meeting,...meeting.items],members:attendance.map(r=>({id:r.id})),voteData:{}};
const report=writtenReport(state,25);

test('aggregate mode keeps the roster but skips the individual count and its warnings',()=>{
    const folder={...meeting,aggregate_written:true};
    const report=writtenReport({...state,agendas:[folder,...folder.items],writtenVotes:[]},25);
    assert.equal(report.acceptsWritten,true);
    assert.equal(report.registered.length,4);
    assert.equal(report.stats.written,4);
    assert.equal(report.remaining,0);
    assert.equal(report.items.length,0);
    assert.equal(writtenProgress(report,1),null);
    assert.equal(stageProgress(folder,report,'open').count,'무기명 생략');
});

test('member progress separates held, untouched, partial and complete ballots',()=>{
    assert.deepEqual([1,2,3,4].map(id=>writtenProgress(report,id).kind),['complete','partial','hold','empty']);
    assert.equal(writtenProgress(report,5),null);
    assert.equal(report.remaining,5);
    const states=stageProgress(meeting,report,'open',{enabled:true,rows:{26:{chairSubmitted:true}},mode:'solo'});
    assert.equal(states.count,'3명 남음');
    assert.equal(states.entry,'2건 남음');
    assert.equal(states.verify,'3건 남음');
    assert.equal(states.certificate,'성원 보고 대기');
});

test('review counts conflicted members once and excludes unrelated mail, meetings and remote-only attendance',()=>{
    const other={member_id:5,agenda_id:50,meeting_id:1};
    const {quorum,checks,papers}=admissionReview(meeting,report,attendance,[other]);
    assert.equal(quorum.q.included,6);
    assert.deepEqual(quorum.rows.map(r=>r.label),['총회 개의','그 외 직접 10%','임원 선출 직접 20%','규약 변경']);
    assert.equal(papers.mail,1);
    assert.deepEqual(checks.map(c=>c[2]),[true,false,true,false]);
    const direct=attendance.map(r=>r.type==='direct'?{...r,has_election:false}:r);
    const updated=admissionReview(meeting,writtenReport({...state,attendance:direct},25),direct,[]);
    assert.equal(updated.checks.at(-1)[2],true);
    assert.ok(updated.checks.every(([label])=>!label.includes('추인')));
    const conflict={...other,meeting_id:25};
    const combined=admissionReview(meeting,report,[...attendance,attendance[4]],[conflict,conflict]);
    assert.equal(combined.checks[2][1],'1명');
});

test('a blank or unverified amount never becomes an exact match, and excess has a sign',()=>{
    assert.equal(compareReturn(0,0,'').matched,false);
    assert.equal(compareReturn(0,0,'0').matched,true);
    assert.equal(compareReturn(0,1,0).diff,null);
    assert.equal(compareReturn(5,0,'2').diff,-3);
    assert.equal(compareReturn(2,0,5).diff,3);
    assert.equal(compareReturn(1,0,'-1').matched,false);
});
