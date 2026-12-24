import assert from 'node:assert/strict';
import test from 'node:test';
import { deskSnapshot, followsDesk, nextDeskSnapshot, readDeskAttendance } from '../src/lib/rehearsalAttendance.js';
import { attendanceMatches, countAttendance, displacedCounts, inspectCount } from '../src/lib/countSheet.js';
import { restorePractice, rehearsalConfig, practiceAudit, emptyPractice, changeAttendance, practiceDeclaration,
    sampleAttendance, samplePapers, sampleOnsite, practiceBoard, submitPractice, decidePractice } from '../src/lib/rehearsal.js';

const agendas = [
    {id:25,order_index:1,title:'연습',type:'folder'},
    {id:26,order_index:2,title:'일반',type:'majority',onsite_yes:80,vote_snapshot:{votes:{yes:80}},declaration:'실전'},
    {id:50,order_index:3,title:'감사 후보 · 기호 1번 연습',type:'election',election_method:'approval_majority'},
    {id:51,order_index:4,title:'비밀',type:'majority',secret_ballot:true},
    {id:60,order_index:5,title:'다른 총회',type:'folder'},
    {id:61,order_index:6,title:'다른 안건',type:'majority'}
];
const members = Array.from({length:6},(_,i)=>({id:i+1,name:'회원'+i,phone:'private'}));
const data = {inactiveMemberIdsByMeeting:{25:[6]},memberJoinedMeetingId:{5:60},
    electionPositions:{25:[{position:'감사',seats:1,method:'approval_majority'}]}, tallyConfirmations:{25:{}}};
const config = rehearsalConfig(25,agendas,members,data);

test('anonymous written counts rehearse through the chair without generating individual votes',()=>{
    const c=rehearsalConfig(25,[{...agendas[0],aggregate_written:true},...agendas.slice(1)],members,data);
    let p=emptyPractice();
    for (const [i,type] of ['direct','direct','proxy','written'].entries()) {
        p=changeAttendance(p,i+1,{type,election:type!=='proxy'});
    }
    p.papers=samplePapers(c,p);
    p.open=false;
    assert.equal(p.papers[26],undefined);
    assert.ok(p.papers[50][4]);
    let audit=practiceAudit(c,p),board=practiceBoard(c,p,audit);
    assert.equal(audit.errors[26],undefined);
    assert.equal(board.rows[51].stats.aggregateWritten,undefined);
    assert.equal(board.rows[50].stats.aggregateWritten,undefined);
    assert.equal(board.rows[26].stats.aggregateWritten,true);
    const entry=board.rows[26];
    const counts=sampleOnsite(audit.agendaResults[0],entry.stats);
    p={...p,...submitPractice(p,audit,board,{26:{basis:entry.basis,seq:null,counts}})};
    audit=practiceAudit(c,p);
    board=practiceBoard(c,p,audit);
    p={...p,...decidePractice(p,audit,board,26,{original:true,witnessed:true,sequence:board.rows[26].seq})};
    const result=practiceAudit(c,p).agendaResults[0];
    assert.equal(result.fixed.yes,1);
    assert.equal(result.final.yes,3);
    assert.equal(result.changedSinceConfirmation,false);
    assert.equal(result.mismatch,false);
});

test('rehearsal uses only the selected roster and agenda definitions',()=>{
    assert.deepEqual(config.members.map(m=>m.id),[1,2,3,4]);
    assert.deepEqual(config.items.map(a=>a.id),[26,50,51]);
    assert.deepEqual(config.positions,data.electionPositions[25]);
    assert.doesNotMatch(JSON.stringify(config),/private|onsite_yes|실전|vote_snapshot|tallyConfirmations/);
    assert.equal(rehearsalConfig(26,agendas,members,data),null);
    const audit=practiceAudit(config,emptyPractice());
    assert.equal(audit.meetingStats.total,0);
    assert.equal(audit.agendaResults[0].totalVotes,0);
    assert.equal(audit.opening.ready,false);
});

