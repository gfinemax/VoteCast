import test from 'node:test';
import assert from 'node:assert/strict';
import { copyReports, groupDecisionRows, isCorrectionFor, isDecisionMaterial, liveSlides, makeRundown, materialCueId, meetingGroups, moveMaterial, normalizeMaterials, pageAllowed, pastReportIds, prepareProgram, presentationChoices, programSettings, publishedProgram, renameOpeningFolder, showsQuorumFooter } from '../src/lib/broadcast.js';

const meetings = () => meetingGroups([
    { id:1, type:'folder', title:'A', presentation_source:'master.pdf' },
    { id:2, type:'majority', title:'결산', start_page:12 },
    { id:3, type:'election', title:'선거', presentation_source:'local.pdf' },
    { id:4, type:'folder', title:'B' }
]);

test('renaming all four opening folders preserves old attachments, program content and other meetings', () => {
    const [a,b] = meetings();
    const anchors = makeRundown(a).filter(row=>row.folderName);
    const defaults = ['개회 전 안내','성원 보고','개회 선언','인사말'];
    assert.deepEqual(anchors.map(row=>row.folderName),defaults);
    const files = anchors.map((row,index)=>({
        id:materialCueId(row,'slides'),after:row.id,title:'자료 '+index,kind:'slides',
        src:'https://example.com/'+index+'.pdf',page:3,endPage:4
    }));
    const old = makeRundown(a,files);
    let names = {};
    for (const row of anchors) names = renameOpeningFolder(names,row,'  새 '+row.label+'  ');
    const renamed = makeRundown(a,files,true,names);
    assert.deepEqual(renamed.filter(row=>row.folderName).map(row=>row.folderName),defaults.map(label=>'새 '+label));
    assert.deepEqual(renamed.filter(row=>row.section==='opening').map(row=>row.id),
        anchors.flatMap((row,i)=>[row.id,files[i].id]));
    assert.deepEqual(renamed.map(row=>prepareProgram(row,a)),old.map(row=>prepareProgram(row,a)));
    assert.deepEqual(makeRundown(b,[],true,names).filter(row=>row.folderName).map(row=>row.folderName),defaults);
    assert.equal(presentationChoices(a,files,renamed).find(choice=>choice.src===files[0].src).context,'새 개회 전 안내');
    const reset = renameOpeningFolder(names,renamed[0],defaults[0]);
    assert.equal(makeRundown(a,files,true,reset)[0].folderName,defaults[0]);
    assert.equal(names[anchors[0].id],'새 개회 전 안내');
    assert.throws(()=>renameOpeningFolder(names,renamed[1],'다른 자료'));
    assert.throws(()=>renameOpeningFolder(names,renamed[0],'  '));
    assert.throws(()=>renameOpeningFolder(names,renamed[0],'가'.repeat(37)));
});

test('general resolutions repeat the quorum cue only when the direct minimum changes',()=>{
    const meeting={id:25,items:[[27,'운영'],[28,'회계'],[31,'감사'],[32,'추인'],[46,'차입']].map(([id,title])=>({id,title,type:'majority'}))};
    assert.deepEqual(makeRundown(meeting).filter(r=>r.kind==='quorum' && r.agenda).map(r=>r.agenda.id),[27,31,32]);
});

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

test('only the three duplicate election folders and their cues are omitted from meeting 25 broadcasts', () => {
    const joint = {id:31,type:'majority',title:'제6호 안건',vote_revision:3,vote_snapshot:{
        result:'JOINT_APPROVAL',votes:{candidates:[{name:'김영배'},{name:'최인순'},{name:'한재호'}]},
        stats:{total:55},declaration:'제6호 선포문'
    }};
    const items = [joint,...[50,51,52,53].map(id=>({id,type:'election',title:'후보 '+id}))];
    const meeting = {id:25,items};
    const additions = [
        {id:'pdf',kind:'slides',after:'25:50:slides'},
        {id:'notice',kind:'notice',after:'25:51:vote'},
        {id:'video',kind:'video',after:'25:52:result'},
        {id:'keep',kind:'notice',after:'25:31:result'}
    ];
    const rows = makeRundown(meeting,additions);
    assert.deepEqual([...new Set(rows.filter(r=>r.agenda).map(r=>r.agenda.id))],[31,53]);
    assert.deepEqual(rows.filter(r=>r.custom).map(r=>r.id),['keep']);
    const result = rows.find(row=>row.id==='25:31:result');
    assert.deepEqual(prepareProgram(result,meeting).candidates,joint.vote_snapshot.votes.candidates);
    assert.deepEqual(meeting.items.map(item=>item.id),[31,50,51,52,53]);
    assert.equal(makeRundown({...meeting,id:26}).filter(row=>row.kind==='result').length,5);
    assert.equal(makeRundown({id:25,items:items.slice(1,4),report_items:[{id:'a',title:'보고'}]})
        .some(row=>row.section==='decisions'),false);
});

