import { quorumReport } from '@/lib/quorum';

export function QuorumFooter({ stats }) {
    const bar = 'flex h-[9%] w-full shrink-0 items-center justify-evenly border-t border-white/15 bg-[#041334] text-[2cqw] leading-none font-semibold whitespace-nowrap tabular-nums';
    if (!stats?.quorumScope || !stats.totalMembers) {
        return <div className={bar + ' text-amber-300'}>성원 집계 확인 필요</div>;
    }
    const { scope, q, rows } = quorumReport(stats);
    const opening = scope === 'opening';
    const status = opening ? '개의 기준' : '출석 기준';
    const color = met => met ? 'text-emerald-300' : 'text-amber-300';
    const divider = <span aria-hidden="true" className="h-[38%] w-[.1cqw] bg-white/60"/>;
    return <div aria-label="성원 현황" className={bar} style={{fontSize:q.members >= 1000 ? '1.7cqw' : undefined}}>
        <span className={'flex items-center gap-[1.2cqw] font-bold ' + color(q.ready)}>
            <span className="size-[1.3cqw] rounded-full bg-current"/>
            {status} {q.ready ? '충족' : '미달'}
        </span>
        {divider}
        <span>재적 {q.members}명</span>
        {divider}
        <span>{scope === 'election' ? '선거 참여' : '전체 참석'} <b className={color(q.totalMet)}>{q.included}</b> / {q.target}명</span>
        {divider}
        {opening && stats.officerRates ? <span>직접 {q.direct}명 · 그 외 <b className={color(rows[1].met)}>{rows[1].target}명</b> · 임원 선출 <b className={color(rows[2].met)}>{rows[2].target}명</b></span> :
            <span>직접 참석 <b className={color(rows[1].met)}>{q.direct}</b> / {rows[1].target}명</span>}
    </div>;
}

function Meter({ row, members, split }) {
    const { label, count, target, met } = row;
    const percent = n => Math.min(100, 100 * n / (members || 1)) + '%';
    return <div className="grid grid-cols-[15%_1fr_17%] items-center gap-[1.6cqw] text-[2.65cqw] font-bold"
        style={split ? {gridTemplateColumns:'29% 1fr 17%',fontSize:'2.15cqw'} : undefined}>
        <span className="text-left">{label}</span>
        <div className="flex h-[1.85cqw] overflow-hidden rounded-full bg-slate-400/45" aria-hidden="true">
            <div className={met ? 'bg-emerald-300' : 'bg-amber-300'} style={{width:percent(Math.min(count,target))}}/>
            {count > target && <div className="rounded-r-full bg-sky-300" style={{width:percent(count-target)}}/>}
        </div>
        <span className={'whitespace-nowrap text-right ' + (members>=1000?'text-[2cqw]':'')}>
            <b className={met ? 'text-emerald-300' : 'text-amber-200'}>{count}</b>
            <span className={members>=1000?'text-[1.65cqw]':'text-[2.25cqw]'}> / {target}명</span>
        </span>
    </div>;
}

export default function QuorumScreen({ program, stats }) {
    if (!stats) return <p className="text-[4cqw]">성원 현황</p>;
    const { scope, q, rows, message, met } = quorumReport(stats, program.agendaType);
    const election = scope === 'election';
    const dense = rows.length > 2;
    const officerVote = q.rule.agendaDirect && q.directPercent===20;
    const title = officerVote ? '임원 선출' : { opening:'총회', majority:'일반 안건', twoThirds:stats.specialLabel || '특별결의', election:'선거' }[scope];
    return <div className="w-[82%] text-center leading-tight tabular-nums">
        <p className="truncate text-[2.05cqw] text-amber-200">{program.meeting}</p>
        <h1 className="mt-[.45cqw] text-[4.1cqw] font-bold">{title} 성원 현황</h1>
        <div className={dense ? 'my-[1.2cqw]' : 'my-[2.4cqw]'}>
            <div className="flex items-baseline justify-center gap-[1cqw] leading-none">
                <b className={dense ? 'text-[9.5cqw] font-black' : 'text-[11cqw] font-black'}>{q.included}</b>
                <span className="text-[3cqw] font-bold">명 <span className="text-[2.15cqw]">/ 재적 {q.members}명</span></span>
            </div>
            <p className="mt-[1.4cqw] text-[2.1cqw] font-semibold">본인 {q.direct}　·　{q.rule.proxy && !election ? '대리 ' + stats.proxy : '대리 제외'}　·　{election ? '우편투표' : '서면결의서'} {q.rule.written ? stats.fixedAttendanceCount : '제외'}</p>
        </div>
        <p className="mb-[.65cqw] text-right text-[1.65cqw] font-medium">현재 / 기준</p>
        <div className={dense ? 'space-y-[1cqw]' : 'space-y-[2cqw]'}>
            {rows.map(row => <Meter key={row.label} row={row} members={q.members} split={scope==='opening' && stats.officerRates}/>)}
        </div>
        <p className={'mt-[2.4cqw] text-[2.55cqw] font-bold ' + (met ? 'text-emerald-200':'text-amber-200')}>{message}</p>
    </div>;
}
