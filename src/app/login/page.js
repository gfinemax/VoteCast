'use client';

import React, { useState } from 'react';
import { createClient } from '@/utils/supabase/client';
import { Loader2, Mail, Lock, Eye, EyeOff, ArrowRight, CheckCircle, Users, Settings, Monitor, Zap } from 'lucide-react';

const isCheckInEntry = () => new URLSearchParams(window.location.search).get('entry') === 'checkin';

const AUTH_REQUEST_TIMEOUT_MS = 15000;

const AUTH_CONNECTION_ERROR_MESSAGE =
    'Supabase 인증 서버 응답을 받지 못했습니다.\n인터넷 연결, Supabase 프로젝트 상태, NEXT_PUBLIC_SUPABASE_URL/API 키를 확인한 뒤 다시 시도해주세요.';

const getErrorMessage = (err) => {
    if (!err) return '';
    if (typeof err === 'string') return err;
    return err.message || err.error_description || err.error || '';
};

const isAuthConnectionError = (err) => {
    const name = err?.name || '';
    const message = getErrorMessage(err).toLowerCase();
    const causeName = err?.cause?.name || '';
    const causeMessage = getErrorMessage(err?.cause).toLowerCase();

    return (
        name === 'AuthRetryableFetchError' ||
        causeName === 'AbortError' ||
        message.includes('failed to fetch') ||
        message.includes('fetch') ||
        message.includes('network') ||
        message.includes('timeout') ||
        message.includes('aborted') ||
        causeMessage.includes('aborted')
    );
};

const getAuthDisplayMessage = (err, fallbackMessage) => {
    const message = getErrorMessage(err);

    if (isAuthConnectionError(err)) {
        return AUTH_CONNECTION_ERROR_MESSAGE;
    }

    if (message.includes('Invalid login credentials')) {
        return '이메일 또는 비밀번호가 올바르지 않습니다.';
    }

    if (message.includes('User already registered')) {
        return '이미 등록된 이메일입니다.';
    }

    if (message.includes('Email not confirmed')) {
        return '이메일 인증이 필요합니다. 받은 편지함에서 인증 메일을 확인한 뒤 다시 로그인하세요.';
    }

    return message || fallbackMessage;
};

const logAuthError = (label, err) => {
    console.error(label, {
        name: err?.name,
        message: getErrorMessage(err),
        status: err?.status,
        code: err?.code,
        causeName: err?.cause?.name,
        causeMessage: getErrorMessage(err?.cause),
    });
};

const withAuthTimeout = (promise) => {
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => {
            reject(new Error('Supabase 인증 서버 응답 시간이 초과되었습니다.'));
        }, AUTH_REQUEST_TIMEOUT_MS);
    });

    return Promise.race([promise, timeoutPromise]).finally(() => {
        window.clearTimeout(timeoutId);
    });
};

