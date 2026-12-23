import test from 'node:test';
import assert from 'node:assert/strict';
import { rosterRows, matchesAdmission, projectedStats } from '../src/lib/admissionRoster.js';

const records=new Map([
    [1,{type:'proxy',proxy_name:' 가 나 ',has_election:true}],
    [2,{type:'proxy',proxy_name:'가나'}],
    [3,{type:'proxy',proxy_name:' '}],
    [4,{type:null,has_election:true}],
    [5,{type:'direct',proxy_name:'hidden',has_election:true}]
]);
const rows=rosterRows(Array.from({length:6},(_,i)=>({id:i+1,label:'조합원'+(i+1)})),records);
const filter=(key,query)=>rows.filter(r=>matchesAdmission(r,key,query)).map(r=>r.id);

test('attendance list distinguishes general and election-only registrations',()=>{
    assert.deepEqual(filter('none'),[4,6]);
    assert.deepEqual(filter('absent'),[2,3,6]);
    assert.deepEqual(filter('onsite'),[5]);
    assert.deepEqual(filter('mail'),[1,4]);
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
