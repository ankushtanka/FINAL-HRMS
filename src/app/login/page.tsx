'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useAuthStore } from '@/store/authStore';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ShieldCheck,
  ArrowRight,
  RefreshCw,
  AlertCircle,
  KeyRound,
  UserPlus,
  HelpCircle,
  Send,
} from 'lucide-react';

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const portalRole = searchParams.get('portalRole')?.toLowerCase();
  const validPortalRole = ['admin', 'manager', 'employee', 'intern'].includes(portalRole || '') ? portalRole : undefined;
  const { login, requestOtp, isAuthenticated, isHydrated, getRoleDashboardRoute } = useAuthStore();

  const [authMode, setAuthMode] = useState<'PASSWORD' | 'OTP'>('PASSWORD');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isHydrated && isAuthenticated) {
      const target = getRoleDashboardRoute();
      router.replace(target);
    }
  }, [isHydrated, isAuthenticated, router, getRoleDashboardRoute]);

  const handleSubmitPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setErrorMessage('Please enter both email/employee ID and password.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await login({ identifier: identifier.trim(), password, rememberMe, portalRole: validPortalRole as 'admin' | 'manager' | 'employee' | 'intern' | undefined });

      if (res.requiresTwoFactor && res.twoFactorToken) {
        router.push(`/verify-otp?email=${encodeURIComponent(identifier.trim())}&twoFactorToken=${res.twoFactorToken}`);
        return;
      }

      if (res.success && res.session) {
        const targetDashboard = getRoleDashboardRoute(res.session.user.role);
        router.replace(targetDashboard);
      } else {
        setErrorMessage(res.message || 'Invalid email/employee ID or password.');
        setIsLoading(false);
      }
    } catch {
      setErrorMessage('Sign-in service encountered an error. Please try again.');
      setIsLoading(false);
    }
  };

  const handleRequestOtpLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim()) {
      setErrorMessage('Please enter your email address to receive an OTP.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await requestOtp(identifier.trim(), validPortalRole as 'admin' | 'manager' | 'employee' | 'intern' | undefined);
      if (res.success) {
        setSuccessMessage(res.message || 'A 6-digit verification code has been sent to your email.');
        setTimeout(() => {
          const portalQuery = validPortalRole ? `&portalRole=${validPortalRole}` : '';
          router.push(`/verify-otp?email=${encodeURIComponent(identifier.trim().toLowerCase())}${portalQuery}`);
        }, 1200);
      } else {
        setErrorMessage(res.message || 'Failed to send OTP verification code.');
        setIsLoading(false);
      }
    } catch {
      setErrorMessage('Failed to request verification code. Please try again.');
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-hrms-bg font-sans text-slate-900 lg:h-[100svh] lg:min-h-[680px]">
      <div className="grid min-h-screen grid-cols-1 lg:h-full lg:min-h-0 lg:grid-cols-[52%_48%]">
        <aside className="relative hidden min-h-screen overflow-hidden lg:flex lg:min-h-0 lg:flex-col lg:justify-between">
          <Image src="/login-team.jpg" alt="Colleagues working together in a bright office" fill priority sizes="52vw" className="object-cover object-center" />
          <div className="absolute inset-0 bg-gradient-to-b from-white/70 via-transparent to-slate-950/80" />
          <div className="relative z-10 m-7 inline-flex w-fit items-center gap-3 rounded-2xl bg-white/90 px-4 py-3 shadow-xl shadow-slate-900/10 backdrop-blur-md">
            <Image src="/infinitive-cloud-icon.png" alt="" width={42} height={42} className="h-10 w-10 object-contain" />
            <div>
              <p className="text-base font-extrabold tracking-tight text-slate-950">Infinitive Cloud</p>
              <p className="text-[10px] font-semibold text-orange-700">Enterprise HR Suite</p>
            </div>
          </div>
          <div className="relative z-10 max-w-2xl px-9 pb-10 text-white xl:px-14 xl:pb-12">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.2em] text-orange-100 drop-shadow-md">One connected workspace</p>
            <h2 className="text-4xl font-extrabold leading-[1.02] tracking-[-0.04em] text-white drop-shadow-[0_3px_16px_rgba(0,0,0,.75)] xl:text-5xl">
              Your people.<br />Your potential.
            </h2>
            <p className="mt-3 text-sm font-medium text-white drop-shadow-[0_2px_10px_rgba(0,0,0,.8)] xl:text-base">A brighter way to support your workforce.</p>
          </div>
        </aside>

        <main className="relative flex min-h-screen items-center justify-center px-5 py-10 sm:px-10 lg:h-full lg:min-h-0 lg:px-12 lg:py-6 xl:px-20">
          <Link href="/forgot-password" className="absolute right-6 top-6 inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-orange-700 transition hover:bg-orange-50 sm:right-10 sm:top-8 lg:right-12">
            Need help? <ArrowRight className="h-4 w-4" />
          </Link>
      <div className="relative w-full max-w-[520px] py-4 lg:py-0">
        {/* Login heading */}
        <div className="mb-6 text-left lg:mb-5">
          <div className="mb-5 flex items-center gap-3 lg:hidden">
            <Image src="/infinitive-cloud-icon.png" alt="Infinitive Cloud logo" width={42} height={42} className="h-10 w-10 object-contain" priority />
            <div>
              <p className="text-sm font-extrabold tracking-tight text-slate-950">Infinitive Cloud</p>
              <p className="text-[10px] font-semibold text-orange-700">Enterprise HR Suite</p>
            </div>
          </div>
          <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-orange-100/80 px-3.5 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.12em] text-orange-800 ring-1 ring-orange-200/70">
            <Lock className="h-3.5 w-3.5" /> Secure workspace
          </div>
          <h1 className="text-4xl font-extrabold leading-none tracking-[-0.045em] text-slate-950 sm:text-5xl">{validPortalRole ? `${validPortalRole[0].toUpperCase()}${validPortalRole.slice(1)} sign in` : 'Welcome back'}</h1>
          <p className="mt-2 text-sm leading-6 text-slate-500 sm:text-base">Sign in to your Infinitive Cloud account.</p>
        </div>

        {/* Auth Mode Switcher */}
        <div className="mb-5 flex rounded-full border border-orange-100 bg-white p-1 shadow-sm">
          <button
            type="button"
            onClick={() => {
              setAuthMode('PASSWORD');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`flex-1 rounded-full py-2.5 text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
              authMode === 'PASSWORD'
                ? 'bg-orange-600 text-white shadow-md shadow-orange-600/20'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" /> Password Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode('OTP');
              setErrorMessage(null);
              setSuccessMessage(null);
            }}
            className={`flex-1 rounded-full py-2.5 text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 ${
              authMode === 'OTP'
                ? 'bg-orange-600 text-white shadow-md shadow-orange-600/20'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Send className="h-3.5 w-3.5" /> Gmail OTP Sign In
          </button>
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div className="mb-5 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p>{errorMessage}</p>
          </div>
        )}

        {/* Success Alert */}
        {successMessage && (
          <div className="mb-5 flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <p>{successMessage}</p>
          </div>
        )}

        {/* Form */}
        {authMode === 'PASSWORD' ? (
          <form onSubmit={handleSubmitPasswordLogin} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="login-identifier" className="text-sm font-semibold text-slate-800">Work email or employee ID</label>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-identifier"
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  className="w-full rounded-xl border border-orange-200/80 bg-white py-3.5 pl-11 pr-4 text-sm text-slate-900 placeholder-slate-400 transition focus:border-orange-500 focus:outline-none focus:ring-4 focus:ring-orange-100"
                  placeholder="user@organization.com or EMP1001"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label htmlFor="login-password" className="text-sm font-semibold text-slate-800">Password</label>
              </div>
              <div className="relative">
                <Lock className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full rounded-xl border border-orange-200/80 bg-white py-3.5 pl-11 pr-12 text-sm text-slate-900 placeholder-slate-400 transition focus:border-orange-500 focus:outline-none focus:ring-4 focus:ring-orange-100"
                  placeholder="Enter your password"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 text-slate-500 transition hover:bg-orange-50 hover:text-orange-700 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-0.5 text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-slate-600 transition hover:text-slate-900">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 accent-orange-600 focus:ring-orange-500/20"
                />
                <span>Remember me on this device</span>
              </label>
              <Link href="/forgot-password" className="font-semibold text-orange-700 transition hover:text-orange-800">Forgot password?</Link>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="theme-primary-button group flex w-full items-center justify-center gap-2 rounded-full py-4 text-sm font-extrabold shadow-lg shadow-orange-600/20 transition hover:-translate-y-0.5 hover:shadow-xl disabled:translate-y-0 disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Authenticating...</span>
                </>
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRequestOtpLogin} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="otp-email" className="text-sm font-semibold text-slate-800">Registered email address</label>
              <div className="relative">
                <Mail className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="otp-email"
                  type="email"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  className="w-full rounded-xl border border-orange-200/80 bg-white py-3.5 pl-11 pr-4 text-sm text-slate-900 placeholder-slate-400 transition focus:border-orange-500 focus:outline-none focus:ring-4 focus:ring-orange-100"
                  placeholder="user@organization.com"
                />
              </div>
              <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[11px] leading-relaxed text-slate-500">
                We will send a cryptographically secure 6-digit OTP code to your registered email address.
              </p>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="theme-primary-button flex w-full items-center justify-center gap-2 rounded-full py-4 text-sm font-extrabold shadow-lg shadow-orange-600/20 transition hover:-translate-y-0.5 hover:shadow-xl disabled:translate-y-0 disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  <span>Sending Verification Code...</span>
                </>
              ) : (
                <>
                  <span>Send OTP Code</span>
                  <Send className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Additional Auth Links */}
        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-4 text-xs sm:grid-cols-2">
          <Link
            href="/complete-account"
            className="flex items-center justify-center gap-2 rounded-full border border-orange-200 bg-orange-50/70 px-4 py-3 font-bold text-orange-800 transition hover:border-orange-300 hover:bg-orange-100"
          >
            <UserPlus className="h-3.5 w-3.5" /> Have an Invitation? Complete Setup
          </Link>
          <Link
            href="/careers"
            className="flex items-center justify-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-3 font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
          >
            <HelpCircle className="h-3.5 w-3.5" /> Public Careers
          </Link>
        </div>

        {/* Footer Info */}
        <div className="mt-3 text-center">
          <p className="flex items-center justify-center gap-1.5 text-[10px] font-medium text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Protected sign in · Secure access to your workspace
          </p>
        </div>
      </div>
        </main>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen w-full items-center justify-center bg-hrms-bg font-sans text-slate-900">
          <div className="flex flex-col items-center gap-3">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-orange-500 border-t-transparent" />
            <p className="text-xs font-semibold text-slate-500">Loading sign-in portal...</p>
          </div>
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