test('member requests follow agenda 11 with a native title and seven non-voting pages', () => {
    const items = [48,49,50].map(id=>({id,type:id===50?'election':'majority',title:'안건 '+id}));
    const meeting = {id:25,items,presentation_source:'master.pdf'};
    const rows = makeRundown(meeting);
    const index = rows.findIndex(row=>row.id==='25:49:result');
    const intro = rows[index+1];
    const title = prepareProgram(intro,meeting);
    assert.deepEqual([title.kind,title.title,title.body],['notice','조합원 협조 요청사항','안건 설명']);
    assert.equal(title.agendaId,25);
    assert.equal(title.src,undefined);
    assert.ok(showsQuorumFooter(title));
    assert.equal(programSettings(title).projector_mode,'IDLE');
    const pages = rows.slice(index+2,index+9);
    assert.equal(rows[index+9].id,'25:break');
    const entries = groupDecisionRows(25,rows.filter(row=>row.section==='decisions'));
    assert.equal(entries.at(-2).id,'25:49:result');
    assert.equal(entries.at(-1).label,'조합원 협조 요청사항');
    assert.equal(entries.at(-1).count,7);
    assert.deepEqual(entries.at(-1).children,[intro,...pages]);
    assert.equal(rows.filter(row=>row.kind==='result').length,2);
    pages.forEach((row,i)=>{
        const program = prepareProgram(row,meeting);
        assert.ok(row.memberNotice && !row.agenda);
        assert.equal(program.id,'25:members:'+(i+1));
        assert.equal(program.src,'/projector/member-requests');
        assert.deepEqual([program.kind,program.agendaId,program.startPage,program.page,program.endPage],['slides',25,1,i+1,7]);
        assert.equal(showsQuorumFooter(program),false);
        assert.ok(pageAllowed(program,i+1,7));
        assert.equal(pageAllowed(program,8,7),false);
    });
    assert.equal(makeRundown({...meeting,id:26}).some(row=>row.memberNotice),false);
    assert.equal(makeRundown({...meeting,items:[items[0]]}).some(row=>row.memberNotice),false);
    const withoutKey = makeRundown(meeting,[{id:'extra',kind:'notice',after:'25:members:1'}],false);
    assert.deepEqual(withoutKey.filter(row=>row.memberNotice),[intro]);
    assert.equal(withoutKey[index+2].id,'25:break');
    assert.ok(!withoutKey.some(row=>row.id==='extra'));
    assert.equal(groupDecisionRows(25,withoutKey.filter(row=>row.section==='decisions')).at(-1).count,0);
});

test('member presentation attachments stay between the title and the built-in pages', () => {
    const meeting = {id:25,items:[{id:49,type:'majority',title:'제11호'}]};
    const intro = makeRundown(meeting).find(row=>row.memberIntro);
    const file = {id:materialCueId(intro,'slides'),after:intro.id,kind:'slides',page:5,endPage:7,
        title:'협조 자료',src:'https://example.org/members.pdf'};
    const group = makeRundown(meeting,[file]).filter(row=>row.section==='decisions');
    const folder = groupDecisionRows(25,group).at(-1);
    assert.deepEqual(folder.children.slice(0,3).map(row=>row.id),[intro.id,file.id,'25:members:1']);
    assert.ok(isDecisionMaterial(folder.children[1]));
    const pdf = prepareProgram(folder.children[1],meeting);
    assert.deepEqual([pdf.agendaId,pdf.src,pdf.startPage,pdf.endPage],[25,file.src,5,7]);
    assert.ok(showsQuorumFooter(pdf));
});

