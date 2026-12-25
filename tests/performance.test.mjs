import test from 'node:test';
import assert from 'node:assert/strict';
import { createBallotRefresh, loadMeetingTable } from '../src/lib/ballotRefresh.js';
import { announceAttendance, createCountSync, listenForAttendance } from '../src/lib/attendanceSignals.js';
import { createProjectorRefresh } from '../src/lib/projectorRefresh.js';
import { mergeDeskSnapshot } from '../src/lib/deskSnapshot.js';
import { deskResponse } from '../src/app/api/desk/deskResponse.js';
import { buildRosterSearch, rosterView } from '../src/app/checkin/deskView.js';

test('paper check-in reads only current attendance and the folder order, without changing the full admin feed', async () => {
    const calls = [];
    const load = scope => createBallotRefresh(key => loadMeetingTable(key, scope, mid => {
        calls.push([key,mid]);
        return [];
    }), () => {}, assert.fail);
    const desk = load(25);
    const result = await desk();
    assert.deepEqual(calls.splice(0), [['agendas',null],['attendance',25]]);
    assert.deepEqual(result.writtenVotes, []);
    assert.deepEqual(result.mailElectionVotes, []);
    await desk(['election']);
    assert.deepEqual(calls.splice(0), [['agendas',null],['attendance',25]]);
    await load(5)();
    assert.deepEqual(calls.splice(0), [['agendas',null],['attendance',5],['writtenVotes',5],['mailElectionVotes',5]]);
    await load(null)();
    assert.deepEqual(calls, [['agendas',null],['attendance',null],['writtenVotes',null],['mailElectionVotes',null]]);
});

test('indexed roster search matches member, normalized name, number and changed proxy', () => {
    const members = [{ id:1, name:'조 합원', unit:'101' }, { id:2, name:'김예시', unit:'102', proxy:'대표' }];
    for (const proxy_name of ['처음', '변경']) {
        const records = new Map([[1,{proxy_name}]]);
        const index = buildRosterSearch(members, records);
        for (const term of ['', '조합원'.normalize('NFD'), '1 0 2', '처음', '변경', '대표']) {
            assert.deepEqual(rosterView(members, records, 'pending', term, index),
                rosterView(members, records, 'pending', term));
        }
    }
});

test('responses from a replaced desk reader cannot update the current meeting', async () => {
    let done;
    const slow = new Promise(resolve => { done = resolve; });
    const refresh = createBallotRefresh(() => slow, assert.fail, assert.fail);
    const stop = refresh.activate();
    const read = refresh();
    stop();
    done([]);
    assert.equal(await read, null);
    assert.equal(await refresh(), null);
});

test('ordinary admission requests one table and overlapping changes are never dropped', async () => {
    const calls = [];
    const batches = [];
    const refresh = createBallotRefresh(async key => { calls.push(key); return []; },
        batch => batches.push(Object.keys(batch)), assert.fail);
    const initial = await refresh();
    assert.equal(Object.keys(initial).length, 4);
    calls.length = 0;
    await refresh(['attendance']);
    assert.deepEqual(calls,['attendance']);
    const first = refresh(['attendance']);
    for (let i=0; i<10; i++) refresh(['written','election','agenda']);
    await first;
    assert.deepEqual(batches.at(-2),['attendance']);
    assert.deepEqual(batches.at(-1).sort(),['agendas','attendance','mailElectionVotes','writtenVotes']);
    assert.equal(batches.length,4);
});

test('a failed partial read blocks confirmation until a complete refresh succeeds', async () => {
    let fail = false, errors = 0;
    const batches = [];
    const refresh = createBallotRefresh(async key => fail && key==='attendance' ? null : [],
        batch => batches.push(Object.keys(batch)), () => errors++);
    await refresh();
    fail = true;
    assert.equal(await refresh(['election']),null);
    assert.equal(errors,1);
    assert.equal(batches.length,1);
    fail = false;
    await refresh(['attendance']);
    assert.equal(batches[1].length,4);
    await refresh(['unexpected']);
    assert.equal(batches[2].length,4);
});

function clock() {
    let id = 0;
    const timers = new Map();
    return {
        timers,
        setTimeout(callback, delay) { timers.set(++id,{callback,delay}); return id; },
        clearTimeout(key) { timers.delete(key); },
        async fire(delay) {
            const [key,job] = [...timers].find(([,job])=>job.delay===delay) ?? [];
            assert.ok(job,'expected timer '+delay);
            timers.delete(key);
            await job.callback();
        }
    };
}

test('count signals start immediately, coalesce without dropping changes and stop cleanly', async () => {
    const time=clock(), calls=[];
    let release;
    const sync=createCountSync(signal=>{
        calls.push(signal);
        if (calls.length===1) return new Promise(resolve=>{release=resolve;});
    },time);
    const first=sync.refresh();
    for (let i=0;i<40;i++) void sync.wake();
    assert.deepEqual(calls,[false]);
    release();
    await first;
    assert.deepEqual(calls,[false,true]);
    await time.fire(1000);
    sync.connection(true);
    await Promise.resolve();
    await time.fire(5000);
    const count=calls.length;
    const next=sync.wake();
    assert.equal(calls.length,count+1);
    assert.equal(calls.at(-1),true);
    sync.stop();
    await next;
    await sync.wake();
    assert.equal(time.timers.size,0);
    assert.equal(calls.length,count+1);
});

