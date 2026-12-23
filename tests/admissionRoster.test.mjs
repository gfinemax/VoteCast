import test from 'node:test';
import assert from 'node:assert/strict';
import { rosterRows, rosterFilters, matchesAdmission, projectedStats, initialAdmissionVotes } from '../src/lib/admissionRoster.js';
import { electionGroups, mailProblem } from '../src/lib/electionManagement.js';

const records=new Map([
    [1,{type:'proxy',proxy_name:' 가 나 ',has_election:true}],
    [2,{type:'proxy',proxy_name:'가나'}],
    [3,{type:'proxy',proxy_name:' '}],
    [4,{type:null,has_election:true}],
    [5,{type:'direct',proxy_name:'hidden',has_election:true}]
]);
const rows=rosterRows(Array.from({length:6},(_,i)=>({id:i+1,label:'조합원'+(i+1)})),records);
const filter=(key,query)=>rows.filter(r=>matchesAdmission(r,key,query)).map(r=>r.id);

const approvals=[
    {id:10,title:'감사 후보 · 기호 1번 가',election_method:'approval_majority'},
    {id:11,title:'대의원 후보 · 기호 1번 나',election_method:'approval_majority'},
    {id:12,title:'대의원 후보 · 기호 2번 다',election_method:'approval_majority'}
];

test('new admission drafts default every named approval to yes independently',()=>{
    const groups=electionGroups(approvals,[{position:'대의원',seats:2,method:'approval_majority'}]);
    const draft=initialAdmissionVotes(rows[5],7,groups,[]);
    assert.deepEqual(draft,{10:'yes',11:'yes',12:'yes'});
    assert.equal(mailProblem(groups,draft),'');
    draft[11]='no';
    draft[12]='abstain';
    assert.equal(mailProblem(groups,draft),'');
    assert.deepEqual(initialAdmissionVotes(rows[5],7,groups,[]),{10:'yes',11:'yes',12:'yes'});
});

test('secret ballots, mixed groups, runoffs and plurality candidates have no defaults',()=>{
    const groups=electionGroups([...approvals,
        {id:13,title:'대의원 후보 · 라',election_method:'approval_majority',secret_ballot:true},
        {id:14,title:'조합장 후보 · 마',election_method:'chair_runoff'},
        {id:15,title:'이사 후보 · 바',election_method:'plurality'},
        {id:16,title:'위원 후보 · 사',election_method:'approval_majority',secret_ballot:true}
    ]);
    assert.deepEqual(initialAdmissionVotes(rows[5],7,groups,[]),{10:'yes'});
});

test('edits preserve only this member’s saved mail responses, including gaps',()=>{
    const groups=electionGroups(approvals);
    const saved=[
        {meeting_id:7,member_id:4,agenda_id:10,choice:'no'},
        {meeting_id:7,member_id:4,agenda_id:11,choice:'abstain'},
        {meeting_id:8,member_id:4,agenda_id:12,choice:'yes'},
        {meeting_id:7,member_id:1,agenda_id:12,choice:'yes'}
    ];
    const draft=initialAdmissionVotes(rows[3],7,groups,saved);
    assert.deepEqual(draft,{10:'no',11:'abstain'});
    assert.ok(mailProblem(groups,draft));
    assert.deepEqual(initialAdmissionVotes(rows[1],7,groups,saved),{});
    assert.deepEqual(initialAdmissionVotes(rows[4],7,groups,saved),{});
});

test('attendance list distinguishes general and election-only registrations',()=>{
    assert.deepEqual(filter('none'),[4,6]);
    assert.deepEqual(filter('absent'),[2,3,6]);
    assert.deepEqual(filter('onsite'),[5]);
    assert.deepEqual(filter('mail'),[1,4]);
});

test('top filters count each member once, with general attendance taking precedence over mail',()=>{
    const byMember=new Map(records);
    byMember.set(2,{type:'written',has_election:true});
    const list=rosterRows(rows,byMember);
    const ids=key=>list.filter(row=>matchesAdmission(row,key)).map(row=>row.id);
    assert.deepEqual(ids('electionOnly'),[4]);
    assert.deepEqual(ids('unregistered'),[6]);
    assert.deepEqual(ids('written'),[2]);
    assert.deepEqual(ids('proxy'),[1,3]);
    assert.deepEqual(ids('mail'),[1,2,4]);
    assert.deepEqual(ids('none'),[4,6]);
    assert.deepEqual(rosterFilters.slice(1).flatMap(([key])=>ids(key)).sort(),ids('all'));
    assert.ok(matchesAdmission(list[1],'written','조합원2'));
    assert.equal(matchesAdmission(list[1],'electionOnly','조합원2'),false);
    byMember.set(4,{type:'direct',has_election:true});
    assert.equal(rosterRows(rows,byMember)[3].category,'direct');
});

test('proxy filter uses only current attendance, groups whitespace variants and flags missing names',()=>{
    assert.deepEqual(filter('proxy','가나'),[1,2]);
    assert.deepEqual(filter('issue'),[1,2,3]);
    assert.deepEqual(filter('all','hidden'),[]);
    assert.equal(rows[2].issue,'성명 미입력');
});

test('switching proxy to direct and election-only to written previews the net change',()=>{
    const base={direct:1,proxy:3,written:0,total:4,election:3};
    assert.deepEqual(projectedStats(base,records.get(1),'direct','none'),{direct:2,proxy:2,written:0,total:4,election:2});
    assert.deepEqual(projectedStats(base,records.get(4),'written','mail'),{direct:1,proxy:3,written:1,total:5,election:3});
});