test('rehearsal has separate paper, mail, anonymous and onsite counts, with no live writes',()=>{
    const before=JSON.stringify({agendas,members,data});
    let p=emptyPractice();
    for(const [i,type] of ['direct','direct','proxy','written'].entries()){
        p=changeAttendance(p,i+1,{type,election:type!=='proxy'});
    }
    assert.match(practiceAudit(config,p).errors[26],/미입력/);
    p.papers={26:{4:'yes'},50:{4:'no'},51:{4:'yes'}};
    p.counts={26:{yes:2,no:1},50:{yes:2},51:{yes:2,no:2}};
    const audit=practiceAudit(config,p);
    assert.equal(audit.opening.ready,true);
    assert.deepEqual(audit.errors,{});
    assert.deepEqual(audit.agendaResults.map(r=>[r.attendanceCount,r.totalVotes,r.result]),
        [[4,4,'가결'],[3,3,'당선'],[4,4,'미가결']]);
    assert.match(practiceDeclaration(audit.agendaResults[1],audit.electionAgendas),/당선/);
    assert.equal(audit.agendaResults[2].fixed.yes,0);
    assert.deepEqual(changeAttendance(p,4,null).papers[26],{});
    p.open=false;
    assert.equal(changeAttendance(p,4,null),p);
    assert.equal(JSON.stringify({agendas,members,data}),before);
    assert.equal(practiceAudit(config,emptyPractice()).meetingStats.total,0);
});

const full={...config,members:Array.from({length:85},(_,i)=>({id:i+1})),
    items:[{...config.items[0],type:'twoThirds'},...config.items.slice(1),
        ...Array.from({length:24},(_,i)=>({id:100+i,order_index:5+i,title:'일반 '+i,type:'majority'}))]};

test('desk imports only this meeting’s attendance, keeping election-only participants out of quorum',async()=>{
    const rows=Array.from({length:18},(_,i)=>({id:i+2,member_id:i+1,meeting_id:25,
        type:i<14?'direct':null,has_election:true,proxy_name:'private',choice:'yes'}));
    rows.push({id:1,member_id:1,meeting_id:25,type:'proxy'},
        {id:100,member_id:19,meeting_id:5,type:'written'},
        {id:101,member_id:99,meeting_id:25,type:'direct'});
    const client={from(table){assert.equal(table,'attendance');return this;},
        select(fields){assert.equal(fields,'id,meeting_id,member_id,type,has_election,proxy_name,ballot_issued,ratification_issued');return this;},
        eq(field,id){assert.equal(field,'meeting_id');assert.equal(id,25);return this;},
        order(){return this;},range(){return {count:rows.length,data:rows};}};
    const records=await readDeskAttendance(client,25);
    assert.equal(records[19],undefined);
    assert.doesNotMatch(JSON.stringify(records),/private|choice|proxy_name/);
    rows.push({id:102,member_id:19,meeting_id:25,type:'proxy',proxy_name:' 대리인A ',choice:'no'});
    rows[0].ballot_issued=true;
    rows[0].ratification_issued=false;
    const updated=await readDeskAttendance(client,25);
    const snapshot=deskSnapshot(full,{meetingId:25,at:'now',records:updated});
    updated[19].proxyName='changed';
    assert.deepEqual(snapshot.records[1],{type:'direct',election:true,ballotIssued:true,ratification:false});
    assert.deepEqual(snapshot.records[19],{type:'proxy',election:false,proxyName:'대리인A'});
    const result={meetingId:25,at:'2026-12-24T01:00:00Z',records};
    const frozen={...emptyPractice(),...deskSnapshot(full,result),open:false};
    assert.equal(frozen.records[99],undefined);
    assert.equal(frozen.records[18].type,null);
    assert.deepEqual(frozen.papers,{});
    const audit=practiceAudit(full,frozen);
    assert.deepEqual(audit.meetingStats,{direct:14,proxy:0,written:0,total:14,election:18,participantTotal:18});
    assert.equal(audit.opening.included,14);
    assert.equal(audit.opening.target,43);
    assert.equal(audit.agendaResults.find(r=>r.id===50).attendanceCount,18);
    assert.ok(audit.errors[50]);
    const board=practiceBoard(full,frozen,audit);
    assert.equal(board.rows[50].stats.total,18);
    assert.equal(board.rows[50].stats.onsite,14);
    assert.equal(board.rows[50].stats.fixedAttendanceCount,4);
    assert.equal(Object.keys(samplePapers(full,frozen)[50]).length,4);
    records[1].type='proxy';
    assert.equal(frozen.records[1].type,'direct');
    assert.throws(()=>deskSnapshot(full,{...result,meetingId:5}));
    client.range=()=>({error:{message:'offline'}});
    assert.equal(await readDeskAttendance(client,25),null);
});

