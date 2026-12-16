import { useState } from 'react';
import { Check, FileText, Search, User, Users } from 'lucide-react';
import { rosterView } from './deskView';

const types = {
    direct: [User, '본인', 'bg-emerald-100 text-emerald-800'],
    proxy: [Users, '대리', 'bg-sky-100 text-sky-800'],
    written: [FileText, '서면결의', 'bg-indigo-100 text-indigo-800'],
    onsite: [Check, '직접투표', 'bg-amber-100 text-amber-800'],
    mail: [Check, '우편투표', 'bg-orange-100 text-orange-800'],
};

function Badge({ type }) {
    if (!types[type]) return null;
    const [Icon, label, tone] = types[type];
    return <span className={'inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-xs font-bold ' + tone}>
        <Icon size={14} aria-hidden />{label}
    </span>;
}

export default function DeskRoster({
    members, records, electionModes, hasElection, enabled, canRegister, onCreate, onEdit,
    search, onSearch, onFocus, receipt, dialogOpen,
}) {
    const [filter, setFilter] = useState('all');
    const { visible, searching } = rosterView(members, records, filter, search);
    // A saved desk record can include an election-only participant excluded from quorum.
    const tabs = [
        ['all', '전체', members.length],
        ['pending', '미접수', members.length - records.size],
        ['done', '접수완료', records.size],
    ];

    return <main inert={dialogOpen} className="flex min-h-0 w-full flex-1 flex-col">
        <div className="shrink-0 border-b border-slate-200 bg-white">
            <div className="mx-auto max-w-4xl px-3 pt-1">
                <form role="search" className="relative" onSubmit={event => {
                    event.preventDefault();
                    event.currentTarget.elements.namedItem('memberSearch').blur();
                }}>
                    <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" size={18} />
                    <input
                        className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-base text-slate-900 outline-none placeholder:text-slate-500 focus:border-emerald-600 focus:ring-1 focus:ring-emerald-600"
                        type="search" name="memberSearch" enterKeyHint="search"
                        autoComplete="off" autoCorrect="off"
                        aria-label="조합원 번호, 성명 또는 대리인 검색" placeholder="조합원 번호 또는 성명"
                        value={search} onFocus={onFocus} onChange={event => onSearch(event.target.value)}
                        disabled={!enabled}
                    />
                    {receipt && <div role="status" className="pointer-events-none absolute inset-0 flex items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800">
                        {receipt}
                    </div>}
                </form>
                {searching ? (
                    <div className="flex min-h-11 items-center justify-between text-sm font-bold text-slate-700">
                        <span role="status">전체 명단 검색 · {visible.length}명</span>
                        <button className="min-h-11 px-2 text-emerald-700" onClick={() => onSearch('')}>검색 지우기</button>
                    </div>
                ) : (
                    <div role="group" aria-label="접수 상태" className="desk-tabs mt-1 grid grid-cols-3">
                        {tabs.map(([id, label, count]) => (
                            <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}
                                className="min-h-11 border-b-[3px] border-transparent text-[clamp(12px,3.6vw,15px)] font-bold text-slate-700 aria-pressed:border-emerald-700 aria-pressed:text-emerald-700">
                                {label} {count}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </div>
        <div key={searching ? 'search-' + search : filter} className="mx-auto min-h-0 w-full max-w-4xl flex-1 space-y-1.5 overflow-y-auto overscroll-contain p-2">
            {!visible.length && <p role="status" className="py-6 text-center text-sm text-slate-600">
                {searching ? '일치하는 조합원이 없습니다.' : filter === 'pending' ? '미접수 조합원이 없습니다.'
                    : filter === 'done' ? '접수된 조합원이 없습니다.' : '표시할 조합원이 없습니다.'}
            </p>}
            {visible.map(member => {
                const record = records.get(member.id);
                const proxy = (!record || record.type === 'proxy') && (record?.proxy_name || member.proxy);
                return <div key={member.id} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1 shadow-sm sm:gap-4 sm:px-4 sm:py-2">
                    <span className={'min-w-[3ch] max-w-[23%] border-r border-slate-300 pr-2 text-lg font-black leading-tight tabular-nums [overflow-wrap:anywhere] sm:pr-4 ' + (record ? 'text-emerald-700' : 'text-slate-600')}>
                        {member.unit}
                    </span>
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <div className="text-base font-bold leading-tight text-slate-900">{member.name}</div>
                        {proxy && <div className="text-xs text-slate-600">대리인 {proxy}
                            {hasElection && <span className="block font-bold text-red-700">선거권 없음</span>}
                        </div>}
                    </div>
                    {record && <div className="flex w-[24%] min-w-20 flex-col items-start gap-1 sm:flex-row sm:flex-wrap">
                        <Badge type={record.type} />
                        {hasElection && <Badge type={electionModes.get(member.id)} />}
                    </div>}
                    <button
                        aria-label={member.unit + (record ? ' 접수 수정' : ' 접수')}
                        onClick={() => record ? onEdit(member, record) : onCreate(member)}
                        disabled={!canRegister}
                        className={'min-h-11 min-w-14 shrink-0 rounded-lg px-2 text-sm font-bold disabled:opacity-40 sm:min-w-20 ' +
                            (record ? 'border border-slate-400 text-slate-700 active:bg-slate-100' : 'bg-emerald-700 text-white active:bg-emerald-800')}>
                        {record ? '수정' : '접수'}
                    </button>
                </div>;
            })}
        </div>
    </main>;
}
