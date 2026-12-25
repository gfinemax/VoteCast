'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Pencil, QrCode, RefreshCw, Smartphone, X } from 'lucide-react';
import { useBallotWindow } from '../../checkin/useBallotWindow';
import { usesPaperDesk } from '@/lib/paperIssue';
import { deskAssignment, deskAssignments } from '@/lib/deskAssignments';
import { supabase } from '@/lib/supabase';

const states = { ready: '미발급', issued: '스캔 대기', pending: '승인 요청', online: '접속 중', away: '오프라인', expired: '만료' };
const button = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40 hover:border-blue-400';
const primary = 'rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-40';
const connected = a => ['online','away'].includes(a.status);

function AssignmentSelect({ value, onChange, disabled, label }) {
    return <select aria-label={label} value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-semibold">
        {Object.entries(deskAssignments).map(([key, item])=>
            <option key={key} value={key}>{item.label}</option>)}
    </select>;
}

function EditAccount({ account, busy, save, cancel }) {
    const [original] = useState(account);
    const [name, setName] = useState(account.label);
    const [assignment, setAssignment] = useState(account.assignment ?? 'desk');
    const stale = original.version !== account.version;
    const label = name.trim();
    const disabled = busy || stale || !label || (label === account.label && assignment === account.assignment);
    return <form className="w-full space-y-2 rounded-xl bg-slate-50 p-3" onSubmit={event=>{
        event.preventDefault();
        if (!disabled) save(original, [{ label, assignment }]);
    }}>
        <p className="break-all text-sm font-bold">{original.label} · 이름 및 담당 수정</p>
        <div className="flex flex-col gap-2 sm:flex-row">
            <input aria-label="계정 이름 수정" className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white p-2"
                required maxLength={40} value={name} disabled={busy || stale} onChange={e=>setName(e.target.value)}/>
            <AssignmentSelect label="담당 수정" value={assignment} onChange={setAssignment} disabled={busy || stale}/>
            <div className="flex gap-2">
                <button type="button" className={button} disabled={busy} onClick={cancel}>취소</button>
                <button className={primary} disabled={disabled}>저장</button>
            </div>
        </div>
        {stale ? <p role="alert" className="text-sm text-amber-800">계정이 변경되었습니다. 취소 후 다시 수정하세요.</p> :
            <p className="text-xs text-slate-600">QR과 기존 기기 승인은 유지됩니다. 담당을 바꿔도 접속 권한은 그대로입니다.</p>}
    </form>;
}

