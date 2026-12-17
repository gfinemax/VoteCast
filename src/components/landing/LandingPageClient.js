'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Users,
  Monitor,
  Settings,
  MapPin,
  LogOut,
  User,
  ShieldCheck,
} from 'lucide-react';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import { createClient } from '@/utils/supabase/client';

export default function LandingPageClient({ initialUser }) {
  const router = useRouter();
  const [user, setUser] = useState(initialUser);

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    setUser(null);
    router.replace('/login');
    router.refresh();
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex flex-col items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-1/2 -left-1/4 w-[600px] h-[600px] bg-emerald-500/10 rounded-full blur-3xl"></div>
        <div className="absolute -bottom-1/4 -right-1/4 w-[500px] h-[500px] bg-blue-500/10 rounded-full blur-3xl"></div>
        <div className="absolute top-1/3 right-1/4 w-[400px] h-[400px] bg-purple-500/5 rounded-full blur-2xl"></div>
        <div className="absolute bottom-1/3 left-1/4 w-[300px] h-[300px] bg-orange-500/5 rounded-full blur-2xl"></div>
      </div>

      <header className="fixed top-0 left-0 right-0 z-50 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-gradient-to-br from-emerald-500 to-blue-600 rounded-lg flex items-center justify-center shadow-lg">
              <MapPin size={16} className="text-white" />
            </div>
            <span className="text-white font-bold text-lg hidden sm:inline">VoteCast</span>
          </div>

          <div className="flex items-center gap-3">
            <FullscreenToggle className="bg-white/10 text-white-400 hover:bg-white/20 border-white/10" iconOnly />
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2 bg-white/5 backdrop-blur-sm border border-white/10 rounded-full px-3 py-1.5">
                <div className="w-6 h-6 bg-emerald-500/20 rounded-full flex items-center justify-center">
                  <User size={12} className="text-emerald-400" />
                </div>
                <span className="text-xs text-slate-300 font-medium max-w-[120px] truncate hidden sm:inline">
                  {user?.email}
                </span>
              </div>
              <button
                onClick={handleLogout}
                className="p-2 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors"
                title="로그아웃"
              >
                <LogOut size={16} />
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="relative z-10 w-full max-w-6xl">
        <div className="text-center mb-12">
          <div className="inline-flex items-center justify-center w-20 h-20 bg-gradient-to-br from-emerald-500 to-blue-600 rounded-3xl mb-6 shadow-2xl shadow-emerald-500/20">
            <MapPin size={36} className="text-white" />
          </div>
          <h1 className="text-4xl md:text-5xl font-black text-white mb-3">VoteCast</h1>
          <p className="text-slate-400 text-lg">지역주택조합 총회 운영 시스템</p>
        </div>

        <nav aria-label="운영 메뉴" className="grid md:grid-cols-3 gap-6 mb-8">
          {[
            { href: '/checkin', title: '출석 접수', icon: Users, color: 'bg-emerald-500/20 text-emerald-400',
              description: '조합원을 검색하고 본인·대리 참석과 서면 명단을 접수합니다.', action: '출석 접수 열기' },
            { href: '/studio', title: '총회 운영', icon: Settings, color: 'bg-blue-500/20 text-blue-400',
              description: '안건 진행과 화면 송출을 관리하고, 서면·현장 투표를 집계해 결과를 확정합니다.', action: '운영 스튜디오 열기' },
            { href: '/projector', title: '프로젝터', icon: Monitor, color: 'bg-orange-500/20 text-orange-400',
              description: '총회장에서 참석자에게 보여 줄 발표 자료와 투표 결과를 표시합니다.', action: '송출 화면 열기' },
          ].map(({ href, title, icon: Icon, color, description, action }) => (
            <Link key={href} href={href} target={href === '/projector' ? '_blank' : undefined}
              className="group bg-white/5 backdrop-blur-md border border-white/10 rounded-2xl p-8 hover:bg-white/10 transition-colors flex flex-col">
              <div className={`h-14 w-14 rounded-xl flex items-center justify-center mb-6 ${color}`}>
                <Icon size={28} />
              </div>
              <h2 className="text-xl font-bold text-white mb-3">{title}</h2>
              <p className="text-slate-400 mb-8 text-sm flex-1 leading-relaxed">{description}</p>
              <span className="py-3 text-center bg-white/10 group-hover:bg-blue-600 text-white font-semibold rounded-xl">{action}</span>
            </Link>
          ))}
        </nav>

        <div className="text-center">
          <Link href="/admin/operators" className="inline-flex items-center gap-2 text-slate-300 hover:text-white hover:bg-white/5 text-sm font-medium px-4 py-2 rounded-full">
            <ShieldCheck size={16} />
            운영자 권한 관리
          </Link>
        </div>

        <div className="mt-8 text-center text-xs text-slate-600">
          VoteCast v1.0 | Real-time Sync Mode
        </div>
      </div>
    </div>
  );
}
