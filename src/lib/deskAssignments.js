// Display metadata only. Authorization remains tied to the signed account or QR session.
export const deskAssignments = {
    desk: { label: '안내데스크', tone: 'bg-emerald-50 text-emerald-800' },
    election: { label: '선관위', tone: 'bg-blue-50 text-blue-800' },
    management: { label: '관리자', tone: 'bg-violet-50 text-violet-800' }
};

export const deskAssignment = value => deskAssignments[value] ?? deskAssignments.desk;
