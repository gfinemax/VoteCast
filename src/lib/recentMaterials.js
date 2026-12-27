import { pageRangeLabel, prepareProgram } from './broadcast.js';

export const recentLimit = 8;

export function localMaterial(file, data, kind) {
    const fileKey = JSON.stringify([kind,file.name,file.size,file.lastModified]);
    return {kind,title:file.name,fileKey,src:URL.createObjectURL(data),page:1};
}

// Only store a reference to a rundown row. Its title, URL and allowed pages
// must come from the current meeting, even when picked from the recent list.
export function rememberMaterial(recent, item) {
    const others = recent.filter(old => {
        if (item.rowId) return old.rowId !== item.rowId;
        return old.src !== item.src && (!item.fileKey || old.fileKey !== item.fileKey);
    });
    return [item,...others].slice(0,recentLimit);
}

export function registeredMaterials(rows,meeting) {
    const byId = new Map(rows.map(row=>[row.id,row]));
    return rows.flatMap(row=>{
        if (!['slides','image'].includes(row.kind)) return [];
        const program = prepareProgram(row,meeting);
        if (!program?.src) return [];
        const parent = byId.get(row.after);
        const context = row.report?.title || row.agenda?.title || row.folderName ||
            parent?.agenda?.title || parent?.folderName || parent?.label || '';
        const pages = program.kind==='slides' ? pageRangeLabel(program.startPage ?? program.page,program.endPage) : '';
        return [{ row, title:row.label || row.title, kind:row.kind, context, pages }];
    });
}
