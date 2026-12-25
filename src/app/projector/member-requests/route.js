import { readFile } from 'node:fs/promises';
import { createDecipheriv } from 'node:crypto';
import path from 'node:path';

// The /projector middleware limits both files to administrators and projector accounts.
export async function GET(request) {
    const editable = request.nextUrl.searchParams.get('format') === 'pptx';
    const file = editable ? 'member-requests-2026.pptx' : 'member-requests-2026.pdf';
    const key = process.env.MEMBER_REQUESTS_2026_KEY;
    if (!key) return new Response(null, {status:503,headers:{'Cache-Control':'no-store'}});
    const packed = editable
        ? await readFile(path.join(process.cwd(), 'guide/member-requests-2026.pptx.enc'))
        : await readFile(path.join(process.cwd(), 'guide/member-requests-2026.pdf.enc'));
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key,'base64'), packed.subarray(0,12));
    decipher.setAAD(Buffer.from(file));
    decipher.setAuthTag(packed.subarray(12,28));
    const data = Buffer.concat([decipher.update(packed.subarray(28)),decipher.final()]);
    return new Response(data, {headers:{
        'Cache-Control':'private, no-store',
        'Content-Type':editable ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'application/pdf',
        'Content-Length':String(data.length),
        'Content-Disposition':(editable ? 'attachment' : 'inline')+'; filename="'+file+'"'
    }});
}
