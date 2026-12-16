'use client';

import React, { useEffect, useState } from 'react';
import { CalendarClock, ChevronDown, ChevronUp, GraduationCap, Home } from 'lucide-react';

export interface InternPolicyData {
  isIntern: boolean;
  employeeId?: string;
  month?: string;
  usage?: {
    countedDays: Array<{ date: string; weight: number }>;
    leaveApproved: number;
    leavePending: number;
    leaveLimit: number;
    wfhApproved: number;
    wfhPending: number;
    wfhLimit: number;
  };
  rules?: { leaveLimit: number; leaveExtensionDays: number; wfhLimit: number; wfhExtensionDays: number };
  leaveTypes?: Array<{
    id: string;
    name: string;
    code: string;
    allowanceDays: number;
    isPaid: boolean;
    description: string;
    proof: 'MEDICAL' | 'EXAM' | null;
    countsTowardLimit: boolean;
    hrOnly: boolean;
  }>;
  internship?: {
    startDate: string | null;
    endDate: string | null;
    extendedEndDate: string | null;
    totalExtensionDays: number;
    extensions: Array<{ days: number; reason: string; sourceType: string; sourceId: string; newEndDate: string | null; createdAt: string | null }>;
  };
}

async function loadPolicy(month: string, signal: AbortSignal): Promise<InternPolicyData> {
  const query = month ? '?month=' + encodeURIComponent(month) : '';
  const res = await fetch('/api/v1/leave/intern-policy' + query, { cache: 'no-store', signal });
  const json = await res.json();
  const data = json?.data;
  if (!res.ok || !json.success || typeof data?.isIntern !== 'boolean' ||
      (data.isIntern && (!data.rules || !Array.isArray(data.usage?.countedDays) ||
        !data.leaveTypes?.length || (month && data.month !== month)))) {
    throw new Error('Unable to load policy');
  }
  return data;
}

/** Default to the current month. Ignore stale responses after a date change or retry. */
export function useInternPolicies(months: string[] = ['']) {
  const [version, setVersion] = useState(0);
  const key = JSON.stringify([version, months]);
  const [result, setResult] = useState<{ key: string; data: InternPolicyData[] | null }>();
  useEffect(() => {
    const controller = new AbortController();
    const requested: string[] = JSON.parse(key)[1];
    Promise.all(requested.map(month => loadPolicy(month, controller.signal)))
      .then(data => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ key, data: null }); });
    return () => controller.abort();
  }, [key]);

  const current = result?.key === key ? result.data : undefined;
  return {
    policies: current,
    policy: current?.[0],
    loading: months.length > 0 && current === undefined,
    failed: current === null,
    retry: () => setVersion(n => n + 1),
  };
}

export function PolicyNotice({ state }: { state: ReturnType<typeof useInternPolicies> }) {
  if (state.loading) return <p role="status" className="text-xs text-slate-500">Checking leave and WFH rules...</p>;
  if (!state.failed) return null;
  return (
    <div role="alert" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">
      Could not load the applicable leave and WFH rules.{' '}
      <button type="button" className="font-bold underline" onClick={state.retry}>Retry</button>
    </div>
  );
}

