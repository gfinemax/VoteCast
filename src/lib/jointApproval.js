import { agendaQuorumIssue } from './quorum.js';

// One resolution, two paper types, three independent approval decisions.
// Never use a single candidate's votes as the agenda's yes/no totals.
export const candidates = [
    {id:'kim',name:'김영배',role:'감사',paper:'audit'},
    {id:'choi',name:'최인순',role:'대의원 후보 1',paper:'delegate'},
    {id:'han',name:'한재호',role:'대의원 후보 2',paper:'delegate'}
];
export const sources = {written:'서면',onsite:'현장'};
export const paperTypes = {audit:'감사',delegate:'대의원'};
export const options = {yes:'찬성',no:'반대',abstain:'기권·무효'};

export function jointAgenda(mid,agenda) {
    return mid===25 && agenda.id===31 && agenda.type==='majority' && !agenda.secret_ballot;
}

export function initialApproval(stats) {
    const values={};
    for (const source of Object.keys(sources)) {
        const target=source==='written'?stats.fixedAttendanceCount:stats.onsite;
        for (const paper of Object.keys(paperTypes)) {
            values[source+'_'+paper+'_issued']=target;
            values[source+'_'+paper+'_returned']=target;
        }
        for (const {id} of candidates) {
            for (const key of Object.keys(options))
                values[source+'_'+id+'_'+key]=key==='abstain' || target===0 ? 0 : '';
        }
    }
    return values;
}

export function approvalLines(values,source,id) {
    return Object.keys(options).map(key=>values[source+'_'+id+'_'+key]).join(' / ');
}

export function approvalSummary(votes) {
    return votes.candidates.map(c=>c.name+' '+c.yes+' / '+c.no+' / '+c.abstain+' '+(c.elected?'당선':'미선출')).join(' · ');
}

export function approvalReportRows(row) {
    return row.final?.candidates?.map(c=>({...row,title:row.title+' · '+c.role+' '+c.name,
        final:c,result:c.elected?'당선':'미선출',key:row.id+'-'+c.name})) || [row];
}

const numeric=v=>(typeof v==='string' || typeof v==='number') && /^\d{1,8}$/.test(String(v));

// Only drafts track the calculated side. Changing a calculated value makes it
// the new source, independently for each candidate and each ballot box.
export function editApprovalField(item,key,value) {
    const values={...item.values};
    const automatic={...item.automatic};
    if (key) values[key]=value;
    for (const source of Object.keys(sources)) {
        for (const {id,paper} of candidates) {
            const prefix=source+'_'+id+'_';
            const yes=prefix+'yes',no=prefix+'no',abstain=prefix+'abstain';
            const returned=source+'_'+paper+'_returned';
            if (key===yes || key===no) {
                const other=key===yes?no:yes;
                delete automatic[key];
                if (value==='') {
                    if (automatic[other]) values[other]='';
                    delete automatic[other];
                    continue;
                }
                automatic[other]=true;
            } else if (!key) {
                // Existing one-sided drafts predate automatic entry.
                if (numeric(values[yes]) && values[no]==='') automatic[no]=true;
                if (numeric(values[no]) && values[yes]==='') automatic[yes]=true;
            } else if (key!==abstain && key!==returned) continue;
            const target=automatic[yes]?yes:automatic[no]?no:null;
            if (!target) continue;
            const entered=target===yes?no:yes;
            const rest=[returned,abstain,entered].every(k=>numeric(values[k]))
                ? Number(values[returned])-Number(values[abstain])-Number(values[entered]) : -1;
            values[target]=rest>=0?rest:'';
        }
    }
    return {values,automatic};
}

export function checkApproval(values,stats) {
    const counts={},groups=[];
    function read(key) {
        const v=values[key];
        const n=numeric(v) ? Number(v) : null;
        counts[key]=n;
        return n;
    }
    for (const [source,label] of Object.entries(sources)) {
        const target=source==='written'?stats.fixedAttendanceCount:stats.onsite;
        const papers=Object.entries(paperTypes).map(([id,name])=>{
            const issued=read(source+'_'+id+'_issued'),returned=read(source+'_'+id+'_returned');
            return {id,name,issued,returned,ok:issued===target && returned===issued};
        });
        const rows=candidates.map(c=>{
            const paper=papers.find(p=>p.id===c.paper);
            const fields=Object.keys(options).map(k=>read(source+'_'+c.id+'_'+k));
            const subtotal=fields.reduce((a,b)=>a+(b??0),0);
            const sum=fields.includes(null)?null:subtotal;
            const overflow=paper.returned!==null && subtotal>paper.returned;
            return {...c,sum,overflow,returned:paper.returned,ok:paper.ok && sum!==null && sum===paper.returned};
        });
        groups.push({source,label,target,papers,rows});
    }
    const results=candidates.map((c,i)=>{
        if (groups.some(g=>!g.rows[i].ok)) return null;
        const totals=Object.fromEntries(Object.keys(options).map(k=>[k,
            counts['written_'+c.id+'_'+k]+counts['onsite_'+c.id+'_'+k]]));
        return {name:c.name,role:c.role,...totals,elected:totals.yes*2>stats.total};
    });
    const progress=results.filter(Boolean).length;
    return {counts,groups,results,progress};
}

