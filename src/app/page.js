import { getRole, homeFor } from '@/lib/roles';
import AuthStatus from '@/components/ui/AuthStatus';
import { redirect } from 'next/navigation';
import LandingPageClient from '@/components/landing/LandingPageClient';
import { createClient } from '@/utils/supabase/server';

export default async function LandingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const role = getRole(user);
  if (!role) return <main className="mx-auto mt-20 max-w-md p-6">
    <AuthStatus />
    <h1 className="my-4 text-xl font-bold">운영 권한 지정이 필요합니다</h1>
    <p className="mb-3 break-all font-semibold">{user.email}</p>
    <p>관리자에게 위 이메일을 알려 주세요. 관리자가 ‘운영자 권한 관리’에서 역할을 지정한 뒤, 위 프로필 메뉴에서 로그아웃하고 다시 로그인해 주세요.</p>
  </main>;
  if (role !== 'admin') redirect(homeFor(user));
  return <LandingPageClient initialUser={{ email: user.email, user_metadata: user.user_metadata }} />;
}
