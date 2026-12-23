'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DatabaseBackup, FlaskConical, X } from 'lucide-react';
import { maintainMeeting, requestAgendaDeletion } from '@/lib/votecastRepository';
import { PinInput } from './AgendaDeleteDialog';

const scopes = {
    tally_all: '정족수 집계와 찬반투표 결과만',
    tally_onsite: '현장 표수와 의결 확정만',
    tally_decisions: '의결 확정만',
    reset: '전체 운영 기록',
    reset_votes: '개표 전체 · 의결 결과',
    reset_paper: '서면·우편 응답 · 의결 결과',
    reset_onsite: '현장 집계 · 의결 결과',
    reset_results: '의결 결과 · 확인서',
    reset_progress: '진행 상태만',
};

function TallyScope({ preview, value, change, disabled }) {
    const { attendance, written, mail, onsite, confirmed } = preview.summary;
    return <fieldset disabled={disabled} className="space-y-2">
        <legend className="font-bold">집계 원본 처리 방식</legend>
        {[
            ['tally_all', '출석 '+attendance+'건, 서면 '+written+'건, 우편 '+mail+'건을 백업으로 옮기고 현장 '+onsite+'표와 의결 확정을 지웁니다. 현재 정족수와 투표 합계가 0이 됩니다.'],
            ['tally_onsite', '현장 '+onsite+'표와 의결 확정을 지웁니다. 출석과 서면·우편 응답은 계속 합계에 반영됩니다.'],
            ['tally_decisions', '의결 확정 '+confirmed+'건을 해제합니다. 출석과 모든 표수는 유지합니다.'],
        ].map(([key,detail])=><label key={key} className={'flex gap-3 rounded-xl border p-3 '+(value===key?'border-blue-600 bg-blue-50':'border-slate-200')}>
            <input type="radio" name="tallyScope" value={key} checked={key===value} onChange={()=>change(key)}/>
            <span><strong>{scopes[key]}</strong><span className="mt-1 block text-xs leading-5 text-slate-600">{detail}</span></span>
        </label>)}
        {preview.tallyBlock && <p role="alert" className="font-semibold text-red-700">{preview.tallyBlock}</p>}
    </fieldset>;
}

function ResetScope({ value, change, disabled }) {
    const all = value === 'reset';
    const paper = all || value === 'reset_votes' || value === 'reset_paper';
    const onsite = all || value === 'reset_votes' || value === 'reset_onsite';
    const results = value !== 'reset_progress';
    const boxes = [
        ['출석 및 입장 기록', all, false, all ? 'reset_votes' : 'reset'],
        ['서면결의 및 우편투표 응답', paper, all, paper
            ? (onsite ? 'reset_onsite' : 'reset_results') : (onsite ? 'reset_votes' : 'reset_paper')],
        ['현장 투표 집계', onsite, all, onsite
            ? (paper ? 'reset_paper' : 'reset_results') : (paper ? 'reset_votes' : 'reset_onsite')],
        ['성원 보고 · 의결 확정 · 선포문 · 검산 · 확인서', results, paper || onsite,
            results ? 'reset_progress' : 'reset_results'],
        ['송출 및 진행 상태 · 미승인 QR과 요청 종료', true, true, null],
    ];
    return <fieldset disabled={disabled} className="space-y-2">
        <legend className="mb-1 font-bold">초기화 범위</legend>
        <div className="flex flex-wrap gap-2">
            {['reset','reset_onsite','reset_progress'].map(key =>
                <button key={key} type="button" onClick={()=>change(key)} aria-pressed={value===key}
                    className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-semibold aria-pressed:border-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-800">
                    {key==='reset_onsite'?'출석·서면·우편 보존':scopes[key]}
                </button>)}
        </div>
        {boxes.map(([name,checked,locked,next])=><label key={name} className="flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-blue-700" disabled={locked} checked={checked}
                onChange={()=>change(next)}/>{name}
        </label>)}
        <p className="text-xs leading-5 text-slate-600">출석을 지우면 모든 표가 함께 삭제됩니다. 표를 지우면 의결 결과와 확인서도 초기화됩니다. 진행 상태는 항상 대기로 돌아갑니다.</p>
        {paper && <p className="font-semibold text-red-700" role="alert">실제로 접수한 서면·우편 응답도 삭제됩니다.{!all && ' 출석은 유지되므로 개표 전에 누락된 응답을 다시 입력하세요.'}</p>}
    </fieldset>;
}

