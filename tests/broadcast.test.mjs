import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRundown, meetingGroups, prepareProgram, programSettings, publishedProgram, showsQuorumFooter } from '../src/lib/broadcast.js';

const meetings = () => meetingGroups([
    { id:1, type:'folder', title:'A', presentation_source:'master.pdf' },
    { id:2, type:'majority', title:'결산', start_page:12 },
    { id:3, type:'election', title:'선거', presentation_source:'local.pdf' },
    { id:4, type:'folder', title:'B' }
]);

test('the agenda sequence supports interludes and separate meeting and election quorum screens', () => {
    const [a,b] = meetings();
    const cue = { id:'extra', title:'휴식', kind:'notice', after:'1:2:vote' };
    const list = makeRundown(a,[cue]);
    const find = id => list.find(row=>row.id===id);
    assert.equal(list[list.indexOf(find(cue.after))+1].id,cue.id);
    assert.equal(prepareProgram(find('1:quorum'),a).agendaId,1);
    assert.equal(prepareProgram(find('1:3:quorum'),a).agendaType,'election');
    assert.equal(makeRundown(b).some(row=>row.agenda),false);
    a.items.shift();
    assert.equal(makeRundown(a,[cue]).filter(row=>row.id===cue.id).length,1);
});

test('only opening, agenda slides and voting/counting notices show live quorum', () => {
    const [a] = meetings();
    const cues = makeRundown(a,[{ id:'extra', after:'1:open', kind:'notice', title:'공지' }]);
    const programs = cues.map(cue=>prepareProgram(cue,a));
    assert.deepEqual(programs.filter(showsQuorumFooter).map(p=>p.id),
        ['1:open','1:2:slides','1:2:vote','1:2:count','1:3:slides','1:3:vote','1:3:count']);
    a.presentation_source = '';
    const fallback = prepareProgram(cues.find(c=>c.id==='1:2:slides'),a);
    assert.equal(fallback.kind,'notice');
    assert.equal(showsQuorumFooter(fallback),true);
    assert.equal(showsQuorumFooter({id:'1:2:result',kind:'result',agendaId:2}),false);
});

test('selecting another agenda or page does not change the published PDF or announcement', () => {
    const [a] = meetings();
    const slides = makeRundown(a).filter(row=>row.kind==='slides');
    const live = programSettings(prepareProgram(slides[0],a));
    assert.equal(live.projector_data.program.src,'master.pdf');
    assert.equal(prepareProgram(slides[1],a,4).src,'local.pdf');
    assert.equal(prepareProgram(slides[0],a,8).page,8);
    assert.equal(live.projector_data.program.page,12);
    const planned = {kind:'notice',title:'개표 안내',body:'집계 중'};
    const program = prepareProgram(planned,a);
    planned.body = '준비 중인 문구';
    assert.equal(publishedProgram({program,currentAgendaId:3}).body,'집계 중');
});

test('a result requires a frozen vote and stays unchanged after edits or undo', () => {
    const [a] = meetings();
    const result = makeRundown(a).find(row=>row.kind==='result');
    assert.equal(prepareProgram(result,a),null);
    result.agenda.vote_revision = 0;
    result.agenda.vote_snapshot = {stats:{total:3},votes:{yes:2,no:1,abstain:0},declaration:'가결'};
    const sent = prepareProgram(result,a);
    result.agenda.vote_snapshot.votes.yes = 0;
    result.agenda.vote_snapshot = null;
    assert.equal(prepareProgram(result,a),null);
    assert.equal(sent.yes,2);
    assert.equal(sent.body,'가결');
    assert.equal(sent.revision,0);
    assert.equal(programSettings(sent).projector_mode,'RESULT');
    assert.equal(publishedProgram({projectorMode:'RESULT',currentAgendaId:2,agendas:a.items}).kind,'notice');
});
