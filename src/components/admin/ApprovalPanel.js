import { candidates, options, approvalLines, editApprovalField } from '@/lib/jointApproval';

export function ApprovalTable({votes,counts}) {
    return <div className="overflow-x-auto"><table className="w-full text-center tabular-nums text-sm" aria-label="후보별 개표 결과">
        <thead><tr><th>후보</th>{counts && <><th>서면</th><th>현장</th></>}<th>찬성</th><th>반대</th><th>기권·무효</th><th>결과</th></tr></thead>
        <tbody>{votes.candidates.map((c,i)=><tr key={c.name} className="border-t border-slate-200">
            <th className="py-2">{c.role}<br/>{c.name}</th>
            {counts && <><td>{approvalLines(counts,'written',candidates[i].id)}</td><td>{approvalLines(counts,'onsite',candidates[i].id)}</td></>}
            <td>{c.yes}</td><td>{c.no}</td><td>{c.abstain}</td>
            <td className={c.elected?'font-bold text-emerald-700':'font-bold text-slate-700'}>{c.elected?'당선':'미선출'}</td>
        </tr>)}</tbody>
    </table></div>;
}

export default function ApprovalPanel({item,input,change,busy}) {
    const {approval,values,issue,total,row}=item;
    function advance(event) {
        if (event.key!=='Enter' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        const fields=Array.from(event.currentTarget.querySelectorAll('input:enabled'));
        fields[fields.indexOf(event.target)+(event.shiftKey?-1:1)]?.focus();
    }
    function field(key,label) {
        if (!input) return <b>{values[key] ?? '—'}</b>;
        const auto=item.automatic[key] && values[key]!=='';
        return <span className="cs-joint-field"><input aria-label={label} inputMode="numeric" autoComplete="off" disabled={busy}
            aria-describedby={auto?'auto-'+key:undefined}
            value={values[key] ?? ''} onFocus={e=>e.target.select()}
            onChange={e=>{
                if (/^\d{0,8}$/.test(e.target.value)) change(item,editApprovalField(item,key,e.target.value));
            }}/>{auto && <small id={'auto-'+key}>자동<span className="sr-only"> 계산된 표수입니다. 직접 수정할 수 있습니다.</span></small>}</span>;
    }
    return <div className="cs-joint" onKeyDown={advance}>
        {approval.groups.map(({label,source,target,papers,rows})=><section key={source} className={'cs-joint-'+source}>
            <div className="cs-joint-head">
                <h4>{label} {target}명</h4>
                {papers.map(p=><div key={p.id} className={p.ok?'':'cs-joint-error'}>
                    <strong>{p.name}</strong>
                    {['issued','returned'].map((k,i)=>{
                        const title=i?'회수':'교부';
                        return <label key={k}>{title} {field(source+'_'+p.id+'_'+k,label+' '+p.name+' '+title)}</label>;
                    })}
                </div>)}
            </div>
            <table aria-label={label+' 후보별 집계'}>
                <thead><tr><th>후보</th><th>찬성</th><th>반대</th><th>기권·무효</th><th>검산</th></tr></thead>
                <tbody>{rows.map(c=><tr key={c.id} className={c.overflow || (!c.ok && c.sum!==null)?'cs-joint-error':''}>
                    <th scope="row"><small>{c.role}</small> {c.name}</th>
                    {Object.entries(options).map(([k,title])=><td key={k}>{field(source+'_'+c.id+'_'+k,label+' '+c.name+' '+title)}</td>)}
                    <td className={c.ok?'cs-good':''}>{c.overflow?'수량 초과':(c.sum??'—')+' / '+(c.returned??'—')}</td>
                </tr>)}</tbody>
            </table>
        </section>)}
        <section className="cs-joint-total">
            <h4>{row.frozen?'최종':'현재'} 집계 · 출석 {total}명　검산 {approval.progress}/3</h4>
            <table aria-label="후보별 합계">
                <thead><tr><th>후보</th><th>찬성</th><th>반대</th><th>기권·무효</th><th>{row.frozen?'결과':'예상'}</th></tr></thead>
                <tbody>{candidates.map((c,i)=>{
                    const r=approval.results[i];
                    return <tr key={c.id}><th scope="row"><small>{c.role}</small> {c.name}</th>
                        <td>{r?.yes??'—'}</td><td>{r?.no??'—'}</td><td>{r?.abstain??'—'}</td>
                        <td className={r?.elected?'cs-good':''}>{r && (!issue || issue==='후보별 표수 확인') ? r.elected?'당선':'미선출':'—'}</td>
                    </tr>;
                })}</tbody>
            </table>
        </section>
        {input && <small>찬성 또는 반대를 입력하면 회수에서 기권·무효를 제외한 나머지가 자동 계산됩니다. 교부·회수와 표수를 원본과 대조하세요. Enter로 다음 칸 이동 · 이 탭에 자동 임시 저장</small>}
    </div>;
}
