import test from 'node:test';
import assert from 'node:assert/strict';
import { createMaterialRefresh } from '../src/lib/materialSync.js';
import { pdfErrorMessage } from '../src/lib/pdfErrors.js';

test('a burst while reading presentation settings also refreshes the parent folders after the last save', async () => {
    const refresh = createMaterialRefresh();
    let version = 1;
    const calls = [];
    const status = [];
    const sync = () => refresh(
        async () => { calls.push('cues' + version); return {}; },
        async () => { calls.push('folders' + version); return { agendas: [] }; },
        change => status.push(change)
    );
    const first = sync();
    version++;
    assert.equal(first, sync());
    version++;
    assert.equal(first, sync());
    assert.equal(await first, true);
    assert.deepEqual(calls, ['cues1','folders1','cues3','folders3']);
    assert.equal(status.length, 2);
    assert.equal(status[0].busy, true);
    assert.ok(status[1].checkedAt);
    assert.equal(status[1].busy, false);
});

test('partial presentation reads retain the last successful time and can be retried', async () => {
    const refresh = createMaterialRefresh();
    const state = {checkedAt: 123};
    const report = patch => Object.assign(state, patch);
    const success = async () => ({agendas: []});
    const failure = async () => null;
    for (const [read, folders] of [[success, failure], [failure, success], [success, async () => { throw Error(); }]]) {
        assert.equal(await refresh(read, folders, report), false);
        assert.deepEqual(state, {checkedAt:123, busy:false, failed:true});
    }
    assert.equal(await refresh(success, success, report), true);
    assert.ok(state.checkedAt > 123);
    assert.equal(state.failed, false);
});

test('PDF errors distinguish access, missing files, format and connectivity without leaking URLs', () => {
    for (const [error, expected] of [
        [{status:403}, /권한/], [{status:404}, /찾을 수/], [{status:503}, /서버/],
        [{name:'TimeoutError'}, /시간/], [{name:'InvalidPDFException'}, /손상/],
        [{name:'PasswordException'}, /암호/], [{name:'TypeError'}, /네트워크/],
        [{name:'UnknownErrorException'}, /원본/]
    ]) {
        const message = pdfErrorMessage({...error, message:'https://example.test/file?token=secret'});
        assert.match(message, expected);
        assert.doesNotMatch(message, /https|secret/);
    }
    assert.match(pdfErrorMessage(new TypeError(), false), /연결이 끊겼습니다/);
});