test('agenda 7 groups fourteen decisions and their attachments in the sidebar only', () => {
    const items = Array.from({length:16},(_,i)=>({id:31+i,type:'majority',title:'안건 '+i}));
    const rows = makeRundown({id:25,items},[
        {id:'pdf',kind:'slides',after:'25:32:slides',title:'자료'},
        {id:'extra',kind:'notice',after:'25:45:result',title:'안내'}
    ]).filter(row=>row.section==='decisions');
    const ids = rows.map(row=>row.id);
    const entries = groupDecisionRows(25,rows);
    const index = entries.findIndex(entry=>entry.children);
    const folder = entries[index];
    assert.equal(entries[index-1].id,'25:31:result');
    assert.equal(entries[index+1].id,'25:46:slides');
    assert.equal(folder.label,'제7호 안건');
    assert.equal(folder.count,14);
    assert.equal(folder.children[0].label,'제7호 안건 설명');
    assert.equal(folder.children[1].id,'25:32:slides');
    assert.equal(folder.children[2].id,'pdf');
    assert.equal(folder.children.at(-1).id,'extra');
    assert.deepEqual(entries.flatMap(entry=>entry.children || entry).map(row=>row.id),ids);
    assert.deepEqual(rows.map(row=>row.id),ids);
    assert.equal(groupDecisionRows(26,rows),rows);
    assert.deepEqual(groupDecisionRows(25,[rows[0]]),[rows[0]]);
});

