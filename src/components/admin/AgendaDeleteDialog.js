'use client';

import { useEffect, useRef, useState } from 'react';
import { LockKeyhole, ShieldCheck, Trash2 } from 'lucide-react';
import { requestAgendaDeletion } from '@/lib/votecastRepository';

const errors = {
    incorrect: 'PIN이 맞지 않습니다. 5회 연속 오류 시 5분간 잠깁니다.',
    invalid: 'PIN은 숫자 4자리로 입력해 주세요.',
    locked: 'PIN을 5회 잘못 입력했습니다. 마지막 오류로부터 5분 후 다시 열어 주세요.',
    already_set: '다른 관리자가 이미 PIN을 설정했습니다. 창을 닫고 다시 열어 주세요.',
    stale: '다른 기기에서 삭제 대상을 변경했습니다. 최신 목록에서 다시 선택해 주세요.',
    missing: '삭제 PIN 설정이 필요합니다. 배포 가이드에 따라 삭제 보호 SQL을 적용해 주세요.',
    forbidden: '관리자 권한이 필요합니다. 계정을 확인하고 다시 로그인해 주세요.',
    referenced: '연결된 기록이 있어 삭제할 수 없습니다. 관련 자료를 확인해 주세요.',
    failed: '처리 결과를 확인할 수 없습니다. 연결을 확인하고 목록을 새로고침해 주세요.',
};

export function PinInput({ label, value, onChange, disabled }) {
    return (
        <label className="block text-sm font-semibold text-slate-700">
            {label}
            <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={4}
                pattern="[0-9]{4}"
                placeholder="○ ○ ○ ○"
                value={value}
                disabled={disabled}
                onChange={event => onChange(event.target.value.replace(/[^0-9]/g, ''))}
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white py-2 pl-[0.6em] text-center text-xl tracking-[0.6em] text-slate-900 outline-none placeholder:text-base placeholder:tracking-normal placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
        </label>
    );
}

export default function AgendaDeleteDialog({ target, onDelete, onClose }) {
    const dialog = useRef(null);
    const [mode, setMode] = useState('loading');
    const [pin, setPin] = useState('');
    const [newPin, setNewPin] = useState('');
    const [repeat, setRepeat] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const folder = target.type === 'folder';
    const deleting = mode === 'delete';
    const configuring = mode === 'setup' || mode === 'change';
    const mismatch = configuring && repeat.length === 4 && newPin !== repeat;
    const complete = (mode === 'setup' || pin.length === 4)
        && (deleting || (configuring && newPin.length === 4 && newPin === repeat));

    useEffect(() => {
        const element = dialog.current;
        element.showModal();
        let cancelled = false;
        requestAgendaDeletion('status').catch(() => 'failed').then(result => {
            if (cancelled) return;
            if (result === 'ready') setMode('delete');
            else if (result === 'unset') setMode('setup');
            else {
                setError(errors[result] || errors.failed);
                setMode('blocked');
            }
        });
        return () => { cancelled = true; element.close(); };
    }, []);

    useEffect(() => {
        if (!busy) dialog.current.querySelector('input')?.focus();
    }, [mode, busy]);

    function resetFields(nextMode) {
        setPin('');
        setNewPin('');
        setRepeat('');
        setError('');
        setMode(nextMode);
    }

    async function submit() {
        if (busy || !complete) return;
        setBusy(true);
        setError('');
        try {
            const result = deleting
                ? await onDelete(target, pin)
                : await requestAgendaDeletion(mode, { pin: mode === 'change' ? pin : undefined, newPin });
            if (deleting && result === 'deleted') {
                onClose();
                return;
            }
            if (configuring && result === 'saved') {
                resetFields('saved');
                return;
            }
            resetFields(result === 'incorrect' || result === 'invalid' ? mode : 'blocked');
            setError(errors[result] || errors.failed);
        } catch {
            resetFields('blocked');
            setError(errors.failed);
        } finally {
            setBusy(false);
        }
    }

    return (
        <dialog
            ref={dialog}
            aria-modal="true"
            aria-labelledby="delete-dialog-title"
            onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
            className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-2xl backdrop:bg-slate-950/40"
        >
            <div className="space-y-4 p-5">
                <h2 id="delete-dialog-title" className="flex items-center gap-2 text-lg font-bold">
                    {configuring || mode === 'saved' ? <ShieldCheck className="text-blue-700" /> : <Trash2 className="text-red-600" />}
                    {mode === 'setup' ? '삭제 PIN 설정' : mode === 'change' ? '삭제 PIN 변경'
                        : mode === 'saved' ? '삭제 PIN 저장 완료' : folder ? '총회 삭제' : '안건 삭제'}
                </h2>

                {mode === 'loading' && <p role="status" className="text-sm text-slate-600">PIN 설정을 확인하고 있습니다…</p>}
                {mode === 'saved' && <p role="status" className="text-sm leading-6">PIN을 저장했습니다. 삭제된 항목은 없습니다. 삭제하려면 휴지통을 다시 누르고 PIN을 입력해 주세요.</p>}
                {deleting && (
                    <>
                        <div className="rounded-xl border border-red-200 bg-red-50 p-3">
                            <p className="text-xs font-semibold text-red-700">삭제 대상</p>
                            <p className="mt-1 break-words font-bold">{target.title}</p>
                        </div>
                        <p className="text-sm leading-6 text-slate-600">
                            {folder ? '하위 안건은 남지만, 소속 총회가 바뀔 수 있습니다.'
                                : '삭제한 안건은 되돌릴 수 없습니다. 대상을 다시 확인해 주세요.'}
                        </p>
                    </>
                )}
                {configuring && (
                    <p className="text-sm leading-6 text-slate-600">총회·안건 삭제와 운영 데이터 초기화·복원에 사용하는 관리자 공용 PIN입니다. PIN을 저장해도 삭제되지 않습니다.</p>
                )}
                {(deleting || mode === 'change') && (
                    <PinInput label={deleting ? '삭제 PIN 4자리' : '현재 PIN'} value={pin} onChange={setPin} disabled={busy} />
                )}
                {configuring && (
                    <>
                        <PinInput label="새 PIN 4자리" value={newPin} onChange={setNewPin} disabled={busy} />
                        <PinInput label="새 PIN 확인" value={repeat} onChange={setRepeat} disabled={busy} />
                    </>
                )}
                {(error || mismatch) && <p role="alert" className="text-sm text-red-700">{mismatch ? '새 PIN이 일치하지 않습니다.' : error}</p>}

                <div className="flex flex-wrap items-center justify-end gap-2 text-sm font-semibold">
                    {deleting && (
                        <button type="button" className="mr-auto flex items-center gap-1 py-2 text-slate-600 hover:text-blue-700"
                            disabled={busy} onClick={() => resetFields('change')}>
                            <LockKeyhole size={14} /> PIN 변경
                        </button>
                    )}
                    <button type="button" disabled={busy} className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700 hover:bg-slate-50" onClick={onClose}>
                        {deleting || configuring ? '취소' : '닫기'}
                    </button>
                    {(deleting || configuring) && (
                        <button type="button" disabled={busy || !complete} onClick={submit}
                            className={'rounded-lg px-4 py-2 text-white disabled:cursor-not-allowed disabled:bg-slate-300 ' +
                                (deleting ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-700 hover:bg-blue-800')}>
                            {busy ? '처리 중…' : deleting ? '삭제' : 'PIN 저장'}
                        </button>
                    )}
                </div>
            </div>
        </dialog>
    );
}
