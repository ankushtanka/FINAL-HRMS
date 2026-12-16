'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, FileCheck2, MessageSquareText, Pencil } from 'lucide-react';
import { getISTDateString } from '@/lib/dateUtils';
import type { DailyWorkReport } from '@/types/dailyTasks';

export function MyWorkLog({ refreshKey = 0, onEditToday }: { refreshKey?: number; onEditToday: () => void }) {
  const [reports, setReports] = useState<DailyWorkReport[]>([]);
  const today = getISTDateString();

  useEffect(() => {
    fetch('/api/v1/work-reports?limit=30', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json) => setReports(json.success ? json.data : []))
      .catch(() => setReports([]));
  }, [refreshKey]);

  return (
    <section className="overflow-hidden rounded-2xl border border-[#F0E4D6] bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-[#F0E4D6] bg-[#FFFBF7] px-5 py-4">
        <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-900">
          <FileCheck2 className="h-4 w-4 text-orange-600" />My Work Log
        </h3>
        <span className="text-xs text-slate-500">{reports.length} submitted</span>
      </div>
      {reports.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500">Clock out karte waqt aapke submitted daily work logs yahan dikhenge.</div>
      ) : (
        <div className="divide-y divide-[#F0E4D6]">
          {reports.map((r) => {
            const editable = r.date === today && r.reviewStatus !== 'REVIEWED';
            const done = r.taskUpdates.filter((u) => u.status === 'Done').length;
            return (
              <div key={String(r._id)} className="space-y-3 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-bold text-slate-900">{r.date}</span>
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                      <Clock className="h-3.5 w-3.5 text-orange-600" />{r.clockIn || '—'} — {r.clockOut || '—'} ({Number(r.hours || 0).toFixed(1)} hrs)
                    </span>
                    {r.taskUpdates.length > 0 && (
                      <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-800">{done}/{r.taskUpdates.length} tasks done</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {r.reviewStatus === 'REVIEWED' ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />Reviewed</span>
                    ) : (
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">Pending Review</span>
                    )}
                    {editable && (
                      <button type="button" onClick={onEditToday} className="inline-flex items-center gap-1 rounded-lg border border-[#F0E4D6] bg-orange-50 px-2.5 py-1 text-xs font-semibold text-slate-800 hover:bg-orange-100">
                        <Pencil className="h-3 w-3" />Edit
                      </button>
                    )}
                  </div>
                </div>
                {r.taskUpdates.length > 0 && (
                  <ul className="space-y-1 text-xs">
                    {r.taskUpdates.map((u) => (
                      <li key={u.taskId} className="flex flex-wrap items-baseline gap-2 text-slate-800">
                        <span className="font-semibold">{u.taskTitle}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">{u.status}</span>
                        {u.note && <span className="text-slate-500">— {u.note}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {r.extraWork.length > 0 && (
                  <ul className="list-disc space-y-1 pl-4 text-xs text-slate-700">{r.extraWork.map((l, i) => <li key={i}>{l}</li>)}</ul>
                )}
                {r.blockers && (
                  <div className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span><strong>Blocker:</strong> {r.blockers}</span>
                  </div>
                )}
                {r.managerComment && (
                  <div className="flex items-start gap-2 rounded-xl border border-[#F0E4D6] bg-orange-50/60 px-3 py-2 text-xs text-slate-800">
                    <MessageSquareText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600" /><span><strong>Manager comment:</strong> {r.managerComment}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
