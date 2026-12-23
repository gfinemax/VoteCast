import { candidateDetails, ELECTION_METHODS, ELECTION_METHOD_SETTING_OPTIONS, getElectionRule } from './electionRules.js';

const settings = {
    [ELECTION_METHODS.APPROVAL_MAJORITY]: 'approval_majority',
    [ELECTION_METHODS.RUNOFF_MAJORITY]: 'chair_runoff',
    [ELECTION_METHODS.PLURALITY]: 'plurality'
};

// Legacy databases and desk snapshots always carry the public agenda title.
export function candidateFields(meeting, position, name, method) {
    const hasMethodColumn = Object.hasOwn(meeting, 'election_method');
    const label = ELECTION_METHOD_SETTING_OPTIONS.find(option => option.value === method)?.label;
    const title = position + ' 후보' + (hasMethodColumn ? '' : ' (' + label + ')') + ' · ' + name;
    return hasMethodColumn ? { title, election_method: method } : { title };
}

export function electionGroups(agendas, positions = []) {
    const groups = new Map(positions.map(p => [p.position, { ...p, candidates: [] }]));
    for (const agenda of agendas) {
        const rule = getElectionRule(agenda, agendas);
        const details = candidateDetails(agenda);
        const position = details?.position || (agenda.title?.includes('감사') && rule.role === '임원' ? '감사' : rule.role);
        const method = settings[rule.method];
        if (!groups.has(position)) {
            groups.set(position, { position, seats: position === '조합장' ? 1 : null, method, candidates: [] });
        }
        groups.get(position).candidates.push({ agenda, name: details?.name || agenda.title, method });
    }
    return [...groups.values()];
}

export function positionError({ position, seats, method }) {
    if (!position?.trim() || position.includes(' · ')) return '직책을 입력하세요.';
    if (!Number.isSafeInteger(seats) || seats < 1) return '선출 인원을 1명 이상 정수로 입력하세요.';
    if (!Object.values(settings).includes(method)) return '선거 방식을 선택하세요.';
    if (position === '조합장' && seats !== 1) return '조합장은 한 명만 선출할 수 있습니다.';
    if (method === 'chair_runoff' && position !== '조합장') return '조합장 경선은 조합장 직책에만 적용할 수 있습니다.';
    return '';
}

// Use only election agendas here. A meeting can have signed resolutions and a secret election.
export const isSecretElection = elections => elections.length>0 && elections.every(a=>a.secret_ballot===true);
export const secretMailNotice = '비밀투표 · 우편투표 참여만 기록합니다. 신원과 분리한 투표지는 현장표와 섞어 개표하세요.';

export function mixedBallotGroup(groups) {
    return groups.find(({candidates})=>candidates.some(c=>c.agenda.secret_ballot)
        && candidates.some(c=>!c.agenda.secret_ballot));
}

export function mailProblem(groups, choices) {
    const mixed=mixedBallotGroup(groups);
    if (mixed) return mixed.position + ' 후보의 비밀투표 설정이 서로 다릅니다. 접수 전에 확인하세요.';
    for (const { position, seats, candidates: all } of groups) {
        const candidates = all.filter(c => !c.agenda.secret_ballot);
        if (candidates.some(({ agenda }) => !['yes', 'no', 'abstain'].includes(choices[agenda.id]))) {
            return '모든 선거 안건에 응답하세요.';
        }
        const chair = candidates.filter(c => c.method === 'chair_runoff');
        if (chair.length > 1 && chair.filter(c => choices[c.agenda.id] === 'yes').length !== 1) {
            return '조합장 경선 후보는 한 명만 선택하세요.';
        }
        if (seats && candidates.filter(c => c.method === 'plurality' && choices[c.agenda.id] === 'yes').length > seats) {
            return position + ' 후보는 ' + seats + '명까지 선택할 수 있습니다.';
        }
    }
    return '';
}

export function mailPayload(row, meetingId, choices) {
    return {
        meetingId, expectedId: row.record?.id, meetingType: row.record?.type || null,
        proxyName: row.record?.proxy_name, ballotIssued: !!row.record?.ballot_issued,
        electionMode: 'mail',
        electionVotes: row.electionVotes.filter(v => !v.agenda?.secret_ballot).map(({ agendaId }) => ({ agenda_id: agendaId, choice: choices[agendaId] }))
    };
}

export function mailStatus(row, groups) {
    const recorded = row.electionVotes.some(vote => !!vote.choice);
    if (row.attendanceType === 'direct') return recorded ? '중복 확인' : '본인 참석';
    if (!row.hasElection && !recorded) return '미접수';
    const choices = Object.fromEntries(row.electionVotes.map(vote => [vote.agendaId, vote.choice]));
    return !row.hasElection || mailProblem(groups, choices) ? '응답 확인' : '접수 완료';
}