const messages = {
    incorrect: 'PIN이 맞지 않습니다. 5회 연속 오류 시 5분간 잠깁니다.',
    invalid: '숫자 4자리를 입력해 주세요.',
    locked: 'PIN이 잠겼습니다. 5분 뒤 다시 열어 주세요.',
    unset: 'PIN 설정이 필요합니다. 창을 다시 열어 주세요.',
    stale: '미리보기 이후 기록이 변경되었습니다. 이 창을 닫고 다시 열어 확인해 주세요.',
};

function Summary({ data }) {
    return (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-3">
            {[
                ['접수 기록', data.attendance + '건'], ['의결 안건', data.agendas + '개'],
                ['확정 안건', data.confirmed + '개'], ['서면 응답', data.written + '건'],
                ['우편 응답', data.mail + '건'], ['현장 집계', data.onsite + '표'],
                ['확인서', data.certificate ? '저장됨' : '없음'],
            ].map(([label, value]) => (
                <div key={label} className="flex flex-wrap justify-between gap-1">
                    <dt className="text-slate-600">{label}</dt>
                    <dd className="font-bold tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

function MaintenanceDialog({ meeting, close }) {
    const dialog = useRef(null);
    const [preview, setPreview] = useState(null);
    const [operation, setOperation] = useState('tally');
    const [tallyScope, setTallyScope] = useState('');
    const [scope, setScope] = useState('reset_progress');
    const [pin, setPin] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [busy, setBusy] = useState(false);
    const [blocked, setBlocked] = useState('');
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);
    const setup = preview?.pin === 'unset';
    const backup = preview?.backups.find(item => item.id === operation);
    const tally = operation === 'tally';
    const action = tally ? tallyScope : backup ? 'restore' : scope;
    const label = backup ? '복원' : '초기화';
    const phrase = (tally ? '집계' : label) + ' ' + meeting.id;
    const valid = tally ? preview?.tallyOnly && !preview.tallyBlock && tallyScope
        : operation === 'maintenance' ? preview?.scoped : backup?.compatible;
    const ready = !busy && !blocked && preview && (setup || valid) && pin.length === 4 && confirmation === (setup ? pin : phrase);
    function clearInputs() {
        setPin(''); setConfirmation(''); setError('');
    }

    useEffect(() => {
        const element = dialog.current;
        element.showModal();
        let cancelled = false;
        maintainMeeting(meeting.id, 'preview').then(result => {
            if (cancelled) return;
            if (result.title !== meeting.title) {
                setBlocked('총회명이 변경되었습니다. 목록을 새로고침해 주세요.');
                return;
            }
            setPreview(result);
            if (!['ready','unset'].includes(result.pin)) setBlocked(messages[result.pin] || 'PIN 설정을 확인해 주세요.');
        }).catch(err => { if (!cancelled) setBlocked(err.message); });
        return () => { cancelled = true; element.close(); };
    }, [meeting.id, meeting.title]);

    async function submit(event) {
        event.preventDefault();
        if (!ready) return;
        setBusy(true);
        setError('');
        setPin('');
        try {
            if (setup) {
                const status = await requestAgendaDeletion('setup', { newPin: pin });
                setConfirmation('');
                if (status === 'saved') setPreview({ ...preview, pin: 'ready' });
                else setBlocked(messages[status] || 'PIN 설정 상태를 다시 확인하려면 창을 닫고 다시 열어 주세요.');
                return;
            }
            const result = await maintainMeeting(meeting.id, action, {
                token: preview.token, pin, confirmation, backup: backup?.id,
            });
            if (result.status === 'saved') setSaved(true);
            else if (result.status === 'incorrect') setError(messages.incorrect);
            else setBlocked(messages[result.status] || '작업을 완료하지 못했습니다. 다시 열어 확인해 주세요.');
        } catch (err) {
            setBlocked(err.message);
        } finally {
            setBusy(false);
        }
    }

    function dismiss() {
        if (busy) return;
        if (saved) window.location.reload();
        else close();
    }

    return (
        <dialog ref={dialog} aria-labelledby="maintenance-title"
            onCancel={event => { event.preventDefault(); dismiss(); }}
            className="m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-auto rounded-2xl bg-white text-slate-900 shadow-2xl backdrop:bg-slate-950/50">
            <form className="space-y-4 p-5 text-sm break-keep" onSubmit={submit}>
                <div className="flex items-center justify-between gap-2">
                    <h2 id="maintenance-title" className="text-lg font-bold">총회 운영 데이터 초기화 · 복원</h2>
                    <button type="button" disabled={busy} onClick={dismiss} className="rounded-lg p-2 hover:bg-slate-100" aria-label="닫기"><X size={18}/></button>
                </div>
                <p className="break-words font-bold text-blue-800"><span className="mr-2 rounded bg-rose-100 px-2 py-1 text-xs text-rose-800">실전 기록</span>{meeting.title} <span className="text-slate-500">#{meeting.id}</span></p>
                {!preview && !blocked && <p role="status">저장된 기록을 확인하고 있습니다…</p>}
                {saved ? <>
                    <p role="status">작업 직전 기록을 백업하고 {backup ? '복원' : scopes[action]+' 초기화'}했습니다. {tally ? '접수·개표·송출 상태는 유지했습니다.' : backup ? '접수와 서면 개표는 마감 상태입니다.' : '접수는 대기 상태입니다.'} 다른 기기에서도 새로고침해 주세요.</p>
                    <button type="button" onClick={dismiss} className="w-full rounded-lg bg-blue-700 p-3 font-bold text-white">최신 화면 불러오기</button>
                </> : setup && !blocked ? <>
                    <p>초기화·복원과 총회·안건 삭제에 사용할 관리자 공용 PIN을 설정하세요. PIN을 저장해도 총회 기록은 바뀌지 않습니다.</p>
                    <PinInput label="새 PIN 4자리" value={pin} onChange={setPin} disabled={busy}/>
                    <PinInput label="새 PIN 확인" value={confirmation} onChange={setConfirmation} disabled={busy}/>
                    {confirmation.length === 4 && confirmation !== pin && <p role="alert" className="text-red-700">PIN이 일치하지 않습니다.</p>}
                    <button disabled={!ready} type="submit" className="w-full rounded-lg bg-blue-700 p-3 font-bold text-white disabled:bg-slate-300">PIN 저장</button>
                </> : preview && <>
                    <section className="space-y-2">
                        <h3 className="font-semibold">현재 기록</h3>
                        <Summary data={preview.summary}/>
                    </section>
                    <label className="block font-semibold">
                        작업 선택
                        <select className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2" value={operation}
                            disabled={busy || !!blocked} onChange={event => {
                                setOperation(event.target.value);
                                setTallyScope(''); setScope('reset_progress'); clearInputs();
                            }}>
                            <option value="tally">집계·찬반 결과만 초기화 (진행 상태 유지)</option>
                            <option value="maintenance">운영 기록 초기화 (진행 상태 포함)</option>
                            {preview.backups.map(item => <option key={item.id} value={item.id} disabled={!item.compatible}>
                                {item.compatible ? '복원' : '구성 변경으로 복원 불가'} · {new Date(item.date).toLocaleString('ko-KR')} ({item.action === 'reset' ? (scopes[item.scope] || '전체')+' 초기화' : '복원'} 전)
                            </option>)}
                        </select>
                    </label>
                    {tally && (preview.tallyOnly ? <TallyScope preview={preview} value={tallyScope}
                        disabled={busy || !!blocked} change={next=>{setTallyScope(next); clearInputs();}}/>
                        : <p role="alert" className="text-red-700">집계 전용 초기화 SQL(tally_only_reset)을 먼저 적용하세요.</p>)}
                    {operation==='maintenance' && (preview.scoped ? <ResetScope value={scope} disabled={busy || !!blocked} change={next=>{
                        setScope(next); clearInputs();
                    }}/> : <p role="alert" className="text-red-700">선택 초기화 SQL(meeting_reset_scopes)을 먼저 적용하세요.</p>)}
                    {backup && <section className="space-y-2">
                        <h3 className="font-semibold">복원할 백업</h3>
                        <Summary data={backup.summary}/>
                    </section>}
                    <div className="space-y-1 rounded-xl bg-amber-50 p-3 leading-6 text-amber-950">
                        <p className="font-bold">실행 직전 기록을 서버에 자동 백업합니다.</p>
                        <p>{backup ? '현재 기록을 선택한 백업으로 교체하고 접수와 개표를 마감합니다.' :
                            action ? '초기화 대상 · '+scopes[action] : '집계 원본 처리 방식을 선택하세요.'}</p>
                        <p>{tally ? '접수·개표 상태, 진행 시간, 송출 및 임시 접속을 유지합니다.' : '송출과 미승인 QR·요청은 종료하고 승인된 안내데스크는 접수 대기로 전환합니다.'} 명부, 안건, 후보자, 자료와 설정은 유지합니다. 구성이 변경되면 이전 백업은 복원할 수 없습니다.</p>
                    </div>
                    {!blocked && !!valid && <>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <PinInput label="관리자 PIN" value={pin} onChange={setPin} disabled={busy}/>
                            <label className="font-semibold">‘{phrase}’ 입력
                                <input autoComplete="off" disabled={busy} value={confirmation} onChange={e => setConfirmation(e.target.value)}
                                    className="mt-1.5 block h-[46px] w-full rounded-lg border border-slate-300 p-2"/>
                            </label>
                        </div>
                        {error && <p role="alert" className="text-red-700">{error}</p>}
                        <div className="flex justify-end gap-2">
                            <button type="button" disabled={busy} onClick={dismiss} className="rounded-lg border border-slate-300 px-4 py-3">취소</button>
                            <button disabled={!ready} type="submit" className="rounded-lg bg-red-700 px-4 py-3 font-bold text-white disabled:bg-slate-200 disabled:text-slate-500">
                                {busy ? '처리 중…' : '백업 후 ' + label}
                            </button>
                        </div>
                    </>}
                </>}
                {blocked && <p role="alert" className="text-red-700">{blocked}</p>}
            </form>
        </dialog>
    );
}

export default function MeetingMaintenance({ meeting }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="flex flex-wrap gap-1" onClick={event => event.stopPropagation()}>
            <a href={'/admin/rehearsal?meeting='+meeting.id} target="_blank" rel="noopener noreferrer"
                aria-label={meeting.title+' 리허설 열기 (새 탭)'}
                className="flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100">
                <FlaskConical size={14} aria-hidden="true"/>리허설
            </a>
            <button type="button" className="flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                aria-label={meeting.title + ' 운영 데이터 초기화 · 복원'} onClick={() => setOpen(true)}>
                <DatabaseBackup size={14} aria-hidden="true"/>초기화 · 복원
            </button>
            {open && createPortal(<MaintenanceDialog meeting={meeting} close={() => setOpen(false)}/>, document.body)}
        </div>
    );
}
