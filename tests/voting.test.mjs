import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllRows } from '../src/lib/pagination.js';
import { deriveBallots } from '../src/lib/storeWrittenVoteReconciliation.js';
import { buildDefaultDeclaration, calculateAgendaPass } from '../src/lib/voteCalculations.js';
import { applyManualResults, buildTallyAudit } from '../src/lib/tallyCalculations.js';
import { getExcludedMemberIds, isWrittenCountingOpen } from '../src/lib/storeHelpers.js';
import { fillWrittenDraft, writtenCells, writtenReport } from '../src/lib/writtenCounting.js';
import { areAttendanceListsEqual } from '../src/lib/storeNormalizers.js';
import { canAccess, homeFor } from '../src/lib/roles.js';
import { getDeclarationPreview, getEntryTotals, getVoteCountSummary } from '../src/components/admin/voteControlDerivedData.js';

const folder = { id: 1, type: 'folder', order_index: 1 };
const general = { id: 2, order_index: 2, type: 'majority', title: '일반 안건',
    onsite_yes: 0, onsite_no: 0, onsite_abstain: 0, written_yes: 999, written_no: 0, written_abstain: 0 };
const voters = count => Array.from({ length: count }, (_, i) => ({ id: i + 1 }));
const attending = (n, type = 'direct', has_election = false) => voters(n).map(({ id }) =>
    ({ id, member_id: id, meeting_id: 1, type, has_election }));

test('whole-paper choices only stage editable named resolutions for one member', () => {
    const other = (id, props) => ({...general, id, order_index:id, ...props});
    const state = {
        agendas:[folder, general, other(3), other(4,{vote_snapshot:{number:1}}),
            other(5,{secret_ballot:true}), other(6,{type:'election'}), other(7)],
        members:voters(2), attendance:attending(2,'written'), voteData:{},
        writtenVotes:[{id:15, meeting_id:1, agenda_id:3, member_id:1, choice:'no'},
            {id:16, meeting_id:1, agenda_id:7, member_id:1, choice:'hold'}]
    };
    const report = writtenReport(state,1);
    const paper = writtenCells(report,'member',1);
    const cells = [...paper, ...writtenCells(report,'member',2)];
    const yes = fillWrittenDraft(cells,1,{},'yes');
    assert.deepEqual(Object.keys(yes.next),['2:1','3:1','7:1']);
    assert.equal(yes.changed,3);
    assert.equal(yes.replaced,2);
    assert.equal(yes.next['3:1'].entry.expected_vote,15);
    assert.equal(yes.next['2:1'].version,paper[0].version);
    assert.equal(fillWrittenDraft(cells,1,yes.next,'yes').changed,0);
    const no = fillWrittenDraft(cells,1,yes.next,'no');
    assert.equal(no.replaced,3);
    assert.deepEqual(Object.keys(no.next),['2:1','7:1']);
    assert.equal(no.next['2:1'].choice,'no');
    assert.equal(yes.next['2:1'].choice,'yes');
    assert.deepEqual(writtenCells(report,'member',1),paper);
    assert.throws(()=>fillWrittenDraft(cells,1,{},'invalid'));
});

test('declaration previews follow typed and fixed votes without changing the saved count', () => {
    const generate = overrides => buildDefaultDeclaration({
        agenda: general, effectiveTotalAttendance: 69, isSpecialVote: true,
        votesYes: 0, votesNo: 0, votesAbstain: 0, overrides
    });
    const preview = totals => getDeclarationPreview({ totals, automatic: true, generate });
    const fixed = {yes: 25, no: 9, abstain: 0};
    const totals = getEntryTotals({yes: 25, no: 10, abstain: 0}, fixed);
    assert.deepEqual(totals, {yes: 50, no: 19, abstain: 0});
    assert.match(preview(totals), /찬성 50표, 반대 19표, 기권 0표.*\n가결/);
    assert.match(preview(getEntryTotals({yes: 20, no: 14, abstain: 1}, fixed)), /찬성 45표, 반대 23표, 기권 1표.*\n부결/);
    assert.match(preview(getEntryTotals({yes: '46', no: '23', abstain: ''})), /찬성 46표.*\n가결/);
    assert.match(generate(), /찬성 0표/);
});