test('manual and explicitly fixed rehearsals stay separate from live attendance',()=>{
    const p=emptyPractice();
    assert.equal(followsDesk(p),true);
    assert.equal(followsDesk({...p,chair:true}),true);
    for (const saved of [{source:'manual'},{records:sampleAttendance(full)},{open:false},
        {deskAt:'2026-12-24'},{history:[{}]},{counts:{26:{yes:1}}},{papers:{26:{1:'no'}}}])
        assert.equal(followsDesk({...p,...saved}),false);
});
test('live count follows admissions after starting and resumes after closing or manual freeze',()=>{
    const legacy={...emptyPractice(),deskAt:'old',open:false};
    assert.equal(followsDesk(legacy),true);
    assert.equal(followsDesk({...legacy,source:'fixed'}),false);
    assert.equal(followsDesk({...legacy,source:'live'}),true);
    const closed={deskAt:'closed',deskStatus:'closed',records:{1:{type:'direct'}}};
    assert.equal(nextDeskSnapshot(null,closed),closed);
    assert.equal(nextDeskSnapshot(closed,{...closed,records:{}}),closed);
    const reopened={deskStatus:'open',records:{}};
    assert.equal(nextDeskSnapshot(closed,reopened),reopened);
});

test('desk updates 28 to 29 and 25 to 26 with separate thresholds and stale drafts',()=>{
    const setup={...full,items:full.items.map(item=>item.type==='election'?{...item,secret_ballot:true}:item)};
    const records=Object.fromEntries(Array.from({length:32},(_,i)=>[i+1,{
        type:i<19?'direct':i===19?'proxy':i<28?'written':null,election:i<18 || i>=28 || (i>=20 && i<23)
    }]));
    const p={...emptyPractice(),open:false,deskAt:'now',records};
    const before=practiceAudit(setup,p);
    const old=practiceBoard(setup,p,before);
    const updated={...p,records:{...records,33:{type:'written',election:true}}};
    const audit=practiceAudit(setup,updated);
    const board=practiceBoard(setup,updated,audit);
    assert.equal(countAttendance(before).total,28);
    assert.equal(countAttendance(before).election,25);
    const {opening,...stats}=countAttendance(audit);
    assert.deepEqual(stats,{total:29,direct:19,proxy:1,written:9,election:26,onsite:18,mail:8});
    assert.equal(opening.target-opening.included,14);
    assert.equal(attendanceMatches(audit,old),false);
    assert.equal(attendanceMatches(audit,board),true);
    assert.equal(board.rows[50].stats.onsite,26);
    assert.equal(board.rows[26].stats.onsite,20);
    assert.notEqual(audit.agendaResults[0].thresholdLabel,before.agendaResults[0].thresholdLabel);
    const row=audit.agendaResults.find(r=>r.id===50);
    const values=sampleOnsite(row,old.rows[50].stats);
    old.rows[50].counts=values;
    const draft=displacedCounts(old,board)[50];
    const item=inspectCount(row,board.rows[50],draft,audit.electionAgendas);
    assert.equal(item.stale,true);
    assert.equal(item.values,values);
    assert.ok(!item.submission && !item.decision);
    assert.deepEqual(displacedCounts(old,{...board,duty:'observer'}),{});
    assert.deepEqual(updated.papers,{});
});

test('legacy confirmed totals stay fixed during desk changes while pending agendas update',()=>{
    const p=session();
    const restored=restorePractice(full,{...p,deskAt:'old',counts:{26:{yes:45,no:0,abstain:0}},confirmed:{26:true}});
    const changed=sheet({...restored,records:{...p.records,61:{type:'direct',election:true}}});
    const row=changed.audit.agendaResults[0];
    assert.equal(row.frozen,true);
    assert.equal(row.attendanceCount,60);
    assert.equal(row.final.yes,57);
    assert.equal(row.changedSinceConfirmation,true);
    assert.equal(changed.audit.agendaResults[2].attendanceCount,61);
});

