import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

const asset = path => readFile(new URL('../public' + path, import.meta.url));

test('home screen entries always reopen their own desk without a QR token or meeting data', async () => {
    for (const path of ['/desk', '/checkin']) {
        const app = JSON.parse(await asset(path + '.webmanifest'));
        assert.equal(app.id, path);
        assert.equal(app.start_url, path);
        assert.ok(path.startsWith(app.scope));
        assert.equal(app.display, 'standalone');
        assert.equal(app.short_name, '출석접수');
        for (const size of [192, 512]) {
            const icon = app.icons.find(icon => icon.sizes === size + 'x' + size && !icon.purpose);
            assert.equal(icon.type, 'image/png');
            await checkIcon(icon.src, size);
        }
    }
    await checkIcon('/attendance-180.png', 180);
});

async function checkIcon(path, size) {
    const data = await asset(path);
    assert.equal(data.toString('ascii', 1, 4), 'PNG');
    assert.equal(data.readUInt32BE(16), size);
    assert.equal(data.readUInt32BE(20), size);
}
