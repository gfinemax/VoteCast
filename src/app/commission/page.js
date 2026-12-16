'use client';

import { useStore } from '@/lib/store';
import { ClipboardList } from 'lucide-react';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import DashboardLayout from '@/components/admin/DashboardLayout';
import LiveMonitor from '@/components/admin/LiveMonitor';
import VoteControl from '@/components/admin/VoteControl';
import WrittenAdmission from '@/components/admin/WrittenAdmission';
import AuthStatus from '@/components/ui/AuthStatus';

export default function CommissionPage() {
    const { state: { agendas, currentAgendaId, activeMeetingId } } = useStore();
    return (
        <DashboardLayout
            title="선거관리위원회"
            subtitle="Vote Input & Result Management"
            sidebarContent={<div className="p-4 text-white">{agendas.find(a => a.id === currentAgendaId)?.title || "관리자가 안건을 선택하면 표시됩니다."}</div>}
            headerContent={
                <>
                    <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2 mr-8">
                        <ClipboardList size={20} className="text-emerald-500" />
                        Commission Panel
                    </h2>
                    <div className="flex gap-2 items-center flex-grow">
                        <div className="flex-grow"></div>

                        <FullscreenToggle />
                        <AuthStatus />
                    </div>
                </>
            }
        >
            <div className="grid grid-cols-12 gap-8">
                <div className="col-span-12">
                    <WrittenAdmission key={activeMeetingId} meetingId={activeMeetingId}/>
                </div>
                <div className="col-span-12">
                    {/* Read-Only Live Monitor (Safety) */}
                    <LiveMonitor mode="commission" />
                </div>

                <div className="col-span-12">
                    <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">


                        <VoteControl />
                    </div>
                </div>
            </div>
        </DashboardLayout>
    );
}
