import { evaluateQuorum } from './quorum.js';

// The audit log requires a nonempty reason. Distinguish an automatic entry
// from a reason supplied by the operator.
export const CANCEL_REASON = '확정 취소 (사유 미입력 · 자동 기록)';

export function cancelDecisionFields(agenda, mode) {
    const fields = { id: agenda.id, vote_snapshot: null };
    // Legacy solo meetings pass the reason through votecast_count_cancel.
    if ('correction_reason' in agenda || mode === 'solo') fields.correction_reason = CANCEL_REASON;
    return fields;
}

// Apply new meeting-specific stationery once. Subsequent edits in this tab win.
export function certificateDraft(confirmation, draft, defaults) {
    if (confirmation) return confirmation;
    if (!defaults || draft?.certificateRevision === defaults.revision) return draft || {};
    const details = draft?.meetingDetails || {};
    const heldAt = details.heldAt && details.heldAt !== details.certificateDate
        ? details.heldAt : defaults.heldAt || details.heldAt;
    return {
        ...draft,
        certificateRevision: defaults.revision,
        committeeMembers: defaults.committeeMembers ?? draft?.committeeMembers,
        meetingDetails: {
            ...details,
            ...(heldAt && { heldAt }),
            ...(defaults.certificateDate && { certificateDate: defaults.certificateDate })
        }
    };
}

export function openingSummary(stats) {
    const q = evaluateQuorum('opening', stats, stats.totalMembers, stats.quorumRule);
    const written = stats.fixedAttendanceCount ?? stats.written;
    const text = '재적 조합원 ' + q.members + '명 중 직접 ' + stats.direct + '명, 대리 ' +
        stats.proxy + '명, 서면 ' + written + '명이 접수되었습니다. 개회 기준에 따른 인정 출석은 ' +
        q.included + '명으로 ' + (q.ready ? '성원이 되었음을 보고드립니다.' :
        '개의에 필요한 ' + q.target + '명에 미달합니다.');
    return { ...q, written, text };
}

export function checkSheet(sheet, eligible, votes) {
    if (!sheet || ['issued','returned','invalid'].some(k => sheet[k] === '' ||
        !Number.isSafeInteger(sheet[k]) || sheet[k] < 0)) return '교부·회수·무효 수량을 확인하세요.';
    if (sheet.issued !== eligible) return '대상 ' + eligible + '명 · 교부 ' + sheet.issued + '표를 확인하세요.';
    if (sheet.returned !== sheet.issued) return '교부 ' + sheet.issued + '표 · 회수 ' + sheet.returned + '표를 확인하세요.';
    if (sheet.invalid > votes.abstain) return '무효 수가 기권·무효 합계를 초과합니다.';
    const delta = sheet.returned - votes.yes - votes.no - votes.abstain;
    return delta ? '회수 대비 ' + Math.abs(delta) + '표 ' + (delta>0?'부족':'초과') : '';
}

export function decisionDeclaration(status, reason, title, attendance, votes, normal) {
    const note = String(reason || '').trim();
    const subject = '“' + title + '”';
    if (status === 'withdrawn') return subject + '의 상정 철회를 선포합니다.\n사유: ' + note;
    if (status === 'adjourned') return subject + '의 출석 인원은 ' + attendance + '명입니다. 의사정족수 미달로 유회되었음을 선포합니다.';
    if (status === 'conditional_approved') return subject + '의 출석 인원은 ' + attendance + '명이며, 찬성 ' +
        votes.yes + '표, 반대 ' + votes.no + '표, 기권·무효 ' + votes.abstain +
        '표입니다. 조건부 가결되었음을 선포합니다.\n조건 및 사유: ' + note;
    return normal;
}

export function currentCertificate(doc, items, opening, reviews = []) {
    if (JSON.stringify(doc?.electionReviews ?? []) !== JSON.stringify(reviews)) return false;
    return !!doc?.opening && doc.opening.confirmedAt === opening?.confirmedAt &&
        doc.finalResults?.length === items.length && items.every(a => {
            const saved = doc.finalResults.find(r => r.id === a.id)?.snapshot;
            return !!a.vote_snapshot && !!saved && saved.timestamp === a.vote_snapshot.timestamp &&
                saved.number === a.vote_snapshot.number && saved.declaration === a.vote_snapshot.declaration;
        });
}

export function decisionKey(a) {
    return [a.id,a.vote_snapshot?.timestamp,a.vote_snapshot?.number,a.vote_revision,a.title].join('/');
}
