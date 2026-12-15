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
    <p>관리자가 계정에 VoteCast 역할을 지정한 뒤 다시 로그인해 주세요.</p>
  </main>;
  if (role !== 'admin') redirect(homeFor(user));
  return <LandingPageClient initialUser={{ email: user.email, user_metadata: user.user_metadata }} />;
}
