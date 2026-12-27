import test from 'node:test';
import assert from 'node:assert/strict';
import { protectDeskHistory } from '../src/app/checkin/deskHistory.js';

function browser(previous = true) {
    const win = new EventTarget();
    win.location = { href: 'https://example.com/desk' };
    const entries = previous ? [null] : [];
    let index = entries.length;
    entries.push({ __NA: true, route: 'desk' });
    function move(delta) {
        if (index + delta < 0 || index + delta >= entries.length) return;
        index += delta;
        win.dispatchEvent(Object.assign(new Event('popstate'), { state: entries[index] }));
    }
    win.history = {
        get state() { return entries[index]; },
        get length() { return entries.length; },
        replaceState(state) { entries[index] = state; },
        pushState(state) { entries.splice(++index, Infinity, state); },
        back() { move(-1); },
        forward() { move(1); }
    };
    return win;
}

test('one mobile desk step survives repeated Back, form changes and QR remounts', () => {
    const win = browser();
    let handled = 0;
    const mount = () => protectDeskHistory(win, () => ++handled, () => {});
    const stop = mount();
    assert.equal(win.history.length, 2);
    win.dispatchEvent(new Event('touchend'));
    win.dispatchEvent(new Event('click'));
    assert.equal(win.history.state.__NA, true);
    assert.equal(win.history.length, 3);
    win.history.back();
    win.history.back();
    assert.equal(handled, 2);
    stop();
    const cleanup = mount();
    win.dispatchEvent(new Event('keydown'));
    win.history.back();
    assert.equal(handled, 3);
    assert.equal(win.history.length, 3);
    cleanup();
    win.history.back();
    assert.equal(handled, 3);
    assert.equal(win.history.state.route, 'desk');
});

test('exit confirmation allows resuming, leaving, and direct QR entry without a previous page', () => {
    for (const previous of [true, false]) {
        const win = browser(previous);
        const prompts = [];
        let resumed = 0;
        protectDeskHistory(win, canLeave => {
            prompts.push(canLeave);
            return false;
        }, () => resumed++);
        win.dispatchEvent(new Event('click'));
        win.history.back();
        assert.deepEqual(prompts, [previous]);
        assert.equal(resumed, 0);
        win.history.forward();
        assert.equal(resumed, 1);
        win.history.back();
        win.history.back();
        assert.deepEqual(prompts, [previous, previous]);
        if (previous) assert.equal(win.history.state, null);
    }
});

test('leaving the desk route never forwards the browser back into check-in', () => {
    const win = browser();
    protectDeskHistory(win, assert.fail, assert.fail);
    win.dispatchEvent(new Event('pointerup'));
    win.location.href = 'https://example.com/login';
    win.history.back();
    assert.equal(win.history.state.voteCastDesk.step, 'exit');
});
