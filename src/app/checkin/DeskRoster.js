import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, FileText, Search, User, Users } from 'lucide-react';
import { electionIssueLabel } from '@/lib/paperIssue';
import { buildRosterSearch, rosterView } from './deskView';

const types = {
    direct: [User, '본인', 'bg-emerald-100 text-emerald-800'],
    proxy: [Users, '대리', 'bg-sky-100 text-sky-800'],
    written: [FileText, '서면결의', 'bg-violet-100 text-violet-800'],
    onsite: [Check, '직접투표', 'bg-amber-100 text-amber-800'],
    mail: [Check, '우편투표', 'bg-orange-100 text-orange-800'],
};

function Badge({ type, paperDesk }) {
    if (!types[type]) return null;
    const [Icon, label, tone] = types[type];
    return <span className={'inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs font-bold min-[375px]:text-[13px] ' + tone}>
        <Icon size={16} aria-hidden />{paperDesk && type==='direct'?'직접':label}
    </span>;
}

const MemberRow = memo(function MemberRow({ paperDesk, member, record, hasElection, electionMode, canRegister, onEdit, onCreate }) {
    const proxy = !record ? member.proxy : record.type === 'proxy' && (record.proxy_name?.trim() || '성명 미입력');
    return <div className="desk-row flex items-center gap-2 py-1.5 min-[375px]:gap-3 min-[375px]:px-1 sm:gap-5 sm:px-4 sm:py-2">
        <span className="min-w-[3ch] max-w-[22%] text-base font-semibold leading-tight text-slate-600 tabular-nums [overflow-wrap:anywhere] min-[375px]:text-lg">
            {member.unit}
        </span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className="text-base font-bold leading-tight text-slate-950 min-[375px]:text-lg">{member.name}</div>
            {proxy && <div className="mt-0.5 text-xs text-slate-600">대리인 {proxy}
                {hasElection && <span className="block font-bold text-red-700">{paperDesk ? '대리인 교부 불가' : '선거권 없음'}</span>}
            </div>}
        </div>
        {record && <div className="flex w-[30%] min-w-20 flex-col items-start gap-1 sm:flex-row sm:flex-wrap">
            <Badge paperDesk={paperDesk} type={record.type} />
            {paperDesk && record.type==='direct' && (record.has_election || record.ballot_issued) &&
                <small className="text-xs text-slate-700">선거 {electionIssueLabel(record)}</small>}
            {hasElection && !(paperDesk && record.type==='direct') && <Badge type={electionMode} />}
        </div>}
        <button
            aria-label={member.unit + (record ? paperDesk?' 접수 확인':' 접수 수정' : ' 접수')}
            onClick={() => record ? onEdit(member, record) : onCreate(member)}
            disabled={!canRegister}
            className={'desk-button min-h-11 w-[22%] min-w-14 max-w-24 shrink-0 text-sm min-[375px]:text-base ' +
                (record ? 'desk-secondary' : 'desk-primary')}>
            {record ? paperDesk?'확인':'수정' : '접수'}
        </button>
    </div>;
});

function DeskRoster({
    members, records, electionModes, hasElection, enabled, canRegister, onCreate, onEdit,
    paperDesk, search, onSearch, onFocus, receipt, dialogOpen,
}) {
    const [filter, setFilter] = useState('all');
    const list = useRef(null);
    const searchInput = useRef(null);
    useLayoutEffect(() => {
        if (paperDesk && receipt && !dialogOpen) searchInput.current?.focus({preventScroll:true});
    }, [receipt, dialogOpen, paperDesk]);
    useLayoutEffect(() => {
        list.current.scrollTop = 0;
    }, [search, filter]);
    const hasQuery = !!search;
    const index = useMemo(() => hasQuery ? buildRosterSearch(members, records) : null, [members, records, hasQuery]);
    const { visible, searching } = useMemo(() => rosterView(members, records, filter, search, index),
        [members, records, filter, search, index]);
    // A saved desk record can include an election-only participant excluded from quorum.
    const tabs = [
        ['all', '전체', members.length],
        ['pending', '미접수', members.length - records.size],
        ['done', '접수완료', records.size],
    ];

    return <main inert={dialogOpen} className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-2.5 pb-2">
        <div className="desk-search shrink-0 py-3">
            <form role="search" className="relative" onSubmit={event => {
                event.preventDefault();
                event.currentTarget.elements.namedItem('memberSearch').blur();
            }}>
                <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" size={20} />
                <input
                    className="h-12 w-full rounded-[14px] border border-slate-300 bg-white pl-10 pr-3 text-base text-slate-900 shadow-xs outline-none placeholder:text-slate-500 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
                    ref={searchInput} type="search" name="memberSearch" enterKeyHint="search"
                    autoComplete="off" autoCorrect="off"
                    aria-label="조합원 번호, 성명 또는 대리인 검색" placeholder="조합원 번호 또는 성명"
                    value={search} onFocus={onFocus} onChange={event => onSearch(event.target.value)}
                    disabled={!enabled}
                />
                {receipt && <div role="status" className="pointer-events-none absolute inset-0 flex items-center rounded-[14px] border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800">
                    {receipt}
                </div>}
            </form>
            {searching ? (
                <div className="flex min-h-11 items-center justify-between px-1 text-sm font-bold text-slate-700">
                    <span role="status">전체 명단 검색 · {visible.length}명</span>
                    <button className="min-h-11 px-2 text-emerald-700" onClick={() => onSearch('')}>검색 지우기</button>
                </div>
            ) : (
                <div role="group" aria-label="접수 상태" className="desk-tabs mt-3 grid grid-cols-3 rounded-2xl border border-slate-200 bg-slate-200/75 p-1">
                    {tabs.map(([id, label, count]) => (
                        <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}
                            className="min-h-11 rounded-xl text-[clamp(12px,3.8vw,16px)] font-bold text-slate-700 aria-pressed:bg-white aria-pressed:text-emerald-900">
                            {label} {count}
                        </button>
                    ))}
                </div>
            )}
        </div>
        <div ref={list} className="min-h-0 divide-y divide-slate-200 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white px-2 shadow-xs">
            {!visible.length && <p role="status" className="py-6 text-center text-sm text-slate-600">
                {searching ? '일치하는 조합원이 없습니다.' : filter === 'pending' ? '미접수 조합원이 없습니다.'
                    : filter === 'done' ? '접수된 조합원이 없습니다.' : '표시할 조합원이 없습니다.'}
            </p>}
            {visible.map(member => <MemberRow paperDesk={paperDesk} key={member.id} member={member} record={records.get(member.id)}
                hasElection={hasElection} electionMode={electionModes.get(member.id)}
                canRegister={canRegister} onCreate={onCreate} onEdit={onEdit}/>)}
        </div>
    </main>;
}

export default memo(DeskRoster);
