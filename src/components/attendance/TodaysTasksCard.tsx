'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ClipboardList, Repeat } from 'lucide-react';
import { getISTDateString } from '@/lib/dateUtils';
import type { DailyTask, TaskStatus } from '@/types/dailyTasks';
import { TaskAttachmentPreview } from '@/components/tasks/TaskAttachment';

type TaskRow = DailyTask & { assignedByName?: string };
const PRIORITY_STYLE: Record<string, string> = {
  High: 'bg-rose-50 text-rose-700',
  Medium: 'bg-amber-50 text-amber-700',
  Low: 'bg-cyan-50 text-cyan-700',
};
const STATUSES: TaskStatus[] = ['To Do', 'In Progress', 'Done'];

export function TodaysTasksCard({ refreshKey = 0 }: { refreshKey?: number }) {
  const [tasks, setTasks] = useState<TaskRow[]>([]);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/tasks?date=${getISTDateString()}&includeOverdue=1`, { cache: 'no-store' });
      const json = await res.json();
      setTasks(json.success ? json.data : []);
    } catch { setTasks([]); }
  }, []);
  useEffect(() => {
    load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load, refreshKey]);

  const changeStatus = async (task: TaskRow, status: TaskStatus) => {
    const previous = tasks;
    setTasks((list) => list.map((t) => (t._id === task._id ? { ...t, status } : t)));
    try {
      const res = await fetch('/api/v1/tasks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: task._id, status }),
      });
      if (!res.ok) setTasks(previous);
    } catch { setTasks(previous); }
  };

  const done = tasks.filter((t) => t.status === 'Done').length;
  return (
    <section className="overflow-hidden rounded-2xl border border-[#F0E4D6] bg-white shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0E4D6] bg-[#FFFBF7] px-5 py-4">
        <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-900">
          <ClipboardList className="h-4 w-4 text-orange-600" />Today&apos;s Assigned Tasks
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-slate-800">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />{done} / {tasks.length} Done
        </span>
      </div>
      {tasks.length === 0 ? (
        <div className="px-6 py-10 text-center text-sm text-slate-500">No tasks assigned yet. Manager ke assign kiye tasks yahan dikhenge.</div>
      ) : (
        <div className="divide-y divide-[#F0E4D6]">
          {tasks.map((task) => (
            <div key={String(task._id)} className="flex flex-col justify-between gap-3 px-5 py-3.5 sm:flex-row sm:items-center">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-sm font-semibold ${task.status === 'Done' ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{task.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_STYLE[task.priority] || ''}`}>{task.priority}</span>
                  {task.recurrence === 'Daily' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500"><Repeat className="h-3 w-3" />Daily</span>
                  )}
                </div>
                {task.description && <p className="text-xs text-slate-500">{task.description}</p>}
                {task.attachment && (
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-slate-600">Assignment attachment</p>
                    <TaskAttachmentPreview taskId={task._id} attachment={task.attachment} />
                  </div>
                )}
                {task._id && <Link href={`/employee/daily-tasks?attach=${encodeURIComponent(task._id)}`} className="inline-flex py-1 text-xs font-semibold text-orange-700 hover:underline">Attach proof</Link>}
                <div className="text-[11px] text-slate-400">Due: {task.dueDate} · Assigned by {task.assignedByName || 'Manager'}</div>
              </div>
              <select
                aria-label={`Status for ${task.title}`}
                value={task.status}
                onChange={(e) => changeStatus(task, e.target.value as TaskStatus)}
                className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/30"
              >
                {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
