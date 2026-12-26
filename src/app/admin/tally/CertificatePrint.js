'use client';

import { useEffect, useRef } from 'react';
import './certificate-print.css';

export function CertificateSheet({ number, children, draft }) {
    return (
        <div className="certificate-sheet">
            {draft && <span className="certificate-watermark" aria-hidden="true">테스트용</span>}
            <div className="certificate-content">{children}</div>
            <footer className="flex justify-between border-t border-slate-300 pt-2 text-xs text-slate-500">
                <span>대방동지역주택조합 · 선거관리위원회 투표결과 확인서</span>
                {draft && <strong className="text-amber-900">테스트용 · 미확정</strong>}
                <span>{number} / 3</span>
            </footer>
        </div>
    );
}

// Measure at the actual print width. Zoom reflows wrapped titles and remarks,
// so find the largest scale that leaves the footer clear on each sheet.
function fitSheet(sheet) {
    const content = sheet.querySelector('.certificate-content');
    const limit = sheet.querySelector('footer').offsetTop - 16;
    content.style.removeProperty('zoom');
    if (content.getBoundingClientRect().height <= limit) return;

    let low = 1;
    let high = 100;
    while (high - low > 1) {
        const scale = Math.floor((low + high) / 2);
        content.style.zoom = scale + '%';
        if (content.getBoundingClientRect().height <= limit) low = scale;
        else high = scale;
    }
    content.style.zoom = low + '%';
}

export function useCertificatePrint() {
    const printArea = useRef(null);
    useEffect(() => {
        const area = printArea.current;
        const prepare = () => {
            area.dataset.printing = 'true';
            area.querySelectorAll('.certificate-sheet').forEach(fitSheet);
        };
        const restore = () => {
            delete area.dataset.printing;
            area.querySelectorAll('.certificate-content').forEach(el => el.style.removeProperty('zoom'));
        };
        window.addEventListener('beforeprint', prepare);
        window.addEventListener('afterprint', restore);
        return () => {
            window.removeEventListener('beforeprint', prepare);
            window.removeEventListener('afterprint', restore);
        };
    }, []);
    return printArea;
}
