'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  GraduationCap,
  Home,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { Portal } from '@/components/modals/Portal';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import type { ApprovalItem, ApprovalStatus } from '@/types/approval';
import type { InternPolicyData } from '@/components/interns/InternPolicyCard';

type Tab = 'PENDING' | 'HISTORY';
type TypeFilter = 'ALL' | 'WFH' | 'LEAVE';
type HistoryStatus = 'ALL' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

const TYPE_PARAM: Record<TypeFilter, string> = { ALL: 'WFH,LEAVE', WFH: 'WFH', LEAVE: 'LEAVE' };
const PENDING_LIMIT = 100;
const PAGE_SIZE = 15;

const STATUS_STYLE: Record<ApprovalStatus, string> = {
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REJECTED: 'bg-rose-50 text-rose-700 border-rose-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
};

const PROOF_LABEL: Record<string, string> = { MEDICAL: 'Medical slip', EXAM: 'Exam timetable' };

function prettyDate(iso?: string | null, withWeekday = false): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '—';
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', {
    ...(withWeekday ? { weekday: 'short' as const } : {}),
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function prettyDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

function monthLabel(month?: string): string {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return 'this month';
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?'
  );
}

/** Date the request is about (WFH day or leave start), used for the intern's monthly usage. */
function requestDate(item: ApprovalItem): string {
  return String(item.requestType === 'WFH' ? item.details.attendanceDate || '' : item.details.startDate || '');
}

function whenLabel(item: ApprovalItem): string {
  if (item.requestType === 'WFH') return prettyDate(item.details.attendanceDate, true);
  const start = item.details.startDate;
  const end = item.details.endDate;
  if (!start) return '—';
  return end && end !== start ? `${prettyDate(start)} → ${prettyDate(end)}` : prettyDate(start, true);
}

async function loadApprovals(params: Record<string, string>) {
  const res = await fetch(`/api/v1/approvals?${new URLSearchParams(params).toString()}`, { cache: 'no-store' });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) {
    throw new Error(
      res.status === 403
        ? 'You do not have permission to review team requests.'
        : json?.message || `Could not load approvals (HTTP ${res.status}).`
    );
  }
  return json.data as {
    approvals: ApprovalItem[];
    pagination: { total: number; page: number; totalPages: number };
  };
}