function prediction(row, ranked, method, seats) {
    if (method === 'approval_majority') {
        return row.final.yes > row.attendanceCount / 2 ? '과반 충족' : '과반 미달';
    }
    const runoff = method === 'chair_runoff';
    if (runoff && ranked[0].final.yes > ranked[0].attendanceCount / 2) {
        return row.rank === 1 ? '1차 당선권' : '미선출 예상';
    }
    const limit = runoff ? 2 : seats;
    if (!limit) return '정원 미설정';
    if (row.rank > limit) return '순위 밖';
    const tied = ranked.filter(r => r.rank === row.rank).length;
    if (row.rank + tied - 1 > limit) return '경계 동점';
    return runoff ? '결선 대상' : '당선권';
}

// Rankings are advisory. A saved committee decision only applies to the exact tally reviewed.
export function rankElection(group, results, errors = {}, review) {
    const { position, seats, candidates } = group;
    const rows = candidates.map(c => results.find(r => r.id === c.agenda.id));
    const eligible = rows.filter(r => !r.isWithdrawn && r.agenda.vote_snapshot?.result !== 'ADJOURNED');
    const ordered = [...eligible].sort((a, b) => b.final.yes - a.final.yes);
    const ranked = ordered.map(row => ({ ...row, rank: ordered.findIndex(r => r.final.yes === row.final.yes) + 1 }));
    const method = candidates[0]?.method;
    const total = ordered[0]?.attendanceCount;
    const problem = !ranked.length ? '진행 중인 후보가 없습니다.'
        : candidates.some(c => c.method !== method) ? '후보별 선거 방식이 다릅니다.'
        : ranked.some(r => !r.frozen && errors[r.id]) ? '우편투표 원본을 확인하세요.'
        : ranked.some(r => !r.quorumSatisfied || !r.attendanceCount) ? '성원 기준을 확인하세요.'
        : ranked.some(r => r.mismatch || Object.values(r.final).some(n => !Number.isSafeInteger(n) || n < 0)) ? '표수와 출석 인원을 확인하세요.'
        : method !== 'approval_majority' && ranked.some(r => r.attendanceCount !== total) ? '후보별 선거 참여 인원이 다릅니다.'
        : method === 'chair_runoff' && ranked.length < 2 ? '경선 후보가 두 명 이상 필요합니다.'
        : method !== 'approval_majority' && seats && ranked.reduce((sum,r) => sum + r.final.yes, 0) > seats * total
            ? '전체 득표수가 선택 가능 표수를 초과합니다.' : '';
    const fingerprint = JSON.stringify([position, seats, rows.map((r,i) => [
        r.id, r.title, candidates[i].method, r.attendanceCount, r.final.yes, r.final.no, r.final.abstain,
        r.isWithdrawn, r.agenda.vote_snapshot?.result, r.agenda.vote_snapshot?.timestamp
    ])]);
    const canReview = !problem && !!seats && rows.every(r => r.frozen || r.isWithdrawn);
    const result = {
        position, seats, method, problem, fingerprint, canReview, saved: null,
        rows: ranked.map(r => ({
            ...r, rank: problem ? null : r.rank,
            prediction: problem ? '검산 필요' : prediction(r, ranked, method, seats)
        })),
        excluded: rows.filter(r => !eligible.includes(r))
    };
    if (review?.fingerprint === fingerprint && !reviewError(result, review.decisions || {})) {
        result.saved = review;
        for (const row of result.rows) row.decision = review.decisions[row.id];
    }
    return result;
}

export function reviewError(group, decisions) {
    if (!group.canReview) return '선출 인원과 후보별 확정 결과를 확인하세요.';
    const runoff = group.method === 'chair_runoff';
    const allowed = runoff ? ['당선', '미선출', '결선 대상'] : ['당선', '미선출'];
    if (group.rows.some(r => !allowed.includes(decisions[r.id]))) return '후보별 판정을 모두 선택하세요.';
    const winners = group.rows.filter(r => decisions[r.id] === '당선');
    const finalists = group.rows.filter(r => decisions[r.id] === '결선 대상');
    if (winners.length > group.seats) return '당선자가 선출 인원을 초과했습니다.';
    if (finalists.length && (winners.length || finalists.length !== 2)) return '결선 시 당선자 없이 두 명을 선택하세요.';
    if (group.method === 'approval_majority' && winners.some(r => r.final.yes <= r.attendanceCount / 2)) return '과반 미달 후보는 당선 처리할 수 없습니다.';
    if (group.method === 'plurality' && winners.some(r => r.rank > group.seats)) return '선출 순위를 확인하세요.';
    const selected = finalists.length ? finalists : winners;
    if (selected.some(r => group.rows.some(other => other.rank < r.rank && !selected.includes(other)))) {
        return '상위 득표자의 판정을 확인하세요.';
    }
    if (runoff && !selected.length) return '조합장 경선은 1차 당선자 또는 결선 대상자를 확인하세요.';
    if (runoff && (winners.some(r => r.prediction !== '1차 당선권') ||
        finalists.some(r => !['결선 대상','경계 동점'].includes(r.prediction)))) return '경선 과반과 결선 순위를 확인하세요.';
    return '';
}