test('the 69 onsite votes for 35 eligible attendees are visible but cannot be applied or declared', () => {
    const localVotes = {yes: 50, no: 19, abstain: 0};
    const summary = getVoteCountSummary({ localVotes, isLocalDirty: true, hasSplitVoteColumns: true,
        totalFixedVotes: 0, effectiveTotalAttendance: 69, effectiveOnsiteEligibleCount: 35 });
    assert.equal(summary.isOnsiteOverflow, true);
    assert.equal(summary.isApplyDisabled, true);
    const preview = getDeclarationPreview({automatic: true, totals: getEntryTotals(localVotes), blocked: summary.isApplyDisabled});
    assert.match(preview, /찬성 50표, 반대 19표, 기권 0표/);
    assert.doesNotMatch(preview, /가결|부결|선포합니다/);
});

test('a confirmed declaration, active manual draft or saved custom wording takes precedence', () => {
    const options = { saved: '저장 문구', draft: '입력 중인 문구', editing: true, automatic: true, blocked: true };
    assert.equal(getDeclarationPreview({...options, confirmed: true}), options.saved);
    assert.equal(getDeclarationPreview(options), options.draft);
    assert.equal(getDeclarationPreview({...options, editing: false, automatic: false}), options.saved);
});

test('24-agenda written report agrees in both directions and blocks only incomplete agendas', () => {
    const items = Array.from({length:24}, (_,i) => ({...general,id:i+2,title:'Item '+i}));
    const state = {agendas:[folder,...items,{id:26,type:'election'},{id:27,type:'folder'}, {...general,id:28}],
        members:voters(4),attendance:attending(4,'written'),writtenVotes:[],mailElectionVotes:[],
        voteData:{inactiveMemberIds:[4],meetingAdmissionStatus:{1:'closed'},writtenCountingStatus:{1:'open'}}};
    assert.equal(isWrittenCountingOpen(state.voteData,1,null),true);
    assert.equal(isWrittenCountingOpen({meetingAdmissionStatus:{1:'closed'}},1,null),false);
    assert.equal(isWrittenCountingOpen({meetingAdmissionStatus:{1:'open'},writtenCountingStatus:{1:'closed'}},1,1),false);
    const before = writtenReport(state,1);
    assert.deepEqual([before.stats.total,before.remaining,before.complete],[3,72,0]);
    assert.equal(deriveBallots(state).agendas[1].written_abstain,0);
    const column = writtenCells(before,'agenda',2);
    state.writtenVotes = column.map(({entry},i)=>({...entry,meeting_id:1,id:i+1,choice:'no'}));
    const partial = writtenReport(state,1);
    assert.equal(partial.remaining,69);
    const resolved = deriveBallots(state);
    assert.equal(resolved.ballotErrors[2],undefined);
    assert.match(resolved.ballotErrors[3],/3건/);
    const member = writtenCells(partial,'member',1);
    assert.equal(member.length,24);
    assert.equal(member[0].choice,'no');
    assert.notEqual(member[0].version,column[0].version);
    state.writtenVotes.push(...member.slice(1).map(({entry},i)=>({...entry,meeting_id:1,id:i+4,choice:'yes'})));
    assert.equal(writtenReport(state,1).complete,1);
    items[1].vote_snapshot={};
    assert.equal(writtenReport(state,1).remaining,44);
});
const mockQuery = rows => () => ({
    order() { return this; },
    range(start, end) {
        return { count: rows.length, data: rows.slice(start, Math.min(start + 113, end + 1)) };
    }
});

test('pagination handles server caps, count drift, empty pages and repeated rows', async () => {
    for (const n of [0, 999, 1000, 1001, 1005]) {
        const rows = voters(n);
        assert.deepEqual((await fetchAllRows(mockQuery(rows))).data, rows);
    }
    for (const range of [
        () => ({ data: [], count: 1 }),
        start => ({ data: [{ id: start }], count: start ? 3 : 2 }),
        () => ({ data: [{ id: 1 }], count: 2 })
    ]) {
        const failure = await fetchAllRows(() => ({ order: () => ({ range }) }));
        assert.ok(failure.error);
        assert.equal(failure.data, null);
    }
});

test('201 members × five agendas never creates yes votes or zeros a multi-agenda meeting', async () => {
    const items = voters(5).map(({ id }) => ({ ...general, id: id + 1, order_index: id + 1 }));
    const members = voters(201);
    const all = items.flatMap(a => members.map(m => ({ id: a.id * 1000 + m.id,
        agenda_id: a.id, meeting_id: 1, member_id: m.id, choice: m.id <= 100 ? 'yes' : 'no' })));
    const state = { agendas: [folder, ...items], members, attendance: attending(201, 'written'),
        writtenVotes: (await fetchAllRows(mockQuery(all))).data, mailElectionVotes: [], voteData: {} };
    const complete = deriveBallots(state);
    assert.deepEqual(complete.ballotErrors, {});
    for (const a of complete.agendas.slice(1)) assert.deepEqual([a.written_yes, a.written_no], [100, 101]);
    const partial = deriveBallots({ ...state, writtenVotes: all.slice(0, 1000) });
    assert.ok(partial.ballotErrors[6]);
    assert.equal(partial.agendas.at(-1).written_yes, 100);
    const duplicate = deriveBallots({ ...state, writtenVotes: [...all, all[0]] });
    assert.ok(duplicate.ballotErrors[2]);
    assert.equal(state.agendas.at(-1).written_yes, 999);
});

