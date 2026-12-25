import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceLookup, deskChanges, meetingHeading, rosterView } from '../src/app/checkin/deskView.js';

test('election lookup uses member identity, keeps namesakes and rechecks the current attendance',()=>{
    const roster=[{id:1,name:'김하나',unit:'010'},{id:2,name:'김하나',unit:'021',proxy:'이대리'},
        {id:3,name:'박셋',unit:'033'},{id:4,name:'최넷',unit:'044'}];
    const records=new Map([[1,{type:'direct'}],[2,{type:'proxy',proxy_name:'이대리'}],[3,{type:'written',has_election:true}]]);
    const search=q=>attendanceLookup(roster,records,q);
    assert.deepEqual(search(' '),[]);
    assert.deepEqual(search('이대리'),[]);
    assert.deepEqual(search('김 하 나').map(r=>r.type),['direct','proxy']);
    assert.equal(search('010')[0].warning,'');
    assert.match(search('021')[0].warning,/직접 참석 기록 없음/);
    assert.match(search('033')[0].warning,/우편투표/);
    assert.match(search('044')[0].warning,/직접 참석 기록 없음/);
    records.set(1,{type:'direct',has_election:true});
    assert.match(search('010')[0].warning,/확인 필요/);
    records.set(1,{type:'direct',has_election:true,ballot_issued:true});
    assert.match(search('010')[0].warning,/중복 교부 금지/);
});

test('the desk heading shortens a trailing meeting date only', () => {
    assert.deepEqual(meetingHeading('2026년 임시총회(12월26일)'), { title:'2026년 임시총회', date:'12.26' });
    assert.deepEqual(meetingHeading('정기총회 (3월 4일)'), { title:'정기총회', date:'03.04' });
    assert.deepEqual(meetingHeading('정기총회(재개)'), { title:'정기총회(재개)' });
});

test('desk filters track shared records including election-only participation, while search spans the roster', () => {
    const members = [{ id:1, unit:'001', name:'김하나' }, { id:2, unit:'002', name:'이둘' }, { id:3, unit:'003', name:'박셋' }];
    const records = new Map([[1,{ type:'proxy', proxy_name:'김대리' }],[2,{ type:null, has_election:true }]]);
    const ids = (filter, query = '') => rosterView(members, records, filter, query).visible.map(m => m.id);
    assert.deepEqual(ids('all'), [1,2,3]);
    assert.deepEqual(ids('pending'), [3]);
    assert.deepEqual(ids('done'), [1,2]);
    assert.deepEqual(ids('pending', '김 대 리'), [1]);
    assert.deepEqual(ids('pending', '002'), [2]);
    assert.deepEqual(ids('done', '박 셋'), [3]);
    assert.deepEqual(ids('pending', '  '), [3]);
    records.set(3, { type:'written' });
    assert.deepEqual(ids('pending'), []);
    records.delete(1);
    assert.deepEqual(ids('pending'), [1]);
});

test('edit comparison detects meaningful changes, including votes and ballot issuance', () => {
    const agendas = [{id:4}];
    const detail = { meetingType:'proxy', proxyName:'김대리', electionMode:'mail', electionVotes:{4:'yes'}, ballotIssued:false };
    const diff = changes => deskChanges(detail, {...detail,...changes}, agendas);
    assert.deepEqual(diff({proxyName:' 김대리 ', ballotIssued:true}), []);
    assert.deepEqual(diff({proxyName:'박대리'}), ['proxy']);
    assert.deepEqual(diff({electionVotes:{4:'no'}}), ['votes']);
    assert.deepEqual(diff({meetingType:'direct', electionMode:'onsite'}), ['meeting','election']);
    const direct = {...detail, meetingType:'direct', electionMode:'onsite'};
    assert.deepEqual(deskChanges(direct,{...direct, ballotIssued:true},agendas), ['ballot']);
    assert.deepEqual(deskChanges(direct,{...direct, proxyName:'이대리',electionVotes:{}},agendas), []);
});
