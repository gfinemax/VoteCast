import { ratificationAgenda, usesPaperDesk } from './paperIssue.js';
import { configuredRule, defaultRule } from './quorum.js';

const memberSlides = [
    '조합원 협조 요청사항', '토지 매입과 자기자본', '토지분담금 납부 기준', '미납 안내와 최종 소명',
    '회계 특별 자체 점검 결과', '이의신청과 2차 현행화', '조합원 연락처 변경'
];

// Cues are private planning data. A program is a detached copy of one cue at publication.
export function meetingGroups(agendas) {
    const groups = [];
    for (const agenda of agendas) {
        if (agenda.type === 'folder') groups.push({ ...agenda, items: [] });
        else groups.at(-1)?.items.push(agenda);
    }
    return groups;
}

export function materialFor(agenda, meeting) {
    return agenda?.presentation_source || meeting?.presentation_source || '';
}

// The saved additions keep insertion order even when report folders move.
export function presentationChoices(meeting, additions, rows) {
    const anchors = new Map(rows.filter(row=>!row.custom).map(row=>[row.id,row]));
    const choices = new Map();
    for (let i=additions.length-1; i>=0; i--) {
        const {kind,src,title,after} = additions[i];
        const parent = anchors.get(after);
        if (!parent || kind!=='slides' || !title || choices.has(src)) continue;
        if (!/^https:\/\/[^\s]+$/i.test(src) || /\.pptx?([?#]|$)/i.test(src)) continue;
        choices.set(src,{src,title,context:parent.report ? parent.body : parent.agenda?.title || parent.folderName || parent.label});
    }
    const src = meeting.presentation_source;
    if (/^https:\/\/[^\s?#]+\.pdf([?#]\S*)?$/i.test(src) && !choices.has(src)) {
        choices.set(src,{src,title:'총회 통합 PDF',context:meeting.title});
    }
    return [...choices.values()];
}

export function reportNumber(index) {
    return '제' + String(index + 1).padStart(2, '0') + '호 보고';
}

// Keep the legacy done field for the database schema. Progress follows the live cue.
export function copyReports(reports) {
    return reports.map(({ title }) => ({ id: crypto.randomUUID(), title, page: null, done: false }));
}

// The projector RPC recognises this existing PDF cue format. The published
// agendaId, not the "report" token, selects the meeting or decision quorum.
export function materialCueId(anchor, kind, previousId) {
    const folderSlide = kind === 'slides' && (anchor.report || anchor.ratificationIntro || anchor.memberIntro || (anchor.agenda && anchor.kind === 'slides'));
    const wasFolderSlide = previousId?.includes(':report:') && previousId.endsWith(':pdf');
    if (folderSlide) {
        if (wasFolderSlide) return previousId;
        return anchor.id.split(':')[0] + ':report:' + (previousId || crypto.randomUUID()) + ':pdf';
    }
    return previousId && !wasFolderSlide ? previousId : crypto.randomUUID();
}

export function isDecisionMaterial(cue) {
    return cue.kind === 'slides' && /^[0-9]+:[0-9]+:slides$/.test(cue.after);
}

// Older PDFs inserted through the global + menu have bare UUIDs.
export function normalizeMaterials(additions) {
    return additions.map(cue => {
        if (!isDecisionMaterial(cue) || !/^[a-f0-9-]{36}$/.test(cue.id)) return cue;
        return { ...cue, id: cue.after.split(':')[0] + ':report:' + cue.id + ':pdf' };
    });
}

export function moveMaterial(additions, id, direction) {
    const index = additions.findIndex(cue => cue.id === id);
    const cue = additions[index];
    if (!cue || !isDecisionMaterial(cue) || ![-1,1].includes(direction)) return additions;
    for (let i = index + direction; i >= 0 && i < additions.length; i += direction) {
        if (additions[i].after !== cue.after || additions[i].kind !== 'slides') continue;
        const updated = [...additions];
        [updated[index], updated[i]] = [updated[i], updated[index]];
        return updated;
    }
    return additions;
}

export function pastReportIds(rows, liveId) {
    const index = rows.findIndex(row => row.id === liveId);
    if (index < 0) return new Set();
    const past = new Set();
    for (const row of rows.slice(0, index)) {
        if (row.report && row.report.id !== rows[index].report?.id) past.add(row.report.id);
    }
    return past;
}

// Sidebar only. Keep the flat cue sequence for preview, publication and next/previous.
export function groupDecisionRows(meetingId, rows) {
    if (!usesPaperDesk(meetingId)) return rows;
    const anchors = new Set(rows.filter(row=>!row.custom && ratificationAgenda(row.agenda?.id)).map(row=>row.id));
    if (!anchors.size && !rows.some(row=>row.memberNotice)) return rows;
    const folder = { id:'ratification', label:'제7호 안건', children:[], count:0 };
    const notices = { id:'member-notices', label:memberSlides[0], children:[], count:0, unit:'장' };
    const entries = [];
    for (const row of rows) {
        if (row.memberNotice) {
            if (!notices.children.length) entries.push(notices);
            if (!row.custom && row.kind==='slides') notices.count++;
            notices.children.push(row);
            continue;
        }
        if (!row.ratificationIntro && !anchors.has(row.custom ? row.after : row.id)) {
            entries.push(row);
            continue;
        }
        if (!folder.children.length) entries.push(folder);
        if (!row.custom && row.kind==='slides') folder.count++;
        folder.children.push(row);
    }
    return entries;
}

// Opening folders are an operator view of existing cues. Keep the meeting-scoped
// ID, projector text and attachment anchors independent of the editable name.
export function renameOpeningFolder(names = {}, row, value) {
    if (!row?.folderName || row.custom || row.section !== 'opening') throw new Error('개회 순서를 다시 확인하세요.');
    const name = value.trim();
    if (!name || name.length > 36) throw new Error('폴더 이름을 1~36자로 입력하세요.');
    const updated = { ...names };
    if (name === row.label) delete updated[row.id];
    else updated[row.id] = name;
    return updated;
}

const isVideo = program => program.kind === 'video' || program.kind === 'local-video';

export function makeRundown(meeting, saved = [], memberSlidesAvailable = true, openingFolderNames = {}) {
    if (!meeting) return [];
    // Keep legacy entries intact in storage, but never preload a remote video.
    const additions = saved.filter(cue => !isVideo(cue));
    const rows = [];
    // Meeting 25 presents all three candidates together in agenda 6. Keep the
    // separate election records available to admissions and committee counting.
    const omitted = new Set(meeting.id===25 ? meeting.items
        .filter(item=>item.type==='election' && [50,51,52].includes(item.id))
        .map(item=>item.id) : []);
    const decisions = meeting.items.filter(item=>!omitted.has(item.id));
    let section = 'opening';
    const push = (key, label, kind, title, body = '', agenda = null, report = null, context = {}) => {
        const id = meeting.id + ':' + key;
        const row = { id, label, kind, title, body, agenda, section, report, ...context };
        rows.push(row);
        for (const cue of additions.filter(item => item.after === id)) {
            const parent = agenda && isDecisionMaterial(cue) ? {agenda} : {};
            rows.push({ ...cue, ...parent, label: cue.title, custom: true, section, report, ...context });
        }
        return row;
    };
    function opening(key, label, kind, title, body) {
        const row = push(key, label, kind, title, body);
        const name = openingFolderNames?.[row.id];
        row.folderName = typeof name === 'string' && name.trim() || label;
    }
    opening('intro', '개회 전 안내', 'notice', '잠시 후 총회를 시작합니다', '휴대전화를 진동으로 전환해 주세요.');
    opening('quorum', '성원 보고', 'quorum', '성원 현황');
    opening('open', '개회 선언', 'notice', '개회 선언', meeting.title);
    opening('greet', '인사말', 'notice', '인사말');
    const reports = meeting.report_items || [];
    section = 'reports';
    if (reports.length) push('reports', '보고안건 시작', 'notice', '보고안건');
    reports.forEach((report, index) => {
        const key = 'report:' + report.id;
        const number = reportNumber(index);
        push(key, number + ' · ' + report.title, 'notice', report.title, number, null, report);
        if (report.page && meeting.presentation_source) {
            push(key + ':pdf', number + ' · 발표 자료', 'slides', report.title, '', null, report);
        }
    });
    section = 'decisions';
    if (reports.length && decisions.length) push('deliberation', '안건 심의 시작', 'notice', '안건 심의');
    let lastGeneralDirect;
    const firstRatification = usesPaperDesk(meeting.id) && decisions.find(item=>ratificationAgenda(item.id));
    for (const item of decisions) {
        if (item===firstRatification) {
            // Use the meeting's own ID for the shared title and quorum, without a voting agenda.
            push(meeting.id + ':slides', '제7호 안건 설명', 'notice',
                '제7호 안건: 정기총회 제4호 안건(당연퇴직 및 직무행위 추인) 보완 재의결의 건',
                '안건 설명', null, null, {ratificationIntro:true});
        }
        push(item.id + ':slides', '안건 설명', 'slides', item.title, '', item);
        const general = ['majority','general'].includes(item.type);
        const rule = configuredRule(meeting,item) || defaultRule(item.type);
        const direct = rule.direct;
        if (!general || lastGeneralDirect!==direct) {
            const title = rule.agendaDirect && direct===20 ? '임원 선출 성원 현황' :
                item.type === 'election' ? '선거 성원 현황' : general ? '일반 안건 성원 현황' : '특별결의 성원 현황';
            push(item.id + ':quorum', title, 'quorum', title, '', item);
            if (general) lastGeneralDirect = direct;
        }
        push(item.id + ':vote', '투표 안내', 'notice', '투표를 진행해 주세요', item.title, item);
        push(item.id + ':count', '개표 안내', 'notice', '개표가 진행 중입니다', '집계가 끝날 때까지 잠시 기다려 주세요.', item);
        push(item.id + ':result', '투표 결과', 'result', item.title, '', item);
        if (meeting.id===25 && item.id===49) {
            // Reserve slot 0 for a non-voting title. The projector uses the meeting
            // for attendance, and the title works independently of the slide file.
            push('0:slides', '조합원 협조 요청사항 · 안건 설명', 'notice', memberSlides[0],
                '안건 설명', null, null, {memberNotice:true,memberIntro:true});
            if (!memberSlidesAvailable) continue;
            memberSlides.forEach((title,index)=>{
                const page = index+1;
                const slide = push('members:'+page, page+'쪽 · '+title, 'slides', title, '', null, null, {memberNotice:true});
                Object.assign(slide,{src:'/projector/member-requests',page,endPage:memberSlides.length,
                    updated_at:'member-requests-2026-v2'});
            });
        }
    }
    section = 'closing';
    push('break', '휴식 안내', 'notice', '잠시 휴식하겠습니다', '총회가 곧 다시 시작됩니다.');
    push('end', '폐회 안내', 'notice', '총회를 마칩니다', '참석해 주셔서 감사합니다.');
    // Preserve custom announcements if their original parent agenda was removed.
    const known = new Set(rows.map(row => row.id));
    for (const cue of additions) {
        if (!memberSlidesAvailable && cue.after?.startsWith('25:members:')) continue;
        // Don't move a hidden candidate's notices or media into closing.
        const [mid,agendaId] = (cue.after || '').split(':');
        if (mid===String(meeting.id) && omitted.has(Number(agendaId))) continue;
        // Never play an attachment from a deleted folder during closing.
        if (isDecisionMaterial(cue) || (cue.kind === 'slides' && cue.after?.includes(':report:'))) continue;
        if (!known.has(cue.id)) rows.splice(rows.findIndex(row=>row.id===meeting.id+':end'), 0, { ...cue, label: cue.title, custom: true, section });
    }
    return rows;
}

export function pageAllowed(program, page, count = Number.MAX_SAFE_INTEGER) {
    const start = program?.startPage ?? 1;
    const end = program?.endPage ?? count;
    return Number.isSafeInteger(start) && Number.isSafeInteger(end) && Number.isSafeInteger(page)
        && start >= 1 && start <= page && page <= end && end <= count;
}

// The audience RPC only returns the current page. Restore the bounds from the
// matching published snapshot, never from a cue that may have since been edited.
export function liveSlides(live, saved) {
    if (live?.kind !== 'slides') return null;
    if (!live.sentAt) return live;
    if (saved?.kind !== 'slides' || live.id !== saved.id || live.sentAt !== saved.sentAt ||
        live.src !== saved.src || live.page !== saved.page) return null;
    return saved;
}

export function pageRangeLabel(start, end = start) {
    return start === end ? start+'쪽' : start+'–'+end+'쪽';
}

export function prepareProgram(cue, meeting, page) {
    if (!cue || !meeting || isVideo(cue)) return null;
    const { id, kind, title, label, agenda } = cue;
    const item = { id, kind, title, label, meeting: meeting.title, body: cue.body || '', agendaId: agenda?.id ?? meeting.id };
    if (kind === 'result') {
        const snap = agenda?.vote_snapshot;
        if (agenda?.vote_revision == null || !snap?.votes || snap.stats?.total == null || !snap.declaration) return null;
        if (snap.result==='JOINT_APPROVAL') return snap.votes.candidates?.length===3
            ? {...item,body:snap.declaration,revision:agenda.vote_revision,total:snap.stats.total,candidates:snap.votes.candidates} : null;
        return { ...item, body: snap.declaration, revision: agenda.vote_revision, total: snap.stats.total,
            yes: snap.votes.yes, no: snap.votes.no, abstain: snap.votes.abstain };
    }
    if (kind === 'quorum') return { ...item, agendaType: agenda?.type || 'majority' };
    if (kind === 'slides') {
        const src = cue.src || materialFor(agenda, meeting);
        if (!src) return { ...item, kind: 'notice', body: '안건 설명' };
        const owner = cue.src ? cue : agenda?.presentation_source ? agenda : meeting;
        const start = Number(cue.page || cue.report?.page || agenda?.start_page) || 1;
        const slides = { ...item, src, version: owner.updated_at || owner.id, page: page ?? start };
        if (cue.custom || cue.endPage != null) {
            slides.startPage = cue.memberNotice && !cue.custom ? 1 : start;
            slides.endPage = cue.endPage ?? start;
            if (!pageAllowed(slides,slides.page)) slides.page = start;
        }
        return slides;
    }
    if (kind === 'image') return { ...item, src: cue.src };
    return item;
}

export function isCorrectionFor(program, agendaId) {
    return agendaId != null && program?.kind === 'notice'
        && program.agendaId === agendaId && program.id === 'correction:' + agendaId;
}

export function programSettings(program) {
    if (isVideo(program) || program.src?.startsWith('blob:')) {
        throw new Error('동영상은 내 PC에서 열어 송출하세요.');
    }
    if (program.kind==='slides' && !pageAllowed(program,program.page)) {
        throw new Error('지정된 발표 범위 밖의 페이지는 송출할 수 없습니다.');
    }
    const mode = { result: 'RESULT', slides: 'PPT', quorum: 'WAITING' }[program.kind] || 'IDLE';
    return {
        projector_mode: mode,
        projector_data: { agendaId: program.agendaId, presentationPage: program.page || 1, program }
    };
}

// Built-in cues keep their IDs even when an agenda has no PDF and falls back to a notice.
export function showsQuorumFooter(program) {
    if (!program?.agendaId || !['notice', 'slides'].includes(program.kind)) return false;
    return program.id === program.agendaId + ':open'
        || /^[0-9]+:(reports|deliberation|report:[0-9a-f-]+(:pdf)?)$/.test(program.id)
        || /^[0-9]+:[0-9]+:(slides|vote|count)$/.test(program.id);
}

// Older projectors used an explicit result or presentation pointer. Never use an
// administrator's draft declaration or the currently selected agenda for a new slide.
export function publishedProgram(feed) {
    if (feed?.program && isVideo(feed.program)) return { kind: 'blank', label: '영상 송출 대기' };
    if (feed?.program) return feed.program;
    const data = feed?.voteData || {};
    const items = feed?.agendas || [];
    const id = feed?.projectorMode === 'RESULT' ? data.resultAgendaId : feed?.projectorData?.agendaId;
    const item = items.find(a => a.id === id);
    if (feed?.projectorMode === 'WAITING') return { kind: 'quorum', title: '성원 현황',
        agendaType: items.find(a => a.id === feed.currentAgendaId)?.type };
    if (item && feed.projectorMode === 'RESULT') return {
        kind: 'result', title: item.title, body: data.resultDeclaration, yes: data.resultVotesYes,
        no: data.resultVotesNo, abstain: data.resultVotesAbstain, total: data.resultTotalAttendance
    };
    if (item && feed.projectorMode === 'PPT') {
        const parent = meetingGroups(items).find(group => group.items.includes(item));
        const src = materialFor(item, parent);
        return { kind: src ? 'slides' : 'notice', src, title: item.title, page: feed.projectorData.presentationPage || 1 };
    }
    return { kind: 'notice', title: '잠시만 기다려 주세요', label: '송출 대기' };
}
