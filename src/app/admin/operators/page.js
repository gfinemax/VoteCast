'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, LockKeyhole, RefreshCw, ShieldCheck, UserPlus } from 'lucide-react';
import AuthStatus from '@/components/ui/AuthStatus';
import DeskAccounts from './DeskAccounts';
import { supabase } from '@/lib/supabase';
import ChairAccountButton from '@/components/admin/ChairAccountButton';

const roles = [
    { value: 'checkin', name: '안내데스크', detail: '출석과 서면 명단, 선거 우편표를 접수하고 수정하거나 취소합니다.' },
    { value: 'commission', name: '선관위', detail: '서면 접수와 개표를 담당합니다. 선거 관리 → 개표 집계 입력에서 단독 입력은 위원장 1명, 이중 검산은 위원장과 입력 위원 2명을 배정합니다.' },
    { value: 'projector', name: '송출', detail: '발표 자료와 공개 집계 화면만 볼 수 있습니다.' },
    { value: 'admin', name: '관리자', detail: '모든 운영 화면에 접근하고 다른 관리자의 권한도 변경하거나 회수할 수 있습니다.' },
];

function roleName(value) {
    if (value === null) return '미지정';
    return roles.find(role => role.value === value)?.name ?? '알 수 없는 역할';
}

function errorMessage(error) {
    if (error.code === '42501') return '관리자 권한을 확인한 뒤 다시 로그인해 주세요.';
    if (error.code === 'PGRST202') return '운영자 관리 DB 기능이 없습니다. 배포 가이드 2절의 운영자 관리 마이그레이션을 확인해 주세요.';
    if (error.code === 'P0001') return error.message;
    return '요청 결과를 확인할 수 없습니다. 연결을 확인하고 목록을 새로고침해 주세요.';
}

const button = 'inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = button + ' border border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
const primary = button + ' bg-blue-700 text-white hover:bg-blue-800';
const danger = button + ' bg-red-600 text-white hover:bg-red-700';

function RoleDialog({ account, revoke, onCancel, onSaved }) {
    const ref = useRef(null);
    const [selected, setSelected] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const action = revoke ? '권한 회수' : account.role === null ? '운영자 추가' : '역할 변경';
    const choice = roles.find(role => role.value === selected);

    useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
    }, []);

    async function save(event) {
        event.preventDefault();
        if (saving || (!revoke && !choice)) return;
        setSaving(true);
        setError('');
        const { error } = await supabase.rpc('votecast_set_operator_role', {
            p_id: account.id, p_email: account.email, p_expected_role: account.role,
            p_role: revoke ? null : selected,
        });
        if (error) {
            setSaving(false);
            setError(errorMessage(error));
            return;
        }
        onSaved(revoke ? account.email + ' 계정의 운영 권한을 회수했습니다.'
            : account.email + ' 계정에 ' + choice.name + ' 역할을 지정했습니다. 담당자에게 다시 로그인하도록 알려 주세요.');
    }

    return (
        <dialog ref={ref} aria-labelledby="operator-action" className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50"
            onCancel={event => { event.preventDefault(); if (!saving) onCancel(); }}>
            <form onSubmit={save} className="space-y-5 p-6">
                <h2 id="operator-action" className="text-xl font-bold">{action}</h2>
                <div className="rounded-xl bg-slate-50 p-4">
                    <p className="break-all font-bold">{account.email || account.id}</p>
                    <p className="mt-1 text-sm text-slate-600">현재 역할 · {roleName(account.role)}</p>
                </div>
                {revoke ? (
                    <p className="text-sm leading-6">이 계정의 운영 화면 접근 권한을 회수할까요? 로그인 계정과 기존 접수·투표 기록은 유지됩니다.</p>
                ) : (
                    <div className="space-y-3">
                        <label className="block text-sm font-semibold" htmlFor="new-role">새 역할</label>
                        <select id="new-role" className="w-full rounded-lg border border-slate-300 p-3" required
                            disabled={saving} value={selected} onChange={event => setSelected(event.target.value)}>
                            <option value="" disabled>역할을 선택하세요</option>
                            {roles.filter(role => role.value !== account.role).map(role => (
                                <option key={role.value} value={role.value}>{role.name}</option>
                            ))}
                        </select>
                        {choice && <p className="text-sm leading-6 text-slate-700">{choice.detail}</p>}
                        {choice && selected !== 'projector' && (
                            <p className="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-900">
                                이 역할은 조합원 명부와 개인별 투표 자료를 조회할 수 있습니다.
                            </p>
                        )}
                    </div>
                )}
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                <div className="flex justify-end gap-2">
                    <button type="button" className={secondary} disabled={saving} onClick={onCancel}>취소</button>
                    <button type="submit" className={revoke ? danger : primary} disabled={saving || (!revoke && !choice)}>
                        {saving ? '저장 중…' : action}
                    </button>
                </div>
            </form>
        </dialog>
    );
}

