'use client';

import { useState } from 'react';
import { defaultRule, quorumScopes, quorumTarget, specialLabel, usesOfficerRates } from '@/lib/quorum';
import { useStore } from '@/lib/store';
import { writtenReport } from '@/lib/writtenCounting';

const input = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:bg-slate-100';
function initialRules() {
    return { bylaws:true, ...Object.fromEntries(Object.keys(quorumScopes).map(key=>[key,defaultRule(key)])) };
}

export default function QuorumSettings({ meeting, close }) {
    const {state,actions} = useStore();
    const [version] = useState(meeting.vote_revision);
    const [rules,setRules] = useState(()=>meeting.quorum_rules || initialRules());
    const [key,setKey] = useState('opening');
    const [saving,setSaving] = useState(false);
    const [error,setError] = useState('');
    const hasAttendance = state.attendance.some(a=>a.meeting_id===meeting.id);
    async function changeSecret(agenda) {
        if (!confirm(agenda.title+' · '+(agenda.secret_ballot?'기명으로 변경할까요?':'비밀투표로 지정할까요? 신원과 분리한 투표지가 필요합니다.'))) return;
        setSaving(true);setError('');
        try {
            const result=await actions.updateAgenda({id:agenda.id,secret_ballot:!agenda.secret_ballot},agenda.vote_revision);
            if (!result.ok) setError(result.error?.message || '투표 방식 변경 실패');
        } catch(e) { setError(e.message); }
        finally { setSaving(false); }
    }
    const size = writtenReport(state,meeting.id).roster.length;
    const elections = meeting.items.filter(a=>a.type==='election');
    const officerRates = usesOfficerRates(meeting.id);
    const review = meeting.items.filter(a=>!(officerRates && a.id===31) && a.type!=='election' && /(임원|조합장|이사|대의원|감사).*(선출|선임)/.test(a.title));
    const reserved = !!specialLabel(meeting.items) || !!elections.length;
    const individual = key.startsWith('election_');
    const election = key.startsWith('election');
    const rule = rules[key] || rules.election;
    const change = patch => setRules({...rules,[key]:{...rule,...patch}});
    const custom = !['majority','twoThirds'].includes(rule.target);
    const direct = rules.opening.direct;
    const updateDirect = value => {
        const next = { ...rules };
        for (const k of Object.keys(next)) {
            if (k==='bylaws') continue;
            const d = k.startsWith('election') ? Math.max(20,value,next[k].direct===direct ? 0 : next[k].direct) : value;
            next[k]={ ...next[k],direct:d };
        }
        setRules(next);
    };
    async function save(e) {
        e.preventDefault();
        const invalid = Object.entries(rules).find(([k,r]) => k!=='bylaws' && (
            !Number.isInteger(r.direct) || r.direct < (k.startsWith('election') ? Math.max(20,direct) : reserved ? 20 : 10)
            || r.direct>100 || !/^(majority|twoThirds|5[1-9]|[6-9][0-9]|100)$/.test(r.target)));
        if (invalid) {
            setKey(invalid[0]);
            return setError('전체 출석 비율과 직접 참석 비율을 확인하세요.');
        }
        if (!window.confirm(meeting.title + '의 성원 기준을 변경할까요? 현재 송출과 미확정 안건에 바로 반영됩니다.')) return;
        setSaving(true);
        try {
            const result = await actions.updateAgenda({id:meeting.id,quorum_rules:rules},version);
            if (!result?.ok) return setError(result?.error?.message || '기준을 저장하지 못했습니다.');
            close();
        } catch { setError('연결을 확인하고 설정을 다시 열어 주세요.'); }
        finally { setSaving(false); }
    }
    return <form className="space-y-4 p-5 text-sm" onSubmit={save}>
        <div className="font-bold">{meeting.title} · 재적 {size}명</div>
        <div className="rounded-xl bg-blue-50 p-3 leading-6 text-blue-950">
            개의 {quorumTarget(rules.opening.target,size)}명{!officerRates && <> · 의결 시 본인 {quorumTarget(direct,size)}명</>}
            {specialLabel(meeting.items) && ' · ' + specialLabel(meeting.items) + ' ' + quorumTarget('twoThirds',size) + '명'}
            <p className="text-xs leading-5">개의는 전체 출석으로 판단합니다. 투표 안내와 의결 확정 시 해당 안건의 출석 및 직접 참석을 다시 확인합니다.</p>
        </div>
        {!!review.length && <p className="break-keep rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
            선거 유형 확인 필요 · {review.map(a=>a.title).join(', ')}<br/>
            현재 일반 또는 특별결의로 집계됩니다. 선거로 진행할 경우 접수 전에 안건 유형과 우편투표 명단을 확인하세요.
        </p>}
        {'secret_ballot' in meeting && <details className="rounded-xl border border-slate-200 p-3">
            <summary className="cursor-pointer font-bold">비밀투표 안건 설정 · {meeting.items.filter(a=>a.secret_ballot).length}건</summary>
            <p className="my-2 text-xs leading-5">접수 전에 설정하세요. 변경 즉시 저장됩니다. 비밀 안건은 서면·우편과 현장 투표지를 신원과 분리해 함께 개표합니다. 같은 경선의 모든 후보에 동일하게 적용하세요.</p>
            {meeting.items.map(a=><label key={a.id} className="flex items-center gap-3 border-t border-slate-100 py-2">
                <input type="checkbox" checked={a.secret_ballot} disabled={saving || hasAttendance || !!a.vote_snapshot || !!a.decision_number}
                    onChange={()=>changeSecret(a)}/>{a.title}</label>)}
        </details>}
        <label className="block font-semibold">적용 기준
            <select className={input} value={rules.bylaws?'standard':'custom'} onChange={e=>{
                setRules(e.target.value==='standard'?initialRules():{...rules,bylaws:false});
                setKey('opening'); setError('');
            }}>
                <option value="standard">{officerRates?'기본 출석 기준 · 안건별 직접 참석':'조합규약 적용 · 중요 안건 포함 총회'}</option>
                <option value="custom">별도 기준 직접 설정</option>
            </select>
        </label>
        {officerRates ? <div className="space-y-1 rounded-xl border border-slate-200 p-3">
            <b>의결 시 직접 참석 · 재적 기준</b>
            <p>제6호 대의원·감사 선출　20% · {quorumTarget(20,size)}명 이상</p>
            <p>그 외 안건(규약 변경 포함)　10% · {quorumTarget(10,size)}명 이상</p>
            <p className="text-xs leading-5 text-amber-900">이번 총회에 지정한 기준입니다. 중요사항을 의결하는 총회 전체에 20% 요건이 적용될 수 있으므로 실제 의결 전에 적용 기준을 확인하세요.</p>
        </div> : <>
        <label className="block">의결 시 직접 참석 비율 (%) · 재적 기준
            <input type="number" required min={reserved?20:10} max={100} value={direct || ''} disabled={rules.bylaws}
                className={input} onChange={e=>updateDirect(Number(e.target.value))}/>
        </label>
        <p className="text-xs leading-5 text-slate-600">자금 차입·임원 선임 등 중요사항을 의결하면 20% 이상으로 설정하세요. 안건명으로 법적 요건을 자동 판정하지 않습니다.</p>
        </>}
        <label className="block font-semibold">출석 기준 구분
            <select className={input} value={key} onChange={e=>setKey(e.target.value)}>
                {Object.entries(quorumScopes).map(([k,name])=><option key={k} value={k}>{name}</option>)}
                {elections.map(a=><option key={a.id} value={'election_'+a.id}>선거 · {a.title}</option>)}
            </select>
        </label>
        {individual && <label className="flex gap-2"><input type="checkbox" disabled={rules.bylaws}
            checked={!!rules[key]} onChange={e=>{
                const next={...rules};
                if(e.target.checked) next[key]={...rules.election}; else delete next[key];
                setRules(next);
            }}/>이 선거만 별도 설정</label>}
        <fieldset className="space-y-3" disabled={rules.bylaws || (individual && !rules[key])}>
            <label className="block">전체 출석 · 현재 기준 {quorumTarget(rule.target,size)}명
                <select className={input} disabled={key==='twoThirds'} value={custom?'custom':rule.target}
                    onChange={e=>change({target:e.target.value==='custom'?'60':e.target.value})}>
                    <option value="majority">재적 과반수</option><option value="twoThirds">재적 2/3 이상</option>
                    <option value="custom">비율 직접 입력 (51~100%)</option>
                </select>
            </label>
            {custom && <input aria-label="재적 대비 출석 비율" className={input} required type="number" min="51" max="100"
                value={rule.target} onChange={e=>change({target:e.target.value})}/>}
            {election && !officerRates && <label className="block">선거 직접 참석 비율 (%)
                <input className={input} required type="number" min={Math.max(20,direct)} max="100" value={rule.direct || ''}
                    onChange={e=>change({direct:Number(e.target.value)})}/></label>}
            <div className="flex flex-wrap gap-4">
                {!election && <label><input type="checkbox" checked={rule.proxy} onChange={e=>change({proxy:e.target.checked})}/> 대리 포함</label>}
                <label><input type="checkbox" checked={rule.written} onChange={e=>change({written:e.target.checked})}/> {election?'우편투표':'서면결의서'} 포함</label>
            </div>
        </fieldset>
        <p className="text-xs leading-5 text-slate-600">포함 여부는 성원 집계에만 적용됩니다. 접수 기록과 표수는 유지됩니다. 특별결의는 재적 2/3 출석과 출석 2/3 찬성을 확인합니다.</p>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <button disabled={saving} className="w-full rounded-lg bg-blue-700 py-3 font-bold text-white">성원 기준 저장</button>
    </form>;
}
