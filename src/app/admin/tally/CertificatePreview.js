'use client';

import { Eye, Plus, Printer, Save, Trash2 } from 'lucide-react';
import { approvalReportRows } from '@/lib/jointApproval';
import CertificateSeal, { useCertificateSeal } from '@/components/admin/CertificateSeal';
import { CertificateSheet, useCertificatePrint } from './CertificatePrint';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { formatKoreanDate } from '@/lib/tallyCalculations';
import { formatNumber } from './formatNumber';

function CertificateResults({ rows, election = false, offset = 0 }) {
    return (
        <section className="certificate-results mt-7">
            <h2 className="border-b-2 border-slate-900 pb-2 text-base font-black">
                {election ? '임원 선거 투표 결과' : '일반 안건 의결 결과'}{offset > 0 && ' (계속)'}
            </h2>
            <table className="mt-3 w-full border-collapse text-center text-sm table-fixed">
                <thead>
                    <tr className="bg-slate-50">
                        <th className={`border border-slate-400 px-2 py-2 ${election ? 'w-[43%]' : 'w-[55%]'}`}>
                            {election ? '후보자/선거' : '안건'}
                        </th>
                        <th className="border border-slate-400 px-1 py-2 w-[8%]">출석</th>
                        <th className="border border-slate-400 px-1 py-2 w-[8%]">{election ? '득표/찬성' : '찬성'}</th>
                        <th className="border border-slate-400 px-1 py-2 w-[8%]">{election ? '미선택/반대' : '반대'}</th>
                        <th className="border border-slate-400 px-1 py-2 w-[8%]">무효</th>
                        <th className="border border-slate-400 px-2 py-2 w-[13%]">결과</th>
                        {election && <th className="border border-slate-400 px-2 py-2 w-[12%]">비고</th>}
                    </tr>
                </thead>
                <tbody>
                    {rows.flatMap((r,index)=>approvalReportRows(r).map(result=>(
                        <tr key={result.key??result.id}>
                            <td className="border border-slate-400 px-2 py-2 text-left">
                                {election || r.final.candidates ? <strong>{result.title}</strong> : `제${offset + index + 1}호 ${result.title}`}
                                <div className="mt-1 text-xs text-slate-600">{result.thresholdLabel}</div>
                                {!election && result.resultReason?.trim() && (
                                    <div className="mt-1 whitespace-pre-line text-xs text-slate-700">{result.resultReason}</div>
                                )}
                            </td>
                            <td className="border border-slate-400 px-2 py-2">{formatNumber(result.attendanceCount)}명</td>
                            <td className="border border-slate-400 px-2 py-2">{formatNumber(result.final.yes)}표</td>
                            <td className="border border-slate-400 px-2 py-2">{formatNumber(result.final.no)}표</td>
                            <td className="border border-slate-400 px-2 py-2">{formatNumber(result.final.abstain)}표</td>
                            <td className="border border-slate-400 px-2 py-2 font-bold whitespace-pre-line">
                                {result.result === '유회 (성원 미달)' ? '유회\n(성원 미달)' : result.result}
                            </td>
                            {election && (
                                <td className="border border-slate-400 px-2 py-2 text-center text-xs leading-relaxed">{result.resultReason || '-'}</td>
                            )}
                        </tr>
                    )))}
                    {rows.length === 0 && (
                        <tr>
                            <td colSpan={election ? 7 : 6} className="border border-slate-400 px-2 py-4 text-slate-400">
                                일반 의결 안건이 없습니다.
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>
        </section>
    );
}

export default function CertificatePreview({
    audit,
    finalResults,
    sourceType,
    meetingDetails,
    setMeetingDetails,
    committeeMembers,
    setCommitteeMembers,
    onApplySeal,
    confirmation,
    onPrint,
    onSave,
    isSaving
}) {
    const updateCommitteeMember = (index, field, value) => {
        setCommitteeMembers((prev) => prev.map((member, currentIndex) => (
            currentIndex === index ? { ...member, [field]: value } : member
        )));
    };

    const addCommitteeMember = () => {
        setCommitteeMembers((prev) => [
            ...prev,
            { role: '선거관리위원', name: '' }
        ]);
    };

    const removeCommitteeMember = (index) => {
        if (index === 0) return;
        setCommitteeMembers((prev) => prev.filter((_, currentIndex) => currentIndex !== index));
    };

    const standardResults = finalResults.filter((r) => !r.isElection);
    const electionResults = finalResults.filter((r) => r.isElection);
    const hasElection = electionResults.length > 0;
    const printArea = useCertificatePrint();
    // Leave space for the meeting and attendance tables above the first results.
    const firstCount = finalResults.length > 14 ? Math.round(finalResults.length / 3) : 0;
    const firstStandard = Math.min(standardResults.length, firstCount);
    const firstElection = firstCount - firstStandard;
    const electionMailMemberIds = new Set();
    audit.memberRows?.forEach((row) => {
        if (row.electionVotes?.some(vote => !!vote.choice || (vote.agenda.secret_ballot && row.hasElection && row.attendanceType !== 'direct'))) {
            electionMailMemberIds.add(row.member.id);
        }
    });
    const draft = !confirmation?.finalResults;
    const savedDetails = draft ? meetingDetails : confirmation.meetingDetails || meetingDetails;
    const savedCommittee = draft ? committeeMembers : confirmation.committeeMembers || committeeMembers;
    const seal = useCertificateSeal(confirmation);
    const printSeal = draft ? seal.image : seal.printImage;
    const electionMailCount = confirmation?.electionMailCount ?? electionMailMemberIds.size;
    const electionOnsiteCount = Math.max((audit.meetingStats.election || 0) - electionMailCount, 0);

    const printCertificate = async () => {
        if (draft ? seal.id : confirmation.sealId) {
            const image = printArea.current?.querySelector('img[alt="직인"]');
            try {
                await image.decode();
            } catch {
                return alert('직인을 표시할 수 없습니다. 다시 불러온 후 인쇄하세요.');
            }
        }
        if (draft) window.print();
        else onPrint();
    };

    return (
        <div className="space-y-4">
            <Card className="no-print overflow-hidden border-none shadow-xl ring-1 ring-slate-200/60 bg-white">
                <div className="grid lg:grid-cols-[1fr_300px]">
                    <div className="space-y-4 bg-slate-50/30 p-4">
                        <section>
                            <div className="mb-3 flex items-center gap-2">
                                <div className="h-3.5 w-1.5 rounded-full bg-blue-600"></div>
                                <h3 className="text-sm font-black text-slate-800">확인서 정보</h3>
                            </div>

                            <div className="grid gap-x-4 gap-y-2.5 md:grid-cols-2">
                                {[
                                    { label: '총회 명칭', key: 'title', placeholder: '총회 이름을 입력하세요' },
                                    { label: '개최 일시', key: 'heldAt', placeholder: '202X년 X월 X일' },
                                    { label: '개최 장소', key: 'location', placeholder: '장소를 입력하세요' },
                                    { label: '작성 일자', key: 'certificateDate', placeholder: '문서 작성일을 입력하세요' }
                                ].map((field) => (
                                    <div key={field.key} className="space-y-1">
                                        <label className="ml-1 text-[11px] font-bold text-slate-400">{field.label}</label>
                                        <input
                                            value={meetingDetails[field.key]}
                                            onChange={(event) => setMeetingDetails((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                            className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm outline-none transition-all placeholder:text-slate-300 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/5"
                                            placeholder={field.placeholder}
                                        />
                                    </div>
                                ))}
                            </div>
                        </section>

                        <section className="border-t border-slate-200 pt-3">
                            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <div className="h-3 w-1.5 rounded-full bg-slate-400"></div>
                                    <h4 className="text-sm font-black text-slate-800">선거관리위원</h4>
                                </div>
                                <Button
                                    variant="secondary"
                                    className="h-7 rounded-md px-2.5 text-xs"
                                    onClick={addCommitteeMember}
                                >
                                    <Plus size={14} />
                                    선관위원 추가
                                </Button>
                            </div>

                            <div className="grid gap-x-3 gap-y-2.5 md:grid-cols-3">
                                {committeeMembers.map((member, index) => (
                                    <div key={`${member.role}-input-${index}`} className="space-y-1">
                                        <label className="ml-1 text-[11px] font-bold text-slate-400">
                                            {index === 0 ? '위원장' : `위원 ${index}`}
                                        </label>
                                        <div className="flex gap-1.5">
                                            <input
                                                value={member.name}
                                                onChange={(event) => updateCommitteeMember(index, 'name', event.target.value)}
                                                className="h-9 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm outline-none transition-all placeholder:text-slate-300 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/5"
                                                placeholder={index === 0 ? '위원장 성명' : '위원 성명'}
                                            />
                                            {index > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeCommitteeMember(index)}
                                                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                                                    title="선관위원 삭제"
                                                >
                                                    <Trash2 size={15} />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </section>
                    </div>

                    <aside className="flex flex-col justify-between border-l border-slate-100 bg-white p-4">
                        <div className="space-y-3">
                            <div className="flex items-center gap-2">
                                <div className="h-3.5 w-1.5 rounded-full bg-indigo-600"></div>
                                <h3 className="text-sm font-black text-slate-800">작업</h3>
                            </div>

                            <CertificateSeal seal={seal} onApply={onApplySeal} isSaving={isSaving} />
                        </div>

                        <div className="mt-4 space-y-2">
                            <Button
                                variant="primary"
                                className="h-9 w-full rounded-md !bg-blue-600 text-xs font-black !text-white shadow-md shadow-blue-200 transition-all active:scale-[0.98] hover:!bg-blue-700"
                                onClick={() => onSave(seal.id)}
                                disabled={isSaving || !seal.ready || !onSave}
                            >
                                <Save size={16} className="mr-2" />
                                {isSaving ? '저장 중...' : '확인서 정보 저장'}
                            </Button>

                            <Button
                                variant="secondary"
                                className="h-9 w-full rounded-md border-slate-200 text-xs font-black transition-all active:scale-[0.98] hover:bg-slate-50"
                                onClick={printCertificate}
                                disabled={isSaving || !seal.ready}
                            >
                                {draft ? <><Eye size={16} />테스트용 미리보기 · A4 3쪽</> :
                                    <><Printer size={16} />확인서 PDF 저장 / 인쇄 · A4 3쪽</>}
                            </Button>
                            {draft && <p className="text-xs leading-relaxed text-slate-600">
                                {seal.ready && (seal.id ? '3쪽에 등록된 기본 직인이 표시됩니다. ' : '등록된 기본 직인이 없습니다. ')}
                                각 쪽에 ‘테스트용’이 표시되며 확인서는 저장되지 않습니다.
                            </p>}
                        </div>
                    </aside>
                </div>
            </Card>

            <div id="certificate-print-area" ref={printArea} className="bg-white px-8 py-10 text-slate-950 shadow-sm ring-1 ring-slate-200">
                <CertificateSheet number={1} draft={draft}>
                    <div className="text-center">
                        <div className="text-sm font-bold text-slate-700">대방동지역주택조합</div>
                        <h1 className="mt-[6px] text-[28px] font-black tracking-normal">선거관리위원회 투표결과 확인서</h1>
                    </div>

                    <section className="mt-8">
                        <h2 className="border-b-2 border-slate-900 pb-2 text-base font-black">총회 기본사항</h2>
                        <table className="mt-3 w-full border-collapse text-sm">
                            <tbody>
                                {[
                                    ['총회 명칭', savedDetails.title || '-'],
                                    ['개최 일시', savedDetails.heldAt || '-'],
                                    ['개최 장소', savedDetails.location || '-'],
                                    ['선거관리위원장', savedCommittee[0]?.name || '-']
                                ].map(([label, value]) => (
                                    <tr key={label}>
                                        <th className="w-40 border border-slate-400 bg-slate-100 px-3 py-2 text-left font-bold">{label}</th>
                                        <td className="border border-slate-400 px-3 py-2">{value}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </section>

                    <section className="mt-7">
                        <h2 className="border-b-2 border-slate-900 pb-2 text-base font-black">참석 및 투표 현황</h2>
                        <table className="mt-3 w-full border-collapse text-sm">
                            <thead>
                                <tr className="bg-slate-50 text-center">
                                    <th className="w-32 border border-slate-400 px-2 py-1.5">구분</th>
                                    <th className="border border-slate-400 px-2 py-1.5">항목</th>
                                    <th className="w-32 border border-slate-400 px-2 py-1.5">수량</th>
                                    <th className="w-32 border border-slate-400 px-2 py-1.5">인정 합계</th>
                                </tr>
                            </thead>
                            <tbody>
                                {[
                                    { category: '공통', label: '전체 조합원 수', value: `${formatNumber(confirmation?.activeMemberCount ?? audit.activeMembers.length)}명`, total: '-' },
                                    { category: '일반 의결', label: '직접 출석', value: `${formatNumber(audit.meetingStats.direct)}명`, total: `${formatNumber(audit.meetingStats.total)}명`, totalRowSpan: 3 },
                                    { category: '일반 의결', label: '대리 참석', value: `${formatNumber(audit.meetingStats.proxy)}명` },
                                    { category: '일반 의결', label: '서면결의서 제출', value: `${formatNumber(audit.meetingStats.written)}명` },
                                    ...(hasElection ? [
                                        { category: '선거', label: '선거 안건 수', value: `${formatNumber(electionResults.length)}건`, total: '-' },
                                        { category: '선거', label: '우편투표', value: `${formatNumber(electionMailCount)}명`, total: `${formatNumber(audit.meetingStats.election)}명`, totalRowSpan: 2 },
                                        { category: '선거', label: '현장 투표', value: `${formatNumber(electionOnsiteCount)}명` }
                                    ] : [])
                                ].map((row, index, rows) => {
                                    const { category, label, value, total, totalRowSpan } = row;
                                    const isFirstInCategory = index === 0 || rows[index - 1].category !== category;
                                    const rowSpan = rows.filter((item) => item.category === category).length;

                                    return (
                                        <tr key={`${category}-${label}`}>
                                            {isFirstInCategory && (
                                                <th
                                                    rowSpan={rowSpan}
                                                    className="border border-slate-400 bg-slate-100 px-2 py-1.5 text-center font-bold"
                                                >
                                                    {category}
                                                </th>
                                            )}
                                            <td className="border border-slate-400 px-3 py-1.5">{label}</td>
                                            <td className="border border-slate-400 px-3 py-1.5 text-center">{value}</td>
                                            {totalRowSpan ? (
                                                <td rowSpan={totalRowSpan} className="border border-slate-400 px-3 py-1.5 text-center font-bold">{total}</td>
                                            ) : total !== undefined ? (
                                                <td className="border border-slate-400 px-3 py-1.5 text-center text-slate-500">{total}</td>
                                            ) : null}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </section>
                    {firstStandard > 0 && <CertificateResults rows={standardResults.slice(0, firstStandard)} />}
                    {firstElection > 0 && <CertificateResults election rows={electionResults.slice(0, firstElection)} />}
                </CertificateSheet>

                <CertificateSheet number={2} draft={draft}>
                    {(firstStandard < standardResults.length || !hasElection) && (
                        <CertificateResults rows={standardResults.slice(firstStandard)} offset={firstStandard} />
                    )}
                    {hasElection && (
                        <CertificateResults election rows={electionResults.slice(firstElection)} offset={firstElection} />
                    )}
                </CertificateSheet>

                <CertificateSheet number={3} draft={draft}>
                    <section className="mt-7">
                        <h2 className="border-b-2 border-slate-900 pb-2 text-base font-black">선거관리위원회 확인</h2>
                        <p className="mt-4 text-sm leading-7">
                            위 선거관리위원회는 본 총회의 참석 현황, 안건별 의결 결과 및 임원 선거 결과를 확인하였으며,
                            집계 과정이 공정하게 관리·운영되었고 위 기재된 집계 내용이 실제 투표 및 의결 결과와
                            다름이 없음을 확인합니다.
                        </p>
                        <div className="mt-[8cm] text-center text-base font-bold">{savedDetails.certificateDate || formatKoreanDate(new Date())}</div>


                        <table className="mt-5 w-2/3 mx-auto border-collapse text-center text-sm">
                            <thead>
                                <tr className="bg-slate-50">
                                    <th className="border border-slate-400 px-2 py-2">직위</th>
                                    <th className="border border-slate-400 px-2 py-2">성명</th>
                                    <th className="border border-slate-400 px-2 py-2">서명 또는 날인</th>
                                </tr>
                            </thead>
                            <tbody>
                                {savedCommittee.map((member, index) => (
                                    <tr key={`${member.role}-signature-${index}`}>
                                        <td className="border border-slate-400 px-2 py-4">{member.role || '-'}</td>
                                        <td className="border border-slate-400 px-2 py-4">{member.name || '-'}</td>
                                        <td className="border border-slate-400 px-2 py-4 text-center text-slate-300">(인)</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>

                        <div className="mt-28 text-center">
                            <div className="inline-block relative">
                                <span className="text-[30px] font-black leading-tight">
                                    대방동지역주택조합 선거관리위원회
                                </span>
                                {printSeal && (
                                    /* eslint-disable-next-line @next/next/no-img-element */
                                    <img
                                        src={printSeal}
                                        alt="직인"
                                        className="absolute left-[calc(100%-25px)] top-1/2 -translate-y-[75%] w-24 h-24 object-contain z-20 pointer-events-none opacity-90"
                                        style={{ mixBlendMode: 'multiply' }}
                                    />
                                )}
                            </div>
                        </div>
                    </section>
                </CertificateSheet>
            </div>
        </div>
    );
}
