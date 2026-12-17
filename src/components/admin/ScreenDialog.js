'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import ProgramScreen from '@/components/ProgramScreen';

export default function ScreenDialog({ program, preview, stats, close }) {
    const ref = useRef(null);
    const title = preview ? '다음 화면 미리보기' : '현재 송출 화면';
    useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
    }, []);

    return <dialog ref={ref} className="m-auto w-[min(94vw,146dvh)] rounded-xl bg-slate-950 p-3 text-white"
        aria-label={title} aria-modal="true" onCancel={close}>
        <div className="vc-row mb-2 justify-between text-sm font-semibold">{title}<button aria-label="닫기" onClick={close}><X size={20}/></button></div>
        <div className="aspect-video"><ProgramScreen program={program} stats={stats} preview={preview}/></div>
    </dialog>;
}
