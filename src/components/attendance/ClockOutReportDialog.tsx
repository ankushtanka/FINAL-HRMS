'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, Clock, Plus, Trash2, X } from 'lucide-react';
import type { DailyTask, TaskStatus, TaskUpdateItem } from '@/types/dailyTasks';
import { validateWorkReportPayload } from '@/types/dailyTasks';
import { requestPosition } from '@/lib/clientGeo';
import { getISTDateString } from '@/lib/dateUtils';

interface ClockOutReportDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  isEditing?: boolean;
}

const STATUS_OPTIONS: TaskStatus[] = ['To Do', 'In Progress', 'Done'];

export function ClockOutReportDialog({ open, onClose, onSuccess, isEditing = false }: ClockOutReportDialogProps) {
  const [taskUpdates, setTaskUpdates] = useState<TaskUpdateItem[]>([]);
  const [extraWork, setExtraWork] = useState<string[]>(['']);
  const [blockers, setBlockers] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const today = getISTDateString();
    setError(null);
    Promise.all([
      fetch(`/api/v1/tasks?date=${today}&includeOverdue=1`, { cache: 'no-store' }).then((r) => r.json()),
      isEditing
        ? fetch(`/api/v1/work-reports?date=${today}`, { cache: 'no-store' }).then((r) => r.json())
        : Promise.resolve(null),
    ])
      .then(([taskRes, reportRes]) => {
        const list: DailyTask[] = taskRes?.data || [];
        const existing = reportRes?.data?.[0];
        setTaskUpdates(
          list.map((t) => {
            const prev = existing?.taskUpdates?.find((u: TaskUpdateItem) => u.taskId === String(t._id));
            return { taskId: String(t._id), taskTitle: t.title, status: t.status, note: prev?.note ?? '' };
          })
        );
        setExtraWork(existing?.extraWork?.length ? existing.extraWork : ['']);
        setBlockers(existing?.blockers || '');
      })
      .catch(() => {});
  }, [open, isEditing]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateWorkReportPayload(taskUpdates, extraWork);
    if (validationErr) {
      setError(validationErr);
      return;
    }

    if (isEditing) {
      setSubmitting(true);
      setError(null);
      try {
        const res = await fetch('/api/v1/work-reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskUpdates,
            extraWork: extraWork.map((l) => l.trim()).filter(Boolean),
            blockers: blockers.trim(),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) { setError(json.message || 'Failed to update work log.'); return; }
        onSuccess();
        onClose();
      } catch {
        setError('Network error.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const cleanExtra = extraWork.map((line) => line.trim()).filter(Boolean);
      const summaryLines = [
        ...taskUpdates.filter((item) => item.status !== 'To Do' || item.note.trim()).map((item) =>
          `${item.status}: ${item.taskTitle}${item.note.trim() ? ` — ${item.note.trim()}` : ''}`
        ),
        ...cleanExtra,
      ];
      const workSummary = summaryLines.join('\n');
      if (workSummary.trim().length < 20) {
        setError('Add at least 20 characters about your work before checking out.');
        return;
      }
      const position = await requestPosition(5000);
      const res = await fetch('/api/v1/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CLOCK_OUT',
          workSummary,
          ...(position.ok ? { geo: position.geo } : {}),
          workReport: {
            taskUpdates,
            extraWork: cleanExtra,
            blockers: blockers.trim(),
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setError(json.message || 'Failed to clock out.');
        return;
      }
      onSuccess();
      onClose();
    } catch {
      setError('Network error while clocking out.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{isEditing ? "Edit Today's Work Log" : 'Clock Out — Daily Work Summary'}</h2>
            <p className="text-xs text-slate-500">
              Share what you completed today. Your manager will receive this report immediately.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {taskUpdates.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Assigned Tasks ({taskUpdates.length})
              </div>
              {taskUpdates.map((item) => (
                <div key={item.taskId} className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{item.taskTitle}</span>
                    <select
                      value={item.status}
                      onChange={(e) =>
                        setTaskUpdates((prev) =>
                          prev.map((u) =>
                            u.taskId === item.taskId ? { ...u, status: e.target.value as TaskStatus } : u
                          )
                        )
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    placeholder="Short progress note..."
                    value={item.note}
                    onChange={(e) =>
                      setTaskUpdates((prev) =>
                        prev.map((u) => (u.taskId === item.taskId ? { ...u, note: e.target.value } : u))
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Additional Work Done
              </label>
              <button
                type="button"
                onClick={() => setExtraWork((prev) => [...prev, ''])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Add item
              </button>
            </div>
            {extraWork.map((line, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="What else did you work on today?"
                  value={line}
                  onChange={(e) =>
                    setExtraWork((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                {extraWork.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setExtraWork((prev) => prev.filter((_, i) => i !== idx))}
                    className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="space-y-1">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Blockers / Help Needed (Optional)
            </label>
            <textarea
              rows={2}
              placeholder="Any dependency or question for your manager?"
              value={blockers}
              onChange={(e) => setBlockers(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="rounded-xl border px-4 py-2 text-xs font-semibold">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-60"
            >
              <Clock className="h-3.5 w-3.5" />
              {submitting ? 'Submitting...' : isEditing ? 'Save Changes' : 'Submit & Clock Out'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
