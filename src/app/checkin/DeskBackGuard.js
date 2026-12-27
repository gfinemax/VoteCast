import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { protectDeskHistory } from './deskHistory';

const mobile = '(pointer: coarse), (max-width: 767px)';

export default function DeskBackGuard({ onBack, dialogOpen, issuing }) {
    const prompt = useRef(null);
    const [hasPrevious, setHasPrevious] = useState(false);
    const handleBack = useEffectEvent(previous => {
        if (onBack()) return true;
        setHasPrevious(previous);
        prompt.current.showModal();
        return false;
    });

    useEffect(() => {
        if (!window.matchMedia(mobile).matches) return;
        const dialog = prompt.current;
        return protectDeskHistory(window, handleBack, () => dialog.close());
    }, []);

    useEffect(() => {
        if (!dialogOpen || !window.matchMedia(mobile).matches) return;
        function warn(event) {
            event.preventDefault();
            event.returnValue = true;
        }
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dialogOpen]);

    return <dialog ref={prompt} aria-labelledby="desk-exit-title"
        onCancel={event => { event.preventDefault(); window.history.forward(); }}
        className="m-auto w-[90vw] max-w-sm rounded-2xl bg-white p-5 text-slate-950 shadow-xl backdrop:bg-slate-950/55">
        <h2 id="desk-exit-title" className="text-lg font-bold">
            {issuing ? '선거용지 교부' : '출석 접수'} 화면을 나갈까요?
        </h2>
        <p className="mt-2 break-keep text-sm leading-6 text-slate-700">
            {hasPrevious ? '이전 페이지로 이동해도 저장된 기록은 유지됩니다.' : '이전 페이지가 없습니다. 나가려면 스마트폰 홈 화면으로 이동하세요.'}
        </p>
        <div className="mt-5 flex gap-2">
            <button className="desk-button desk-primary min-h-12 flex-1" onClick={() => window.history.forward()}>
                {issuing ? '교부 계속하기' : '접수 계속하기'}
            </button>
            {hasPrevious && <button className="desk-button desk-secondary min-h-12 flex-1"
                onClick={() => window.history.back()}>이전 페이지로</button>}
        </div>
    </dialog>;
}
