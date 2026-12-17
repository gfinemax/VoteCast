import test from 'node:test';
import assert from 'node:assert/strict';
import { meetingGroups } from '../src/lib/broadcast.js';
import { initialCountingSelection, studioSelection } from '../src/lib/studioSelection.js';

const agendas = [
    { id: 10, type: 'folder' }, { id: 11, type: 'majority' }, { id: 12, type: 'election' },
    { id: 20, type: 'folder' }, { id: 21, type: 'majority' }
];
const groups = meetingGroups(agendas);
const state = { currentAgendaId: 11, activeMeetingId: 10, voteData: {} };

test('counting keeps the original meeting and agenda while the operator advances', () => {
    const local = initialCountingSelection(groups, state);
    for (const next of [{ ...state, currentAgendaId: 12 }, { ...state, currentAgendaId: 21, activeMeetingId: 20 }]) {
        const { meeting, work } = studioSelection(groups, next, null, local);
        assert.equal(meeting.id, 10);
        assert.equal(work.id, 11);
        assert.equal(studioSelection(groups, next, null, null).work.id, next.currentAgendaId);
    }
});

test('each local selection reads the latest result and never falls back to a different agenda', () => {
    const local = { meetingId: 10, agendaId: 12 };
    const updated = agendas.map(item => item.id === 12 ? { ...item, vote_snapshot: { result: 'PASSED' } } : item);
    assert.equal(studioSelection(meetingGroups(updated), state, null, local).work.vote_snapshot.result, 'PASSED');
    assert.equal(studioSelection(groups, state, null, null).work.id, 11);
    assert.equal(studioSelection(meetingGroups(agendas.filter(a => a.id !== 12)), state, null, local).work, undefined);
    assert.equal(studioSelection(groups, state, null, { meetingId: 20, agendaId: 12 }).work, undefined);
    assert.equal(studioSelection(groups, state, null, { meetingId: 10 }).work, undefined);
    assert.equal(studioSelection([], state, null, local).work, undefined);
});

test('a meeting without a current decision waits for an explicit selection', () => {
    const local = initialCountingSelection(groups, { ...state, currentAgendaId: 10 });
    assert.equal(local.meetingId, 10);
    assert.equal(studioSelection(groups, state, null, local).work, undefined);
    const counting = initialCountingSelection(groups, { voteData: {
        meetingAdmissionStatus: { 10: 'closed' }, writtenCountingStatus: { 10: 'open' }
    } });
    assert.equal(counting.meetingId, 10);
});
