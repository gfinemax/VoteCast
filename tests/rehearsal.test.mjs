import assert from 'node:assert/strict';
import test from 'node:test';
import { rehearsalConfig, practiceAudit, emptyPractice, changeAttendance, practiceDeclaration } from '../src/lib/rehearsal.js';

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
