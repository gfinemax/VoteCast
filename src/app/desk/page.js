'use client';

import { useEffect, useRef, useState } from 'react';
import { QrCode } from 'lucide-react';
import { DeskSessionProvider } from '@/lib/store';
import { createAttendanceActions } from '@/lib/storeAttendanceActions';
import { mergeDeskSnapshot } from '@/lib/deskSnapshot';
import { supabase } from '@/lib/supabase';
import CheckInPage from '../checkin/page';

async function request(action, data, token) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch('/api/desk', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, data, token }), signal: controller.signal, cache: 'no-store'
        });
        const result = await response.json();
        if (!response.ok && result.status !== 'ended') {
            throw Object.assign(new Error(result.error || '접속에 실패했습니다.'), { code: result.code });
        }
        return result;
    } finally {
        clearTimeout(timeout);
    }
}

const primary = 'w-full rounded-xl bg-blue-700 px-4 py-3 text-base font-bold text-white disabled:opacity-50';

function Panel({ children }) {
    return <main className="grid min-h-dvh place-items-center bg-slate-100 p-4 text-slate-900">
        <div className="w-full max-w-sm space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h1 className="flex items-center gap-2 text-xl font-bold"><QrCode className="text-blue-700"/>안내데스크 간편 로그인</h1>
            {children}
        </div>
    </main>;
}

export default function DeskPage() {
    const [mode,setMode] = useState('start');
    const [code,setCode] = useState('');
    const [error,setError] = useState('');
    useEffect(() => {
        const timer = setTimeout(() => {
            const fragment = window.location.hash.slice(1);
            if (fragment) {
                history.replaceState(history.state,'',window.location.pathname);
                setCode(fragment);
                setMode('invite');
            } else setMode('session');
        },0);
        return () => clearTimeout(timer);
    }, []);

    async function claim(e) {
        e.preventDefault();
        const token = code.trim().replace(/[\s-]/g,'').toLowerCase();
        if (!/^[a-f0-9]{32}$/.test(token)) return setError('발급받은 접속 코드를 확인하세요.');
        setMode('submitting');
        setError('');
        try {
            const result = await request('claim',null,token);
            setCode('');
            if (result.status !== 'pending') {
                setError('사용했거나 만료된 코드입니다. 관리자에게 새 QR을 요청하세요.');
                setMode('manual');
                return;
            }
            setMode('session');
        } catch {
            setError('접속을 확인하지 못했습니다. 연결을 확인하고 새로고침하세요.');
            setMode('manual');
        }
    }

    if (mode === 'start') return <Panel>접속 확인 중…</Panel>;
    if (mode === 'session') return <DeskSession onEnd={message => { setError(message); setMode('manual'); }} />;
    return <Panel>
        <form onSubmit={claim} className="space-y-4">
            {mode !== 'manual' ? <p className="text-sm leading-6">담당자 본인의 기기에서 접속을 요청한 뒤 확인번호를 관리자에게 보여주세요.</p> :
                <label className="block text-sm font-bold">일회용 접속 코드
                    <input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={code}
                        onChange={e => setCode(e.target.value)} required
                        className="mt-2 w-full rounded-lg border border-slate-300 p-3 text-base font-normal"/>
                </label>}
            {error && <p role="alert" className="text-sm text-amber-800">{error}</p>}
            <button className={primary} disabled={mode === 'submitting'}>{mode === 'submitting' ? '요청 중…' : '접속 요청'}</button>
        </form>
        <a className="block text-center text-sm text-blue-700" href="/login">기존 계정으로 로그인</a>
    </Panel>;
}

