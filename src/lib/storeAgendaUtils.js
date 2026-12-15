export { getAgendaIdsForMeeting, getMeetingIdForAgenda, getKeyboardNavigableAgendaIds } from './voteCalculations';

export const getAgendaTypeLocks = (voteData = {}) => {
    if (!voteData?.agendaTypeLocks || typeof voteData.agendaTypeLocks !== 'object') return {};
    return voteData.agendaTypeLocks;
};
