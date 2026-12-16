'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, CalendarDays, FileCheck2, LoaderCircle, Send, X } from 'lucide-react';

const endpoint = '/api/v1/leave/extension-waivers';
type WaiverRecord = {
  kind: 'leave' | 'wfh'; recordId: string; label: string;
  employeeId?: string; employeeName?: string;
  extensionDays: number; waivedDays: number;
  waiver?: { status: 'Pending' | 'Approved' | 'Rejected' | 'Withdrawn'; reason: string; requestedDays: number; approvedDays?: number; reviewNote?: string };
};

export function useExtensionWaivers(enabled: boolean, review = false) {
  const [records, setRecords] = useState<WaiverRecord[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(enabled);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    setError('');
    setLoading(true);
    try {
      const response = await fetch(review ? `${endpoint}?review=1` : endpoint, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Could not load extension waivers.');
      setRecords(result.data);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not load extension waivers.');
    } finally {
      setLoading(false);
    }
  }, [enabled, review]);

  useEffect(() => { void refresh(); }, [refresh]);
  return { records, error, loading, refresh };
}

const inputClass = 'w-full rounded-lg border border-[#F0E4D6] bg-white p-2 text-xs';
const buttonClass = 'rounded-lg bg-orange-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';

function WaiverForm({ record, review = false, onSaved, onCancel }: {
  record: WaiverRecord; review?: boolean; onSaved: () => void; onCancel?: () => void;
}) {
  const max = Math.min(record.extensionDays, record.waiver?.requestedDays ?? record.extensionDays);
  const [days, setDays] = useState(String(max));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const noteHintId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const approvedDays = submitter?.getAttribute('value') === 'reject' ? 0 : Number(days);
    setBusy(true);
    setError('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: review ? 'review' : 'request', kind: record.kind, recordId: record.recordId,
          ...(review ? { employeeId: record.employeeId, approvedDays, reviewNote: note } : { reason: note }),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Could not save the waiver.');
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save the waiver.');
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={submit} className={review
    ? 'space-y-2 rounded-lg border border-[#F0E4D6] bg-[#FFFBF7] p-3 text-left text-xs'
    : 'space-y-3 text-left'}>
    {review && max > 0 && <label className="block space-y-1">
      <span>Extension days to waive (up to {max})</span>
      <input className={inputClass} type="number" min={1} max={max} step={1} required value={days} onChange={event => setDays(event.target.value)} />
    </label>}
    <label className={review ? 'block space-y-1' : 'block space-y-2 text-sm font-semibold text-slate-800'}>
      <span>{review ? 'Decision note (optional)' : 'Reason for your request'}</span>
      <textarea className={review ? inputClass : 'w-full resize-y rounded-xl border border-[#E8DBCD] bg-[#FFFCF8] px-3.5 py-3 text-sm font-normal leading-6 text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20'}
        rows={review ? 2 : 4} maxLength={1000} required={!review} autoFocus={!review}
        aria-describedby={review ? undefined : noteHintId}
        placeholder={review ? undefined : 'Briefly explain why you need the extension waived.'}
        value={note} onChange={event => setNote(event.target.value)} />
    </label>
    {!review && <p id={noteHintId} className="text-xs leading-5 text-slate-600">Share only the details HR needs to review the request. A medical diagnosis is unnecessary.</p>}
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
    <div className={review ? 'flex flex-wrap gap-2' : 'flex flex-wrap justify-end gap-2 border-t border-[#F0E4D6] pt-4'}>
      {onCancel && <button type="button" onClick={onCancel} disabled={busy}
        className="min-h-11 rounded-xl border border-[#E8DBCD] bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50">
        Cancel
      </button>}
      {(!review || max > 0) && <button type="submit" disabled={busy || (!review && !note.trim())}
        className={review ? buttonClass : 'inline-flex min-h-11 items-center gap-2 rounded-xl bg-orange-700 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700 disabled:opacity-50'}>
        {!review && (busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />)}
        {busy ? 'Saving…' : review ? 'Approve waiver' : 'Send request'}
      </button>}
      {review && <button type="submit" value="reject" formNoValidate disabled={busy}
        className="rounded-lg border border-rose-200 px-3 py-2 font-semibold text-rose-700 disabled:opacity-50">Reject waiver</button>}
    </div>
  </form>;
}

export function ExtensionWaiverRecord({ record, onSaved }: { record?: WaiverRecord; onSaved: () => void }) {
  const [requestOpen, setRequestOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (requestOpen && dialog && !dialog.open) dialog.showModal();
  }, [record, requestOpen]);

  if (!record) return null;
  const { waiver } = record;
  return <div className="mt-2 space-y-1 text-xs text-slate-600">
    {record.extensionDays > 0 && <p>Extension added: {record.extensionDays} days{record.waivedDays > 0 && ` · ${record.waivedDays} waived`}</p>}
    {waiver ? <>
      <p><strong>Waiver:</strong> {waiver.status}{waiver.status === 'Approved' && ` · ${waiver.approvedDays} days approved`}</p>
      {waiver.reviewNote && <p className="break-words">{waiver.reviewNote}</p>}
    </> : record.extensionDays > 0 && <>
      <button type="button" onClick={() => setRequestOpen(true)} aria-haspopup="dialog"
        className="mt-1 inline-flex items-center gap-2 rounded-lg border border-orange-200 bg-white px-3 py-2 font-semibold text-orange-800 transition hover:border-orange-300 hover:bg-orange-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700">
        Request Extension Waiver <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {requestOpen && <dialog ref={dialogRef} aria-labelledby={titleId} onClose={() => setRequestOpen(false)}
        className="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-3xl border border-[#F0E4D6] bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/50">
        <header className="flex items-start justify-between gap-3 border-b border-[#F0E4D6] bg-[#FFF7ED] px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-orange-200 bg-white text-orange-800">
              <FileCheck2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h3 id={titleId} className="text-lg font-extrabold leading-tight tracking-tight text-slate-950">Request Extension Waiver</h3>
              <p className="mt-1 text-xs leading-5 text-slate-600">Ask HR to review the days added to your internship.</p>
            </div>
          </div>
          <button type="button" aria-label="Close waiver request" onClick={() => dialogRef.current?.close()}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-slate-600 transition hover:bg-orange-100 focus-visible:outline-2 focus-visible:outline-orange-700">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>
        <div className="space-y-5 px-5 py-5 sm:px-6">
          <dl className="grid gap-3 rounded-2xl border border-[#F0E4D6] bg-[#FFFCF8] px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <CalendarDays className="h-3.5 w-3.5 text-orange-800" aria-hidden="true" />
                {record.kind === 'leave' ? 'Leave record' : 'WFH record'}
              </dt>
              <dd className="mt-1 break-words text-sm font-semibold leading-5 text-slate-900">{record.label}</dd>
            </div>
            <div className="border-t border-[#F0E4D6] pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
              <dt className="text-xs font-medium text-slate-600">Extension added</dt>
              <dd className="mt-1 text-sm font-extrabold text-orange-800">+{record.extensionDays} {record.extensionDays === 1 ? 'day' : 'days'}</dd>
            </div>
          </dl>
          <WaiverForm record={record} onCancel={() => dialogRef.current?.close()} onSaved={() => {
            dialogRef.current?.close();
            onSaved();
          }} />
        </div>
      </dialog>}
    </>}
  </div>;
}

export function ExtensionWaiverReview() {
  const { records, error, loading, refresh } = useExtensionWaivers(true, true);
  return <section className="mt-4 space-y-3 rounded-xl border border-[#F0E4D6] bg-white p-4">
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-bold text-slate-900">Intern Extension Waivers</h2>
      <button type="button" onClick={refresh} className="text-xs font-semibold text-orange-800">Refresh</button>
    </div>
    {loading && <p role="status" className="text-xs text-slate-600">Loading waiver requests…</p>}
    {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    {!loading && !error && records.length === 0 && <p className="text-xs text-slate-600">No pending extension waivers.</p>}
    {records.map(record => <article key={`${record.employeeId}:${record.kind}:${record.recordId}`} className="space-y-2 rounded-lg border border-[#F0E4D6] p-3 text-xs">
      <h3 className="font-bold text-slate-900">{record.employeeName} · {record.label}</h3>
      <p className="text-slate-600">{record.waiver?.requestedDays} days requested · {record.extensionDays} currently eligible</p>
      <p className="whitespace-pre-wrap break-words text-slate-700">{record.waiver?.reason}</p>
      <WaiverForm record={record} review onSaved={refresh} />
    </article>)}
  </section>;
}
