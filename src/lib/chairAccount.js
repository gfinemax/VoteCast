export const CHAIR_PASSWORD_MIN_LENGTH = 6;

// Use a separate in-memory Auth client so signing up the chair cannot replace
// the administrator's SSR cookies, persist tokens, or broadcast a session.
export const chairAuthOptions = {
    auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: 'votecast-chair-registration'
    }
};

const existing = '이미 등록된 이메일입니다. 기존 계정의 비밀번호와 권한은 유지됩니다. 운영자 권한 관리에서 계정 찾기를 이용하세요.';
const partial = '계정 생성 후 권한 부여를 확인하지 못했습니다. 운영자 권한 관리에서 해당 이메일로 계정을 찾아 역할을 확인하세요.';

async function lookup(operator, email) {
    const { data, error } = await operator.rpc('votecast_operators', { p_email: email });
    if (error || !Array.isArray(data)) throw new Error('관리자 권한과 네트워크 연결을 확인하세요.');
    return data;
}

export async function createChairAccount({ operator, signupClient, email, password }) {
    const address = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error('위원장 이메일을 확인하세요.');
    if (password.length < CHAIR_PASSWORD_MIN_LENGTH || !password.trim()) {
        throw new Error(`비밀번호는 ${CHAIR_PASSWORD_MIN_LENGTH}자 이상으로 정하세요.`);
    }

    // Only an authenticated administrator can look up an address or grant a role.
    if ((await lookup(operator, address)).length) throw new Error(existing);
    const { auth } = signupClient(chairAuthOptions);
    let signup;
    try {
        signup = await auth.signUp({ email: address, password });
    } catch {
        throw new Error('가입 결과를 확인할 수 없습니다. 운영자 권한 관리에서 계정을 먼저 확인하세요.');
    }
    if (signup.error) {
        const { code, status } = signup.error;
        if (['email_exists','user_already_exists'].includes(code)) throw new Error(existing);
        if (code === 'weak_password') throw new Error('더 강한 비밀번호를 사용하세요.');
        if (status === 429) throw new Error('요청이 많습니다. 잠시 후 다시 시도하세요.');
        if (code === 'signup_disabled') throw new Error('이메일 가입이 비활성화되어 있습니다. 인증 설정을 확인하세요.');
        throw new Error('가입할 수 없습니다. 이메일과 비밀번호를 확인하고 운영자 권한 관리에서 계정을 조회하세요.');
    }

    const { user, session } = signup.data;
    if (!session) {
        throw new Error('이메일 인증이 필요하거나 이미 등록된 계정입니다. 권한을 부여하지 않았습니다. 인증 후 운영자 권한 관리에서 계정을 찾으세요.');
    }
    try {
        const { error } = await auth.signOut({ scope: 'local' });
        if (error || !user?.id || user.id !== session.user?.id || user.email?.toLowerCase() !== address) {
            throw new Error(partial);
        }
        const matches = await lookup(operator, address);
        const account = matches[0];
        if (matches.length !== 1 || account.id !== user.id || account.email?.toLowerCase() !== address ||
            account.self || !account.verified || account.role !== null) throw new Error(partial);
        const result = await operator.rpc('votecast_set_operator_role', {
            p_id: account.id, p_email: account.email, p_expected_role: null, p_role: 'commission'
        });
        if (result.error) throw new Error(partial);
        return { id: account.id, email: account.email };
    } catch {
        throw new Error(partial);
    }
}
