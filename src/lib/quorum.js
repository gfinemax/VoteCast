// The quorum numerator can differ from the ballot count. Never discard ballots here.
export const quorumScopes = {
    opening: '총회 개회', majority: '일반 안건', twoThirds: '특별결의', election: '선거'
};

export function scopeFor(type) {
    if (type === 'folder' || type === 'opening') return 'opening';
    if (type === 'special' || type === 'twoThirds') return 'twoThirds';
    return type === 'election' ? 'election' : 'majority';
}

export function frozenRule(snapshot, type) {
    if (!snapshot || Object.hasOwn(snapshot.stats || {}, 'quorumRule')) return snapshot?.stats?.quorumRule ?? null;
    // Older confirmed decisions predate separate in-person requirements on ordinary agendas.
    return { ...defaultRule(type), direct:type === 'election' ? 20 : 0 };
}

export function defaultRule(type) {
    const scope = scopeFor(type);
    return {
        target: scope === 'twoThirds' ? 'twoThirds' : 'majority',
        direct: 20, // Conservative default for meetings with reserved matters.
        proxy: scope !== 'election', written: true
    };
}

// Meeting 25 presents the auditor and delegates together in agenda 6 (31).
// The separate candidate records (50–52) belong to the same vote.
export const usesOfficerRates = id => id===25;

export function configuredRule(meeting, agenda) {
    const scope = scopeFor(agenda?.type || 'folder');
    const rules = meeting?.quorum_rules;
    const base = (scope==='election' && rules?.['election_'+agenda.id]) || rules?.[scope] || null;
    if (!usesOfficerRates(meeting?.id) || scope==='opening') return base;
    const direct = [31,50,51,52].includes(agenda.id) ? 20 : 10;
    return {...(base || defaultRule(scope)),direct,agendaDirect:true};
}

export function quorumTarget(target, size) {
    if (target === 'majority') return Math.floor(size / 2) + 1;
    if (target === 'twoThirds') return Math.ceil(size * 2 / 3);
    return Math.ceil(size * Number(target) / 100);
}

export function evaluateQuorum(type, stats, size, configured = null) {
    const rule = configured ?? defaultRule(type);
    // Opening is decided by attendance alone. The direct minimum applies at voting.
    const members = Number(size) || 0;
    const direct = Number(stats?.direct) || 0;
    const election = type === 'election';
    const fixed = Number(stats?.fixedAttendanceCount ?? stats?.written) || 0;
    const included = direct + (rule.proxy && !election ? Number(stats?.proxy) || 0 : 0)
        + (rule.written ? fixed : 0);
    const target = quorumTarget(rule.target, members);
    const directPercent = scopeFor(type)==='twoThirds' && !rule.agendaDirect && rule.direct > 0
        ? Math.max(20,rule.direct) : rule.direct;
    const directTarget = quorumTarget(directPercent, members);
    const label = rule.target === 'majority' ? '과반수' : rule.target === 'twoThirds' ? '2/3 이상' : rule.target + '% 이상';
    const directMet = direct >= directTarget;
    const totalMet = members > 0 && included >= target;
    return { rule, members, included, target, label, direct, directPercent, directTarget, directMet, totalMet,
        ready: totalMet && (scopeFor(type) === 'opening' || directMet) };
}

// Explain a rejected count without overriding the server's decision.
export function agendaQuorumIssue(stats, type) {
    const scope = scopeFor(stats.quorumScope || type);
    const q = evaluateQuorum(scope, stats, stats.totalMembers, stats.quorumRule);
    if (!q.members) return '재적 인원 확인 필요';
    const missing = [];
    const label = scope === 'twoThirds' ? '특별결의 출석' : scope === 'election' ? '선거 참여' : '의결 출석';
    if (!q.totalMet) missing.push(label+' '+(q.target-q.included)+'명 부족');
    if (!q.directMet) missing.push('직접 참석 '+(q.directTarget-q.direct)+'명 부족');
    return missing.join(' · ') || '서버 의결 기준 확인 필요';
}

export function specialLabel(items = []) {
    const special = items.filter(a => scopeFor(a.type) === 'twoThirds');
    if (!special.length) return null;
    return special.some(a => /조합\s*규약.*(변경|개정)/.test(a.title)) ? '규약 변경' : '특별결의';
}

// One presentation model for preview, projector, and the operator's status rows.
export function quorumReport(stats, type = 'folder') {
    const scope = scopeFor(stats.quorumScope || type);
    const q = evaluateQuorum(scope, stats, stats.totalMembers, stats.quorumRule);
    const opening = scope === 'opening';
    const special = opening && stats.specialLabel
        ? evaluateQuorum('twoThirds', stats, q.members, stats.specialRule) : null;
    // A later change of agenda type can introduce a stricter requirement.
    const requiredDirect = Math.max(q.directTarget, special?.directTarget || 0);
    const rates = opening && stats.officerRates ? [10,20] : null;
    const directRows = rates?.length ? rates.map(percent=>{
        const target=quorumTarget(percent,q.members);
        return { label:percent===20?'임원 선출 직접 20%':'그 외 직접 10%', count:q.direct, target, met:q.direct>=target };
    }) : [{ label:'직접 참석', count:q.direct, target:requiredDirect, met:q.direct>=requiredDirect }];
    const rows = [
        { label: opening ? '총회 개의' : scope === 'election' ? '선거 참여' : scope === 'twoThirds' ? stats.specialLabel || '특별결의' : '전체 참석',
            count: q.included, target: q.target, met: q.totalMet },
        ...directRows
    ];
    if (special) rows.push({ label: stats.specialLabel, count: special.included, target: special.target, met: special.totalMet });
    const missing = rows.find(r => !r.met);
    const message = !q.members ? '재적 인원을 확인해 주세요'
        : !missing ? (opening ? '성원이 충족되었습니다' : '의결을 위한 출석 기준이 충족되었습니다')
        : (opening && q.totalMet ? '개의 기준 충족 · ' : '') + missing.label + ' ' + (missing.target - missing.count) + '명 부족';
    return { scope, q, rows, message, met: !missing && q.members > 0 };
}

export function meetingReportStats(meeting, items, stats, totalMembers) {
    return { ...stats, totalMembers, quorumScope: 'folder', quorumRule: configuredRule(meeting),
        specialLabel: specialLabel(items), specialRule: meeting.quorum_rules?.twoThirds, officerRates:usesOfficerRates(meeting.id) };
}
