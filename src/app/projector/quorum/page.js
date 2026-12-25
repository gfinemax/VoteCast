'use client';

import { useStore } from '@/lib/storeContext';
import ProgramScreen from '@/components/ProgramScreen';

export default function QuorumProjectorPage() {
    const { state } = useStore();
    const current = state.agendas?.find(a => a.id === state.currentAgendaId);
    return <main className="grid h-dvh place-items-center bg-black">
        <div className="aspect-video w-[min(100vw,177.777dvh)]">
            <ProgramScreen program={{kind:'quorum', agendaType:current?.type, meeting:state.program?.meeting}}
                stats={state.displayStats}/>
        </div>
    </main>;
}