function session() {
    const p={...emptyPractice(),records:sampleAttendance(full),open:false};
    p.papers=samplePapers(full,p);
    return p;
}
function sheet(p) {
    const audit=practiceAudit(full,p);
    const board=practiceBoard(full,p,audit);
    const entries=Object.fromEntries(audit.agendaResults.map(row=>{
        const {basis,seq,stats}=board.rows[row.id];
        return [row.id,{basis,seq,counts:sampleOnsite(row,stats)}];
    }));
    return {audit,board,entries};
}

test('chair rehearsal simulates separate attendance, mail and anonymous ballots without replacing responses',()=>{
    const p=session();
    const {audit,board,entries}=sheet(p);
    assert.deepEqual(audit.meetingStats,{direct:40,proxy:5,written:15,total:60,election:55,participantTotal:60});
    assert.deepEqual(audit.errors,{});
    assert.deepEqual(board.rows[26].stats.fixed,{yes:12,no:3,abstain:0});
    assert.deepEqual(entries[26].counts,{issued:45,returned:45,yes:36,no:8,abstain:1,invalid:0});
    assert.equal(entries[50].counts.issued,40);
    assert.equal(Object.keys(p.papers[50]).length,15);
    assert.equal(p.papers[51],undefined);
    assert.equal(entries[51].counts.issued,60);
    p.papers[26][46]='no';
    delete p.papers[26][47];
    const filled=samplePapers(full,p);
    assert.equal(filled[26][46],'no');
    assert.equal(filled[26][47],'yes');
    assert.equal(p.papers[26][47],undefined);
});

test('chair submits all rows, reviews the latest submission, then cancels and resubmits one row',()=>{
    const p=session();
    const {audit,board,entries}=sheet(p);
    const submitted={...p,...submitPractice(p,audit,board,entries)};
    assert.equal(Object.keys(submitted.submissions).length,27);
    assert.deepEqual(p.counts,{});
    const current=sheet(submitted);
    const checks={original:true,witnessed:true,sequence:current.board.rows[26].seq};
    const review=flags=>decidePractice(submitted,current.audit,current.board,26,flags);
    for (const diff of [{original:false},{witnessed:false},{sequence:0}])
        assert.throws(()=>review({...checks,...diff}),/현장 검산/);
    const confirmed={...submitted,...review(checks)};
    const locked=sheet(confirmed);
    assert.equal(locked.audit.agendaResults.filter(r=>r.frozen).length,1);
    assert.equal(locked.audit.agendaResults[0].result,'가결');
    assert.deepEqual(confirmed.confirmed[26].votes,{yes:48,no:11,abstain:1});
    assert.deepEqual(confirmed.confirmed[26].countReview,checks);
    const cancel=reason=>decidePractice(confirmed,locked.audit,locked.board,26,null,reason);
    assert.throws(()=>cancel(' '),/취소 사유/);
    const reopened={...confirmed,...cancel('재검산')};
    const updated=sheet(reopened);
    assert.equal(updated.board.rows[26].counts,null);
    assert.equal(updated.board.rows[50].chairSubmitted,true);
    assert.equal(reopened.history.at(-1).details.reason,'재검산');
    assert.throws(()=>submitPractice(reopened,updated.audit,updated.board,{26:entries[26]}),/기준/);
    assert.ok(submitPractice(reopened,updated.audit,updated.board,{26:updated.entries[26]}).submissions[26]);
});

test('chair rehearsal blocks open reception, invalid sheets and outdated attendance',()=>{
    const p=session();
    const {audit,board,entries}=sheet(p);
    assert.throws(()=>submitPractice({...p,open:true},audit,board,entries),/마감/);
    for (const diff of [{invalid:2},{returned:44},{no:7}]) {
        const entry={...entries[26],counts:{...entries[26].counts,...diff}};
        assert.throws(()=>submitPractice(p,audit,board,{...entries,26:entry}),/표수/);
    }
    const submitted={...p,...submitPractice(p,audit,board,entries),open:true};
    const changed={...changeAttendance(submitted,1,null),open:false};
    const updated=sheet(changed);
    assert.equal(updated.board.rows[26].chairSubmitted,false);
    assert.throws(()=>decidePractice(changed,updated.audit,updated.board,26,
        {original:true,witnessed:true,sequence:1}),/현장 검산/);
    assert.throws(()=>submitPractice(changed,updated.audit,updated.board,entries),/기준/);
    assert.deepEqual(emptyPractice().history,[]);
});
