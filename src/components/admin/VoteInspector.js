'use client';

import { Check, CircleCheck, Lock, LockOpen, PencilLine, RotateCcw, TriangleAlert } from 'lucide-react';
import VoteNumericInput from './VoteNumericInput';
import { ApprovalTable } from './ApprovalPanel';
import VoteValidationAlert from './VoteValidationAlert';
import { getElectionQuorumConditionLabel, getElectionResultLabel } from '@/lib/electionRules';

const voteTypes = { majority: '일반결의', twoThirds: '해산 / 규약', election: '선거' };

function CommitteePreview({preview}) {
    const {status,hint,lines,sheet,submittedAt,result,contest}=preview;
    return <section className="cm-sheet space-y-3" aria-label="선관위 집계 미리보기">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">선관위 개표 집계</h3>
            <span className="flex items-center gap-1 text-slate-600"><Lock size={14}/>읽기 전용</span>
        </div>
        <div role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
            <strong className="text-sm">{status}</strong>
            {submittedAt && <time className="ml-2" dateTime={submittedAt}>
                {new Date(submittedAt).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour12:false})} 제출
            </time>}
            {hint && <p className="mt-1">{hint}</p>}
        </div>
        {preview.approvalCounts && <>
            <p>서면·현장 순서　찬성 / 반대 / 기권·무효</p>
            <ApprovalTable votes={preview.votes} counts={preview.approvalCounts}/>
            <strong>예상 결과　{result}</strong>
        </>}
        {lines && <>
            <p>교부 <b>{sheet.issued}표</b> · 회수 <b>{sheet.returned}표</b></p>
            <div className="overflow-x-auto">
                <table className="w-full text-center tabular-nums" aria-label="미확정 제출 표수">
                    <thead><tr>{['구분',contest?'득표':'찬성',contest?'미선택':'반대','기권','무효','합계','기준','차이'].map(h=><th key={h}>{h}</th>)}</tr></thead>
                    <tbody>{lines.map(line=><tr key={line.label}>
                        <th scope="row">{line.label}</th><td>{line.yes}</td><td>{line.no}</td>
                        <td>{line.abstain}</td><td>{line.invalid}</td><td>{line.total}</td>
                        <td>{line.target}</td><td>{line.difference}</td>
                    </tr>)}</tbody>
                </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-emerald-700"><CircleCheck size={15}/>집계 수량 일치</span>
                <span>예상 결과　<strong className="text-base text-blue-800">{result}</strong></span>
            </div>
        </>}
        <p className="flex items-center gap-2 border-t border-slate-200 pt-3 text-slate-600">
            <Lock size={15}/>최종 확정 전에는 결과를 송출할 수 없습니다.
        </p>
    </section>;
}

