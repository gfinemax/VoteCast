import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agendaQuorumIssue, configuredRule, defaultRule, evaluateQuorum, frozenRule, meetingReportStats, quorumReport } from '../src/lib/quorum.js';

test('a majority can open the meeting while individual votes still require attendance', () => {
    const stats={totalMembers:100,direct:16,proxy:5,fixedAttendanceCount:30};
    assert.equal(evaluateQuorum('folder',stats,100).ready,true);
    assert.equal(evaluateQuorum('folder',{...stats,direct:15},100).ready,false);
    assert.equal(agendaQuorumIssue(stats,'majority'),'직접 참석 4명 부족');
    assert.equal(agendaQuorumIssue(stats,'special'),'특별결의 출석 16명 부족 · 직접 참석 4명 부족');
    assert.equal(agendaQuorumIssue(stats,'election'),'선거 참여 5명 부족 · 직접 참석 4명 부족');
    assert.equal(agendaQuorumIssue({...stats,direct:20},'majority'),'서버 의결 기준 확인 필요');
});

const meeting = { id:1, type:'folder' };
const special = { id:2, type:'twoThirds',title:'조합규약 변경의 건' };
const opening = (direct, written, items=[special]) => quorumReport(
    meetingReportStats(meeting,items,{direct,proxy:5,written},85));

test('17 onsite with 2 proxies opens at 43 but leaves 15 direct attendees for voting', () => {
    const stats={totalMembers:85,direct:15,proxy:2,fixedAttendanceCount:26};
    const open=evaluateQuorum('folder',stats,85);
    assert.deepEqual([open.included,open.target,open.ready],[43,43,true]);
    const vote=evaluateQuorum('majority',stats,85);
    assert.deepEqual([vote.direct,vote.directPercent,vote.directTarget,vote.ready],[15,20,17,false]);
    assert.equal(agendaQuorumIssue(stats,'majority'),'직접 참석 2명 부족');
    assert.equal(agendaQuorumIssue(stats,'twoThirds'),'특별결의 출석 14명 부족 · 직접 참석 2명 부족');
    const rule={...defaultRule('majority'),direct:10};
    const ordinary=evaluateQuorum('majority',stats,85,rule);
    assert.deepEqual([ordinary.directPercent,ordinary.directTarget,ordinary.ready],[10,9,true]);
    assert.equal(evaluateQuorum('special',stats,85,{...rule,target:'twoThirds'}).directPercent,20);
});

test('opening is independent from in-person voting and special attendance', () => {
    const early = opening(10,31);
    assert.equal(early.q.ready,true);
    assert.equal(early.met,false);
    assert.match(early.message,/개의 기준 충족 · 직접 참석 7명 부족/);
    assert.equal(opening(6,31).q.ready,false);
    assert.equal(opening(7,31).q.ready,true);
    assert.match(opening(17,31).message,/규약 변경 4명 부족/);
    const ready = opening(21,31);
    assert.equal(ready.met,true);
    assert.deepEqual(ready.rows.map(r=>r.target),[43,17,57]);
    assert.equal(opening(17,31,[]).rows.length,2);
    assert.equal(opening(17,31,[]).met,true);
    assert.equal(quorumReport({totalMembers:0}).met,false);
    assert.equal(evaluateQuorum('majority',{direct:16,proxy:30},85).ready,false);
    assert.equal(evaluateQuorum('majority',{direct:17,proxy:26},85).ready,true);
    assert.equal(evaluateQuorum('twoThirds',{direct:17,proxy:39},85).ready,false);
    assert.equal(evaluateQuorum('twoThirds',{direct:17,proxy:40},85).ready,true);
});

test('a majority ballot can require 10% or 20% without changing the vote or opening denominator',()=>{
    const ordinary={id:32,type:'majority',title:'제7-1호 추인'};
    const audit={id:31,type:'majority',title:'제6호 감사 선출'};
    const folder={id:25};
    const stats={direct:15,proxy:2,written:26};
    const report=quorumReport(meetingReportStats(folder,[ordinary,audit],stats,85));
    assert.equal(report.q.ready,true);
    assert.deepEqual(report.rows.map(r=>[r.count,r.target,r.met]),[
        [43,43,true],[15,9,true],[15,17,false]
    ]);
    for (const id of [31,50,51,52]) {
        const agenda={id,type:id===31?'majority':'election'};
        assert.equal(configuredRule(folder,agenda).direct,20);
    }
    for (let id=26;id<=49;id++) {
        if(id===31) continue;
        const type=id===26?'twoThirds':'majority';
        const rule=configuredRule(folder,{id,type});
        const q=evaluateQuorum(type,stats,85,rule);
        assert.deepEqual([q.directPercent,q.directTarget,q.directMet],[10,9,true]);
        assert.equal(q.ready,id!==26);
    }
    const specialStats={...stats,totalMembers:85,quorumRule:configuredRule(folder,special)};
    assert.equal(agendaQuorumIssue(specialStats,'special'),'특별결의 출석 14명 부족');
    const before={stats:{quorumRule:null}};
    assert.equal(evaluateQuorum('majority',stats,85,frozenRule(before,'majority')).directTarget,17);
    assert.equal(configuredRule({id:24},ordinary),null);
});

test('custom rules count only eligible attendees, round upward and preserve earlier decisions', () => {
    const stats = { direct:20, proxy:5, fixedAttendanceCount:32 };
    const rule = { ...defaultRule('majority'),target:'60',direct:10,proxy:false };
    const q = evaluateQuorum('majority',stats,86,rule);
    assert.deepEqual([q.included,q.target,q.directTarget,q.ready],[52,52,9,true]);
    assert.equal(evaluateQuorum('majority',stats,86,{...rule,written:false}).included,20);
    const election = defaultRule('election');
    const custom = { ...election,direct:30 };
    const m = { ...meeting,quorum_rules:{ election, election_4:custom } };
    assert.equal(configuredRule(m,{type:'election',id:3}),election);
    assert.equal(configuredRule(m,{type:'election',id:4}),custom);
    assert.equal(evaluateQuorum('election',stats,86,custom).ready,false);
    assert.equal(frozenRule({stats:{}},'majority').direct,0);
    assert.equal(frozenRule({stats:{quorumRule:rule}},'majority'),rule);
});
