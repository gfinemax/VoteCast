import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalReportRows, checkApproval, editApprovalField, initialApproval, jointAgenda, candidates } from '../src/lib/jointApproval.js';
import { inspectCount } from '../src/lib/countSheet.js';
import { studioCountPreview } from '../src/lib/studioCount.js';
import { emptyPractice, practiceBoard, practiceAudit, submitPractice, decidePractice, sampleOnsite } from '../src/lib/rehearsal.js';

const stats={aggregateWritten:true,complete:true,onsite:25,fixedAttendanceCount:30,total:55,direct:21,proxy:4,totalMembers:85,
    quorumRule:{target:'majority',direct:20,proxy:true,written:true,agendaDirect:true}};
const server={jointApproval:true,stats,quorum:true,basis:'a',seq:null,revision:1};
const row={id:31,agenda:{id:31,type:'majority',vote_revision:1},jointApproval:true};
function filled() {
    const values=initialApproval(stats);
    for (const {id} of candidates) {
        values['written_'+id+'_yes']='20';
        values['written_'+id+'_no']='10';
        values['onsite_'+id+'_yes']='8';
        values['onsite_'+id+'_no']='17';
    }
    return values;
}

test('either side drives the complement, including zero and a change of direction',()=>{
    let item=inspectCount(row,server);
    const edit=(key,value)=>{ item=inspectCount(row,server,{basis:'a',seq:null,...editApprovalField(item,key,value)}); };
    edit('written_kim_yes','29');
    assert.equal(item.values.written_kim_no,1);
    edit('written_kim_no','4');
    assert.equal(item.values.written_kim_yes,26);
    edit('written_kim_abstain','2');
    assert.equal(item.values.written_kim_yes,24);
    assert.equal(item.values.written_kim_no,'4');
    edit('written_kim_no','');
    assert.equal(item.values.written_kim_yes,'');
    edit('written_kim_no','0');
    assert.equal(item.values.written_kim_yes,28);
    edit('written_kim_yes','');
    assert.equal(item.values.written_kim_no,'0');
    assert.equal(item.values.written_kim_yes,'');
    edit('written_kim_yes','29');
    assert.equal(item.values.written_kim_no,'');
    assert.equal(item.approval.groups[0].rows[0].overflow,true);
    edit('written_kim_abstain','1');
    assert.equal(item.values.written_kim_no,0);
    assert.equal(item.values.onsite_kim_no,'');
});

test('restore one-sided drafts, isolate ballot types, validate before submitting only counts',()=>{
    const values={...initialApproval(stats),written_kim_yes:'29',written_choi_yes:'24',written_han_no:'7'};
    const draft={basis:'a',seq:null,values};
    let item=inspectCount(row,server,draft);
    assert.equal(item.values.written_choi_no,6);
    assert.equal(item.values.written_han_yes,23);
    assert.equal(values.written_choi_no,'');
    assert.equal(inspectCount(row,{...server,counts:values}).values.written_kim_no,'');
    assert.equal(inspectCount(row,server,{...draft,basis:'old'}).values.written_kim_no,'');
    const edit=(key,value)=>{ item=inspectCount(row,server,{basis:'a',seq:null,...editApprovalField(item,key,value)}); };
    for (const {id} of candidates) edit('onsite_'+id+'_no','3');
    assert.equal(item.approval.progress,3);
    assert.equal(Object.keys(item.submission.counts).length,26);
    assert.equal(item.submission.counts.onsite_kim_yes,22);
    edit('written_delegate_returned','28');
    assert.equal(item.values.written_choi_no,4);
    assert.equal(item.values.written_han_yes,21);
    assert.equal(item.values.written_kim_no,1);
    assert.equal(item.values.onsite_choi_yes,22);
    assert.ok(!item.submission);
    edit('written_delegate_returned','30');
    edit('onsite_choi_abstain','');
    assert.ok(!item.submission);
    edit('onsite_choi_abstain','2');
    assert.equal(item.submission.counts.onsite_choi_yes,20);
});