export default function VoteInspector({
    countPreview,
    sheet, sheetError, changeSheet, discard, commission, quorumLocked, onPrepareResult, agenda, confirmed, correcting, error, attendance, totalMembers, quorumCount, quorumTarget, directTarget, quorum, stats,
    type, locked, onLock, onType, election, electionAgendas, validation, members,
    fixed, split, localVotes, summary, eligible, dirty, auto, onAuto, onChange, onApply, onReset, onSum,
    editing, declaration, automaticDeclaration, onEdit, onDraft, onFinish, status, reason, reasonError, onReason, onStatus,
    ready, setReady, canConfirm, onConfirm, onUndo, passed, votesYes
}) {
    const valid = !summary.isApplyDisabled && !error && !sheetError;
    const secret = agenda.secret_ballot;
    const exempt = ['withdrawn','adjourned'].includes(status);
    const invalid = Number(sheet?.invalid || 0);
    const writtenInvalid = agenda.vote_snapshot?.writtenInvalid ?? agenda.written_invalid ?? 0;
    const canSetResultStatus = !confirmed && (!commission || !election);
    const rows = [['yes','찬성','text-emerald-700'],['no','반대','text-rose-700'],['abstain','기권','text-slate-700']];
    const fixedCount = split ? fixed.yes + fixed.no + fixed.abstain : 0;
    const expected = status === 'withdrawn' ? '상정 철회' : status === 'adjourned' || !quorum ? '유회'
        : status === 'conditional_approved' ? '조건부 가결' : election
            ? getElectionResultLabel(agenda, votesYes, attendance, electionAgendas) : passed ? '가결' : '부결';
    const result = confirmed ? agenda.vote_snapshot.resultLabel || '확정'
        : dirty || editing ? '입력 중' : !exempt && !quorum ? '성원 미달' : !exempt && !summary.displayTotalVotesCast ? '대기' : !valid && !['withdrawn','adjourned'].includes(status) ? '확인 필요' : expected;
    const header=<>
        <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{secret?'비밀투표 · 익명 합산':'안건 관리'}</h2>
            {onType ? <div className="flex items-center gap-1 text-xs font-medium">
                <button title={locked ? '투표 유형 잠금 해제' : '투표 유형 잠금'} onClick={onLock} disabled={confirmed}>
                    {locked || confirmed ? <Lock size={14}/> : <LockOpen size={14}/>}
                </button>
                <select aria-label="의결 유형" className="rounded-md bg-slate-100 p-1.5" disabled={locked || confirmed || editing}
                    value={type} onChange={e => onType(e.target.value)}>
                    {Object.entries(voteTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
            </div> : <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium">{voteTypes[type]}</span>}
        </div>
        <h1 className="text-[clamp(16px,1.28vw,23px)] leading-snug font-semibold text-slate-800 break-keep">{agenda.title}</h1>
        {error && <div className="rounded-lg bg-red-50 p-2 text-xs font-bold text-red-800" role="alert">{error} {!countPreview && '입력 적용과 확정을 중지했습니다.'}</div>}
        <section className="rounded-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between text-sm font-medium">
                <span>{confirmed ? '확정 시 ' : ''}성원 <b className="text-xl font-semibold tabular-nums">{quorumCount}명</b> / {totalMembers}명</span>
                <span className={quorum?'text-emerald-700':'text-amber-700'}>{quorum?'성원 충족':'성원 미달'}</span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-200"><div className="h-full rounded-full bg-blue-600" style={{width:Math.min(100,100*quorumCount/(totalMembers||1))+'%'}}/></div>
            <div className="mt-2 flex flex-wrap justify-between gap-1 text-xs text-slate-600">
                <span>본인 {stats.direct}{directTarget > 0 ? ' / 필요 '+directTarget : ''}{election ? '' : ' · 대리 '+stats.proxy} · {election?'우편':'서면'} {stats.fixedAttendanceCount}</span>
                <span>기준 {quorumTarget}명</span>
                {attendance !== quorumCount && <span className="w-full">투표 집계 대상 {attendance}명 · 성원 인정 {quorumCount}명</span>}
                {commission && <span className="w-full">{election
                    ? getElectionQuorumConditionLabel(agenda, electionAgendas, quorumTarget, directTarget)
                    : type === 'twoThirds' ? '찬성 출석 2/3' : '찬성 출석 과반'}</span>}
            </div>
        </section>
    </>;
    if (confirmed && agenda.vote_snapshot.result==='JOINT_APPROVAL') return <div className="vc-inspector">
        {header}
        <h3 className="font-semibold">확정 결과 · {result}</h3>
        <p className="text-sm">서면·현장 순서　찬성 / 반대 / 기권·무효</p>
        <ApprovalTable votes={agenda.vote_snapshot.votes} counts={agenda.vote_snapshot.approvalCounts}/>
        <p className="whitespace-pre-line break-keep leading-relaxed">{agenda.vote_snapshot.declaration}</p>
        {onPrepareResult && <button className="w-full rounded-lg bg-blue-600 p-3 font-semibold text-white" onClick={onPrepareResult}>확정 결과 송출 준비</button>}
        <p className="text-center text-xs text-slate-500">확정 취소와 수정은 선관위 개표 집계 입력에서 진행하세요.</p>
    </div>;
    if (countPreview && !confirmed) return <div className="vc-inspector">
        {header}
        <CommitteePreview preview={countPreview}/>
    </div>;
    return <div className="vc-inspector">
        {header}
        <section>
            <div className="mb-2 flex items-center justify-between">
                <h3 className="font-semibold">투표 결과 {confirmed ? '확정' : '입력'}</h3>
                {!sheet && !confirmed && !quorumLocked && <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={auto} onChange={()=>onAuto(!auto)}/>자동 계산</label>}
                {quorumLocked && <span className="text-xs font-medium text-amber-800">성원 미달 · 입력 잠금</span>}
            </div>
            {sheet ? <div className="cm-sheet">
                {secret && <p className="cm-help">신원과 분리해 섞은 {election?'우편':'서면'}·현장 투표지 전체를 한 번에 입력하세요.</p>}
                {confirmed && agenda.vote_snapshot.sheet && <p>교부 {sheet.issued}표 · 회수 {sheet.returned}표</p>}
                {!confirmed && <div className="cm-quantities">
                    <b>{secret?'전체':'현장'} 대상 {eligible}명</b>
                    {['issued','returned'].map((key,i)=><label key={key}>{i?'회수':'교부'}
                        <input type="number" min="0" disabled={quorumLocked} value={sheet[key]}
                            onChange={e=>changeSheet(key,e.target.value)}/></label>)}
                </div>}
                <div className="overflow-x-auto">
                <table className="w-full text-center tabular-nums" data-vote-input-scope="">
                    <thead><tr>{['구분','찬성','반대','기권','무효','합계','기준','차이'].map(h=><th key={h}>{h}</th>)}</tr></thead>
                    <tbody>
                        {!secret && <tr><th>{election?'우편':'서면'}</th><td>{fixed.yes}</td><td>{fixed.no}</td>
                            <td>{fixed.abstain-writtenInvalid}</td><td>{writtenInvalid}</td><td>{fixedCount}</td>
                            <td>{stats.fixedAttendanceCount}</td><td>{fixedCount-stats.fixedAttendanceCount}</td></tr>}
                        <tr><th>{secret?'전체':'현장'}</th>
                            {['yes','no','abstain','invalid'].map((key,i)=>{
                                const n=key==='invalid'?sheet.invalid:key==='abstain'?localVotes.abstain-invalid:localVotes[key];
                                return <td key={key}>{confirmed ? n : <label><span className="sr-only">{['찬성','반대','기권','무효'][i]}</span>
                                    <VoteNumericInput value={n} disabled={quorumLocked} onChange={v=>key==='invalid'?changeSheet(key,Number(v)):onChange(key,Number(v)+(key==='abstain'?invalid:0))} className="w-full"/></label>}</td>;
                            })}
                            <td>{summary.onsiteVotesCast}</td><td>{eligible}</td><td className={summary.onsiteVotesCast===eligible?'cm-good':'cm-warn'}>{summary.onsiteVotesCast-eligible || 0}</td></tr>
                        {!secret && <tr><th>합계</th><td>{fixed.yes+localVotes.yes}</td><td>{fixed.no+localVotes.no}</td>
                            <td>{fixed.abstain+localVotes.abstain-invalid-writtenInvalid}</td><td>{invalid+writtenInvalid}</td>
                            <td>{summary.displayTotalVotesCast}</td><td>{attendance}</td><td>{summary.displayTotalVotesCast-attendance}</td></tr>}
                    </tbody>
                </table></div>
                {sheetError && !exempt && <p className="cm-warn mt-2" role="status">{sheetError}</p>}
                {!election && attendance>0 && <p className="mt-2">가결에 필요한 찬성 <b>{type==='twoThirds'?Math.ceil(attendance*2/3):Math.floor(attendance/2)+1}표</b></p>}
            </div> : <div className="overflow-hidden rounded-lg border border-slate-200">
                <table className="w-full table-fixed text-center text-sm tabular-nums" data-vote-input-scope="">
                    <thead className="bg-slate-50 text-xs text-slate-600"><tr><th>구분</th>{split && <th>{election?'우편':'서면'}</th>}<th>{split?'현장':'입력'}</th><th>합계</th></tr></thead>
                    <tbody>
                        {rows.map(([key,name,tone])=><tr key={key}>
                            <th className={tone}>{name}</th>
                            {split && <td>{fixed[key]}</td>}
                            <td><label><span className="sr-only">현장 {name}</span><VoteNumericInput value={localVotes[key]} onChange={value=>onChange(key,value)} disabled={confirmed || quorumLocked} placeholder="0"
                                className="w-full rounded-md border border-slate-300 bg-white py-1 text-center font-semibold text-slate-700 outline-blue-500 disabled:bg-slate-50" /></label></td>
                            <td className={tone+' font-semibold'}>{(split ? fixed[key] : 0) + Number(localVotes[key])}</td>
                        </tr>)}
                        <tr className="bg-slate-50 font-semibold"><th>합계</th>{split && <td>{fixedCount}</td>}<td>{summary.onsiteVotesCast}</td><td>{summary.displayTotalVotesCast}</td></tr>
                    </tbody>
                </table>
            </div>}
            {quorumLocked && discard && <button onClick={discard}>미저장 입력 버리기</button>}
            {!confirmed && !quorumLocked && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium">
                <span className={'mr-auto flex items-center gap-1 '+(valid?'text-emerald-700':'text-amber-700')}>
                    {valid ? <CircleCheck size={14}/> : <TriangleAlert size={14}/>}
                    {valid ? '출석 인원과 일치' : sheetError ? '수량 확인 필요' : summary.isOnsiteOverflow ? `현장 ${summary.onsiteVotesCast - eligible}표 초과`
                        : summary.isVoteCountValid ? '집계 확인' : summary.voteCountStatusText}
                </span>
                <button disabled={!!error} title="현장 입력 초기화" aria-label="현장 입력 초기화" onClick={()=>{if(window.confirm('저장된 현장 표수를 초기화할까요?')) onReset();}}><RotateCcw size={14}/></button>
                {!sheet && <button onClick={onSum}>잔여 찬성</button>}
                {discard && <button onClick={discard}>미저장 입력 버리기</button>}
                <button className="rounded-md bg-blue-50 px-2 py-1.5 text-blue-800" onClick={onApply} disabled={!valid || (!!sheet && !dirty)}>입력 적용</button>
            </div>}
            {!sheet && !secret && !confirmed && !election && summary.isOnsiteOverflow && <p role="alert" className="mt-2 rounded-lg bg-amber-50 p-2 text-xs font-medium text-amber-900">
                현장 {summary.onsiteVotesCast}표를 입력했습니다. 본인·대리 참석은 {eligible}명입니다.
                {stats.fixedAttendanceCount > fixedCount && ' 서면결의서는 서면 개표에서 별도로 입력하세요.'}
            </p>}
            {!confirmed && summary.hasElectionValidationIssue && <div className="mt-2 rounded-xl bg-slate-900">
                <VoteValidationAlert {...summary} isVisible isElection={election} electionValidation={validation} members={members} effectiveOnsiteEligibleCount={eligible}/>
            </div>}
        </section>
        <section className="cm-speech">
            <div className="mb-2 flex justify-between font-semibold">선포 문구 확인
                {!confirmed && !editing && dirty && <span className="text-xs text-amber-700">
                    {automaticDeclaration ? '미리보기 · 미저장' : '수동 문구 · 표수 확인 필요'}
                </span>}
                {!confirmed && election && !editing && !dirty && <span className="text-xs text-slate-500">선거 기준 자동 생성</span>}
                {!sheet && !confirmed && (commission || !election || editing) && <button className="flex items-center gap-1 text-xs font-medium text-blue-800" onClick={editing?onFinish:onEdit}>
                    <PencilLine size={14}/>{editing?'저장':'편집'}
                </button>}
            </div>
            {editing && !confirmed
                ? <textarea aria-label="선포 문구" className="block w-full rounded-lg border border-slate-200 p-2.5 text-sm leading-relaxed focus:outline-blue-500"
                    rows={5} value={declaration} onChange={e=>onDraft(e.target.value)}/>
                : !confirmed && !exempt && (!quorum || !valid) ? <p className="cm-help">검산을 마치면 선포문을 표시합니다.</p> : <p className="vc-declaration text-slate-600 rounded-lg border border-slate-200 bg-slate-50 p-2 text-sm leading-relaxed whitespace-pre-line break-words">{declaration}</p>}
        </section>
        <section className="space-y-2.5 border-t border-slate-200 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                <span>{confirmed ? '확정 결과' : '예상 결과'}</span><strong className="text-base font-semibold text-blue-800">{result}</strong>
                {canSetResultStatus && <select aria-label="결과 처리 방식" value={status} onChange={e=>onStatus(e.target.value)} className="rounded-md border border-slate-200 p-1.5 text-xs font-medium">
                    <option value="normal">일반 확정</option>{!election && <option value="conditional_approved">조건부 가결</option>}<option value="withdrawn">상정 철회</option><option disabled={quorum} value="adjourned">유회 처리</option>
                </select>}
            </div>
            {!confirmed && !quorum && <p className="text-xs font-medium text-amber-800">{canSetResultStatus
                ? '출석 기준 미달 · 투표 결과 확정은 불가하며 유회 또는 철회만 가능합니다.' : '출석 기준을 충족해야 선거 결과를 확정할 수 있습니다.'}</p>}
            {!confirmed && status==='conditional_approved' && !passed && <p className="text-xs text-amber-800">조건부 가결에도 찬성 기준 충족이 필요합니다.</p>}
            {!confirmed && status !== 'normal' && <><textarea className="w-full rounded-lg border border-slate-200 p-2 text-sm" placeholder="조건 또는 사유" value={reason} onChange={e=>onReason(e.target.value)}/>
                {reasonError && <p className="text-xs text-red-700">{reasonError}</p>}</>}
            {confirmed ? <>
                {onPrepareResult && <button className="w-full rounded-lg bg-blue-600 p-3 font-semibold text-white" onClick={onPrepareResult}>확정 결과 송출 준비</button>}
                {!countPreview && <button className="w-full rounded-lg border border-slate-200 p-2 font-medium" onClick={onUndo}>확정 취소 및 수정</button>}
            </> : <>
                <label className="flex items-center gap-2 text-xs font-medium"><input type="checkbox" checked={ready} disabled={dirty || editing || !!error || (!valid && !exempt)} onChange={e=>setReady(e.target.checked)}/>
                    {dirty ? (valid ? '먼저 입력 적용을 눌러 주세요' : '집계를 확인한 후 입력을 적용해 주세요') : '출석 인원과 집계 결과, 선포문을 원본과 대조했습니다'}</label>
                <button className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 py-3 font-semibold text-white disabled:bg-slate-300" disabled={!canConfirm} onClick={onConfirm}><Check size={17}/>{correcting ? '정정 결과 확정 및 송출' : '투표 결과 확정'}</button>
            </>}
            {countPreview ? <p className="text-center text-xs text-slate-500">확정 취소와 수정은 선관위 개표 집계 입력에서 진행하세요.</p>
                : commission ? confirmed && <p className="text-center text-xs text-slate-500">확정된 결과는 총회관리자가 송출할 수 있습니다.</p>
                : <p className="text-center text-xs text-slate-500">{correcting
                ? confirmed ? '정정 안내가 계속 보이면 현재 송출 화면 아래의 정정 결과 송출을 누르세요.' : '재확정하면 정정 안내가 끝나고 수정된 결과가 송출됩니다.'
                : confirmed ? '확정을 취소하면 송출 중인 이 안건의 결과가 정정 안내로 바뀝니다.' : '결과를 확정한 뒤 결과 송출을 눌러 공개하세요.'}</p>}
        </section>
    </div>;
}