export default function DeskAccounts() {
    const [list, setList] = useState(null);
    const [labels, setLabels] = useState('');
    const [assignment, setAssignment] = useState('desk');
    const [editing, setEditing] = useState(null);
    const [issued, setIssued] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [syncError, setSyncError] = useState('');
    const [notice, setNotice] = useState('');
    const request = useRef(0);
    const mid = list?.mid;
    const meeting = list?.meetings.find(item => item.id === mid);
    const accounts = list?.accounts || [];
    const active = accounts.filter(a => connected(a) || ['pending','issued'].includes(a.status));
    const closed = meeting?.status === 'closed';
    const {phase}=useBallotWindow(usesPaperDesk(mid));
    const waiting = !phase?.open && (meeting?.status !== 'open' || (list?.persistentApproval && list.activeMeetingId !== mid));
    const needsUpdate = closed && !list?.canPreissue;
    const invite = issued && accounts.find(a => a.id === issued.id && a.status === 'issued' && a.version === issued.version);
    const load = useCallback(async (action, selected, account, names, silent = false) => {
        const seq = ++request.current;
        const report = silent ? setSyncError : setError;
        if (!silent) {
            setBusy(true);
            setError('');
            setNotice('');
        }
        try {
            const { data, error: problem } = await supabase.rpc('votecast_desks', {
                p_action: action, p_mid: selected, p_id: account?.id, p_version: account?.version, p_labels: names
            });
            if (seq !== request.current) return;
            if (problem || !data) {
                report(problem?.code === 'P0001' ? problem.message : '임시 계정 목록을 불러오지 못했습니다. 관리자 권한과 연결을 확인하세요.');
                return;
            }
            setSyncError('');
            setEditing(id => id && data.accounts.some(a => a.id === id) ? id : null);
            setList({ mid: data.mid, accounts: data.accounts, meetings: data.meetings, canPreissue: data.canPreissue,
                activeMeetingId: data.activeMeetingId, persistentApproval: data.persistentApproval });
            if (action === 'create') {
                setLabels('');
                setNotice(names.length + '개 계정을 만들었습니다.');
            }
            if (action === 'edit') {
                const row = data.accounts.find(a => a.id === account.id);
                setEditing(null);
                setNotice(row.label + ' · ' + deskAssignment(row.assignment).label + ' 변경 완료');
                // A profile edit changes the concurrency version, not the issued QR.
                setIssued(prev => prev?.id === row.id && prev.version === account.version && row.status === 'issued'
                    ? { ...prev, version: row.version } : prev);
            } else if (action === 'issue') {
                const row = data.accounts.find(a => a.id === account.id);
                setIssued({ id: row.id, version: row.version, token: data.token });
            } else {
                setIssued(prev => data.accounts.some(a => a.id === prev?.id && a.version === prev.version && a.status === 'issued') ? prev : null);
            }
            if (action === 'approve') setNotice(account.label + ' 접속을 승인했습니다.');
            if (action === 'revoke' || action === 'revoke_all') setNotice('선택한 접속과 발급된 코드를 종료했습니다.');
        } catch {
            if (seq === request.current) report('요청 결과를 확인할 수 없습니다. 목록을 새로고침하세요.');
        } finally {
            if (seq === request.current) setBusy(false);
        }
    }, []);

    useEffect(() => {
        if (busy) return;
        let timer, stopped = false;
        const refresh = async () => {
            clearTimeout(timer);
            if (document.hidden || stopped) return;
            await load('list', mid, null, null, true);
            if (!stopped) timer = setTimeout(refresh, 5000);
        };
        timer = setTimeout(refresh, list ? (active.length ? 3000 : 20000) : 0);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            stopped = true;
            clearTimeout(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [busy, list, mid, active.length, load]);

    function create(event) {
        event.preventDefault();
        const names = labels.split(/[\n,]/).map(v => v.trim()).filter(Boolean);
        if (!names.length || names.length > 20 || names.some(n => n.length > 40)) {
            setError('각 이름은 40자 이내로, 한 번에 1~20개까지 입력하세요.');
            return;
        }
        load('create', mid, null, names.map(label => ({ label, assignment })));
    }

    function change(action, account) {
        const prompts = {
            issue: '기존 기기 승인이 즉시 해제됩니다. 같은 기기에서 다시 접속하려면 먼저 기존 브라우저에서 /desk를 여세요. 새 QR을 발급할까요?',
            approve: '담당자 기기에도 ' + account.challenge + ' 번호가 표시되나요? 일치하면 확인을 눌러 승인하세요.',
            revoke: '이 계정의 QR과 접속을 종료할까요?',
            delete: '임시 계정을 삭제할까요? 기존 접수 내역은 유지됩니다.'
        };
        if (action === 'issue' && !active.includes(account) || window.confirm(account.label + ' · ' + prompts[action])) {
            load(action, mid, account);
        }
    }

    return <section className="space-y-4 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold"><Smartphone size={20} className="text-blue-700"/>임시 안내데스크 계정</h2>
            <button type="button" className={button} disabled={busy} onClick={() => load('list', mid)}>
                <RefreshCw size={14} className="mr-1 inline"/>새로고침
            </button>
        </div>
        <p className="text-sm leading-6 text-slate-600">개인 이메일 없이 이 총회에서만 사용합니다. 계정당 한 기기를 승인할 수 있습니다.
            {list?.persistentApproval && ' 접수 마감 후에도 승인이 유지됩니다. 업무가 끝나거나 기기를 분실하면 반드시 관리자가 접속을 종료하세요.'}</p>
        {list && !list.persistentApproval && <p role="alert" className="text-sm text-amber-800">기기 승인을 계속 유지하려면 안내데스크 DB 업데이트(20261224074000)가 필요합니다.</p>}
        {(error || syncError) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error || syncError}</p>}
        {list && !meeting && <p>총회 관리에서 총회를 먼저 만들어 주세요.</p>}
        {meeting && <>
            <select aria-label="임시 계정 총회" value={mid} disabled={busy} onChange={e => { setEditing(null); load('list', Number(e.target.value)); }}
                className="w-full rounded-lg border border-slate-300 p-3 text-base font-bold">
                {list.meetings.map(m => <option key={m.id} value={m.id}>{m.title} · {m.status === 'open' ? '접수 중' : m.status === 'closed' ? '접수 마감' : '시작 전'}</option>)}
            </select>
            <form onSubmit={create} className="flex flex-col gap-2 sm:flex-row">
                <input aria-label="임시 계정 이름" value={labels} onChange={e => setLabels(e.target.value)} disabled={busy}
                    placeholder="예) 데스크01, 데스크02" required className="min-w-0 flex-1 rounded-lg border border-slate-300 p-3"/>
                <AssignmentSelect label="새 계정 담당" value={assignment} onChange={setAssignment} disabled={busy}/>
                <button className={primary} disabled={busy}>계정 만들기</button>
            </form>
            <p className="text-xs text-slate-600">쉼표로 구분하면 같은 담당으로 최대 20개를 만듭니다. 담당은 업무 구분용이며 ‘관리자’를 선택해도 관리 권한이 부여되지 않습니다.</p>
            {phase?.open && <p className="text-sm font-bold text-blue-800">선거용지 교부 진행 중 · 이 총회에 승인된 기기에서 교부할 수 있습니다.</p>}
            {needsUpdate ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                접수 마감 중에 QR을 발급하려면 안내데스크 DB 업데이트(20261223145601)가 필요합니다.
            </p> : waiting && <p className="rounded-lg bg-blue-50 p-3 text-sm leading-6 text-blue-900">
                <b>QR 발급과 기기 승인을 미리 할 수 있습니다.</b> 승인된 기기는 {usesPaperDesk(mid)?'참석 접수 또는 선거용지 교부를 시작할':'이 총회의 접수를 '+(closed?'재개':'시작')+'할'} 때까지 대기합니다.
                대기 중에는 명부를 보거나 출석을 등록할 수 없습니다.
            </p>}
            {notice && <p role="status" className="text-sm font-semibold text-blue-800">{notice}</p>}
            {invite && <div className="relative rounded-xl bg-slate-50 p-4 text-center">
                <button className="absolute right-3 top-3 p-1" aria-label="QR 숨기기" onClick={() => setIssued(null)}><X size={18}/></button>
                <h3 className="break-all px-6 font-bold">{invite.label} · {deskAssignment(invite.assignment).label} · 일회용 QR</h3>
                <QRCodeSVG value={window.location.origin + '/desk#' + issued.token} size={216} level="M" marginSize={4}
                    className="mx-auto my-3 h-auto max-w-full" title="담당자 접속 QR"/>
                <p className="text-sm">기본 카메라로 스캔 후 <b>접속 요청</b>을 누르세요. 발급 후 5분간 유효합니다.</p>
                <p className="mt-1 text-xs text-slate-600">직접 입력 시 {window.location.host}/desk 에서 아래 코드를 사용하세요.</p>
                <code className="mt-2 block select-all break-all text-sm">{issued.token}</code>
            </div>}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-bold">전체 {accounts.length}개 · 승인 {accounts.filter(connected).length}개 · {waiting?'접수 대기':'접속 중'} {accounts.filter(a=>a.status==='online').length}개 · 오프라인 {accounts.filter(a=>a.status==='away').length}개</p>
                <button className={button + ' text-red-700'} disabled={busy || !active.length} onClick={() => {
                    if (window.confirm(meeting.title + '의 모든 임시 접속과 QR을 종료할까요?')) load('revoke_all',mid);
                }}>전체 접속 종료</button>
            </div>
            <ul className="divide-y divide-slate-200">
                {accounts.map(a => <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    {editing === a.id ? <EditAccount account={a} busy={busy} cancel={()=>{ setEditing(null); setError(''); }}
                        save={(account, profiles)=>load('edit', mid, account, profiles)} /> : <>
                        <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="break-all font-bold">{a.label}</p>
                                <span className={'rounded-md px-2 py-1 text-xs font-bold ' + deskAssignment(a.assignment).tone}>
                                    {deskAssignment(a.assignment).label}
                                </span>
                            </div>
                            <p className="text-sm text-slate-600">
                                {connected(a) && <b className="text-emerald-700">승인 완료 · </b>}
                                {waiting && a.status==='online' ? '접수 대기' : states[a.status]} {a.device && '· ' + a.device}</p>
                            {waiting && connected(a) && a.expires && <p className="text-xs text-slate-600">
                                승인 만료 {new Date(a.expires).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit'})} (한국 시간)
                            </p>}
                            {a.challenge && <p className="text-sm text-blue-800">휴대폰 확인번호 <b className="text-xl tracking-widest">{a.challenge}</b></p>}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button className={button} disabled={busy || !!editing} aria-label={a.label + ' 이름 및 담당 수정'}
                                onClick={()=>{ setEditing(a.id); setNotice(''); setError(''); }}>
                                <Pencil size={14} className="mr-1 inline"/>수정
                            </button>
                            {a.status === 'pending' && <button className={primary} disabled={busy} onClick={() => change('approve',a)}>번호 확인 후 승인</button>}
                            <button className={button} disabled={busy || needsUpdate} onClick={() => change('issue',a)}>
                                <QrCode size={15} className="mr-1 inline"/>QR {active.includes(a) ? '재발급' : '발급'}
                            </button>
                            {active.includes(a) ? <button className={button + ' text-red-700'} disabled={busy} onClick={() => change('revoke',a)}>
                                {a.challenge ? '거절' : '접속 종료'}
                            </button> : <button className={button + ' text-red-700'} disabled={busy} onClick={() => change('delete',a)}>삭제</button>}
                        </div>
                    </>}
                </li>)}
            </ul>
        </>}
    </section>;
}