test('admission notifications contain no ballot data and duplicate local/realtime signals read once', async () => {
    const sent=[],received=[];
    const listener=listenForAttendance(p=>received.push(p));
    try {
        announceAttendance({send:async event=>sent.push(event)},25,'election');
        const [{payload,event}]=sent;
        assert.equal(event,'changed');
        assert.deepEqual(Object.keys(payload).sort(),['change','meetingId','signal']);
        listener.receive(payload);
        assert.equal(received.length,0);
        const remote={...payload,signal:'other:1'};
        listener.receive(remote);
        listener.receive({...remote});
        listener.receive({meetingId:25,change:'attendance'});
        assert.deepEqual(received,[remote,{meetingId:25,change:'attendance'}]);
    } finally {listener.close();}
});

test('projector coalesces bursts, checks stale results quickly and recovers from a missed signal', async () => {
    const time = clock();
    let reads = 0;
    const screens = [];
    let result = { program: { kind:'notice',id:'1:open' } };
    const feed = createProjectorRefresh(async () => { reads++; return result; }, value => screens.push(value),time);
    feed.connection(true);
    await feed.refresh();
    for (let i=0; i<15; i++) await time.fire(4000);
    assert.equal(reads,16);
    assert.equal(screens.length,1);
    for (let i=0; i<100; i++) feed.wake();
    await time.fire(50);
    assert.equal(reads,17);
    result = {program:{kind:'result',yes:66}};
    await time.fire(4000);
    result = {program:{kind:'notice',id:'correction:2'}};
    await time.fire(1000);
    assert.equal(screens.at(-1).program.id,'correction:2');
    result = {program:{kind:'result',yes:60}};
    await time.fire(1000);
    assert.equal(screens.at(-1).program.yes,60);
    result = null;
    await time.fire(1000);
    assert.equal(screens.at(-1),null);
    result = {program:{kind:'notice',id:'1:open'}};
    await time.fire(1000);
    feed.connection(false);
    await time.fire(50);
    await time.fire(1000);
    feed.stop();
    assert.equal(time.timers.size,0);
});

test('projector queues one follow-up read during a slow response and never updates after unmount', async () => {
    const time = clock();
    let finish;
    const seen = [];
    const feed = createProjectorRefresh(() => new Promise(resolve => { finish = resolve; }), v=>seen.push(v),time);
    const first = feed.refresh();
    feed.wake();
    await time.fire(50);
    finish({program:{kind:'notice'}});
    await first;
    const followUp = time.fire(0);
    feed.stop();
    finish({program:{kind:'result'}});
    await followUp;
    assert.equal(seen.length,1);
    assert.equal(time.timers.size,0);
});

test('eight simulated hours leave one watchdog and never repaint an unchanged program', async () => {
    const time = clock();
    let paints = 0;
    const feed = createProjectorRefresh(async () => ({program:{kind:'slides',page:4}}),() => paints++,time);
    feed.connection(true);
    await feed.refresh();
    for (let i=0; i<7200; i++) await time.fire(4000);
    assert.equal(paints,1);
    assert.equal(time.timers.size,1);
    feed.stop();
    assert.equal(time.timers.size,0);
});

test('desk snapshots preserve unchanged rows, refresh edits and isolate meetings and sessions', t => {
    for (const size of [85,300,1000]) {
        const result = {
            status:'active',id:1,mid:1,label:'desk',currentAgendaId:2,
            members:Array.from({length:size},(_,i)=>({id:i+1,unit:String(i+1),name:'테스트 '+(i+1)})),
            agendas:Array.from({length:size===1000?50:24},(_,i)=>({id:i+1,title:'안건 '+i})),
            attendance:[{id:1,member_id:1,type:'direct'}],mailElectionVotes:[]
        };
        const initial = mergeDeskSnapshot(null,deskResponse(result,{}));
        const same = deskResponse(result,initial.versions);
        assert.equal(mergeDeskSnapshot(initial,same),initial);
        const bytes = value => Buffer.byteLength(JSON.stringify(value));
        t.diagnostic(size+' members, unchanged bytes: '+bytes(result)+' -> '+bytes(same));
        assert.ok(bytes(same)<bytes(result)*.1);
        result.attendance = [...result.attendance,{id:2,member_id:2,type:'proxy',proxy_name:'대리인'}];
        const next = mergeDeskSnapshot(initial,deskResponse(result,initial.versions));
        assert.equal(next.members,initial.members);
        assert.equal(next.attendance[0],initial.attendance[0]);
        assert.equal(next.attendance.length,2);
        const records = new Map(next.attendance.map(r=>[r.member_id,r]));
        assert.equal(rosterView(next.members,records,'pending','대리인').visible[0].id,2);
        const edited = mergeDeskSnapshot(next,deskResponse({...result,attendance:[{id:3,member_id:1,type:'written'}]},next.versions));
        assert.equal(edited.attendance.length,1);
        assert.equal(edited.attendance[0].type,'written');
        assert.ok(deskResponse({...result,id:2},initial.versions).members);
        assert.ok(deskResponse({...result,mid:2},initial.versions).members);
        assert.throws(()=>mergeDeskSnapshot(null,same));
        assert.deepEqual(deskResponse({status:'ended'},initial.versions),{status:'ended'});
        assert.equal(deskResponse(result),result);
    }
});
