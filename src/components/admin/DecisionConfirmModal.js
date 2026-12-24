'use client';

import { Lock, Unlock } from 'lucide-react';

export default function DecisionConfirmModal({ type, correcting, onCancel, onConfirm }) {
    const isConfirm = type === 'confirm';
    const publishCorrection = isConfirm && correcting;

    return (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl p-6 shadow-2xl max-w-sm w-full animate-in zoom-in-95 duration-200">
                <div className="flex items-center gap-3 text-slate-800 mb-4">
                    {isConfirm ? (
                        <div className="p-2 bg-blue-100 text-blue-600 rounded-full">
                            <Lock size={20} />
                        </div>
                    ) : (
                        <div className="p-2 bg-slate-100 text-slate-500 rounded-full">
                            <Unlock size={20} />
                        </div>
                    )}
                    <h3 className="text-xl font-bold">
                        {publishCorrection ? '정정 결과 확정 및 송출' : isConfirm ? '의결 확정 확인' : '확정 취소 확인'}
                    </h3>
                </div>
                <div className="text-slate-600 leading-relaxed mb-8 whitespace-pre-line text-[15px]">
                    {publishCorrection
                        ? "정정한 투표 결과를 확정할까요?\n\n이 안건의 정정 안내가 끝나고 새 표 수와 선포 문구가 바로 송출됩니다."
                        : isConfirm
                            ? "현재 기록 상태로 안건 의결 결과를 확정하시겠습니까?\n\n확정 후에는 실시간 성원이 변동되어도 결과가 유지됩니다."
                            : "이 안건의 확정을 취소하고 실시간 성원 집계로 돌아갈까요?\n\n송출 중인 결과는 정정 안내로 바뀌며, 관리자가 재확정하면 바로 송출됩니다. 기존 인쇄본은 재확정 후 교체하세요."}
                </div>
                <div className="flex justify-end gap-2">
                    <button
                        onClick={onCancel}
                        className="px-5 py-2.5 rounded-xl text-slate-600 bg-slate-100 hover:bg-slate-200 font-semibold transition-colors disabled:opacity-50"
                    >
                        되돌아가기
                    </button>
                    <button
                        onClick={onConfirm}
                        className={`px-5 py-2.5 rounded-xl text-white font-semibold shadow-sm transition-all focus:ring-4 ${
                            isConfirm
                                ? 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-100'
                                : 'bg-slate-700 hover:bg-slate-800 focus:ring-slate-200'
                        }`}
                    >
                        {publishCorrection ? '네, 확정하고 송출합니다' : isConfirm ? '네, 확정합니다' : '네, 취소합니다'}
                    </button>
                </div>
            </div>
        </div>
    );
}