test('quorum and election result match announcements, including nonvoting attendees', () => {
    const agenda = { ...general, type: 'election', election_method: 'approval_majority' };
    const audit = buildTallyAudit({ meetingId: 1, agendas: [folder, agenda], members: voters(10),
        attendance: [...attending(6, null, true), ...attending(8).slice(6)],
        mailElectionVotes: attending(6).map(r => ({ ...r, agenda_id: 2, choice: 'yes' })) });
    assert.match(audit.agendaResults[0].result, /유회/);
    for (const [method, expected] of [['chair_runoff', /결선 확인/], ['plurality', /다득표 확인/]]) {
        const declaration = buildDefaultDeclaration({ agenda: { ...agenda, election_method: method },
            effectiveTotalAttendance: 10, isElection: true, votesYes: 4, votesNo: 6, votesAbstain: 0 });
        assert.match(declaration, expected);
        assert.doesNotMatch(declaration, /낙선/);
    }
});

test('confirmed vote and adjournment survive changes and manual input, including zero', () => {
    for (const total of [0, 6]) {
        const snap = { stats: { total }, votes: { yes: total ? 4 : 0, no: total ? 2 : 0, abstain: 0 },
            result: total ? 'PASSED' : 'ADJOURNED' };
        const audit = buildTallyAudit({ agendas: [folder, { ...general, vote_snapshot: snap }],
            members: voters(10), attendance: attending(10), meetingId: 1 });
        const [row] = applyManualResults(audit.agendaResults, { 2: { yes: 8, attendanceCount: 10 } }, 'manual');
        assert.equal(row.attendanceCount, total);
        assert.deepEqual(row.final, snap.votes);
        assert.equal(row.result, total ? '가결' : '유회 (성원 미달)');
        assert.ok(row.changedSinceConfirmation);
    }
});

test('meeting-specific exclusions and ballot issuance are respected', () => {
    const data = { memberJoinedMeetingId: { 3: 5 }, inactiveMemberIdsByMeeting: { 1: [2] } };
    const groups = [folder, general, { ...folder, id: 5 }];
    assert.deepEqual(getExcludedMemberIds(data, 1, groups), [2, 3]);
    assert.deepEqual(getExcludedMemberIds(data, 5, groups), []);
    assert.equal(areAttendanceListsEqual([{ id: 1, ballot_issued: true }], [{ id: 1, ballot_issued: false }]), false);
});

test('operator access uses only assigned application metadata', () => {
    for (const role of ['admin', 'checkin', 'commission', 'projector']) {
        const user = { app_metadata: { votecast_role: role } };
        const studio = role === 'admin' || role === 'commission';
        assert.equal(homeFor(user), studio ? '/studio' : '/' + role);
        assert.equal(canAccess(user, 'studio'), studio);
        assert.equal(canAccess(user, 'admin'), role === 'admin');
        assert.equal(canAccess(user, role), true);
    }
    assert.equal(canAccess({ user_metadata: { votecast_role: 'admin' } }, 'admin'), false);
    assert.equal(canAccess(null, 'commission'), false);
    assert.equal(canAccess(null, 'studio'), false);
    assert.equal(canAccess({ app_metadata: { votecast_role: 'studio' } }, 'studio'), false);
    assert.equal(canAccess({ user_metadata: { votecast_role: 'admin' } }, 'studio'), false);
});

test('vote validation rejects overflow and invalid values, majority threshold holds at boundaries', () => {
    for (const yes of [13, -1, 1.5]) {
        assert.equal(getVoteCountSummary({ localVotes: { yes, no: 0, abstain: 0 },
            effectiveTotalAttendance: 10, totalFixedVotes: 1, hasSplitVoteColumns: true,
            effectiveOnsiteEligibleCount: 9, isLocalDirty: true }).isApplyDisabled, true);
    }
    for (let n = 1; n <= 500; n++) for (let yes = 0; yes <= n; yes++) {
        assert.equal(calculateAgendaPass(yes, n, false), yes * 2 > n);
        assert.equal(calculateAgendaPass(yes, n, true), yes * 3 >= n * 2);
    }
});