function DeskSession({ onEnd }) {
    const [view,setView] = useState(null);
    const [error,setError] = useState('');
    const [store,setStore] = useState(null);
    const end = useRef(onEnd);
    useEffect(() => {
        let disposed = false;
        let channel, timer, wakeTimer, inFlight, repeat, current;
        const pending = new Set();

        function finish(message) {
            if (disposed) return;
            disposed = true;
            end.current(message);
        }

        async function logout() {
            if (!window.confirm('이 기기의 임시 접속을 종료할까요? 다시 접속하려면 새 QR이 필요합니다.')) return;
            try {
                await request('logout');
                finish('접속을 종료했습니다.');
            } catch {
                window.alert('종료하지 못했습니다. 연결을 확인하거나 관리자에게 접속 종료를 요청하세요.');
            }
        }

        async function operation(action, payload) {
            const result = await request(action,{ ...payload, account: current?.id });
            if (result.status === 'ended') finish('접속이 종료되었습니다. 새 QR을 요청하세요.');
            if (result.status !== (action === 'detail' ? 'detail' : 'saved')) {
                throw new Error('접수 권한과 총회 상태를 다시 확인하세요.');
            }
            return result;
        }

        const actions = {
            ...createAttendanceActions({
                getState: () => current, getPending: () => pending, getChannel: () => channel,
                refreshBallots: () => refresh(),
                desk: {
                    save: (mode,payload) => operation(mode,payload),
                    mail: async (memberId,meetingId,expectedId) =>
                        (await operation('detail',{memberId,meetingId,expectedId})).mail
                }
            }),
            logout
        };

        function wake() {
            if (disposed || document.hidden || wakeTimer) return;
            wakeTimer = setTimeout(() => { wakeTimer = null; refresh(); },120);
        }

        async function read() {
            const result = await request('read', { versions: current?.versions ?? {} });
            if (disposed) return null;
            if (result.status === 'ended') {
                finish(current ? '접속이 종료되었습니다. 새 QR을 요청하세요.' : '관리자가 발급한 QR을 스캔하거나 코드를 입력하세요.');
                return null;
            }
            setError('');
            if (result.status !== 'active') {
                current = null;
                setView({ ...result, logout });
                setStore(null);
                return null;
            }
            if (!channel) {
                channel = supabase.channel('attendance_sync')
                    .on('broadcast',{event:'changed'},({payload}) => {
                        if (payload?.change !== 'written' && (!payload?.meetingId || payload.meetingId === current?.mid)) wake();
                    })
                    .subscribe(status => { if (status === 'SUBSCRIBED') wake(); });
            }
            const snapshot = mergeDeskSnapshot(current, result);
            current = snapshot;
            setStore(previous => previous?.state === snapshot ? previous : { state: snapshot, actions });
            return current;
        }

        function refresh() {
            if (disposed) return Promise.resolve(null);
            if (inFlight) {
                repeat = true;
                return inFlight;
            }
            clearTimeout(timer);
            inFlight = (async () => {
                let data;
                do {
                    repeat = false;
                    data = await read();
                } while (repeat && !disposed);
                return data;
            })().catch(() => {
                if (!disposed) {
                    setError('연결을 확인하고 있습니다. 접수한 내역은 다시 검색해 확인하세요.');
                    setStore(null);
                    current = null;
                }
                return null;
            }).finally(() => {
                inFlight = null;
                if (!disposed && !document.hidden) timer = setTimeout(refresh,current ? 5000 : 2000);
            });
            return inFlight;
        }

        function resume() {
            clearTimeout(timer);
            setStore(null);
            setView(null);
            if (!document.hidden) refresh();
        }
        document.addEventListener('visibilitychange',resume);
        window.addEventListener('pageshow',resume);
        window.addEventListener('online',resume);
        window.addEventListener('offline',resume);
        refresh();
        return () => {
            disposed = true;
            clearTimeout(timer);
            clearTimeout(wakeTimer);
            document.removeEventListener('visibilitychange',resume);
            window.removeEventListener('pageshow',resume);
            window.removeEventListener('online',resume);
            window.removeEventListener('offline',resume);
            if (channel) supabase.removeChannel(channel);
        };
    }, []);

    if (store) return <DeskSessionProvider value={store}><CheckInPage key={store.state.id}/></DeskSessionProvider>;
    return <Panel>
        {error ? <p role="alert" className="text-sm text-amber-800">{error}</p> :
            view?.status === 'pending' ? <>
                <div className="rounded-xl bg-blue-50 py-5 text-center text-blue-900">
                    <div className="text-sm font-bold">관리자 확인번호</div>
                    <strong className="mt-1 block font-mono text-4xl tracking-widest">{view.challenge}</strong>
                </div>
                <p role="status" className="text-sm leading-6">5분 안에 관리자에게 이 번호를 보여주세요. 승인되면 자동으로 연결됩니다.</p>
            </> : view ? <>
                <p className="break-all font-semibold">{view.meeting} · {view.label}</p>
                <p role="status">승인 완료 · 총회 접수를 시작하면 명부가 열립니다.</p>
            </> : <p>접속 확인 중…</p>}
        {view && <button className={primary} onClick={view.logout}>접속 종료</button>}
    </Panel>;
}