test('the shared agenda 7 title and materials use meeting quorum without adding a vote', () => {
    const items = [31,32,33].map(id=>({id,type:'majority',title:'안건 '+id}));
    const meeting = {id:25,items,title:'총회',presentation_source:'master.pdf'};
    const rows = makeRundown(meeting);
    const intro = rows.find(row=>row.ratificationIntro);
    assert.equal(rows[rows.indexOf(intro)-1].id,'25:31:result');
    assert.equal(rows[rows.indexOf(intro)+1].id,'25:32:slides');
    assert.equal(intro.agenda,null);
    const program = prepareProgram(intro,meeting);
    assert.equal(program.kind,'notice');
    assert.match(program.title,/^제7호 안건: 정기총회 제4호 안건.*보완 재의결의 건$/);
    assert.equal(program.agendaId,meeting.id);
    assert.ok(showsQuorumFooter(program));
    assert.equal(rows.filter(row=>row.kind==='result').length,items.length);
    assert.equal(rows.filter(row=>row.id.endsWith(':vote')).length,items.length);
    const files = [7,9].map(page=>({id:materialCueId(intro,'slides'),after:intro.id,kind:'slides',
        title:'공통 자료',src:'https://example.org/shared.pdf',page,endPage:page+1}));
    const ordered = moveMaterial(files,files[1].id,-1);
    const decisions = makeRundown(meeting,ordered).filter(row=>row.section==='decisions');
    const folder = groupDecisionRows(25,decisions).find(entry=>entry.children);
    assert.equal(folder.count,2);
    const [title,first,second,child] = folder.children;
    assert.deepEqual([title.id,first.id,second.id,child.id],[intro.id,files[1].id,files[0].id,'25:32:slides']);
    assert.ok(first.ratificationIntro && isDecisionMaterial(first));
    const pdf = prepareProgram(first,meeting);
    assert.equal(pdf.src,files[1].src);
    assert.deepEqual([pdf.agendaId,pdf.page,pdf.endPage],[25,9,10]);
    assert.ok(showsQuorumFooter(pdf));
    assert.equal(makeRundown({...meeting,id:26}).some(row=>row.ratificationIntro),false);
    assert.equal(makeRundown({...meeting,items:[items[0]]},files).some(row=>row.ratificationIntro || row.custom),false);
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

test('reports have independent numbering and optional PDF cues before voting, without ballots', () => {
    const [meeting] = meetings();
    const reports = copyReports([{title:'선거 준비 보고'},{title:'사업 현황 보고'}]);
    reports[0].page = 7;
    reports[0].done = true;
    const before = makeRundown(meeting).filter(row=>row.agenda);
    meeting.report_items = reports;
    const rows = makeRundown(meeting);
    assert.deepEqual(rows.filter(row=>row.agenda),before);
    const start = rows.findIndex(row=>row.id==='1:greet')+1;
    const block = rows.slice(start,rows.findIndex(row=>row.agenda));
    assert.deepEqual(block.map(r=>r.label),['보고안건 시작','제01호 보고 · 선거 준비 보고','제01호 보고 · 발표 자료',
        '제02호 보고 · 사업 현황 보고','안건 심의 시작']);
    const programs = block.map(row=>prepareProgram(row,meeting));
    assert.ok(programs.every(p=>p.agendaId===1 && showsQuorumFooter(p)));
    assert.deepEqual(programs.map(p=>p.kind),['notice','notice','slides','notice','notice']);
    assert.equal(programs[2].src,'master.pdf');
    assert.equal(programs[2].page,7);
    assert.equal(prepareProgram(block[2],meeting,9).page,9);
    assert.doesNotMatch(JSON.stringify(programs[1]),/done|사업 현황/);
    const copy = copyReports(reports);
    assert.notEqual(copy[0].id,reports[0].id);
    assert.equal(copy[0].done,false);
    assert.equal(copy[0].page,null);
    const cue = { id:'extra', after:block[1].id, kind:'notice', title:'추가 안내' };
    meeting.report_items = [reports[1], reports[0]];
    meeting.presentation_source = '';
    const reordered = makeRundown(meeting,[cue]);
    const idx = reordered.findIndex(r=>r.id===block[1].id);
    assert.equal(reordered[idx].body,'제02호 보고');
    assert.equal(reordered[idx+1].id,cue.id);
    assert.equal(reordered.some(r=>r.report && r.kind==='slides'),false);
    assert.equal(programs[1].body,'제01호 보고');
    meeting.report_items = [];
    const empty = makeRundown(meeting,[cue]);
    assert.equal(empty.some(row=>row.section==='reports' || row.id==='1:deliberation'),false);
    assert.equal(empty.at(-2).id,cue.id);
});

test('presentation limits survive the filtered audience feed, edits and subsequent page changes', () => {
    const [meeting] = meetings();
    const cue = {id:'item',kind:'slides',custom:true,src:'deck.pdf',page:5,endPage:8};
    const program = prepareProgram(cue,meeting,7);
    const saved = programSettings({...program,sentAt:42}).projector_data.program;
    const feed = {id:saved.id,kind:'slides',page:7,src:saved.src,sentAt:42};
    cue.endPage = 20;
    const live = liveSlides(feed,saved);
    assert.equal(live.startPage,5);
    assert.equal(live.endPage,8);
    assert.equal(pageAllowed(live,4,20),false);
    assert.equal(pageAllowed(live,5,20),true);
    assert.equal(pageAllowed(live,8,20),true);
    assert.equal(pageAllowed(live,9,20),false);
    assert.equal(pageAllowed(live,7,6),false);
    assert.equal(pageAllowed(live,7,0),false);
    assert.equal(pageAllowed(live,7.5,20),false);
    assert.equal(programSettings({...live,page:8}).projector_data.program.startPage,5);
    assert.throws(()=>programSettings({...live,page:9}),/송출/);
    assert.throws(()=>programSettings({...live,page:4}),/송출/);
    for (const stale of [null,{...saved,page:6},{...saved,id:'other'},{...saved,sentAt:43},{...saved,src:'another.pdf'}]) {
        assert.equal(liveSlides(feed,stale),null);
    }
});

test('old attachments default to one page and invalid ranges cannot be published', () => {
    const [meeting] = meetings();
    const cue = {kind:'slides',custom:true,src:'deck.pdf',page:12};
    const single = prepareProgram(cue,meeting,13);
    assert.equal(single.page,12);
    assert.equal(pageAllowed(single,11,19),false);
    assert.equal(pageAllowed(single,12,19),true);
    assert.equal(pageAllowed(single,13,19),false);
    assert.equal(pageAllowed(prepareProgram({...cue,endPage:14},meeting),12,13),false);
    assert.throws(()=>programSettings(prepareProgram({...cue,endPage:10},meeting)),/송출/);
    const builtIn = prepareProgram(makeRundown(meeting).find(row=>row.kind==='slides'),meeting);
    assert.equal(pageAllowed(builtIn,1,20),true);
    assert.equal(pageAllowed(builtIn,21,20),false);
});

test('a presentation can be reused across folders with independent starting pages', () => {
    const [meeting,other] = meetings();
    meeting.report_items = copyReports([{title:'사업 보고'},{title:'결산 보고'}]);
    const rows = makeRundown(meeting);
    const [a,b] = rows.filter(row=>row.report);
    const decision = rows.find(row=>row.agenda);
    const file = {id:materialCueId(b,'slides'),kind:'slides',after:b.id,title:'총회 자료',page:3,src:'https://example.org/deck.pdf'};
    const [choice] = presentationChoices(meeting,[file],rows);
    assert.deepEqual(choice,{src:file.src,title:file.title,context:'제02호 보고'});
    const reuse = (anchor,page) => ({id:materialCueId(anchor,'slides'),kind:'slides',after:anchor.id,endPage:page+4,
        title:choice.title,src:choice.src,page});
    const additions = [file,reuse(a,12),reuse(decision,21)];
    const updated = makeRundown(meeting,additions);
    const programs = updated.filter(row=>row.custom).map(row=>prepareProgram(row,meeting));
    assert.deepEqual(programs.map(p=>p.page),[12,3,21]);
    assert.deepEqual(programs.map(p=>p.endPage),[16,3,25]);
    assert.ok(programs.every(p=>p.src===file.src));
    assert.equal(new Set(programs.map(p=>p.id)).size,3);
    assert.equal(presentationChoices(meeting,additions,updated).length,1);
    assert.deepEqual(presentationChoices(other,additions,makeRundown(other)),[]);
});

test('presentation choices prefer the last added active PDF and ignore deleted folders and unrelated files', () => {
    const [meeting] = meetings();
    meeting.presentation_source = 'https://example.org/meeting.PDF?version=1';
    meeting.report_items = copyReports([{title:'보고'}]);
    const rows = makeRundown(meeting);
    const after = rows.find(row=>row.report).id;
    const first = {kind:'slides',title:'첫 자료',after:'1:2:slides',src:'https://example.org/first.pdf'};
    const last = {...first,after,title:'새 자료',src:'https://example.org/public?id=5'};
    const added = [first,last,{...last,src:'https://example.org/image.jpg',kind:'image'},
        {...last,src:'http://example.org/unsafe.pdf'},{...last,src:'https://example.org/file.pptx'}];
    const urls = () => presentationChoices(meeting,added,makeRundown(meeting,added)).map(item=>item.src);
    assert.deepEqual(urls(),[last.src,first.src,meeting.presentation_source]);
    meeting.report_items = [];
    assert.deepEqual(urls(),[first.src,meeting.presentation_source]);
    meeting.presentation_source = first.src;
    assert.deepEqual(urls(),[first.src]);
});

test('report folders keep their materials across reordering and progress follows the live cue', () => {
    const [meeting] = meetings();
    const [first,second] = copyReports([{title:'A'}, {title:'B'}]);
    meeting.report_items = [first,second];
    const anchor = makeRundown(meeting).find(r=>r.report===second);
    const files = ['first','second'].map(title=>({
        id:materialCueId(anchor,'slides'),after:anchor.id,kind:'slides',title,src:title+'.pdf',page:2
    }));
    const rows = makeRundown(meeting,files);
    const materials = rows.filter(row=>row.custom);
    assert.equal(materials.length,2);
    assert.equal(materialCueId(anchor,'slides',files[0].id),files[0].id);
    for (const material of materials) {
        assert.equal(material.report,second);
        const program = prepareProgram(material,meeting);
        assert.equal(program.agendaId,meeting.id);
        assert.equal(program.page,2);
        assert.equal(program.src,material.src);
        assert.equal(showsQuorumFooter(program),true);
        assert.deepEqual([...pastReportIds(rows,program.id)],[first.id]);
    }
    assert.equal(pastReportIds(rows,'other-meeting').size,0);
    assert.equal(pastReportIds(rows,'1:reports').size,0);
    assert.equal(pastReportIds(rows,'1:deliberation').size,2);
    meeting.report_items = [second,first];
    const reordered = makeRundown(meeting,files);
    assert.equal(pastReportIds(reordered,files[1].id).size,0);
    assert.equal(reordered.find(r=>r.id===anchor.id).body,'제01호 보고');
    meeting.report_items = [first];
    assert.equal(makeRundown(meeting,files).some(row=>row.custom),false);
});

test('decision attachments keep their own PDF pages, quorum and position across edits and reordering', () => {
    const [meeting] = meetings();
    const original = makeRundown(meeting);
    const [anchor,other] = original.filter(row=>row.kind==='slides');
    const file = (row,title,page) => ({ id:materialCueId(row,'slides'),kind:'slides',after:row.id,title,page,src:title+'.pdf' });
    const a = file(anchor,'개요',3);
    const b = file(anchor,'상세',5);
    const election = file(other,'선거',2);
    const notice = {id:'notice',kind:'notice',after:anchor.id,title:'참고'};
    const additions = [a,election,notice,b];
    const rows = makeRundown(meeting,additions);
    assert.deepEqual(rows.filter(row=>!row.custom),original);
    assert.deepEqual(rows.filter(row=>row.agenda?.id===2).map(row=>row.id),
        [anchor.id,a.id,b.id,'1:2:quorum','1:2:vote','1:2:count','1:2:result']);
    const published = prepareProgram(rows.find(row=>row.id===a.id),meeting);
    assert.equal(published.agendaId,2);
    assert.equal(published.page,3);
    assert.equal(published.src,'개요.pdf');
    assert.ok(showsQuorumFooter(published));
    assert.equal(prepareProgram(rows.find(row=>row.id===election.id),meeting).agendaId,3);
    assert.equal(materialCueId(anchor,'slides',a.id),a.id);
    assert.equal(moveMaterial(additions,a.id,-1),additions);
    assert.equal(moveMaterial(additions,b.id,1),additions);
    assert.equal(moveMaterial(additions,election.id,1),additions);
    const moved = moveMaterial(additions,b.id,-1);
    assert.deepEqual(moved,[b,election,notice,a]);
    assert.deepEqual(moveMaterial(moved,b.id,1),additions);
    const saved = JSON.parse(JSON.stringify(moved));
    Object.assign(saved[3],{page:6,src:'교체.pdf'});
    meeting.items.reverse();
    const next = makeRundown(meeting,saved);
    assert.deepEqual(next.filter(row=>row.custom && row.agenda?.id===2).map(row=>row.id),[b.id,a.id]);
    assert.equal(prepareProgram(next.find(row=>row.id===a.id),meeting).page,6);
    assert.equal(published.src,'개요.pdf');
    assert.equal(published.page,3);
    meeting.items.pop();
    assert.deepEqual(makeRundown(meeting,saved).filter(row=>row.custom).map(row=>row.id),[election.id,notice.id]);
});

test('existing custom PDFs on the agenda description gain the quorum footer and retain a stable ID', () => {
    const [meeting] = meetings();
    const legacy = {id:crypto.randomUUID(),after:'1:3:slides',kind:'slides',title:'자료',src:'old.pdf',page:4};
    const [cue] = normalizeMaterials([legacy]);
    assert.deepEqual(normalizeMaterials([cue]),[cue]);
    const program = prepareProgram(makeRundown(meeting,[cue]).find(row=>row.custom),meeting);
    assert.equal(program.agendaId,3);
    assert.ok(showsQuorumFooter(program));
    assert.equal(program.src,legacy.src);
    assert.equal(program.page,4);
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

test('a prepared result is a detached copy and cannot be prepared again after undo', () => {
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
    const correction = {id:'correction:2',kind:'notice',agendaId:2,title:'투표 집계 정정 안내'};
    assert.deepEqual(publishedProgram({program:correction,projectorMode:'RESULT',voteData:{resultDeclaration:sent.body}}),correction);
    assert.equal(showsQuorumFooter(correction),false);
    assert.equal(publishedProgram({projectorMode:'RESULT',currentAgendaId:2,agendas:a.items}).kind,'notice');
});

test('only the correction notice for the same agenda offers immediate publication', () => {
    const notice = {kind:'notice',id:'correction:2',agendaId:2};
    assert.equal(isCorrectionFor(notice,2),true);
    assert.equal(isCorrectionFor(notice,3),false);
    assert.equal(isCorrectionFor({...notice,id:'1:2:count'},2),false);
    assert.equal(isCorrectionFor({...notice,kind:'result'},2),false);
    assert.equal(isCorrectionFor(null,2),false);
});
