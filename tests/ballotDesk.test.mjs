import assert from 'node:assert/strict';
import test from 'node:test';
import { ballotRoster } from '../src/lib/ballotDesk.js';
import { mergeDeskSnapshot } from '../src/lib/deskSnapshot.js';

import { getMeetingAttendanceStats, getUniqueAttendanceRecords } from '../src/lib/voteCalculations.js';
import { paperTotals } from '../src/lib/paperIssue.js';
import { deskElectionStats } from '../src/app/checkin/deskView.js';

test('QR and signed desks include postal receipts once and distinguish participation from issuance',()=>{
    const members=Array.from({length:85},(_,i)=>({id:i+1}));
    const activeMemberIdSet=new Set(members.map(m=>m.id));
    const attendance=members.slice(0,55).map(({id})=>({
        id,member_id:id,meeting_id:25,type:id<=24?'direct':id===25?'proxy':id===26?null:'written',
        has_election:id!==24 && id<=53,ballot_issued:id<=23
    }));
    attendance.push({...attendance[0],member_id:86},{...attendance[0],meeting_id:26,member_id:54},attendance[24]);
    const records=getUniqueAttendanceRecords(attendance,25,activeMemberIdSet);
    const opening=getMeetingAttendanceStats(attendance,25,activeMemberIdSet);
    const papers=paperTotals(records);
    const {counts}=ballotRoster(members,new Map(records.map(r=>[r.member_id,r])));
    assert.deepEqual([counts.issued,counts.ready,counts.mail,counts.election],[23,1,29,52]);
    for (const secret_ballot of [undefined,true]) {
        const stats=deskElectionStats(opening,papers,{
            agenda:{id:50,type:'election',secret_ballot},meetingId:25,attendance,activeMemberIdSet,mailElectionVotes:[]
        });
        assert.deepEqual([stats.directCount,stats.actualMailVoteCount,stats.expectedTotalVotes,papers.election],
            [23,counts.mail,counts.election,counts.issued]);
    }
});

const members=Array.from({length:8},(_,i)=>({id:i+1,unit:String(101+i),name:'조합원 '+(i+1),proxy:'위임받은 사람'}));
const records=new Map([
    [1,{id:1,type:'direct',has_election:false,ballot_issued:false}],
    [2,{id:2,type:'direct',has_election:true,ballot_issued:true}],
    [3,{id:3,type:'proxy',has_election:true}],
    [4,{id:4,type:'written'}],
    [5,{id:5,type:'direct',has_election:true,ballot_issued:false}],
    [6,{id:6,type:'direct',has_election:false,ballot_issued:false}],
    [7,{id:7,type:'proxy'}]
]);
const phase={open:true,admission:'open',mine:['2'],blocked:['6'],revision:'phase-a'};

test('issuance separates ready, unresolved, mail and delivered sets and searches member identity only',()=>{
    const {visible,counts}=ballotRoster(members,records,phase);
    assert.deepEqual(counts,{all:8,direct:4,ready:1,issued:1,unknown:2,mail:1,election:3});
    assert.deepEqual(visible.map(r=>r.member.id),[1,2]);
    assert.equal(visible.length,counts.ready+counts.issued);
    assert.deepEqual(ballotRoster([...members].reverse(),records,phase).visible.map(r=>r.status),['ready','issued']);
    assert.deepEqual(ballotRoster(members,records,phase,'eligible','102').visible.map(r=>r.status),['issued']);
    assert.equal(ballotRoster(members,records,phase,'eligible','103').visible.length,0);
    assert.equal(ballotRoster(members,records,phase,'issued').visible[0].own,true);
    assert.equal(ballotRoster(members,records,{...phase,mine:[]},'issued').visible[0].own,false);
    assert.equal(ballotRoster(members,records,phase,'ready','위임').visible.length,0);
    assert.equal(ballotRoster(members,records,phase,'all','조합원 3').visible[0].status,'mail');
    assert.equal(ballotRoster(members,records,phase,'all','108').visible[0].reason,'미접수');
    assert.deepEqual(ballotRoster(members,records,phase,'all').visible.map(r=>r.status),
        ['ready','issued','mail','absent','unknown','unknown','absent','absent']);
});

test('pending searches keep only ready members and returns show only the issuing account',()=>{
    for (const search of ['','조합원','10','조합원 1']) {
        assert.deepEqual(ballotRoster(members,records,phase,'ready',search).visible.map(r=>r.member.id),[1]);
    }
    for (const member of members.slice(1)) {
        assert.equal(ballotRoster(members,records,phase,'ready',member.unit).visible.length,0);
    }
    assert.deepEqual(ballotRoster(members,records,phase,'mine','조합원').visible.map(r=>r.member.id),[2]);
    assert.equal(ballotRoster(members,records,{...phase,mine:[]},'mine','102').visible.length,0);
    const after=new Map(records).set(1,{id:9,type:'direct',has_election:true,ballot_issued:true});
    assert.equal(ballotRoster(members,after,phase).visible.length,2);
    assert.equal(ballotRoster(members,after,phase,'ready').visible.length,0);
    assert.equal(ballotRoster(members,after,phase,'mine').visible.length,1);
});

test('QR roster polls propagate independent gate changes even when all roster arrays are cached',()=>{
    const versions={members:'a',agendas:'b',attendance:'c',mailElectionVotes:'d'};
    const base={id:'desk',mid:25,label:'테스트',versions,ballotWindow:phase};
    const first=mergeDeskSnapshot(null,{...base,members,agendas:[],attendance:[],mailElectionVotes:[]});
    assert.equal(first.activeMeetingId,25);
    assert.equal(mergeDeskSnapshot(first,{...base,ballotWindow:{...phase}}),first);
    const reassigned=mergeDeskSnapshot(first,{...base,assignment:'management'});
    assert.equal(reassigned.assignment,'management');
    assert.equal(reassigned.role,'checkin');
    assert.equal(reassigned.members,first.members);
    const renamed=mergeDeskSnapshot(reassigned,{...base,label:'담당자',assignment:'management'});
    assert.equal(renamed.deskLabel,'담당자');
    assert.equal(renamed.id,first.id);
    const closed=mergeDeskSnapshot(first,{...base,ballotWindow:{...phase,admission:'closed'}});
    assert.equal(closed.activeMeetingId,null);
    assert.equal(closed.voteData.meetingAdmissionStatus[25],'closed');
    assert.equal(closed.ballotWindow.open,true);
    const reopened=mergeDeskSnapshot(closed,{...base,ballotWindow:{...phase,open:false,revision:'phase-b'}});
    assert.equal(reopened.activeMeetingId,25);
    assert.equal(reopened.voteData.meetingAdmissionStatus[25],'open');
    assert.equal(reopened.ballotWindow.open,false);
    assert.equal(reopened.members,first.members);
});