function outcome(results,total) {
    const elected=results.filter(c=>c.elected);
    const resultLabel='감사 '+Number(results[0].elected)+'명 · 대의원 '+results.slice(1).filter(c=>c.elected).length+'명 선출';
    const lines=results.map(c=>c.role+' '+c.name+(c.name==='최인순'?'은':'는')+' 찬성 '+c.yes+'표, 반대 '+c.no+'표, 기권·무효 '+c.abstain+
        '표로 '+(c.elected?'당선되었습니다.':'과반수에 미달했습니다.'));
    const declaration=['제6호 대의원 및 감사 선출의 건에 대한 투표 결과입니다. 출석 '+total+'명 중 당선 기준은 '+(Math.floor(total/2)+1)+'표입니다.',
        ...lines,elected.length?'이상 '+elected.length+'명의 당선을 선포합니다.':'당선자가 없음을 선포합니다.'].join('\n');
    return {votes:{candidates:results},resultLabel,declaration};
}

export function inspectApproval(row,server,draft,sourceError) {
    const {agenda,frozen}=row;
    const snapshot=frozen && agenda.vote_snapshot;
    const stats=snapshot?.stats || server.stats;
    const raw=snapshot?.approvalCounts || draft?.values || server.counts;
    const stale=!!draft && (draft.basis!==server.basis || draft.seq!==server.seq);
    const original=raw && 'written_audit_issued' in raw ? raw : initialApproval(stats);
    const {values,automatic}=!frozen && draft && !stale && !draft.automatic && !draft.counts
        ? editApprovalField({values:original}) : {values:original,automatic:draft?.automatic || {}};
    const approval=checkApproval(values,stats);
    const submitted=!frozen && !!server.counts && !!(server.chairSubmitted || server.first || server.second || server.matched);
    const hasDraft=!frozen && !!draft;
    const issue=frozen?'':server.revision!==agenda.vote_revision?'동기화 대기'
        : !server.jointApproval?'제6호 집계 DB 업데이트 필요'
        : stale || (!draft && server.needsRecheck)?'변경된 자료 확인'
        : !stats.aggregateWritten || !stats.complete || sourceError || stats.onsite+stats.fixedAttendanceCount!==stats.total?'서면·현장 기준 확인'
        : !server.quorum?agendaQuorumIssue(stats,agenda.type)
        : approval.groups.some(g=>g.papers.some(p=>!p.ok))?'교부·회수 수량 확인'
        : (draft || server.counts) && approval.progress!==3?'후보별 표수 확인':'';
    const status=frozen?server.published?'송출 완료':'최종 확정'
        : hasDraft?submitted?'수정 중':'입력 중':server.chairSubmitted?'현장 검산 대기':server.matched?'검산 완료'
        : server.first && server.second?'검산 불일치':server.first?'1차 제출':server.second?'검산 제출':'미입력';
    const result=snapshot || (!issue && approval.progress===3 && outcome(approval.results,stats.total));
    const submission=hasDraft && result && {basis:server.basis,seq:server.seq,counts:approval.counts};
    const decision=!frozen && !draft && submitted && result && (server.chairSubmitted || server.matched) ? {
        id:row.id, ...('ballot_sheet' in agenda && {ballot_sheet:null}),
        vote_snapshot:{committeeMode:true,countBasis:server.basis,stats,totalMembers:stats.totalMembers,
            approvalCounts:approval.counts,result:'JOINT_APPROVAL',...result,timestamp:new Date().toISOString()}
    } : null;
    return {row,server,stats,total:stats.total,values,automatic,approval,aggregate:true,issue,stale,submitted,hasDraft,status,
        votes:result?.votes,resultLabel:result?.resultLabel,submission,decision};
}
