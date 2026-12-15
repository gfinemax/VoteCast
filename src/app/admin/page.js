'use client';

import React from 'react';
import Link from 'next/link';
import { useStore } from '@/lib/store';
import { AlertTriangle, ClipboardCheck, Settings, ShieldCheck, UserCheck, Users } from 'lucide-react';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import DashboardLayout from '@/components/admin/DashboardLayout';
import AgendaList from '@/components/admin/AgendaList';
import LiveMonitor from '@/components/admin/LiveMonitor';
import VoteControl from '@/components/admin/VoteControl';
import AudioPlayer from '@/components/admin/AudioPlayer';
import AuthStatus from '@/components/ui/AuthStatus';

export default function AdminPage() {
    const { state: { dataConnectionError, lastDataSyncAt } } = useStore();
    return (
        <DashboardLayout
            title="총회관리자"
            subtitle="Total Control & Monitor System"
            titleBadge={(
                <Link
                    href="/checkin"
                    className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 transition-colors hover:border-emerald-300 hover:bg-emerald-100 hover:text-emerald-800"
                >
                    <UserCheck size={14} />
                    안내데스크
                </Link>
            )}
            sidebarContent={<AgendaList />}
            sidebarFooter={<AudioPlayer />}
            headerContent={
                <>
                    <h2 className="hidden xl:flex text-lg font-bold text-slate-800 items-center gap-2 mr-6">
                        <Settings size={20} className="text-slate-400" />
                        Main Control
                    </h2>
                    <div className="flex gap-2 items-center flex-grow whitespace-nowrap">
                        <div className="flex-grow"></div>
                        <Link
                            href="/admin/tally"
                            className="inline-flex items-center gap-2 rounded-lg border border-lime-500 bg-[#eaff00] px-3 py-2 text-xs font-bold text-slate-900 shadow-[0_0_15px_rgba(234,255,0,0.3)] transition-all hover:bg-[#f2ff4d] hover:shadow-[0_0_20px_rgba(234,255,0,0.5)]"
                        >
                            <ClipboardCheck size={14} />
                            검산 및 확인서
                        </Link>
                        <Link
                            href="/admin/members"
                            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                        >
                            <Users size={14} />
                            조합원 관리
                        </Link>

                        <Link
                            href="/admin/operators"
                            target="_blank"
                            rel="noopener noreferrer"
                            title="운영자 권한 관리 (새 탭)"
                            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                        >
                            <ShieldCheck size={14} />
                            운영자 권한 관리
                        </Link>
                        <FullscreenToggle />
                        <AuthStatus />
                    </div>
                </>
            }
            fixedTopContent={<LiveMonitor />}
        >
            {dataConnectionError && (
                <div className="mb-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">
                    <AlertTriangle size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1">{dataConnectionError}</span>
                    {lastDataSyncAt && (
                        <span className="shrink-0 text-xs text-amber-700">
                            저장 시각 {new Date(lastDataSyncAt).toLocaleString('ko-KR')}
                        </span>
                    )}
                </div>
            )}
            <div className="bg-white p-4 pb-2 rounded-xl border border-slate-200 shadow-sm relative z-0">
                <VoteControl />
            </div>
        </DashboardLayout>
    );
}