test('one shared delegate sheet, two independent rows and separate auditor quantities',()=>{
    assert.equal(jointAgenda(25,row.agenda),true);
    assert.equal(jointAgenda(26,row.agenda),false);
    assert.equal(jointAgenda(25,{...row.agenda,id:32}),false);
    assert.equal(checkApproval(initialApproval(stats),stats).progress,0);
    const values=filled();
    const check=overrides=>checkApproval({...values,...overrides},stats);
    assert.equal(check({written_delegate_returned:29}).progress,1);
    assert.equal(check({onsite_audit_issued:24}).progress,2);
    assert.equal(check({written_choi_yes:19,onsite_choi_yes:9}).progress,2);
    for (const invalid of ['',-1,null,'1.1','1e1','100000000']) assert.equal(check({written_han_no:invalid}).progress,2);
    const result=check({onsite_choi_yes:7,onsite_choi_abstain:1});
    assert.deepEqual(result.results.map(c=>[c.name,c.elected,c.abstain]),[['김영배',true,0],['최인순',false,1],['한재호',true,0]]);
    assert.equal(checkApproval(values,{...stats,total:56}).results[0].elected,false);
});

test('chair receipts and matched dual counts are the only admin previews',()=>{
    const values=filled();
    const draft={basis:'a',seq:null,values};
    const item=inspectCount(row,server,draft);
    assert.ok(item.submission);
    assert.equal(item.decision,null);
    assert.ok(!inspectCount(row,server,{...draft,basis:'old'}).submission);
    assert.ok(!inspectCount(row,{...server,quorum:false},draft).submission);
    assert.ok(!inspectCount(row,{...server,jointApproval:false},draft).submission);
    const counts=item.submission.counts;
    const audit={meetingId:25,meeting:{id:25,aggregate_written:true},meetingStats:{...stats,written:30},activeMembers:Array(85),memberRows:[],agendaResults:[row]};
    const preview=(mode,fields)=>studioCountPreview({enabled:true,active:true,admin:true,mode,rows:{31:{...server,...fields}}},audit,31);
    assert.equal(preview('dual',{counts,first:true}).votes,undefined);
    assert.equal(preview('dual',{counts,first:true,second:true}).votes,undefined);
    const dual=preview('dual',{counts,matched:true});
    const solo=preview('solo',{chairSubmitted:true,studio:{soloCounts:counts}});
    assert.ok(solo.votes.candidates.every(c=>c.elected));
    assert.deepEqual(solo.votes,dual.votes);
    assert.equal(solo.result,'감사 1명 · 대의원 2명 선출');
    assert.equal(preview('solo',{chairSubmitted:true,studio:{soloCounts:counts,needsRecheck:true}}).votes,undefined);
});

test('rehearsal confirms one agenda, freezes three outcomes, then expands only the print rows',()=>{
    const config={meeting:{id:25,title:'임시총회',type:'folder',order_index:1,aggregate_written:true},
        items:[{...row.agenda,title:'제6호 안건',order_index:2}],positions:[],members:Array.from({length:85},(_,i)=>({id:i+1}))};
    const practice={...emptyPractice(),open:false};
    for (let i=1;i<=55;i++) practice.records[i]={type:i<=21?'direct':i<=25?'proxy':'written'};
    const audit=practiceAudit(config,practice);
    const board=practiceBoard(config,practice,audit);
    const r=audit.agendaResults[0], entry=board.rows[31];
    const values=sampleOnsite(r,entry.stats);
    assert.equal(checkApproval(values,entry.stats).progress,3);
    for (const {id} of candidates) {
        values['written_'+id+'_yes']=0;
        values['written_'+id+'_no']=30;
    }
    Object.assign(practice,submitPractice(practice,audit,board,{31:{counts:values,basis:entry.basis,seq:null}}));
    const updated=practiceBoard(config,practice,audit);
    const checks={original:true,witnessed:true,sequence:updated.rows[31].seq};
    Object.assign(practice,decidePractice(practice,audit,updated,31,checks));
    const final=practiceAudit(config,practice);
    assert.equal(final.agendaResults.length,1);
    const saved=final.agendaResults[0];
    assert.equal(saved.totalVotes,55);
    assert.equal(saved.mismatch,false);
    assert.equal(saved.changedSinceConfirmation,false);
    assert.match(saved.agenda.vote_snapshot.declaration,/당선자가 없음을/);
    assert.deepEqual(approvalReportRows(saved).map(r=>r.result),['미선출','미선출','미선출']);
    const frozen=inspectCount(saved,updated.rows[31],null);
    assert.equal(frozen.approval.progress,3);
    assert.equal(frozen.decision,null);
});
