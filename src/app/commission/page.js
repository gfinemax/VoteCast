'use client';

import { useState } from 'react';
import { useStore } from '@/lib/store';
import { getMeetingAdmissionStatus, isWrittenCountingOpen } from '@/lib/storeHelpers';
import { ClipboardList } from 'lucide-react';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import DashboardLayout from '@/components/admin/DashboardLayout';
import LiveMonitor from '@/components/admin/LiveMonitor';
import VoteControl from '@/components/admin/VoteControl';
import WrittenAdmission from '@/components/admin/WrittenAdmission';
import AuthStatus from '@/components/ui/AuthStatus';

export default function CommissionPage() {
    const { state: { agendas, currentAgendaId, activeMeetingId, voteData } } = useStore();
    const [preferred, setPreferred] = useState(null);
    const meetings = agendas.filter(a => a.type === 'folder' && getMeetingAdmissionStatus(voteData, a.id) !== 'idle');
    const selected = meetings.find(a => a.id === preferred) || meetings.find(a => a.id === activeMeetingId)
        || meetings.findLast(a => isWrittenCountingOpen(voteData, a.id, activeMeetingId)) || meetings.at(-1);
    return (
        <DashboardLayout
            title="선거관리위원회"
            subtitle="Vote Input & Result Management"
            sidebarContent={<div className="p-4 text-slate-700">{agendas.find(a => a.id === currentAgendaId)?.title || "관리자가 안건을 선택하면 표시됩니다."}</div>}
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
                    {meetings.length > 1 && <label className="mb-3 flex items-center gap-3 text-sm font-semibold">
                        서면 개표 총회
                        <select className="min-w-0 rounded-lg border border-slate-300 bg-white p-2" value={selected.id}
                            onChange={e => setPreferred(Number(e.target.value))}>
                            {meetings.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
                        </select>
                    </label>}
                    <WrittenAdmission key={selected?.id} meetingId={selected?.id}/>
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
