export const INITIAL_DATA = {
    agendas: [],
    members: [],
    attendance: [],
    mailElectionVotes: [],
    writtenVotes: [],
    dataConnectionError: null,
    lastDataSyncAt: null,
    currentMeetingId: null,
    activeMeetingId: null,
    voteData: {
        totalMembers: 0,
        directAttendance: 0,
        proxyAttendance: 0,
        writtenAttendance: 0,
        voteType: 'majority',
        votesYes: 0,
        votesNo: 0,
        votesAbstain: 0,
        customDeclaration: '',
        resultDeclaration: '',
        resultAgendaId: null,
        resultVotesYes: 0,
        resultVotesNo: 0,
        resultVotesAbstain: 0,
        resultTotalAttendance: 0,
        resultIsPassed: false,
        inactiveMemberIds: [],
        agendaTypeLocks: {},
        agendaOrderLocked: false
    },
    currentAgendaId: 1,
    projectorMode: 'IDLE',
    projectorData: null,
    masterPresentationSource: null,
    projectorConnected: false,
    projectorConnectedCount: 0,
    declarationEditState: {}
};

export const WINDOW_SYNC_CHANNEL = 'votecast-system-settings-sync';
export const WINDOW_SYNC_STORAGE_KEY = '__votecast_system_settings_sync__';
export const WINDOW_AGENDAS_SYNC_CHANNEL = 'votecast-agendas-sync';
export const WINDOW_AGENDAS_SYNC_STORAGE_KEY = '__votecast_agendas_sync__';

export const normalizeProjectorModeValue = (mode) => mode === 'ADJUSTING' ? 'RESULT' : (mode || 'IDLE');

export const getVoteDataSyncVersion = (voteData = {}) => {
    const parsed = parseInt(voteData?.__syncVersion, 10);
    return Number.isNaN(parsed) ? 0 : parsed;
};

export const stampVoteDataWithSyncVersion = (voteData = {}, syncVersion) => ({
    ...voteData,
    __syncVersion: syncVersion
});