export default function OperatorsPage() {
    const [operators, setOperators] = useState([]);
    const [email, setEmail] = useState('');
    const [dialog, setDialog] = useState(null);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const [searching, setSearching] = useState(false);
    const [revision, setRevision] = useState(0);
    const busy = loading || searching;

    useEffect(() => {
        let cancelled = false;
        supabase.rpc('votecast_operators', { p_email: null }).then(({ data, error }) => {
            if (cancelled) return;
            setOperators(data ?? []);
            setLoading(false);
            if (error) setError(errorMessage(error));
        });
        return () => { cancelled = true; };
    }, [revision]);

    function refresh(message = '') {
        setError('');
        setNotice(message);
        setLoading(true);
        setRevision(value => value + 1);
    }

    async function lookup(event) {
        event.preventDefault();
        if (busy) return;
        setNotice('');
        setError('');
        setSearching(true);
        const { data, error } = await supabase.rpc('votecast_operators', { p_email: email.trim() });
        setSearching(false);
        if (error) return setError(errorMessage(error));
        if (!data?.length) return setError('등록된 계정이 없습니다. 이메일을 확인하거나 담당자에게 먼저 Google 로그인을 요청해 주세요.');
        if (data.length !== 1) return setError('같은 이메일의 계정이 여러 개입니다. Supabase에서 계정을 확인해 주세요.');
        const account = data[0];
        if (account.self) return setError('본인의 관리자 권한은 변경할 수 없습니다.');
        if (!account.verified) return setError('담당자가 이메일 인증을 완료한 후 다시 시도해 주세요.');
        setDialog({ account, revoke: false });
    }

    return (
        <main className="min-h-screen bg-slate-50 text-slate-900">
            <header className="border-b border-slate-200 bg-white">
                <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-3">
                    <Link href="/studio" className="flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-blue-700">
                        <ArrowLeft size={17} /> 총회 운영
                    </Link>
                    <AuthStatus />
                </div>
            </header>
            <div className="mx-auto max-w-4xl space-y-6 px-5 py-8">
                <h1 className="flex items-center gap-3 text-2xl font-bold">
                    <ShieldCheck className="text-blue-700" size={28} /> 운영자 권한 관리
                </h1>
                <DeskAccounts />
                <section id="operator-add" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-bold">운영자 추가</h2>
                        <ChairAccountButton disabled={busy} onCreated={account=>{
                            setEmail('');
                            refresh(account.email+' 전용 계정에 선관위 권한을 부여했습니다. 선거 관리 → 개표 집계 입력에서 총회를 선택하고 위원장으로 배정하세요.');
                        }}/>
                    </div>
                    <p className="mt-1 text-sm leading-6 text-slate-600">
                        기존 계정은 로그인 이메일로 찾으세요. 처음 사용하는 위원장은 일반 이메일과 비밀번호로 전용 계정을 만들 수 있습니다.
                    </p>
                    <form onSubmit={lookup} className="mt-4 flex flex-col gap-2 sm:flex-row">
                        <input type="email" required autoComplete="off" aria-label="담당자 이메일" placeholder="담당자 이메일"
                            disabled={busy} value={email} onChange={event => setEmail(event.target.value)}
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2" />
                        <button className={primary} disabled={busy || !email.trim()}>
                            <UserPlus size={16} /> {searching ? '조회 중…' : '계정 찾기'}
                        </button>
                    </form>
                </section>
                {notice && <p role="status" className="flex items-start gap-2 break-all rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900"><Check size={18} className="shrink-0" />{notice}</p>}
                {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{error}</p>}
                <section className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-busy={loading}>
                    <div className="flex items-center justify-between p-5">
                        <h2 className="font-bold">운영자 목록 {!loading && operators.length > 0 && <span className="ml-1 text-blue-700">{operators.length}명</span>}</h2>
                        <button className={secondary} disabled={busy} onClick={() => refresh()}><RefreshCw size={15} /> 새로고침</button>
                    </div>
                    {loading ? <p className="px-5 pb-5 text-sm text-slate-500">불러오는 중…</p> :
                        <ul>
                            {operators.map(account => (
                                <li key={account.id} className="flex flex-col gap-3 border-t border-slate-100 p-5 sm:flex-row sm:items-center">
                                    <div className="min-w-0 flex-1">
                                        <p className="break-all font-semibold">{account.email || account.id}</p>
                                        <p className="mt-1 text-sm text-slate-600">{roleName(account.role)}{!account.verified && ' · 이메일 미인증'}</p>
                                    </div>
                                    {account.self ? (
                                        <span className="flex items-center gap-1.5 text-sm text-slate-500"><LockKeyhole size={14} /> 내 계정</span>
                                    ) : (
                                        <div className="flex gap-2">
                                            <button disabled={busy || !account.verified} className={secondary}
                                                onClick={() => setDialog({ account, revoke: false })}>역할 변경</button>
                                            <button disabled={busy} className={button + ' text-red-700 hover:bg-red-50'}
                                                onClick={() => setDialog({ account, revoke: true })}>권한 회수</button>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>}
                </section>
                <p className="text-sm leading-6 text-slate-600">본인 권한은 다른 관리자만 변경할 수 있습니다. 역할이 바뀐 담당자는 사용 중인 모든 기기에서 로그아웃 후 다시 로그인해 주세요.</p>
            </div>
            {dialog && <RoleDialog {...dialog} onCancel={() => setDialog(null)}
                onSaved={message => { setDialog(null); setEmail(''); refresh(message); }} />}
        </main>
    );
}
