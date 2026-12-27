// Keep one same-URL step for the whole desk, including QR session remounts.
// Arm it on interaction so the browser can honor it on a swipe or system Back.
export function protectDeskHistory(win, handleBack, resume) {
    const { history, location } = win;
    const url = location.href;
    const marker = history.state?.voteCastDesk;
    let active = marker?.step === 'roster';
    let id = marker?.id;

    function arm() {
        if (active || location.href !== url) return;
        id = Date.now();
        const state = history.state;
        history.replaceState({ ...state, voteCastDesk: { id, step: 'exit' } }, '');
        history.pushState({ ...state, voteCastDesk: { id, step: 'roster' } }, '');
        active = true;
    }

    function traverse(event) {
        const desk = event.state?.voteCastDesk;
        if (location.href !== url || !desk || desk.id !== id) return;
        if (desk.step === 'roster') {
            active = true;
            resume();
        } else if (active && desk.step === 'exit') {
            // Stay on the exit step while the operator chooses. Never push
            // entries from popstate or intercept a trip to another page.
            if (handleBack(history.length > 2)) history.forward();
        }
    }

    // Scrolling can cancel pointerup on touch screens.
    const interactions = ['pointerup', 'touchend', 'click', 'keydown'];
    for (const type of interactions) win.addEventListener(type, arm, { capture: true, passive: true });
    win.addEventListener('popstate', traverse);
    return () => {
        for (const type of interactions) win.removeEventListener(type, arm, true);
        win.removeEventListener('popstate', traverse);
    };
}
