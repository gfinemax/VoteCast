'use client';

import { Smartphone } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';

const InstallContext = createContext(null);

// The browser can offer installation before the QR check finishes. Keep the
// single-use event across login, waiting and roster screens for this route.
export function DeskInstallProvider({ children }) {
    const offer = useRef(null);
    const [installed, setInstalled] = useState(false);
    useEffect(() => {
        function remember(event) {
            if (!window.matchMedia('(pointer: coarse), (max-width: 767px)').matches) return;
            event.preventDefault();
            offer.current = event;
        }
        function finish() {
            offer.current = null;
            setInstalled(true);
        }
        window.addEventListener('beforeinstallprompt', remember);
        window.addEventListener('appinstalled', finish);
        return () => {
            window.removeEventListener('beforeinstallprompt', remember);
            window.removeEventListener('appinstalled', finish);
        };
    }, []);
    return <InstallContext.Provider value={installed ? null : offer}>{children}</InstallContext.Provider>;
}

export default function InstallHelp({ qr, dialogRef }) {
    const offerRef = useContext(InstallContext);
    const panel = useRef(null);
    const dialog = dialogRef || panel;
    if (!offerRef) return null;

    async function install() {
        const event = offerRef.current;
        if (event) {
            offerRef.current = null;
            try {
                await event.prompt();
                return;
            } catch {
                // A browser may revoke an earlier offer after a page restore.
            }
        }
        dialog.current?.showModal();
    }

    return <>
        <button type="button" onClick={install} aria-label="홈 화면에 출석접수 앱 추가"
            className={'desk-install min-h-11 shrink-0 items-center justify-center gap-1 rounded-xl bg-emerald-50 font-bold text-emerald-900 ' +
                (dialogRef ? 'min-w-11 px-1 text-xs' : 'w-full px-3 text-sm')}>
            <Smartphone size={17} aria-hidden />
            {dialogRef ? '설치' : '홈 화면에 출석접수 앱 추가'}
        </button>
        <dialog ref={dialog} aria-labelledby="install-title"
            className="m-auto w-[90vw] max-w-sm rounded-2xl bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/55">
            <h2 id="install-title" className="text-lg font-bold">홈 화면에 출석접수 앱 추가</h2>
            <div className="my-4 space-y-3 text-sm leading-6 break-keep">
                <p><b>갤럭시</b>　Chrome 메뉴(⋮)에서 ‘홈 화면에 추가’ 또는 ‘설치 및 바로가기 만들기’를 누르고 ‘설치’를 선택하세요.</p>
                <p><b>아이폰</b>　Safari 공유 메뉴에서 ‘홈 화면에 추가’를 누르고 ‘웹 앱으로 열기’를 켠 뒤 추가하세요.</p>
                {qr && <p>홈 화면에서 앱을 열고 QR 아래의 일회용 코드로 승인을 요청하세요. 이미 사용한 코드라면 관리자에게 새 코드를 요청하세요.</p>}
            </div>
            <button type="button" className="desk-button desk-primary min-h-12 w-full"
                onClick={() => dialog.current.close()}>닫기</button>
        </dialog>
    </>;
}
