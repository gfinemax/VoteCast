import { Check, ClipboardList } from 'lucide-react';

export default function CountingList({ meeting, work, live, connected, onSelect }) {
    const items = meeting?.items || [];
    return <aside className="vc-rundown" aria-label="개표 안건">
        <div className="vc-row px-4 py-3">
            <h2 className="mr-auto text-lg font-semibold">개표 안건</h2>
            <span className="text-xs text-slate-600">확정 {items.filter(item => item.vote_snapshot).length} / {items.length}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
            {items.map(item => (
                <button key={item.id} type="button" onClick={() => onSelect(item.id)}
                    aria-pressed={item === work}
                    className={'vc-group w-full py-2 text-left' + (item === work ? ' vc-selected' : '')}>
                    <ClipboardList size={16}/>
                    <span className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">{item.title}</span>
                    {item.vote_snapshot && <Check size={16} className="text-emerald-700" aria-label="결과 확정" role="img"/>}
                    {connected && live.agendaId === item.id && <span className="vc-live-tag">LIVE</span>}
                </button>
            ))}
            {!items.length && <p className="p-3 text-sm text-slate-600">개표할 안건이 없습니다.</p>}
        </div>
        <p className="border-t border-slate-200 p-4 text-xs leading-5 text-slate-600">
            개표 안건을 선택해도 송출 화면과 다른 단말의 작업 안건은 유지됩니다.
        </p>
    </aside>;
}
