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