export default function LoginPage() {
    const [isLoading, setIsLoading] = useState(false);
    const [isGoogleLoading, setIsGoogleLoading] = useState(false);
    const [error, setError] = useState(null);
    const [success, setSuccess] = useState(null);
    const [showPassword, setShowPassword] = useState(false);

    // Form state
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');

    const redirectAfterAuth = async (supabase) => {
        const {
            data: { session },
            error: sessionError
        } = await supabase.auth.getSession();

        if (sessionError) throw sessionError;
        if (!session) {
            throw new Error('로그인은 완료되었지만 브라우저 세션이 생성되지 않았습니다. 새로고침 후 다시 시도해주세요.');
        }

        window.location.replace(isCheckInEntry() ? '/checkin' : '/');
    };

    const handleEmailAuth = async (e) => {
        e.preventDefault();
        setError(null);
        setSuccess(null);

        // Validation
        if (!email || !password) {
            setError('이메일과 비밀번호를 입력해주세요.');
            return;
        }

        if (password.length < 6) {
            setError('비밀번호는 6자 이상이어야 합니다.');
            return;
        }

        try {
            setIsLoading(true);
            const supabase = createClient();

                // Login
                const { error } = await withAuthTimeout(supabase.auth.signInWithPassword({
                    email,
                    password,
                }));

                if (error) throw error;

                await redirectAfterAuth(supabase);
        } catch (err) {
            logAuthError('Auth error:', err);
            setError(getAuthDisplayMessage(err, '인증 중 오류가 발생했습니다.'));
        } finally {
            setIsLoading(false);
        }
    };

    const handleGoogleLogin = async () => {
        try {
            setIsGoogleLoading(true);
            setError(null);

            const supabase = createClient();

            const { error } = await withAuthTimeout(supabase.auth.signInWithOAuth({
                provider: 'google',
                options: {
                    redirectTo: `${window.location.origin}/auth/callback${isCheckInEntry() ? '?entry=checkin' : ''}`,
                },
            }));

            if (error) throw error;
        } catch (err) {
            logAuthError('Google login error:', err);
            setError(getAuthDisplayMessage(err, 'Google 로그인 중 오류가 발생했습니다.'));
            setIsGoogleLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex">
            {/* Left Side - Branding */}
            <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 relative overflow-hidden flex-col justify-between p-12 bg-grid-pattern">
                {/* Background Effects */}
                <div className="absolute inset-0 overflow-hidden pointer-events-none">
                    <div className="absolute -top-1/4 -left-1/4 w-[500px] h-[500px] bg-emerald-500/10 rounded-full blur-3xl"></div>
                    <div className="absolute -bottom-1/4 -right-1/4 w-[400px] h-[400px] bg-blue-500/10 rounded-full blur-3xl"></div>
                </div>

                {/* Logo */}
                <div className="relative z-10">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-gradient-to-br from-emerald-500 to-blue-600 rounded-xl flex items-center justify-center shadow-lg">
                            <CheckCircle size={20} className="text-white" />
                        </div>
                        <span className="text-white font-bold text-xl">VoteCast</span>
                    </div>
                </div>

                {/* Main Content */}
                <div className="relative z-10 flex-1 flex flex-col justify-center">

                    {/* Isometric Illustration */}
                    <div className="relative mb-12 flex justify-center transform scale-110">
                        <div className="relative w-32 h-32">
                            {/* Card 1 */}
                            <div className="absolute inset-0 bg-gradient-to-br from-emerald-500 to-emerald-600 rounded-2xl transform rotate-6 scale-95 opacity-50 blur-sm"></div>
                            {/* Card 2 */}
                            <div className="absolute inset-0 bg-gradient-to-br from-blue-500 to-blue-600 rounded-2xl transform -rotate-6 scale-95 opacity-50 blur-sm"></div>
                            {/* Main Card */}
                            <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900 rounded-2xl border border-white/10 flex items-center justify-center shadow-2xl backdrop-blur-xl">
                                <CheckCircle size={48} className="text-emerald-400 drop-shadow-[0_0_15px_rgba(52,211,153,0.5)]" />
                            </div>

                            {/* Floating Satellite Icons */}
                            <div className="absolute -top-4 -right-4 w-12 h-12 bg-slate-800 rounded-xl border border-white/10 flex items-center justify-center shadow-lg animate-bounce delay-75">
                                <Users size={20} className="text-blue-400" />
                            </div>
                            <div className="absolute -bottom-2 -left-6 w-10 h-10 bg-slate-800 rounded-xl border border-white/10 flex items-center justify-center shadow-lg animate-bounce delay-150">
                                <div className="w-3 h-3 bg-red-400 rounded-full animate-pulse"></div>
                            </div>
                        </div>
                    </div>
                    <h1 className="text-4xl font-black text-white mb-4 leading-tight">
                        총회 관리<br />
                        <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-blue-400">스마트 시스템</span>
                    </h1>
                    <p className="text-slate-400 text-lg mb-10">
                        효율적인 총회 운영을 위한<br />
                        실시간 체크인 & 투표 관리 플랫폼
                    </p>

                    {/* Features */}
                    <div className="space-y-4">
                        <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-emerald-500/20 rounded-lg flex items-center justify-center">
                                <Users size={18} className="text-emerald-400" />
                            </div>
                            <div>
                                <p className="text-white font-medium">실시간 출석 체크인</p>
                                <p className="text-slate-500 text-sm">QR/검색으로 즉시 입장 확인</p>
                            </div>
                        </div>
                        <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-blue-500/20 rounded-lg flex items-center justify-center">
                                <Settings size={18} className="text-blue-400" />
                            </div>
                            <div>
                                <p className="text-white font-medium">안건별 투표 집계</p>
                                <p className="text-slate-500 text-sm">찬성/반대/기권 실시간 반영</p>
                            </div>
                        </div>
                        <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-purple-500/20 rounded-lg flex items-center justify-center">
                                <Monitor size={18} className="text-purple-400" />
                            </div>
                            <div>
                                <p className="text-white font-medium">프로젝터 송출</p>
                                <p className="text-slate-500 text-sm">현장 스크린에 결과 실시간 표시</p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer Notice */}
                <div className="relative z-10 bg-white/5 backdrop-blur-sm rounded-xl p-4 border border-white/10">
                    <div className="flex items-center gap-2 text-emerald-400 text-sm font-medium mb-2">
                        <Zap size={14} />
                        <span>실시간 연동</span>
                    </div>
                    <p className="text-slate-400 text-xs leading-relaxed">
                        관리자와 안내데스크가 실시간으로 연동됩니다.<br />
                        담당 업무에 맞는 계정으로 로그인하세요.
                    </p>
                </div>
            </div>

            {/* Right Side - Login Form */}
            <div className="w-full lg:w-1/2 bg-slate-50 flex items-center justify-center p-4 lg:p-8">
                <div className="w-full max-w-md bg-white rounded-3xl shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-slate-100 p-5 md:p-6">
                    {/* Mobile Logo */}
                    <div className="lg:hidden text-center mb-6">
                        <div className="inline-flex items-center justify-center w-14 h-14 bg-gradient-to-br from-emerald-500 to-blue-600 rounded-2xl mb-4 shadow-lg">
                            <CheckCircle size={28} className="text-white" />
                        </div>
                        <h1 className="text-2xl font-bold text-slate-900">VoteCast</h1>
                        <p className="text-sm text-slate-500">총회 관리 시스템</p>
                    </div>

                    {/* Login Header */}
                    <div className="mb-4">
                        <h2 className="text-2xl font-bold text-slate-900">로그인</h2>
                        <p className="text-slate-500 text-sm mt-1">위원장 전용 계정도 아래에 이메일과 VoteCast 비밀번호를 입력해 로그인하세요.</p>
                    </div>

                    {/* Error Message */}
                    {error && (
                        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-red-600 text-sm whitespace-pre-line">
                            {error}
                        </div>
                    )}

                    {/* Success Message */}
                    {success && (
                        <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-600 text-sm">
                            {success}
                        </div>
                    )}

                    {/* Email/Password Form */}
                    <form onSubmit={handleEmailAuth} className="space-y-3">
                        {/* Email Input */}
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1.5">이메일</label>
                            <div className="relative">
                                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                                <input
                                    type="email"
                                    autoComplete="username"
                                    placeholder="name@example.com"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-all"
                                />
                            </div>
                        </div>

                        {/* Password Input */}
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1.5">비밀번호</label>
                            <div className="relative">
                                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                                <input
                                    type={showPassword ? 'text' : 'password'}
                                    autoComplete="current-password"
                                    placeholder="••••••••"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    className="w-full pl-10 pr-12 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 transition-all"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                                >
                                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                            </div>
                        </div>

                        {/* Submit Button */}
                        <button
                            type="submit"
                            disabled={isLoading}
                            className="w-full flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2.5 px-6 rounded-xl transition-all duration-200 shadow-lg hover:shadow-xl disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {isLoading ? (
                                <Loader2 className="w-5 h-5 animate-spin" />
                            ) : (
                                <>
                                    <span>로그인</span>
                                    <ArrowRight size={18} />
                                </>
                            )}
                        </button>
                    </form>

                    {/* Divider */}
                    <div className="my-4 flex items-center gap-4">
                        <div className="flex-1 h-px bg-slate-200"></div>
                        <span className="text-xs text-slate-400">또는</span>
                        <div className="flex-1 h-px bg-slate-200"></div>
                    </div>

                    {/* Google Login Button */}
                    <button
                        onClick={handleGoogleLogin}
                        disabled={isGoogleLoading}
                        className="w-full flex items-center justify-center gap-3 bg-white hover:bg-slate-50 text-slate-700 font-medium py-2.5 px-6 rounded-xl border border-slate-200 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {isGoogleLoading ? (
                            <Loader2 className="w-5 h-5 animate-spin" />
                        ) : (
                            <svg className="w-5 h-5" viewBox="0 0 24 24">
                                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                            </svg>
                        )}
                        <span>Google로 계속하기</span>
                    </button>

                    <a href="/desk" className="mt-4 block text-center text-sm font-semibold text-blue-700 underline underline-offset-4">
                        안내데스크 임시 접속 코드 입력
                    </a>
                    <p className="text-center text-xs text-slate-300 mt-6 font-light">
                        VoteCast v1.0 © 2026
                    </p>
                </div>
            </div>
        </div>
    );
}
