const homes = new Map([
    ['admin', '/studio'], ['commission', '/studio'], ['checkin', '/checkin'], ['projector', '/projector']
]);

export function getRole(user) {
    const role = user?.app_metadata?.votecast_role;
    return homes.has(role) ? role : null;
}

export const homeFor = user => homes.get(getRole(user)) || '/';

export function canAccess(user, area) {
    const role = getRole(user);
    if (area === 'studio') return role === 'admin' || role === 'commission';
    return role === 'admin' || (!!role && role === area);
}
