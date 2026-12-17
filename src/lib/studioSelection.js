import { isWrittenCountingOpen } from './storeHelpers.js';

// A local selection stores only IDs so that updated ballots and results remain live.
export function initialCountingSelection(groups, { currentAgendaId, activeMeetingId, voteData }) {
    const meeting = groups.find(group => group.id === activeMeetingId)
        || groups.find(group => group.items.some(item => item.id === currentAgendaId))
        || groups.findLast(group => isWrittenCountingOpen(voteData, group.id, activeMeetingId))
        || groups.at(-1);
    return {
        meetingId: meeting?.id,
        agendaId: meeting?.items.find(item => item.id === currentAgendaId)?.id
    };
}

export function studioSelection(groups, { currentAgendaId, activeMeetingId }, preferred, local) {
    const currentGroup = groups.find(group =>
        group.id === currentAgendaId || group.items.some(item => item.id === currentAgendaId));
    const meeting = groups.find(group => group.id === (local ? local.meetingId : preferred))
        || groups.find(group => group.id === activeMeetingId) || currentGroup || groups.at(-1);
    const agendaId = local ? local.agendaId : currentAgendaId;
    const work = (!local || local.meetingId === meeting?.id)
        ? meeting?.items.find(item => item.id === agendaId) : undefined;
    return { meeting, currentGroup, work };
}