export default function ManagerApprovalsPage() {
  const [tab, setTab] = useState<Tab>('PENDING');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [historyStatus, setHistoryStatus] = useState<HistoryStatus>('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);

  const [pending, setPending] = useState<ApprovalItem[]>([]);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [history, setHistory] = useState<ApprovalItem[]>([]);
  const [historyPages, setHistoryPages] = useState({ total: 0, totalPages: 1 });

  const [loadingPending, setLoadingPending] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [review, setReview] = useState<{ item: ApprovalItem; focusReject: boolean } | null>(null);
  const [comment, setComment] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [policy, setPolicy] = useState<InternPolicyData | null>(null);
  const [policyLoading, setPolicyLoading] = useState(false);

  const historyRequest = useRef(0);
  useBodyScrollLock(Boolean(review));

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  const loadPending = useCallback(async () => {
    setLoadingPending(true);
    try {
      const data = await loadApprovals({ type: TYPE_PARAM.ALL, status: 'PENDING', limit: String(PENDING_LIMIT) });
      setPending(data.approvals || []);
      setPendingTotal(data.pagination?.total ?? (data.approvals || []).length);
      setErrorMsg(null);
    } catch (err: any) {
      setErrorMsg(err.message || 'Unable to connect to the server.');
    } finally {
      setLoadingPending(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    const requestNo = ++historyRequest.current;
    setLoadingHistory(true);
    try {
      const data = await loadApprovals({
        type: TYPE_PARAM[typeFilter],
        status: historyStatus,
        page: String(page),
        limit: String(PAGE_SIZE),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      });
      if (requestNo !== historyRequest.current) return;
      setHistory(data.approvals || []);
      setHistoryPages({ total: data.pagination?.total ?? 0, totalPages: data.pagination?.totalPages || 1 });
      setErrorMsg(null);
    } catch (err: any) {
      if (requestNo === historyRequest.current) setErrorMsg(err.message || 'Unable to connect to the server.');
    } finally {
      if (requestNo === historyRequest.current) setLoadingHistory(false);
    }
  }, [typeFilter, historyStatus, page, debouncedSearch]);

  useEffect(() => {
    loadPending();
  }, [loadPending]);

  useEffect(() => {
    if (tab === 'HISTORY') loadHistory();
  }, [tab, loadHistory]);

  const refreshAll = useCallback(async () => {
    await loadPending();
    if (tab === 'HISTORY') await loadHistory();
  }, [loadPending, loadHistory, tab]);

  // Intern usage for the request's month, shown in the review window
  useEffect(() => {
    const item = review?.item;
    setPolicy(null);
    if (!item?.isIntern) return;
    const month = requestDate(item).slice(0, 7);
    let cancelled = false;
    setPolicyLoading(true);
    fetch(
      `/api/v1/leave/intern-policy?employeeId=${encodeURIComponent(item.employeeId)}${
        /^\d{4}-\d{2}$/.test(month) ? `&month=${month}` : ''
      }`,
      { cache: 'no-store' }
    )
      .then((r) => r.json().then((j) => (r.ok && j?.success ? (j.data as InternPolicyData) : null)))
      .catch(() => null)
      .then((data) => {
        if (!cancelled) setPolicy(data);
      })
      .finally(() => {
        if (!cancelled) setPolicyLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [review?.item]);

  useEffect(() => {
    if (!review) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyId) setReview(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [review, busyId]);

  const openReview = (item: ApprovalItem, focusReject = false) => {
    setComment('');
    setModalError(null);
    setReview({ item, focusReject });
  };

  const decide = async (item: ApprovalItem, action: 'APPROVE' | 'REJECT', note: string) => {
    if (action === 'REJECT' && !note.trim()) {
      setModalError('Please write a reason before rejecting.');
      return;
    }
    setBusyId(item.id);
    setModalError(null);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: item.id || item._id,
          requestType: item.requestType,
          sourceCollection: item.sourceCollection,
          action,
          comments: note.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.message || `Could not ${action === 'APPROVE' ? 'approve' : 'reject'} this request.`);
      }
      setFeedback({
        type: 'success',
        text: json.message || `${item.employeeName}'s request was ${action === 'APPROVE' ? 'approved' : 'rejected'}.`,
      });
      setReview(null);
      setComment('');
      await refreshAll();
    } catch (err: any) {
      const text = err.message || 'Something went wrong. Please try again.';
      if (review) setModalError(text);
      else setFeedback({ type: 'error', text });
      // Someone else may have decided it already: reload so the list is correct
      if (/already|another user|someone else/i.test(text)) refreshAll();
    } finally {
      setBusyId(null);
    }
  };

  // Interns go through the review window so the mentor sees the monthly limit before approving
  const quickApprove = (item: ApprovalItem) => {
    if (item.isIntern) openReview(item);
    else decide(item, 'APPROVE', '');
  };

  const pendingFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pending.filter((i) => {
      if (typeFilter !== 'ALL' && i.requestType !== typeFilter) return false;
      if (!q) return true;
      return [i.employeeName, i.employeeId, i.referenceNumber, i.title, i.department]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [pending, typeFilter, search]);

  const counts = useMemo(
    () => ({
      waiting: pending.filter((i) => i.canApprove !== false).length,
      wfh: pending.filter((i) => i.requestType === 'WFH').length,
      leave: pending.filter((i) => i.requestType === 'LEAVE').length,
      hrOnly: pending.filter((i) => i.canApprove === false).length,
    }),
    [pending]
  );

  const rows = tab === 'PENDING' ? pendingFiltered : history;
  const isLoading = tab === 'PENDING' ? loadingPending : loadingHistory;

  return (
    <div className="space-y-6 font-sans">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600 ring-1 ring-orange-100">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Team Approvals</h1>
            <p className="mt-1 text-xs text-slate-500">
              Work from home and leave requests from your team. Approve or reject them here.
            </p>
          </div>
        </div>
        <button
          onClick={() => refreshAll()}
          disabled={loadingPending || loadingHistory}
          className="inline-flex items-center gap-1.5 self-start rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs transition-colors hover:bg-slate-50 disabled:opacity-50 sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingPending || loadingHistory ? 'animate-spin text-orange-600' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Feedback */}
      {feedback && (
        <div
          className={`flex items-start justify-between gap-3 rounded-2xl border p-4 text-xs font-semibold ${
            feedback.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="mt-px h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-px h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button onClick={() => setFeedback(null)} className="text-slate-500 hover:text-slate-800" aria-label="Close message">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-800">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
          <button
            onClick={() => refreshAll()}
            className="rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Counts */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Waiting for you', value: counts.waiting, icon: Inbox, tone: 'bg-orange-50 text-orange-600' },
          { label: 'Work from home', value: counts.wfh, icon: Home, tone: 'bg-sky-50 text-sky-600' },
          { label: 'Leave', value: counts.leave, icon: CalendarDays, tone: 'bg-violet-50 text-violet-600' },
          { label: 'HR decides', value: counts.hrOnly, icon: GraduationCap, tone: 'bg-slate-100 text-slate-600' },
        ].map((c) => (
          <div key={c.label} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className={`flex h-9 w-9 items-center justify-center rounded-xl ${c.tone}`}>
              <c.icon className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{c.label}</p>
              <p className="text-lg font-extrabold text-slate-900">{loadingPending ? '…' : c.value}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {(['PENDING', 'HISTORY'] as Tab[]).map((t) => (
              <button
                key={t}
                onClick={() => {
                  setTab(t);
                  setPage(1);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                  tab === t ? 'bg-white text-orange-700 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {t === 'PENDING' ? `Pending${pendingTotal ? ` (${pendingTotal})` : ''}` : 'History'}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            {(['ALL', 'WFH', 'LEAVE'] as TypeFilter[]).map((t) => (
              <button
                key={t}
                onClick={() => {
                  setTypeFilter(t);
                  setPage(1);
                }}
                className={`rounded-full border px-3 py-1 text-[11px] font-bold transition-colors ${
                  typeFilter === t
                    ? 'border-orange-200 bg-orange-50 text-orange-700'
                    : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800'
                }`}
              >
                {t === 'ALL' ? 'All' : t === 'WFH' ? 'Work from home' : 'Leave'}
              </button>
            ))}
          </div>
          {tab === 'HISTORY' && (
            <select
              value={historyStatus}
              onChange={(e) => {
                setHistoryStatus(e.target.value as HistoryStatus);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-100"
            >
              <option value="ALL">All statuses</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          )}
        </div>
        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, ID or reference"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-orange-400 focus:outline-none focus:ring-2 focus:ring-orange-100"
          />
        </div>
      </div>

      {/* List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        {isLoading && rows.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs font-semibold text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-orange-600" /> Loading requests…
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
            <CheckCircle2 className="h-8 w-8 text-emerald-500" />
            <p className="text-sm font-bold text-slate-800">
              {tab === 'PENDING' ? 'Nothing waiting for you' : 'No requests found'}
            </p>
            <p className="text-xs text-slate-500">
              {tab === 'PENDING' ? 'New work from home and leave requests from your team will show here.' : 'Try another filter.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((item) => {
              const isWfh = item.requestType === 'WFH';
              const busy = busyId === item.id;
              const fileId = item.details.attachmentFileId;
              return (
                <li key={`${item.sourceCollection}-${item.id}`} className="flex flex-col gap-3 p-4 hover:bg-slate-50/60 md:flex-row md:items-center">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                      {initials(item.employeeName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-slate-900">{item.employeeName}</span>
                        <span className="text-[11px] text-slate-400">{item.employeeId}</span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            isWfh ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-violet-200 bg-violet-50 text-violet-700'
                          }`}
                        >
                          {isWfh ? <Home className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
                          {isWfh ? 'WFH' : 'Leave'}
                        </span>
                        {item.isIntern && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700">
                            <GraduationCap className="h-3 w-3" /> Intern
                          </span>
                        )}
                        {item.details.isUrgent && (
                          <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">Urgent</span>
                        )}
                        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[item.status] || STATUS_STYLE.PENDING}`}>
                          {item.status.charAt(0) + item.status.slice(1).toLowerCase()}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-slate-700">
                        {isWfh ? 'Requested for' : item.title.replace(/^🚨 \[URGENT\] /, '')} · {whenLabel(item)}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        {isWfh && item.details.checkInTime && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> In {item.details.checkInTime} · Out {item.details.checkOutTime || 'not yet'}
                          </span>
                        )}
                        {isWfh && item.details.workSummary && <span className="text-emerald-700">Work summary added</span>}
                        {!isWfh && fileId && (
                          <a
                            href={`/api/v1/leave/${item.id}/attachment/${fileId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-orange-700 hover:underline"
                          >
                            <FileText className="h-3 w-3" />
                            {PROOF_LABEL[String(item.details.proofType)] || 'Document'}
                          </a>
                        )}
                        {item.details.reason && <span className="max-w-md truncate">“{item.details.reason}”</span>}
                        <span>Sent {prettyDateTime(item.submittedAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 md:justify-end">
                    <button
                      onClick={() => openReview(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> View
                    </button>
                    {item.status === 'PENDING' &&
                      (item.canApprove === false ? (
                        <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-500">
                          {item.blockedReason || 'HR decides'}
                        </span>
                      ) : (
                        <>
                          <button
                            onClick={() => openReview(item, true)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                          <button
                            onClick={() => quickApprove(item)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Approve
                          </button>
                        </>
                      ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {tab === 'PENDING' && pendingTotal > pending.length && (
          <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
            Showing the latest {pending.length} of {pendingTotal} pending requests.
          </p>
        )}

        {tab === 'HISTORY' && historyPages.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500">
            <span>
              Page {page} of {historyPages.totalPages} · {historyPages.total} requests
            </span>
            <div className="flex gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1 || loadingHistory}
                className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setPage((p) => Math.min(historyPages.totalPages, p + 1))}
                disabled={page >= historyPages.totalPages || loadingHistory}
                className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-50 disabled:opacity-40"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {review && (
        <ReviewModal
          item={review.item}
          focusReject={review.focusReject}
          comment={comment}
          setComment={setComment}
          error={modalError}
          busy={busyId === review.item.id}
          policy={policy}
          policyLoading={policyLoading}
          onClose={() => !busyId && setReview(null)}
          onDecide={(action) => decide(review.item, action, comment)}
        />
      )}
    </div>
  );
}

function InternLimitPanel({ item, policy, loading }: { item: ApprovalItem; policy: InternPolicyData | null; loading: boolean }) {
  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-orange-100 bg-orange-50/60 p-3 text-xs text-slate-600">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-600" /> Checking this intern&apos;s monthly limit…
      </div>
    );
  }
  if (!policy?.usage) return null;

  const u = policy.usage;
  const rules = policy.rules;
  const isWfh = item.requestType === 'WFH';
  const leaveType = String(item.details.leaveType || '').toLowerCase();
  const typeInfo = policy.leaveTypes?.find(
    (t) => t.name.toLowerCase() === leaveType || t.code.toLowerCase() === leaveType || t.id.toLowerCase() === leaveType
  );
  const notCounted = !isWfh && typeInfo ? !typeInfo.countsTowardLimit : false;

  let warning: string | null = null;
  if (item.status === 'PENDING') {
    if (isWfh && u.wfhApproved >= u.wfhLimit) {
      warning = `Free WFH days for this month are used up. Approving adds +${rules?.wfhExtensionDays ?? 2} days to the internship.`;
    } else if (!isWfh && !notCounted) {
      const days = Number(item.details.durationDays) || 0;
      const extra = Math.max(0, u.leaveApproved + days - u.leaveLimit) - Math.max(0, u.leaveApproved - u.leaveLimit);
      if (extra > 0) {
        warning = `This goes ${extra} day(s) over the free leave limit. Approving adds about +${Math.ceil(
          extra * (rules?.leaveExtensionDays ?? 3)
        )} days to the internship.`;
      }
    }
  }
  const endDate = policy.internship?.extendedEndDate || policy.internship?.endDate;

  return (
    <div className="space-y-2 rounded-xl border border-orange-100 bg-orange-50/60 p-3 text-xs">
      <p className="flex items-center gap-1.5 font-bold text-orange-800">
        <GraduationCap className="h-3.5 w-3.5" /> Intern limit for {monthLabel(policy.month)}
      </p>
      <div className="grid grid-cols-3 gap-2 text-slate-700">
        <div>
          <p className="text-[10px] uppercase text-slate-500">Leave used</p>
          <p className="font-bold">
            {u.leaveApproved} / {u.leaveLimit}
            {u.leavePending ? <span className="font-normal text-slate-500"> (+{u.leavePending} pending)</span> : null}
          </p>
        </div>
        <div>
          <p className="text-[10px] uppercase text-slate-500">WFH used</p>
          <p className="font-bold">
            {u.wfhApproved} / {u.wfhLimit}
            {u.wfhPending ? <span className="font-normal text-slate-500"> (+{u.wfhPending} pending)</span> : null}
          </p>
        </div>
        <div>
          <p className="text-[10px] uppercase text-slate-500">Internship ends</p>
          <p className="font-bold">{prettyDate(endDate)}</p>
        </div>
      </div>
      {notCounted && <p className="text-slate-600">This leave type is not counted in the monthly limit.</p>}
      {warning && (
        <p className="flex items-start gap-1.5 rounded-lg bg-amber-100/70 p-2 font-semibold text-amber-800">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" /> {warning}
        </p>
      )}
    </div>
  );
}

function ReviewModal({
  item,
  focusReject,
  comment,
  setComment,
  error,
  busy,
  policy,
  policyLoading,
  onClose,
  onDecide,
}: {
  item: ApprovalItem;
  focusReject: boolean;
  comment: string;
  setComment: (v: string) => void;
  error: string | null;
  busy: boolean;
  policy: InternPolicyData | null;
  policyLoading: boolean;
  onClose: () => void;
  onDecide: (action: 'APPROVE' | 'REJECT') => void;
}) {
  const isWfh = item.requestType === 'WFH';
  const d = item.details;
  const canDecide = item.status === 'PENDING' && item.canApprove !== false;
  const proofKind = String(d.proofType || '');
  const missingProof = !isWfh && item.isIntern && (proofKind === 'MEDICAL' || proofKind === 'EXAM') && !d.attachmentFileId;
  const history = Array.isArray(item.history)
    ? item.history.map((entry: any) =>
        entry.comments && d.adminComments && String(entry.comments).trim() === String(d.adminComments).trim()
          ? { ...entry, comments: '' }
          : entry
      )
    : [];

  const rows: Array<[string, React.ReactNode]> = isWfh
    ? [
        ['Date', prettyDate(d.attendanceDate, true)],
        ['Check-in', d.checkInTime || 'Not checked in'],
        ['Check-out', d.checkInTime ? d.checkOutTime || 'not yet' : '—'],
      ]
    : [
        ['Leave type', d.leaveType || '—'],
        ['Dates', whenLabel(item)],
        [
          'Duration',
          d.durationType === 'HALF_DAY'
            ? `Half day${d.session ? ` (${d.session === 'FIRST_HALF' ? 'first half' : 'second half'})` : ''}`
            : `${d.durationDays ?? 1} day(s)`,
        ],
      ];

  return (
    <Portal>
      <div className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
        <div
          role="dialog"
          aria-modal="true"
          className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-white/70 bg-white shadow-2xl sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-white p-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-orange-600">
                {isWfh ? 'Work from home' : 'Leave request'} · {item.referenceNumber}
              </p>
              <h2 className="mt-0.5 text-base font-extrabold text-slate-900">{item.employeeName}</h2>
              <p className="text-[11px] text-slate-500">
                {item.employeeId} · {item.designation} · {item.department}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[item.status] || STATUS_STYLE.PENDING}`}>
                {item.status.charAt(0) + item.status.slice(1).toLowerCase()}
              </span>
              <button onClick={onClose} disabled={busy} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
            <div className="grid grid-cols-3 gap-3 rounded-2xl border border-slate-100 bg-slate-50/80 p-4">
              {rows.map(([label, value]) => (
                <div key={label}>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">{label}</p>
                  <p className="mt-0.5 font-bold text-slate-800">{value}</p>
                </div>
              ))}
            </div>

            {d.reason && (
              <div>
                <p className="text-[10px] font-semibold uppercase text-slate-500">Reason</p>
                <p className="mt-1 rounded-xl border border-slate-100 bg-slate-50 p-3 text-sm leading-relaxed text-slate-700">{d.reason}</p>
              </div>
            )}

            {isWfh && (
              <div>
                <p className="text-[10px] font-semibold uppercase text-slate-500">Work summary</p>
                <p className="mt-0.5 whitespace-pre-wrap text-slate-700">{d.workSummary || 'Not added yet.'}</p>
              </div>
            )}

            {!isWfh && d.attachmentFileId && (
              <a
                href={`/api/v1/leave/${item.id}/attachment/${d.attachmentFileId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 font-semibold text-slate-700 hover:border-orange-200 hover:bg-orange-50/50"
              >
                <FileText className="h-4 w-4 text-orange-600" />
                <span className="flex-1 truncate">{d.attachmentName || 'Open document'}</span>
                <span className="text-[10px] text-slate-500">{PROOF_LABEL[proofKind] || 'Document'}</span>
              </a>
            )}
            {missingProof && (
              <p className="flex items-center gap-1.5 rounded-lg bg-rose-50 p-2 font-semibold text-rose-700">
                <AlertCircle className="h-3.5 w-3.5" /> {PROOF_LABEL[proofKind]} is missing.
              </p>
            )}

            {item.isIntern && <InternLimitPanel item={item} policy={policy} loading={policyLoading} />}

            {item.status === 'PENDING' && item.canApprove === false && (
              <p className="flex items-center gap-1.5 rounded-lg bg-slate-100 p-2 font-semibold text-slate-600">
                <ShieldCheck className="h-3.5 w-3.5" /> {item.blockedReason || 'You cannot decide this request.'}
              </p>
            )}

            {history.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-800">Request history</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">A record of each action taken</p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-600">{history.length} {history.length === 1 ? 'event' : 'events'}</span>
                </div>
                <ul className="space-y-2">
                  {history.map((h: any, idx: number) => (
                    <li key={idx} className="rounded-xl bg-slate-50 px-3 py-2.5 text-slate-600">
                      <span className={`mr-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${String(h.action || '').toUpperCase().includes('REJECT') ? 'bg-rose-100 text-rose-700' : String(h.action || '').toUpperCase().includes('APPROV') ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-700'}`}>{String(h.action || '').toLowerCase()}</span>
                      {h.performedBy || h.by ? ` by ${h.performedBy || h.by}` : ''} · {prettyDateTime(h.timestamp || h.at)}
                      {h.comments ? ` — “${h.comments}”` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {!canDecide && d.adminComments && (
              <section className="rounded-2xl border border-orange-200 bg-gradient-to-br from-orange-50 to-white p-4 shadow-sm">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-orange-700 shadow-sm ring-1 ring-orange-100">
                    <MessageSquare className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-orange-800">Decision comment</p>
                    <p className="mt-1 text-sm leading-relaxed text-slate-800">{d.adminComments}</p>
                    <p className="mt-2 text-[10px] font-medium text-slate-500">Shared with the employee in Notifications</p>
                  </div>
                </div>
              </section>
            )}

            {canDecide && (
              <div>
                <label htmlFor="approval-comment" className="text-[10px] font-bold uppercase tracking-wide text-slate-600">
                  Message to employee <span className="normal-case font-medium tracking-normal text-slate-400">(required when rejecting)</span>
                </label>
                <textarea
                  id="approval-comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  autoFocus={focusReject}
                  rows={3}
                  maxLength={500}
                  placeholder={focusReject ? 'Explain why this request is being rejected.' : 'Add an optional note the employee can see in Notifications.'}
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-orange-400 focus:outline-none focus:ring-4 focus:ring-orange-100"
                />
                <p className="mt-1.5 text-[11px] text-slate-500">The employee can review your message later in Notifications.</p>
              </div>
            )}

            {error && (
              <p className="flex items-start gap-1.5 rounded-lg bg-rose-50 p-2 font-semibold text-rose-700">
                <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" /> {error}
              </p>
            )}
          </div>

          {canDecide && (
            <div className="flex justify-end gap-2 border-t border-slate-100 p-4">
              <button
                onClick={() => onDecide('REJECT')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                <XCircle className="h-4 w-4" /> Reject
              </button>
              <button
                onClick={() => onDecide('APPROVE')}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Approve
              </button>
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}
