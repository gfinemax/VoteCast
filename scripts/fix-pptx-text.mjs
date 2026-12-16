// Compatibility fixes for pptx-browser 4.1.5. Remove once corrected upstream.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('render.js', import.meta.resolve('pptx-browser'));
const source = readFileSync(file, 'utf8');
let output = source;
for (const [broken, fixed] of [
    // defRPr is declared later. The shape error handler drops the entire paragraph on error.
    ['const bullet = pPr ? parseBullet(pPr, defRPr,', "const bullet = pPr ? parseBullet(pPr, g1(pPr, 'defRPr'),"],
    // getRunColorInherited already returns CSS. Converting it twice leaves the background color.
    ["ctx.fillStyle = c ? colorToCss(c) : '#000000';", "ctx.fillStyle = c || '#000000';"]
]) {
    output = output.replace(broken, fixed);
    if (!output.includes(fixed)) throw new Error('Check PowerPoint rendering after updating pptx-browser.');
}
if (output !== source) writeFileSync(file, output);
