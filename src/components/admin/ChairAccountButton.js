'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { CHAIR_PASSWORD_MIN_LENGTH, createChairAccount } from '@/lib/chairAccount';

function signupClient(options) {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options);
}

function ChairAccountDialog({ close, onCreated }) {
    const dialog = useRef(null);
    const submitting = useRef(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => {
        const element = dialog.current;
        element.showModal();
        return () => element.close();
    }, []);

    async function submit(event) {
        event.preventDefault();
        if (submitting.current) return;
        const fields = event.currentTarget.elements;
        if (fields.password.value !== fields.repeatPassword.value) {
            setError('비밀번호가 일치하지 않습니다.');
            fields.repeatPassword.focus();
            return;
        }
        submitting.current = true;
        setSaving(true);
        setError('');
        try {
            const account = await createChairAccount({
                operator: supabase, signupClient, email: fields.email.value, password: fields.password.value
            });
            onCreated(account);
            close();
        } catch (e) {
            setError(e.message || '계정을 만들지 못했습니다. 운영자 권한 관리에서 계정을 확인하세요.');
        } finally {
            fields.password.value = '';
            fields.repeatPassword.value = '';
            submitting.current = false;
            setSaving(false);
        }
    }

    const input = 'mt-1 block w-full rounded-lg border border-slate-300 p-3 text-base font-normal';
    return <dialog ref={dialog} aria-labelledby="chair-signup-heading"
        className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50"
        onCancel={event => { event.preventDefault(); if (!saving) close(); }}>
        <form className="space-y-4 p-6 text-sm" onSubmit={submit}>
            <h2 id="chair-signup-heading" className="text-xl font-bold">위원장 전용 계정 만들기</h2>
            <p>위원장 본인의 이메일을 사용하세요. 구글 계정은 필요 없습니다. 위원장이 직접 VoteCast용 비밀번호를 입력하고 이 기기에 저장하지 마세요.</p>
            <fieldset disabled={saving} className="space-y-3 font-semibold">
                <label className="block">위원장 이메일
                    <input className={input} type="email" name="email" autoComplete="off" required/>
                </label>
                <label className="block">새 비밀번호 ({CHAIR_PASSWORD_MIN_LENGTH}자 이상)
                    <input className={input} type="password" name="password" autoComplete="new-password" minLength={CHAIR_PASSWORD_MIN_LENGTH} required/>
                </label>
                <label className="block">비밀번호 확인
                    <input className={input} type="password" name="repeatPassword" autoComplete="new-password" minLength={CHAIR_PASSWORD_MIN_LENGTH} required/>
                </label>
                <div className="rounded-lg bg-amber-50 p-3 font-normal leading-6 text-amber-950">
                    선관위 권한으로 조합원 명부와 개인별 투표 자료를 조회할 수 있습니다. 위원장 배정은 총회별로 따로 저장합니다.
                    <label className="mt-2 flex items-start gap-2 font-semibold">
                        <input type="checkbox" required className="mt-1 size-4 shrink-0"/>
                        본인과 이메일을 확인했으며 선관위 권한을 부여합니다.
                    </label>
                </div>
            </fieldset>
            {error && <p role="alert" className="text-red-700">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="rounded-lg border px-4 py-3" disabled={saving} onClick={close}>취소</button>
                <button type="submit" className="cs-primary rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white" disabled={saving}>
                    {saving ? '계정 생성 중…' : '계정 생성 및 권한 부여'}
                </button>
            </div>
        </form>
    </dialog>;
}

export default function ChairAccountButton({ disabled, onCreated }) {
    const [open, setOpen] = useState(false);
    return <>
        <button type="button" className="cs-primary rounded-lg bg-blue-700 px-3 py-2 text-sm font-semibold text-white"
            disabled={disabled} onClick={() => setOpen(true)}>위원장 전용 계정 만들기</button>
        {open && <ChairAccountDialog close={() => setOpen(false)} onCreated={onCreated}/>}
    </>;
}
