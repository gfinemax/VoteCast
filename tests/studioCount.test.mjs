import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTallyAudit } from '../src/lib/tallyCalculations.js';
import { studioCountPreview } from '../src/lib/studioCount.js';

const members=Array.from({length:85},(_,i)=>({id:i+1}));
const attendance=members.slice(0,55).map(({id})=>({
    meeting_id:25,member_id:id,type:id<=21?'direct':id<=25?'proxy':'written'
}));
const agendas=[{id:25,type:'folder',aggregate_written:true},
    {id:27,type:'majority',vote_revision:86,ballot_sheet:null,vote_snapshot:null}];
const audit=buildTallyAudit({meetingId:25,agendas,members,attendance});
const stats={direct:21,proxy:4,onsite:25,fixedAttendanceCount:30,aggregateWritten:true,
    quorumRule:{target:'majority',direct:10,proxy:true,written:true,agendaDirect:true},
    totalMembers:85,total:55,complete:true,fixed:{yes:0,no:0,abstain:0}};
const counts={issued:25,returned:25,yes:16,no:6,abstain:3,invalid:1,
    writtenYes:20,writtenNo:5,writtenAbstain:3,writtenInvalid:2};
const studio={soloCounts:counts,submittedAt:'2026-12-24T22:14:13Z'};
const entry={stats,revision:86,quorum:true,chairSubmitted:true,studio,counts:null};
const board={enabled:true,mode:'solo',admin:true,active:true};
const preview=(changes={},settings={})=>studioCountPreview({...board,...settings,rows:{27:{...entry,...changes}}},audit,27);

test('studio separates abstentions and invalid votes, displays corrections and leaves the agenda untouched',()=>{
    const original=structuredClone(agendas);
    const result=preview();
    assert.equal(result.result,'가결');
    assert.deepEqual(result.lines.map(l=>[l.yes,l.no,l.abstain,l.invalid,l.total,l.target,l.difference]),
        [[20,5,3,2,30,30,0],[16,6,2,1,25,25,0],[36,11,5,3,55,55,0]]);
    assert.deepEqual(result.sheet,{issued:25,returned:25,invalid:1});
    const edited=preview({studio:{soloCounts:{...counts,yes:6,no:16}}});
    assert.equal(edited.result,'부결');
    assert.equal(edited.lines.at(-1).yes,26);
    assert.deepEqual(agendas,original);
    assert.equal(result.vote_snapshot,undefined);
});

test('studio hides partial and conflicting independent submissions until both match',()=>{
    const dual={mode:'dual'};
    const first={first:true,chairSubmitted:false,counts,studio:{}};
    assert.equal(preview(first,dual).lines,undefined);
    const pair={...first,second:true};
    assert.equal(preview(pair,dual).status,'검산 불일치');
    assert.equal(preview(pair,dual).lines,undefined);
    assert.deepEqual(preview({...pair,matched:true},dual).lines,preview().lines);
});

test('no stale preview or manual entry on unavailable, outdated or cancelled submissions',()=>{
    assert.equal(preview({},{enabled:false}),null);
    assert.equal(preview({stats:{...stats,quorumRule:null}}).status,'출석 기준 동기화 중');
    for (const result of [preview({},{admin:false}),preview({},{active:false}),preview({},{unavailable:true}),
        preview({chairSubmitted:false}),preview({studio:null}),preview({revision:85}),
        preview({stats:{...stats,onsite:22,total:52}}),preview({studio:{...studio,needsRecheck:true}}),
        preview({studio:{soloCounts:{...counts,writtenYes:19}}}),studioCountPreview(board,audit,29)]) {
        assert.ok(result.status);
        assert.equal(result.lines,undefined);
        assert.equal(result.result,undefined);
    }
});

test('secret ballots use one combined total without exposing a separate written breakdown',()=>{
    const secret=buildTallyAudit({meetingId:25,agendas:[agendas[0],{...agendas[1],secret_ballot:true}],members,attendance});
    const row={...entry,stats:{...stats,aggregateWritten:false,onsite:55},
        studio:{soloCounts:{issued:55,returned:55,yes:36,no:11,abstain:8,invalid:3}}};
    const result=studioCountPreview({...board,rows:{27:row}},secret,27);
    assert.deepEqual(result.lines,[{label:'통합',yes:36,no:11,abstain:5,invalid:3,total:55,target:55,difference:0}]);
});
