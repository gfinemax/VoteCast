'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Trash2, Upload } from 'lucide-react';
import { certificateSeal } from '@/lib/votecastRepository';

async function readSeal(file) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 3 * 1024 * 1024) {
        throw new Error('3MB 이하의 PNG, JPG, WebP 이미지를 선택하세요.');
    }
    const image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
        reader.readAsDataURL(file);
    });
    const probe = new Image();
    probe.src = image;
    try { await probe.decode(); }
    catch { throw new Error('이미지를 열 수 없습니다. 파일을 확인하세요.'); }
    return image;
}

export function useCertificateSeal(confirmation) {
    const savedId = confirmation?.sealId ?? null;
    const [data, setData] = useState(null);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const sequence = useRef(null);

    const load = useCallback(async () => {
        const seq = Symbol();
        sequence.current = seq;
        setWorking(true);
        setError('');
        setNotice('');
        try {
            const result = await certificateSeal('read', { savedId });
            if (seq === sequence.current) setData({ ...result, savedId });
        } catch (e) {
            if (seq === sequence.current) setError(e.message);
        } finally {
            if (seq === sequence.current) setWorking(false);
        }
    }, [savedId]);

    useEffect(() => {
        const start = window.setTimeout(load, 0);
        return () => {
            window.clearTimeout(start);
            sequence.current = null;
        };
    }, [load]);

    const ready = data?.savedId === savedId && !working && !error;
    const id = data?.id ?? null;
    const change = async file => {
        if (!ready) return;
        if (id && !window.confirm(file
            ? '기본 직인을 교체할까요? 이미 저장한 확인서의 직인은 유지됩니다.'
            : '기본 직인을 삭제할까요? 새 확인서에는 직인이 표시되지 않습니다. 기존 확인서의 직인은 유지됩니다.')) return;
        const seq = Symbol();
        sequence.current = seq;
        setWorking(true);
        setNotice('');
        try {
            const image = file ? await readSeal(file) : null;
            if (seq !== sequence.current) return;
            const result = await certificateSeal(file ? 'save' : 'delete', { expectedId: id, image, savedId });
            if (seq !== sequence.current) return;
            setData({ ...result, savedId });
            setNotice(file ? '기본 직인을 저장했습니다.' : '기본 직인을 삭제했습니다.');
        } catch (e) {
            if (seq === sequence.current) setError(e.message);
        } finally {
            if (seq === sequence.current) setWorking(false);
        }
    };
    const printImage = confirmation ? (savedId && savedId === id ? data?.image : data?.savedImage) : data?.image;
    return { id, image: data?.image, printImage: data?.savedId === savedId ? printImage : null,
        differs: !!confirmation && savedId !== id, ready, working, error, notice, change, load };
}

const button = 'inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50';

export default function CertificateSeal({ seal, onApply, isSaving }) {
    const input = useRef(null);
    const disabled = isSaving || !seal.ready;
    return <section aria-label="직인 관리" className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
        <div className="flex items-center justify-between">
            <h4 className="font-bold text-slate-900">기본 직인</h4>
            <button type="button" onClick={seal.load} disabled={seal.working || isSaving}
                className="flex items-center gap-1 text-slate-600 hover:text-blue-700">
                <RefreshCw size={12}/> 다시 불러오기
            </button>
        </div>
        <div className="flex items-center gap-3">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
                {seal.image ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={seal.image} alt="현재 기본 직인" className="max-h-full max-w-full object-contain"/>
                ) : <span className="text-slate-500">{seal.ready ? '미등록' : '—'}</span>}
            </div>
            <div className="space-y-1.5">
                <p className="leading-relaxed">새 확인서에 자동으로 적용됩니다.</p>
                <div className="flex flex-wrap gap-1.5">
                    <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="직인 파일 선택"
                        onChange={event => {
                            const file = event.target.files?.[0];
                            event.target.value = '';
                            if (file) seal.change(file);
                        }}/>
                    <button type="button" className={button} disabled={disabled} onClick={() => input.current.click()}>
                        <Upload size={13}/>{seal.id ? '교체' : '직인 등록'}
                    </button>
                    {seal.id && <button type="button" className={button + ' !text-rose-700'} disabled={disabled}
                        onClick={() => seal.change(null)}><Trash2 size={13}/>삭제</button>}
                </div>
            </div>
        </div>
        <p className="text-[11px] text-slate-500">PNG · JPG · WebP / 최대 3MB</p>
        {seal.error ? <p role="alert" className="text-rose-700">{seal.error}</p>
            : <p role="status" className="text-emerald-800">{seal.working ? '직인 처리 중…' : seal.notice}</p>}
        {seal.ready && seal.differs && <div className="space-y-2 border-t border-slate-200 pt-2">
            <p className="leading-relaxed">{seal.printImage
                ? '이 확인서는 저장 당시의 직인으로 인쇄됩니다.'
                : '이 확인서는 직인 없이 저장되어 있습니다.'}</p>
            <button type="button" disabled={disabled} className={button + ' w-full !text-blue-700'} onClick={() => onApply(seal.id)}>
                {seal.id ? '이 확인서에 기본 직인 적용' : '이 확인서에서도 직인 제거'}
            </button>
        </div>}
    </section>;
}
