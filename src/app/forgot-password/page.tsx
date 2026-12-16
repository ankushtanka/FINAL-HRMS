'use client';

import React, { useState, Suspense } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/store/authStore';
import { Building2, Mail, ShieldCheck, RefreshCw, AlertCircle, ArrowLeft, Send } from 'lucide-react';

function ForgotPasswordContent() {
  const { forgotPassword } = useAuthStore();

  const [email, setEmail] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !email.includes('@')) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const res = await forgotPassword(email.trim().toLowerCase());
      if (res.success) {
        setSuccessMessage(res.message || 'If an account exists for this email, password reset instructions have been sent.');
      } else {
        setErrorMessage(res.message || 'Unable to process request. Please try again.');
      }
    } catch {
      setErrorMessage('Service encountered an error. Please try again later.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[#FFFCF8] p-4 font-sans text-slate-900">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_var(--tw-gradient-stops))] from-orange-100/60 via-[#FFFCF8] to-[#FFFCF8] pointer-events-none" />

      <div className="relative w-full max-w-md rounded-3xl border border-[#F0E4D6] bg-white p-6 sm:p-8 shadow-2xl backdrop-blur-xl space-y-6">
        {/* Header */}
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-orange-700 to-orange-600 shadow-lg shadow-orange-500/20">
            <Building2 className="h-7 w-7 text-white" />
          </div>
          <h1 className="text-2xl font-extrabold text-slate-950 tracking-tight">Forgot Password</h1>
          <p className="text-xs text-slate-600 max-w-xs">
            Enter your account email address and we will send you secure password reset instructions.
          </p>
        </div>

        {/* Error Alert */}
        {errorMessage && (
          <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <p>{errorMessage}</p>
          </div>
        )}

        {/* Success Alert */}
        {successMessage && (
          <div className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-800">
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <p>{successMessage}</p>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-700">Registered Email Address</label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full rounded-xl border border-[#F0E4D6] bg-[#FFFCF8] py-2.5 pl-10 pr-4 text-xs text-slate-900 placeholder-slate-500 focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
                placeholder="user@organization.com"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-700 to-orange-600 py-3 text-xs font-bold text-white shadow-lg shadow-orange-500/20 hover:from-orange-800 hover:to-orange-700 transition disabled:opacity-50"
          >
            {isLoading ? (
              <>
                <RefreshCw className="h-4 w-4 animate-spin" />
                <span>Processing Request...</span>
              </>
            ) : (
              <>
                <span>Send Reset Instructions</span>
                <Send className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        {/* Footer */}
        <div className="border-t border-[#F0E4D6] pt-4 text-center">
          <Link href="/login" className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-orange-800 transition">
            <ArrowLeft className="h-3.5 w-3.5" /> Return to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen w-full items-center justify-center bg-[#FFFCF8] font-sans text-slate-900">
          <div className="flex flex-col items-center gap-3">
            <div className="h-10 w-10 animate-spin rounded-full border-4 border-orange-500 border-t-transparent" />
            <p className="text-xs font-semibold text-slate-600">Loading Password Recovery Screen...</p>
          </div>
        </div>
      }
    >
      <ForgotPasswordContent />
    </Suspense>
  );
}
