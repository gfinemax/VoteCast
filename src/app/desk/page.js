'use client';

import { useEffect, useRef, useState } from 'react';
import { QrCode } from 'lucide-react';
import { DeskSessionProvider } from '@/lib/storeContext';
import { listenForAttendance } from '@/lib/attendanceSignals';
import { mergeDeskSnapshot } from '@/lib/deskSnapshot';
import { deskAssignment } from '@/lib/deskAssignments';
import InstallHelp from './InstallHelp';
import DeskUpdate from '../checkin/DeskUpdate';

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

// Only warm the current tab's first read. Never prefetch a QR claim or reuse a
// snapshot on restore, after a visibility change or across visits.
function warmDesk() {
    if (typeof window === 'undefined' || location.pathname !== '/desk' || document.hidden) return;
    const read = request('read', { versions: {} }).catch(() => null);
    void import('./deskClient').catch(() => {});
    const clear = () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', clear);
        window.removeEventListener('pagehide', clear);
        firstRead = null;
    };
    const timer = setTimeout(clear, 2000);
    document.addEventListener('visibilitychange', clear);
    window.addEventListener('pagehide', clear);
    return () => {
        clear();
        return read;
    };
}
let firstRead = warmDesk();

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
    const invite = useRef('');
    useEffect(() => {
        const timer = setTimeout(() => {
            const fragment = window.location.hash.slice(1);
            if (fragment) history.replaceState(history.state,'',window.location.pathname);
            // A reused QR must not hide an approved or pending device.
            invite.current = fragment;
            setMode('session');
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
            if (result.status !== 'pending') setError('사용했거나 만료된 코드입니다. 관리자에게 새 QR을 요청하세요.');
            // Another tab may have already claimed the invite in this browser.
            setMode('session');
        } catch {
            setError('접속을 확인하지 못했습니다. 연결을 확인하고 새로고침하세요.');
            setMode('manual');
        }
    }

    if (mode === 'start') return <Panel>접속 확인 중…</Panel>;
    if (mode === 'session') return <DeskSession invite={invite} onEnd={message => {
        if (invite.current) {
            setCode(invite.current);
            invite.current = '';
            setMode('invite');
        } else {
            setError(previous=>previous || message);
            setMode('manual');
        }
    }} />;
    return <Panel>
        <form onSubmit={claim} className="space-y-4">
            {mode !== 'manual' ? <p className="text-sm leading-6">이 브라우저로 접수하려면 접속 요청을 누르세요. 앱을 사용할 경우 먼저 홈 화면에 추가한 뒤 앱에서 QR 아래의 일회용 코드를 입력하세요.</p> :
                <label className="block text-sm font-bold">일회용 접속 코드
                    <input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={code}
                        onChange={e => setCode(e.target.value)} required
                        className="mt-2 w-full rounded-lg border border-slate-300 p-3 text-base font-normal"/>
                </label>}
            {error && <p role="alert" className="text-sm text-amber-800">{error}</p>}
            <button className={primary} disabled={mode === 'submitting'}>{mode === 'submitting' ? '요청 중…' : '접속 요청'}</button>
        </form>
        <a className="block text-center text-sm text-blue-700" href="/checkin">기존 계정으로 로그인</a>
        <InstallHelp qr />
    </Panel>;
}

function DeskSession({ onEnd, invite }) {
    const [view,setView] = useState(null);
    const [error,setError] = useState('');
    const [store,setStore] = useState(null);
    const end = useRef(onEnd);
    const reload = useRef(null);
    useEffect(() => {
        let disposed = false, generation = 0;
        let channel, timer, wakeTimer, inFlight, repeat, current, lastStatus;
        const pending = new Set();
        let client, actions, signals;

        function finish(message) {
            if (disposed) return;
            disposed = true;
            end.current(message);
        }

        async function operation(action, payload) {
            const result = await request(action,{ ...payload, account: current?.id });
            if (result.status === 'ended') finish('접속이 종료되었습니다. 새 QR을 요청하세요.');
            if (result.status === 'waiting') {
                generation++;
                current = null;
                setStore(null);
                setView(result);
                wake();
            }
            if (result.status !== (action === 'detail' ? 'detail' : 'saved')) {
                throw new Error('접수 권한과 총회 상태를 다시 확인하세요.');
            }
            return result;
        }

        function wake() {
            if (disposed || document.hidden || wakeTimer) return;
            wakeTimer = setTimeout(() => { wakeTimer = null; refresh(); },120);
        }

        async function read() {
            const started = generation;
            const initial = firstRead?.();
            const [result, loaded] = await Promise.all([
                initial || request('read', { versions: current?.versions ?? {} }),
                client || import('./deskClient')
            ]);
            client = loaded;
            if (disposed || document.hidden || started !== generation) return null;
            if (!result) throw new Error('접수 자료를 확인하지 못했습니다.');
            if (result.status === 'ended') {
                finish(lastStatus==='pending' ? '승인 요청이 만료되었거나 거절되었습니다. 새 QR을 요청하세요.' :
                    lastStatus ? '접속이 종료되었습니다. 새 QR을 요청하세요.' : '이 브라우저에 유효한 접속 정보가 없습니다. 승인받은 브라우저에서 다시 열거나 새 QR을 요청하세요.');
                return null;
            }
            invite.current = '';
            lastStatus = result.status;
            setError('');
            if (result.status !== 'active') {
                current = null;
                setView(result);
                setStore(null);
                return null;
            }
            actions ??= client.createAttendanceActions({
                getState: () => current, getPending: () => pending, getChannel: () => channel,
                refreshBallots: () => refresh(),
                desk: {
                    save: (mode,payload) => operation(mode,payload),
                    detail: (memberId,meetingId,expectedId) => operation('detail',{memberId,meetingId,expectedId}),
                    mail: async (memberId,meetingId,expectedId) =>
                        (await operation('detail',{memberId,meetingId,expectedId})).mail
                }
            });
            if (!channel) {
                signals = listenForAttendance(payload => {
                    if (payload?.change !== 'written' && payload?.change !== 'count'
                        && (!payload?.meetingId || payload.meetingId === current?.mid)) wake();
                });
                channel = client.supabase.channel('attendance_sync')
                    .on('broadcast',{event:'changed'},({payload}) => signals.receive(payload))
                    .subscribe(status => { if (status === 'SUBSCRIBED') wake(); });
            }
            const snapshot = mergeDeskSnapshot(current, result);
            current = snapshot;
            setStore(previous => previous?.state === snapshot ? previous : { state: snapshot, actions, CheckInPage: client.CheckInPage });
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
                if (!disposed && !document.hidden) timer = setTimeout(refresh,lastStatus==='pending' ? 2000 : 5000);
            });
            return inFlight;
        }

        function resume(event) {
            if (event.type === 'pageshow' && !event.persisted) return;
            clearTimeout(timer);
            clearTimeout(wakeTimer);
            wakeTimer = null;
            generation++;
            current = null;
            setStore(null);
            setView(null);
            if (!document.hidden) refresh();
        }
        document.addEventListener('visibilitychange',resume);
        window.addEventListener('pageshow',resume);
        window.addEventListener('online',resume);
        window.addEventListener('offline',resume);
        reload.current = refresh;
        refresh();
        return () => {
            disposed = true;
            reload.current = null;
            clearTimeout(timer);
            clearTimeout(wakeTimer);
            document.removeEventListener('visibilitychange',resume);
            window.removeEventListener('pageshow',resume);
            window.removeEventListener('online',resume);
            window.removeEventListener('offline',resume);
            signals?.close();
            if (channel) client.supabase.removeChannel(channel);
        };
    }, [invite]);

    if (store) return <DeskSessionProvider value={store}><store.CheckInPage key={store.state.id}/></DeskSessionProvider>;
    return <Panel>
        {error ? <p role="alert" className="text-sm text-amber-800">{error}</p> :
            view?.status === 'pending' ? <>
                <div className="rounded-xl bg-blue-50 py-5 text-center text-blue-900">
                    <div className="text-sm font-bold">관리자 확인번호</div>
                    <strong className="mt-1 block font-mono text-4xl tracking-widest">{view.challenge}</strong>
                </div>
                <p role="status" className="text-sm leading-6">5분 안에 관리자에게 이 번호를 보여주세요. 승인되면 자동으로 연결됩니다.</p>
            </> : view ? <>
                <DeskUpdate />
                <p className="font-bold text-emerald-700">기기 승인 완료</p>
                <p className="break-all font-semibold">{view.meeting} · {view.label} · {deskAssignment(view.assignment).label}</p>
                <div role="status" className="space-y-2 rounded-xl bg-blue-50 p-4 text-blue-950">
                    <strong>총회 접수 대기 중</strong>
                    <p>{view.mid===25?'관리자가 참석 접수 또는 선거용지 교부를 시작하면 해당 화면이 자동으로 열립니다.':'관리자가 이 총회의 접수를 시작하거나 재개하면 명부가 자동으로 열립니다.'}</p>
                </div>
                <p className="text-sm text-slate-600">승인받은 앱이나 브라우저에서 다시 열면 자동으로 연결됩니다. 접속 종료는 관리자에게 요청하세요.</p>
                <InstallHelp qr />
            </> : <p>접속 확인 중…</p>}
        {(view || error) && <button className={primary} onClick={()=>reload.current?.()}>새로고침</button>}
    </Panel>;
}