function prettyDate(iso?: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function monthLabel(month?: string): string {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return 'This month';
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function UsageBar({ used, pending, limit, color }: { used: number; pending: number; limit: number; color: string }) {
  const total = Math.max(limit, used + pending, 1);
  const usedPct = Math.min(100, (used / total) * 100);
  const pendingPct = Math.min(100 - usedPct, (pending / total) * 100);
  const limitPct = Math.min(100, (limit / total) * 100);
  return (
    <div className="relative mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={`absolute inset-y-0 left-0 ${color}`} style={{ width: `${usedPct}%` }} />
      <div className="absolute inset-y-0 bg-amber-300" style={{ left: `${usedPct}%`, width: `${pendingPct}%` }} />
      {limitPct < 100 && <div className="absolute inset-y-0 w-0.5 bg-rose-500" style={{ left: `${limitPct}%` }} />}
    </div>
  );
}

/**
 * Intern-only card: this month's leave and WFH days against the free limits, the internship end date
 * and why it was extended. Renders nothing for regular employees.
 */
export function InternPolicyCard({ policy, className = '' }: { policy?: InternPolicyData | null; className?: string }) {
  const [showHistory, setShowHistory] = useState(false);
  if (!policy?.isIntern || !policy.usage || !policy.rules) return null;

  const { usage, rules, internship } = policy;
  const leaveUsed = usage.leaveApproved;
  const leaveOver = Math.max(0, leaveUsed - rules.leaveLimit);
  const wfhOver = Math.max(0, usage.wfhApproved - rules.wfhLimit);
  const endsOn = internship?.extendedEndDate || internship?.endDate || null;
  const extensions = internship?.extensions || [];

  return (
    <section className={`rounded-2xl border border-orange-200 bg-white p-4 sm:p-5 shadow-xs text-xs ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <GraduationCap className="h-4 w-4 text-orange-600" aria-hidden="true" /> Internship rules · {monthLabel(policy.month)}
          </h3>
          <p className="text-slate-500">
            {rules.leaveLimit} leave days and {rules.wfhLimit} WFH days a month are free. Sundays are not counted.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-right">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Internship ends</p>
          <p className="font-bold text-slate-900">{prettyDate(endsOn)}</p>
          {(internship?.totalExtensionDays || 0) > 0 && (
            <p className="text-[10px] font-semibold text-rose-700">Extended by {internship?.totalExtensionDays} days</p>
          )}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-200 p-3">
          <div className="flex items-center justify-between font-bold text-slate-800">
            <span className="flex items-center gap-1.5">
              <CalendarClock className="h-3.5 w-3.5 text-orange-600" aria-hidden="true" /> Leave
            </span>
            <span>
              {leaveUsed} / {rules.leaveLimit} days
            </span>
          </div>
          <UsageBar used={leaveUsed} pending={usage.leavePending} limit={rules.leaveLimit} color="bg-orange-500" />
          <p className="mt-1.5 text-[11px] text-slate-500">
            {usage.leavePending > 0 ? `${usage.leavePending} day(s) waiting for approval. ` : ''}
            {leaveOver > 0
              ? `${leaveOver} day(s) over the limit.`
              : `Each day over ${rules.leaveLimit} adds ${rules.leaveExtensionDays} days to the internship.`}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 p-3">
          <div className="flex items-center justify-between font-bold text-slate-800">
            <span className="flex items-center gap-1.5">
              <Home className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" /> Work From Home
            </span>
            <span>
              {usage.wfhApproved} / {rules.wfhLimit} days
            </span>
          </div>
          <UsageBar used={usage.wfhApproved} pending={usage.wfhPending} limit={rules.wfhLimit} color="bg-blue-500" />
          <p className="mt-1.5 text-[11px] text-slate-500">
            {usage.wfhPending > 0 ? `${usage.wfhPending} day(s) waiting for approval. ` : ''}
            {wfhOver > 0
              ? `${wfhOver} day(s) over the limit.`
              : `Each day over ${rules.wfhLimit} adds ${rules.wfhExtensionDays} days to the internship.`}
          </p>
        </div>
      </div>

      <p className="mt-2 text-[11px] text-slate-500">Medical leave needs a medical slip. Exam leave needs the exam time table, is approved by HR and is not counted.</p>

      {extensions.length > 0 && (
        <div className="mt-3 border-t border-slate-100 pt-2">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="flex items-center gap-1 font-semibold text-orange-700 hover:text-orange-800 cursor-pointer"
            aria-expanded={showHistory}
          >
            {showHistory ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
            Why the internship was extended ({extensions.length})
          </button>
          {showHistory && (
            <ul className="mt-2 space-y-1.5">
              {extensions.map((e, i) => (
                <li key={`${e.sourceType}-${e.sourceId}-${i}`} className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 px-2.5 py-1.5">
                  <span className="text-slate-700">{e.reason}</span>
                  <span className="shrink-0 font-bold text-rose-700">+{e.days} days</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}