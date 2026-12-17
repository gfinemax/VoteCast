import { deriveBallots } from '../src/lib/storeWrittenVoteReconciliation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateFields, electionGroups, mailPayload, mailProblem, mailStatus, positionError, rankElection, reviewError } from '../src/lib/electionManagement.js';
import { getElectionRule } from '../src/lib/electionRules.js';

function election(scores, method = 'plurality', seats = 1) {
    const position = method === 'chair_runoff' ? '조합장' : '이사';
    const rows = scores.map((yes,index) => ({
        id:index+1, title:position + ' 후보 · ' + (index+1), frozen:true, attendanceCount:10, quorumSatisfied:true,
        final:{ yes, no:10-yes, abstain:0 }
    }));
    for (const row of rows) row.agenda = { id:row.id, title:row.title, type:'election',
        election_method:method, vote_snapshot:{ result:'PENDING', timestamp:'test' } };
    const [group] = electionGroups(rows.map(r=>r.agenda), [{ position, seats, method }]);
    return { group, rows };
}

test('existing election agendas and explicitly named positions stay separate', () => {
    const agendas = [{id:1,title:'감사 선출',type:'election'},
        {id:2,title:'부이사장 후보 · 나영',type:'election',election_method:'plurality'}];
    const groups = electionGroups(agendas);
    assert.deepEqual(groups.map(g=>g.position), ['감사','부이사장']);
    assert.equal(groups[1].candidates[0].name,'나영');
    assert.equal(getElectionRule(agendas[1],agendas).role,'부이사장');
    for (const seats of [0, -1, 1.5, 2]) assert.ok(positionError({position:'조합장',seats,method:'chair_runoff'}));
    assert.ok(positionError({position:'감사',seats:1,method:'chair_runoff'}));
});

test('mail votes require complete responses, one chair selection and no more than the configured seats', () => {
    const { group } = election([4,4,2]);
    assert.ok(mailProblem([group], {1:'yes',2:'no'}));
    assert.ok(mailProblem([group], {1:'yes',2:'yes',3:'no'}));
    assert.equal(mailProblem([group], {1:'no',2:'yes',3:'abstain'}), '');
    const chair = election([4,6],'chair_runoff').group;
    assert.ok(mailProblem([chair], {1:'no',2:'no'}));
    assert.equal(mailProblem([chair], {1:'yes',2:'no'}),'');
});

test('mail updates retain the attendance revision and existing proxy, written or mail-only record', () => {
    for (const type of ['proxy','written',null]) {
        const row = {record:{id:88,type,proxy_name:'A',ballot_issued:true},electionVotes:[{agendaId:5}]};
        assert.deepEqual(mailPayload(row,7,{5:'yes',6:'no'}), {
            meetingType:type,meetingId:7,expectedId:88,proxyName:'A',ballotIssued:true,
            electionMode:'mail',electionVotes:[{agenda_id:5,choice:'yes'}]
        });
    }
    assert.equal(mailStatus({attendanceType:'direct',electionVotes:[]},[]),'본인 참석');
    assert.equal(mailStatus({attendanceType:'direct',electionVotes:[{choice:'yes'}]},[]),'중복 확인');
});

test('plurality uses competition ranks and does not automatically resolve a tie across the last seat', () => {
    const { group, rows } = election([5,6,5,3],'plurality',2);
    const result = rankElection(group,rows);
    assert.deepEqual(result.rows.map(r=>r.rank),[1,2,2,4]);
    assert.deepEqual(result.rows.map(r=>r.prediction),['당선권','경계 동점','경계 동점','순위 밖']);
    assert.ok(reviewError(result,{1:'당선',2:'당선',3:'당선',4:'미선출'}));
    assert.ok(reviewError(result,{1:'미선출',2:'당선',3:'미선출',4:'당선'}));
    assert.equal(reviewError(result,{1:'당선',2:'당선',3:'미선출',4:'미선출'}),'');
});

test('chair majority, runoff and tied second place require different decisions', () => {
    let {group,rows} = election([4,3,3],'chair_runoff');
    const result = rankElection(group,rows);
    assert.deepEqual(result.rows.map(r=>r.prediction),['결선 대상','경계 동점','경계 동점']);
    assert.ok(reviewError(result,{1:'당선',2:'미선출',3:'미선출'}));
    assert.equal(reviewError(result,{1:'결선 대상',2:'결선 대상',3:'미선출'}),'');
    ({group,rows} = election([6,4],'chair_runoff'));
    assert.equal(rankElection(group,rows).rows[0].prediction,'1차 당선권');
    ({group,rows} = election([5,5],'chair_runoff'));
    assert.equal(rankElection(group,rows).rows[0].prediction,'결선 대상');
});

test('a committee decision is invalidated by reconfirmation, count changes, or invalid ballots', () => {
    const { group, rows } = election([6,4]);
    const review = {fingerprint:rankElection(group,rows).fingerprint,decisions:{1:'당선',2:'미선출'}};
    assert.equal(rankElection(group,rows,{},review).rows[0].decision,'당선');
    rows[0].agenda.vote_snapshot.timestamp = 'new';
    assert.equal(rankElection(group,rows,{},review).saved,null);
    rows[0].frozen = false;
    assert.equal(rankElection(group,rows).canReview,false);
    assert.ok(rankElection(group,rows,{1:'invalid'}).problem);
    rows[0].frozen = true;
    rows[0].final = {yes:8,no:2,abstain:0};
    assert.ok(rankElection(group,rows).problem);
    rows[0].isWithdrawn = true;
    assert.equal(rankElection(group,rows).rows[0].id,2);
    rows[1].quorumSatisfied = false;
    assert.equal(rankElection(group,rows).canReview,false);
});

test('temporary desk overvotes stop the affected contests before confirmation without discarding ballots', () => {
    const { rows } = election([4,4]);
    const input = {
        agendas:[{id:10,type:'folder'},...rows.map(r=>({...r.agenda,vote_snapshot:null}))],
        voteData:{ electionPositions:{10:[{position:'이사',method:'plurality',seats:1}]} },
        members:[{id:20}],attendance:[{meeting_id:10,member_id:20,has_election:true,type:null}],
        writtenVotes:[],mailElectionVotes:rows.map(r=>({member_id:20,meeting_id:10,agenda_id:r.id,choice:'yes'}))
    };
    const invalid = deriveBallots(input);
    assert.equal(invalid.mailElectionVotes.length,2);
    assert.match(invalid.ballotErrors[1],/1명까지/);
    assert.match(invalid.ballotErrors[2],/1명까지/);
    input.mailElectionVotes[1].choice = 'no';
    assert.deepEqual(deriveBallots(input).ballotErrors,{});
});

test('candidate registration keeps election rules identical on databases with and without election_method', () => {
    for (const [position, method] of [['조합장','chair_runoff'],['이사','approval_majority'],['감사','plurality']]) {
        const legacy = candidateFields({},position,'김민수',method);
        const modern = candidateFields({election_method:null},position,'김민수',method);
        assert.equal(legacy.election_method,undefined);
        assert.equal(modern.election_method,method);
        assert.deepEqual(getElectionRule(legacy),getElectionRule(modern));
        assert.equal(electionGroups([legacy])[0].candidates[0].name,'김민수');
        assert.equal(electionGroups([legacy])[0].candidates[0].method,method);
    }
});
