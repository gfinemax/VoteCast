import { admissionImpact } from '@/lib/admissionRoster';
import { configuredRule, evaluateQuorum } from '@/lib/quorum';
import './admissionImpact.css';

export default function AdmissionImpact({meeting,size,stats,records,record,cancel,type,mode,issued,hasElection}) {
    const {rows,next}=admissionImpact(stats,records,record,{cancel,type,mode,issued,hasElection});
    const rule=configuredRule(meeting);
    const before=evaluateQuorum('folder',stats,size,rule);
    const after=evaluateQuorum('folder',next,size,rule);
    const label=cancel?'취소 후':record?'변경 후':'접수 후';
    return <section className="admission-impact" aria-label={label+' 예상 집계'} aria-live="polite">
        <table>
            <thead><tr>
                <th scope="col">예상 집계</th><th scope="col">현재</th>
                <th scope="col">{label}</th><th scope="col">증감</th>
            </tr></thead>
            <tbody>{rows.map(({label,before,after,delta,unit,detail})=>
                <tr key={label} data-detail={detail || undefined}>
                    <th scope="row">{label}</th>
                    <td>{before}{unit}</td>
                    <td><strong>{after}{unit}</strong></td>
                    <td data-sign={Math.sign(delta)}>{delta ? (delta>0?'+':'−')+Math.abs(delta)+unit : '유지'}</td>
                </tr>
            )}</tbody>
        </table>
        <p data-met={after.totalMet}>
            <span>개회 인정 {before.included}명 → <strong>{after.included}명</strong></span>
            <span>기준 {after.target}명 · <strong>{after.totalMet?'충족':(after.target-after.included)+'명 부족'}</strong></span>
        </p>
    </section>;
}
