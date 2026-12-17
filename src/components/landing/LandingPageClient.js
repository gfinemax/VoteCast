'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  ArrowUpRight,
  LogOut,
  MapPin,
  Monitor,
  PanelsTopLeft,
  ShieldCheck,
  User,
  Users,
  Vote,
} from 'lucide-react';
import FullscreenToggle from '@/components/ui/FullscreenToggle';
import { APP_VERSION } from '@/lib/appVersion';
import { createClient } from '@/utils/supabase/client';
import styles from './LandingPageClient.module.css';

const menus = [
  {
    href: '/checkin',
    title: '출석 접수',
    icon: Users,
    color: 'text-emerald-300',
    description: '조합원을 검색하고 본인·대리 참석과 서면 명단을 접수합니다.',
    action: '출석 접수 열기',
  },
  {
    href: '/studio',
    title: '총회 운영',
    icon: PanelsTopLeft,
    color: 'text-blue-300',
    description: '안건 진행과 화면 송출을 관리하고 서면·현장 투표를 집계합니다.',
    action: '운영 스튜디오 열기',
  },
  {
    href: '/admin/tally?tab=setup',
    title: '선거 관리',
    icon: Vote,
    color: 'text-orange-300',
    description: '후보자와 우편투표를 관리하고 결과를 검산해 확인서를 발급합니다.',
    action: '선거 관리 열기',
  },
];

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
    <div className="flex min-h-dvh flex-col bg-[#0b1425] bg-[radial-gradient(ellipse_at_top,#192e4b,transparent_72%)] text-white">
      <header className="mx-auto flex items-center justify-end gap-1 px-3 py-2 max-sm:absolute max-sm:top-0 max-sm:right-0 sm:w-full sm:max-w-7xl sm:gap-2 sm:px-8 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-white">
        <div className="mr-3 hidden items-center gap-2 border-r border-white/15 pr-5 text-sm text-slate-300 sm:flex">
          <User size={16} aria-hidden="true" />
          <span className="max-w-52 truncate" title={user?.email}>{user?.email}</span>
        </div>
        <FullscreenToggle
          iconOnly
          className="grid size-10 cursor-pointer place-items-center border-transparent! bg-transparent! text-slate-300! shadow-none! hover:bg-white/10! hover:text-white!"
        />
        <button
          type="button"
          onClick={handleLogout}
          className="grid size-10 cursor-pointer place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
          title="로그아웃"
          aria-label="로그아웃"
        >
          <LogOut size={18} aria-hidden="true" />
        </button>
      </header>

      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center p-3 min-[360px]:p-4 sm:px-6 md:max-w-6xl">
        <div className="mb-4 flex flex-col items-center text-center sm:mb-7 lg:mb-10">
          <span
            aria-hidden="true"
            className={`${styles.logo} mb-2.5 grid size-12 place-items-center rounded-[30%] bg-linear-to-br from-emerald-500 to-blue-600 shadow-2xl shadow-emerald-500/20 sm:mb-4 sm:size-16 lg:mb-6 lg:size-20`}
          >
            <MapPin className="size-[45%]" />
          </span>
          <h1 className="text-3xl font-black sm:text-4xl lg:text-5xl">VoteCast</h1>
          <p className="mt-1 text-sm text-slate-400 sm:mt-2 sm:text-base lg:mt-3 lg:text-lg">
            지역주택조합 총회 운영 시스템
          </p>
        </div>
        <nav aria-label="운영 메뉴" className="grid gap-2 min-[360px]:gap-3 md:grid-cols-3 md:gap-4 lg:gap-6">
          {menus.map(({ href, title, icon: Icon, color, description, action }) => (
            <Link
              key={href}
              href={href}
              className={`group flex items-center gap-2 rounded-2xl border border-white/12 bg-[#19273d] bg-linear-to-br from-current/6 to-transparent to-65% p-2.5 shadow-lg shadow-black/10 transition-colors hover:border-current/60 focus-visible:outline-2 focus-visible:outline-offset-4 min-[360px]:gap-3 min-[360px]:p-4 md:flex-col md:items-start md:gap-0 md:p-5 lg:p-7 ${color}`}
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-current/12 md:mb-6 md:size-14 md:rounded-2xl">
                <Icon className="size-6 md:size-7" aria-hidden="true" />
              </span>
              <div className="flex-1">
                <h2 className="text-lg font-bold tracking-tight text-white md:text-2xl">{title}</h2>
                <p className="mt-1 text-balance text-sm leading-5 break-keep text-slate-300 min-[360px]:leading-relaxed md:mt-3 lg:text-base">
                  {description}
                </p>
              </div>
              <span className="flex shrink-0 items-center justify-center gap-2 font-semibold md:mt-8 md:min-h-12 md:w-full md:rounded-xl md:border md:border-current/20 md:bg-current/12 md:transition-colors md:group-hover:bg-current/20">
                <span className="hidden md:inline">{action}</span>
                <ArrowRight size={18} aria-hidden="true" className="motion-safe:transition-transform motion-safe:group-hover:translate-x-1" />
              </span>
            </Link>
          ))}
        </nav>

        <nav aria-label="운영 도구" className="mt-3 flex flex-wrap items-center justify-center text-sm font-medium text-slate-300 min-[360px]:mt-5 sm:gap-3 md:mt-8 [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-white">
          <Link
            href="/projector"
            target="_blank"
            rel="noopener"
            className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-white/5 hover:text-white sm:px-4"
          >
            <Monitor size={17} aria-hidden="true" />
            송출창 열기
            <span className="sr-only">(새 창)</span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
          <span className="h-4 w-px bg-white/15" aria-hidden="true" />
          <Link href="/admin/operators" className="flex min-h-11 items-center gap-2 rounded-lg px-2 hover:bg-white/5 hover:text-white sm:px-4">
            <ShieldCheck size={17} aria-hidden="true" />
            운영자 권한 관리
          </Link>
        </nav>
      </main>
      <footer className="pb-3 text-center text-xs text-slate-400 sm:pb-5">VoteCast v{APP_VERSION}</footer>
    </div>
  );
}
