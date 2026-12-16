import { useEffect, useRef } from 'react';

// The keyboard can resize and pan the visual viewport independently of 100dvh.
export function useDeskViewport() {
    const ref = useRef(null);
    useEffect(() => {
        const desk = ref.current;
        const viewport = window.visualViewport;
        if (!viewport) return;

        function resize() {
            // Leave pinch zoom and panning to the browser.
            if (viewport.scale !== 1) return;
            desk.style.height = viewport.height + 'px';
            desk.style.top = viewport.offsetTop + 'px';
            const input = document.activeElement;
            if (input?.tagName === 'INPUT' && desk.contains(input)) {
                input.scrollIntoView({ block: 'nearest' });
            }
        }

        resize();
        viewport.addEventListener('resize', resize);
        viewport.addEventListener('scroll', resize);
        window.addEventListener('pageshow', resize);
        return () => {
            viewport.removeEventListener('resize', resize);
            viewport.removeEventListener('scroll', resize);
            window.removeEventListener('pageshow', resize);
        };
    }, []);
    return ref;
}
