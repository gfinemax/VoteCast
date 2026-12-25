import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { APP_COMMIT_HASH } from '@/lib/appVersion';

export default function DeskUpdate() {
    const [available, setAvailable] = useState(false);

    useEffect(() => {
        if (!APP_COMMIT_HASH) return;
        let pending;
        async function check() {
            if (document.hidden || pending) return;
            pending = new AbortController();
            const { signal } = pending;
            const timeout = setTimeout(() => pending.abort(), 10000);
            try {
                const response = await fetch('/api/desk', { cache: 'no-store', signal });
                if (!response.ok) return;
                const { build } = await response.json();
                if (!signal.aborted && build) setAvailable(build !== APP_COMMIT_HASH);
            } catch {
                // A release check is independent of the roster connection.
            } finally {
                clearTimeout(timeout);
                pending = null;
            }
        }
        check();
        const interval = setInterval(check, 60000);
        document.addEventListener('visibilitychange', check);
        window.addEventListener('pageshow', check);
        window.addEventListener('online', check);
        return () => {
            pending?.abort();
            clearInterval(interval);
            document.removeEventListener('visibilitychange', check);
            window.removeEventListener('pageshow', check);
            window.removeEventListener('online', check);
        };
    }, []);

    // Never interrupt an operator who is confirming attendance or handing out a ballot.
    if (!available) return null;
    return <div role="status" className="mx-2.5 mb-2 flex items-center justify-between gap-2 rounded-lg bg-amber-100 px-3 text-sm font-bold text-amber-950">
        안내데스크 새 버전이 있습니다
        <button className="flex min-h-11 shrink-0 items-center gap-1 underline" onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set('refresh', String(Date.now()));
            window.location.replace(url);
        }}><RefreshCw size={16} />새로고침</button>
    </div>;
}
