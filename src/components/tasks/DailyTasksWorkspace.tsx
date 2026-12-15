'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, CheckCircle2, ChevronDown, Clock3, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { DailyTask, DailyWorkReport, TaskPriority, TaskRecurrence, TaskReviewDecision } from '@/types/dailyTasks';
import { getISTDateString } from '@/lib/dateUtils';
import { TASK_ATTACHMENT_MAX_BYTES, type TaskProgressUpdate } from '@/types/dailyTasks';
import { TaskAttachmentInput, TaskAttachmentLink, taskRequestBody } from '@/components/tasks/TaskAttachment';
import { TaskProgressReplies, TaskProgressReplyForm } from '@/components/tasks/TaskProgressReplies';

interface TeamMember { employeeId: string; name: string; designation?: string; }
const tabs = ['updates', 'assign', 'progress'] as const;
type Tab = typeof tabs[number];

interface TeamProgress {
  tasks: DailyTask[];
  reports: DailyWorkReport[];
  start: string;
  end: string;
  missingLogs: Record<string, number>;
}

function taskStatus(task: DailyTask) {
  if (task.status === 'Done') {
    if (task.review?.status === 'PENDING') return 'Pending Review';
    if (task.review?.status === 'REVIEWED') return 'Approved';
  } else {
    if (task.isBlocked) return 'Blocked';
    if (task.requestedChanges) return 'Changes Requested';
  }
  return task.status;
}

function taskNote(task: DailyTask) {
  return task.progressUpdates?.at(-1)?.message || task.notes;
}

export function DailyTasksWorkspace({ unassignedReview = false }: { unassignedReview?: boolean }) {
  const reviewQuery = unassignedReview ? "unassignedReview=1" : "";
  const [tab, setTab] = useState<Tab>('updates');
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [taskReviews, setTaskReviews] = useState<DailyTask[]>([]);
  const [savingTaskReview, setSavingTaskReview] = useState<string | null>(null);
  const [reports, setReports] = useState<DailyWorkReport[]>([]);
  const [progress, setProgress] = useState<TeamProgress | null>(null);
  const [progressError, setProgressError] = useState(false);
  const [progressPeriod, setProgressPeriod] = useState<'today' | 'week' | 'lastWeek'>('today');
  const [date, setDate] = useState(getISTDateString());
  const today = getISTDateString();
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState(getISTDateString());
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('One-time');
  const [comments, setComments] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showNotSubmittedOnly, setShowNotSubmittedOnly] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const flash = useCallback((type: 'success' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 3000);
  }, []);

  const load = useCallback(async () => {
    try {
      if (unassignedReview) {
        const response = await fetch('/api/v1/work-reports?unassignedReview=1&limit=200', { cache: 'no-store' });
        if (!response.ok) throw new Error('Unable to load pending work logs.');
        const { data } = await response.json();
        setReports(data);
        return;
      }
      const responses = await Promise.all([
        fetch('/api/v1/manager/team?limit=500'),
        fetch(`/api/v1/tasks?date=${today}&includeOverdue=1`),
        fetch(`/api/v1/work-reports?date=${date}`),
      ]);
      if (responses.some((response) => !response.ok)) throw new Error('Unable to load team task and work log data.');
      const [teamRes, taskRes, reportRes] = await Promise.all(responses.map((response) => response.json()));
      if ([teamRes, taskRes, reportRes].some((json) => json?.success === false)) {
        throw new Error('Unable to load team task and work log data.');
      }
      const remainingPages = Array.from(
        { length: Math.max(0, (teamRes.data?.pagination?.totalPages || 1) - 1) },
        (_, index) => index + 2,
      );
      const remainingMembers = await Promise.all(remainingPages.map(async page => {
        const response = await fetch(`/api/v1/manager/team?limit=500&page=${page}`);
        if (!response.ok) throw new Error('Unable to load the full team.');
        const { data } = await response.json();
        return data.teamMembers as TeamMember[];
      }));
      setTeam([...(teamRes.data?.teamMembers || []), ...remainingMembers.flat()]);
      setTasks(taskRes.data || []);
      setReports(reportRes.data || []);
    } catch (error) {
      flash('error', error instanceof Error ? error.message : 'Unable to load team task and work log data.');
    }
  }, [date, today, flash, unassignedReview]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (tab !== 'progress') return;
    const controller = new AbortController();
    setProgressError(false);
    fetch(`/api/v1/work-reports?teamProgress=1&period=${progressPeriod}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Unable to load team progress.');
        const { data } = await response.json();
        if (!controller.signal.aborted) setProgress(data);
      })
      .catch(() => { if (!controller.signal.aborted) setProgressError(true); });
    return () => controller.abort();
  }, [tab, today, progressPeriod]);

  const [reviewLoadError, setReviewLoadError] = useState(false);
  const loadTaskReviews = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/v1/tasks?reviews=1&date=${date}&${reviewQuery}`, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('Unable to load completed tasks.');
    const { data, employees } = await response.json();
    if (signal?.aborted) return;
    setReviewLoadError(false);
    setTaskReviews(data);
    if (unassignedReview) {
      setTeam(employees.map((employee: TeamMember & { _id: string; firstName?: string; lastName?: string }) => ({
        employeeId: employee.employeeId || employee._id,
        name: employee.name || [employee.firstName, employee.lastName].filter(Boolean).join(" ") || employee.employeeId || employee._id,
        designation: employee.designation,
      })));
    }
  }, [date, reviewQuery, unassignedReview]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    const refresh = async () => {
      try {
        await loadTaskReviews(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) setReviewLoadError(true);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 5000);
    };
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [loadTaskReviews]);

  const reviewTask = async (task: DailyTask, decision: TaskReviewDecision) => {
    if (!task.review || savingTaskReview) return;
    const { submissionId } = task.review;
    const managerComment = (comments[submissionId] || '').trim();
    if (decision === 'requestChanges' && !managerComment) {
      flash('error', 'Describe what the employee needs to change.');
      document.getElementById(`task-review-feedback-${submissionId}`)?.focus();
      return;
    }
    setSavingTaskReview(submissionId);
    try {
      const response = await fetch(`/api/v1/tasks?${reviewQuery}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: task._id, reviewSubmissionId: submissionId, managerComment, decision }),
      });
      const result = await response.json();
      if (!response.ok) {
        flash('error', result.message || 'Could not save the task review.');
        return;
      }
      setTaskReviews(previous => previous.map(item => item.review?.submissionId === submissionId
        ? result.data
        : item));
      setTasks(previous => previous.map(item => item._id === task._id ? result.data : item));
      flash('success', decision === 'approve' ? 'Task approved.' : 'Task returned for changes.');
    } catch {
      flash('error', 'Could not save the task review.');
    } finally {
      setSavingTaskReview(null);
    }
  };

  const handleAssign = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedIds.length || !title.trim()) return;
    const form = event.currentTarget;
    const selected = new FormData(form).get('attachment');
    const file = selected instanceof File && selected.name ? selected : undefined;
    if (file && file.size > TASK_ATTACHMENT_MAX_BYTES) {
      flash('error', 'The attachment must be 3 MB or smaller.');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch('/api/v1/tasks', {
        method: 'POST',
        ...taskRequestBody({ employeeIds: selectedIds, title: title.trim(), description, dueDate, priority, recurrence }, file),
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) { flash('error', json.message || 'Task assign nahi hua.'); return; }
      flash('success', `Assigned "${title.trim()}" to ${selectedIds.length} team member(s).`);
      form.reset();
      setTitle(''); setDescription('');
      await load();
    } catch {
      flash('error', 'Task assign nahi hua.');
    } finally { setSaving(false); }
  };
  const saveReview = async (id: string, markReviewed = false) => {
    try {
      const res = await fetch(`/api/v1/work-reports/${id}?${reviewQuery}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ managerComment: comments[id] ?? reports.find(r => r._id === id)?.managerComment ?? '', markReviewed }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) { flash('error', json.message || 'Review save nahi hua.'); return; }
      flash('success', markReviewed ? 'Marked as reviewed.' : 'Comment saved.');
      await load();
    } catch {
      flash('error', 'Review save nahi hua.');
    }
  };
  const updateTaskStatus = async (task: DailyTask, status: string) => {
    try {
      const res = await fetch('/api/v1/tasks', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: task._id, status }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) { flash('error', json.message || 'Status update nahi hua.'); return; }
      await load();
    } catch {
      flash('error', 'Status update nahi hua.');
    }
  };
  const deleteTask = async (task: DailyTask) => {
    if (!window.confirm(`Delete "${task.title}"?`)) return;
    try {
      const res = await fetch(`/api/v1/tasks?taskId=${encodeURIComponent(String(task._id || ''))}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) { flash('error', json.message || 'Task delete nahi hua.'); return; }
      flash('success', 'Task deleted.');
      await load();
    } catch {
      flash('error', 'Task delete nahi hua.');
    }
  };
  const visibleTeam = selectedEmployeeId === 'all' ? team : team.filter(member => member.employeeId === selectedEmployeeId);
  const visibleReports = selectedEmployeeId === 'all' ? reports : reports.filter(report => report.employeeId === selectedEmployeeId);
  const visibleTasks = selectedEmployeeId === 'all' ? tasks : tasks.filter(task => task.employeeId === selectedEmployeeId);
  const needsReview = taskReviews.filter(task => taskStatus(task) === 'Pending Review');
  const pendingTaskReviewCount = needsReview.length;
  const visiblePendingReviews = needsReview.filter(task => selectedEmployeeId === 'all' || task.employeeId === selectedEmployeeId);
  const otherReviews = taskReviews.filter(task => taskStatus(task) !== 'Pending Review' &&
    (selectedEmployeeId === 'all' || task.employeeId === selectedEmployeeId));
  const currentTaskById = new Map([...tasks, ...(progress?.tasks || []), ...taskReviews].map(task => [task._id, task]));
  const isInProgressPeriod = (date?: string) => Boolean(progress && date && date >= progress.start && date <= progress.end);
  const progressTasks = [...currentTaskById.values()].filter(task => {
    const taskDate = task.recurrenceDate || task.dueDate;
    return isInProgressPeriod(taskDate) || (task.status === 'Done' && isInProgressPeriod(task.review?.completedDate));
  });
  const notSubmitted = unassignedReview ? [] : visibleTeam.filter(member => !reports.some(report => report.employeeId === member.employeeId));
  const notSubmittedCount = notSubmitted.length;
  const tabsLabel: Record<Tab, string> = { updates: 'Daily Updates', assign: 'Assign Tasks', progress: 'Team Progress' };
  const employeeFilter = (
    <select aria-label="Filter by employee" value={selectedEmployeeId} onChange={event => setSelectedEmployeeId(event.target.value)}
      className="rounded-xl border border-orange-100 bg-[#FFFAF5] px-3 py-2 text-xs">
      <option value="all">All Team Members ({team.length})</option>
      {team.map(member => <option key={member.employeeId} value={member.employeeId}>{member.name}</option>)}
    </select>
  );

  return <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
    <header><h1 className="text-2xl font-bold text-slate-900">{unassignedReview ? "Unassigned Work Reviews" : "Daily Tasks & Work Logs"}</h1><p className="mt-1 text-xs text-slate-500">{unassignedReview ? "Review tasks and clock-out logs for employees without a reporting manager." : "Assign tasks, review completed work, and check team clock-out summaries."}</p></header>
    {notice && <div className={`rounded-xl px-4 py-2 text-xs font-semibold ${notice.type === 'success' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{notice.text}</div>}
    {!unassignedReview && <nav className="inline-flex flex-wrap rounded-full border border-orange-100 bg-orange-50/70 p-1">{tabs.map(item => <button key={item} onClick={() => setTab(item)} className={`rounded-full px-4 py-2 text-xs font-semibold ${tab === item ? 'bg-white text-orange-700 shadow-sm' : 'text-slate-600 hover:text-orange-700'}`}>{tabsLabel[item]}{item === 'updates' && <span className="ml-2 rounded-full bg-orange-100 px-1.5 py-0.5 text-[10px]" aria-label={`${pendingTaskReviewCount} tasks need review`}>{pendingTaskReviewCount}</span>}{item === 'assign' && <span className="ml-2 rounded-full bg-orange-100 px-1.5 py-0.5 text-[10px]">{tasks.filter((t) => t.status !== 'Done').length}</span>}</button>)}</nav>}

    {tab === 'updates' && <div className="space-y-4">
      <section className="space-y-3 rounded-2xl border border-orange-100 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">Needs Review ({visiblePendingReviews.length})</h2>
          {employeeFilter}
        </div>
        {reviewLoadError && <p role="alert" className="text-xs text-rose-700">Unable to load task reviews.</p>}
        {!reviewLoadError && visiblePendingReviews.length === 0 && <p className="text-xs text-slate-500">No tasks need review for this selection.</p>}
        {[...visiblePendingReviews, ...otherReviews].map((task, index) => {
          const review = task.review;
          const memberName = team.find(member => member.employeeId === task.employeeId)?.name || task.employeeId;
          const recentReviewHeading = index === visiblePendingReviews.length
            ? <h3 className="border-t border-orange-100 pt-3 text-xs font-bold text-slate-800">Recent Review Activity</h3>
            : null;
          if (task.status !== 'Done' && task.requestedChanges) {
            return (
              <div key={task._id} className="space-y-3">
                {recentReviewHeading}
                <article className="space-y-2 rounded-xl bg-orange-50/60 p-3 text-xs">
                <div className="flex flex-wrap justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{task.title}</h3>
                    <p className="text-slate-600">{memberName} · Returned {task.requestedChanges.date}</p>
                  </div>
                  <span className="font-semibold text-orange-800">Changes Requested</span>
                </div>
                <p className="whitespace-pre-wrap">{task.requestedChanges.message}</p>
              </article>
              </div>
            );
          }
          if (!review) return null;
          return (
            <div key={review.submissionId} className="space-y-3">
              {recentReviewHeading}
              <article className="space-y-2 rounded-xl bg-orange-50/60 p-3 text-xs">
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{task.title}</h3>
                  <p className="text-slate-600">{memberName} · Completed {review.completedDate}</p>
                </div>
                <span className="font-semibold text-orange-800">
                  {review.status === 'REVIEWED' ? 'Approved' : 'Pending Review'}
                </span>
              </div>
              {task.description && <p>{task.description}</p>}
              {task.attachment && <TaskAttachmentLink unassignedReview={unassignedReview} taskId={task._id} attachment={task.attachment} />}
              {taskNote(task) && <p className="whitespace-pre-wrap text-slate-600"><b>Latest update</b> {taskNote(task)}</p>}
              {task.progressUpdates?.some(update => update.attachment) && (
                <div className="space-y-1">
                  <p className="font-semibold text-slate-700">Intern attachments</p>
                  <div className="flex flex-wrap gap-2">
                    {task.progressUpdates.filter(update => update.attachment).map(update => (
                      <TaskAttachmentLink unassignedReview={unassignedReview} key={update.attachment?.fileId} taskId={task._id} attachment={update.attachment} />
                    ))}
                  </div>
                </div>
              )}
              {review.status !== 'PENDING' ? (
                review.managerComment && <p className="whitespace-pre-wrap">{review.managerComment}</p>
              ) : (
                <form onSubmit={event => event.preventDefault()} className="flex flex-wrap gap-2">
                  {task.requestedChanges && <p className="w-full whitespace-pre-wrap text-slate-600"><b>Previous feedback</b> {task.requestedChanges.message}</p>}
                  <input
                    id={`task-review-feedback-${review.submissionId}`}
                    aria-label={`Feedback for ${task.title}`}
                    value={comments[review.submissionId] || ''}
                    onChange={event => setComments(previous => ({ ...previous, [review.submissionId]: event.target.value }))}
                    maxLength={3000}
                    placeholder="Feedback required when requesting changes"
                    className="min-w-[180px] flex-1 rounded-full border border-orange-100 bg-white px-4 py-2"
                  />
                  <button type="button" onClick={() => reviewTask(task, 'approve')} disabled={savingTaskReview !== null} className="rounded-full bg-orange-600 px-4 py-2 font-bold text-white disabled:opacity-50">
                    Approve Task
                  </button>
                  <button type="button" onClick={() => reviewTask(task, 'requestChanges')} disabled={savingTaskReview !== null} className="rounded-full border border-orange-200 bg-white px-4 py-2 font-bold text-orange-800 disabled:opacity-50">
                    Request Changes
                  </button>
                </form>
              )}
            </article>
            </div>
          );
        })}
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-100 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-bold text-slate-900">Clock-out work logs</h2>
          {unassignedReview && <button type="button" onClick={load} className="inline-flex items-center gap-1 rounded-lg border border-orange-100 px-2 py-1 text-xs font-semibold text-orange-700"><RefreshCw className="h-3 w-3" />Refresh</button>}
          {!unassignedReview && <input aria-label="Work log date" type="date" value={date} onChange={e => setDate(e.target.value)} className="rounded-xl border border-orange-100 bg-[#FFFAF5] px-3 py-2 text-xs" />}
        </div>
        {!unassignedReview && <button type="button" aria-pressed={showNotSubmittedOnly} onClick={() => setShowNotSubmittedOnly(value => !value)} className={`rounded-full px-3 py-2 text-xs font-semibold ${showNotSubmittedOnly ? 'bg-orange-600 text-white' : 'bg-orange-50 text-orange-700'}`}>Not submitted yet ({notSubmittedCount})</button>}
      </div>
      {!!notSubmitted.length && <section className="rounded-2xl border border-dashed border-orange-200 bg-orange-50/40 p-4"><div className="text-[11px] font-bold uppercase tracking-wider text-orange-800">Pending submission for {date}</div><div className="mt-2 flex flex-wrap gap-2">{notSubmitted.map(m => <span key={m.employeeId} className="rounded-full border border-orange-100 bg-white px-3 py-1.5 text-xs text-slate-700">{m.name} · {m.designation}</span>)}</div></section>}
      {visibleTasks.length > 0 && <section className="overflow-hidden rounded-2xl border border-orange-100 bg-white"><header className="border-b border-orange-100 px-5 py-3 text-xs font-bold uppercase">Assigned Tasks {selectedEmployeeId !== 'all' ? `· ${visibleTeam[0]?.name || ''}` : '· All Team Members'}</header>{visibleTasks.map(task => <div key={task._id} className="flex flex-wrap items-center justify-between gap-2 border-b border-orange-50 px-5 py-3 text-xs"><span><b>{task.title}</b><span className="ml-2 text-slate-500">{visibleTeam.find(member => member.employeeId === task.employeeId)?.name}</span></span><span className="text-slate-500">Due {task.dueDate} · {task.status}</span></div>)}</section>}
      {!unassignedReview && selectedEmployeeId !== 'all' && visibleTasks.length === 0 && <div className="rounded-2xl border border-dashed border-orange-200 bg-white p-5 text-center text-xs text-slate-500">No tasks assigned to this employee.</div>}
      {!showNotSubmittedOnly && !visibleReports.length && <div className="rounded-2xl border border-dashed border-orange-200 bg-white p-8 text-center text-sm text-slate-500">{unassignedReview ? "No pending work logs for this selection." : "No work reports submitted for this date and selection."}</div>}
      {!showNotSubmittedOnly && visibleReports.map(report => { const member = team.find(m => m.employeeId === report.employeeId); const done = report.taskUpdates.filter(t => t.status === 'Done').length; const id = String(report._id); return <article key={id} className="space-y-3 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div className="flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-100 text-xs font-bold text-orange-700">{(member?.name || report.employeeId).split(' ').map(s => s[0]).slice(0,2).join('')}</div><div><div className="font-bold text-slate-900">{member?.name || report.employeeId}</div><div className="text-xs text-slate-500">{member?.designation || 'Employee'} · <Clock3 className="inline h-3 w-3" /> Out {report.clockOut || '—'} ({Number(report.hours).toFixed(1)} hrs)</div></div></div><div className="flex gap-2"><span className="rounded-full bg-orange-50 px-3 py-1.5 text-xs font-semibold">{done}/{report.taskUpdates.length} tasks done</span><span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${report.reviewStatus === 'REVIEWED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{report.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Pending Review'}</span></div></div>
        {!!report.taskUpdates.length && <div><div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">Assigned task updates</div><div className="space-y-2">{report.taskUpdates.map(item => <div key={item.taskId} className="rounded-xl bg-[#FFFAF5] px-3 py-2 text-xs"><b>{item.taskTitle}</b><span className="float-right rounded-full bg-white px-2 py-0.5">{item.status}</span>{item.note && <p className="mt-1 text-slate-500">{item.note}</p>}</div>)}</div></div>}
        {!!report.extraWork.length && <div><div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Additional work</div><ul className="mt-1 list-disc pl-5 text-xs text-slate-700">{report.extraWork.map((line,i) => <li key={i}>{line}</li>)}</ul></div>}{report.blockers && <div className="flex gap-2 rounded-xl bg-rose-50 p-3 text-xs text-rose-700"><AlertTriangle className="h-4 w-4"/>{report.blockers}</div>}
        <div className="flex flex-wrap gap-2 border-t border-orange-100 pt-3"><input value={comments[id] ?? report.managerComment ?? ''} onChange={e => setComments(p => ({...p,[id]:e.target.value}))} placeholder="Add manager feedback or next step..." className="min-w-[180px] flex-1 rounded-full border border-orange-100 bg-[#FFFAF5] px-4 py-2 text-xs"/><button onClick={() => saveReview(id)} className="rounded-full border border-orange-100 bg-orange-50 px-4 py-2 text-xs font-semibold">Save Comment</button>{report.reviewStatus !== 'REVIEWED' && <button onClick={() => saveReview(id,true)} className="rounded-full bg-orange-600 px-4 py-2 text-xs font-bold text-white"><CheckCircle2 className="mr-1 inline h-4 w-4"/>Mark Reviewed</button>}</div></article>; })}
    </div>}

    {tab === 'assign' && <div className="grid gap-5 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.15fr)]"><form onSubmit={handleAssign} className="space-y-4 rounded-2xl border border-orange-100 bg-white p-5"><h2 className="flex items-center gap-2 text-sm font-bold uppercase"><Plus className="h-4 w-4 text-orange-600"/>Assign Daily Task</h2><fieldset className="block text-xs font-medium text-slate-600"><legend>Assign to team member(s)</legend><div className="mt-2 flex flex-wrap gap-2">{team.map(m => <button key={m.employeeId} type="button" aria-pressed={selectedIds.includes(m.employeeId)} title={m.name + " (" + m.employeeId + ")"} onClick={() => setSelectedIds(p => p.includes(m.employeeId) ? p.filter(id=>id!==m.employeeId) : [...p,m.employeeId])} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${selectedIds.includes(m.employeeId) ? 'bg-orange-600 text-white' : 'bg-orange-50 text-slate-700'}`}>{m.name.split(' ')[0]}</button>)}</div></fieldset><label className="block text-xs font-medium text-slate-600">Task Title<input required value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Implement CSV export" className="mt-1 w-full rounded-xl border border-orange-100 bg-[#FFFAF5] px-3 py-2.5 text-xs"/></label><label className="block text-xs font-medium text-slate-600">Description (Optional)<textarea value={description} onChange={e=>setDescription(e.target.value)} rows={3} placeholder="Short instructions or acceptance criteria" className="mt-1 w-full rounded-xl border border-orange-100 bg-[#FFFAF5] px-3 py-2.5 text-xs"/></label><div className="grid grid-cols-2 gap-3"><label className="text-xs text-slate-600">Due Date<input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)} className="mt-1 w-full rounded-xl border border-orange-100 bg-[#FFFAF5] px-2 py-2 text-xs"/></label><label className="text-xs text-slate-600">Priority<select value={priority} onChange={e=>setPriority(e.target.value as TaskPriority)} className="mt-1 w-full rounded-xl border border-orange-100 bg-[#FFFAF5] px-2 py-2 text-xs"><option>Low</option><option>Medium</option><option>High</option></select></label></div><label className="block text-xs text-slate-600">Recurrence<select value={recurrence} onChange={e=>setRecurrence(e.target.value as TaskRecurrence)} className="mt-1 w-full rounded-xl border border-orange-100 bg-[#FFFAF5] px-3 py-2 text-xs"><option>One-time</option><option>Daily</option></select></label><TaskAttachmentInput label="Attach an issue screenshot or reference file (optional)" disabled={saving} /><button disabled={saving || !selectedIds.length} className="w-full rounded-full bg-orange-600 py-2.5 text-xs font-bold text-white disabled:opacity-50">{saving ? 'Assigning…' : 'Assign Task'}</button></form>
      <section className="overflow-hidden rounded-2xl border border-orange-100 bg-white">
        <header className="flex justify-between border-b border-orange-100 px-5 py-4 text-xs font-bold uppercase">
          Active Team Tasks
          <span className="flex items-center gap-3 font-normal normal-case text-slate-500">
            {tasks.length} total
            <button type="button" onClick={load} className="inline-flex items-center gap-1 rounded-lg border border-orange-100 bg-white px-2 py-1 font-semibold text-orange-700 hover:bg-orange-50"><RefreshCw className="h-3 w-3" />Refresh</button>
          </span>
        </header>
        {tasks.map((task) => {
          const taskId = String(task._id || '');
          const isExpanded = expandedTaskId === taskId;
          const progressUpdates: TaskProgressUpdate[] = task.progressUpdates || (task.notes ? [{ message: task.notes, createdAt: task.updatedAt }] : []);
          return (
            <div key={taskId} className="border-b border-orange-100 last:border-0">
              <div className="flex items-center justify-between gap-3 px-5 py-3.5">
                <button type="button" onClick={() => setExpandedTaskId(isExpanded ? null : taskId)} aria-expanded={isExpanded} className="min-w-0 flex-1 text-left">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                    {task.title}
                    <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px]">{task.status}</span>
                    {task.isBlocked && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">Blocked</span>}
                    {task.recurrence === 'Daily' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px]">Daily</span>}
                    <span className="text-[11px] font-medium text-orange-700">{isExpanded ? 'Hide details' : 'View updates'}</span>
                  </div>
                  <div className="mt-1 text-xs text-slate-500">{team.find((m) => m.employeeId === task.employeeId)?.name || task.employeeId} · Due {task.dueDate} · {task.priority} priority</div>
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <select aria-label={`Update status for ${task.title}`} value={task.status} onChange={(e) => updateTaskStatus(task, e.target.value)} className="rounded-lg border border-orange-100 bg-white px-2 py-1 text-xs">
                    <option>To Do</option><option>In Progress</option><option>Done</option>
                  </select>
                  <button type="button" aria-label={`Delete ${task.title}`} onClick={() => deleteTask(task)} className="rounded-lg p-1.5 text-slate-400 hover:bg-orange-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
              {isExpanded && (
                <div className="space-y-3 bg-[#FFFAF5] px-5 pb-4 pt-1">
                  {task.description && <p className="text-xs text-slate-600">{task.description}</p>}
                  {task.attachment && <TaskAttachmentLink unassignedReview={unassignedReview} taskId={taskId} attachment={task.attachment} />}
                  {task.isBlocked && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                      <b>Blocker reported by employee:</b> {task.blockerReason || 'No reason provided.'}
                    </div>
                  )}
                  <div className="rounded-xl border border-orange-100 bg-white p-3">
                    <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">Progress updates</div>
                    {progressUpdates.length ? (
                      <div className="space-y-2">
                        {progressUpdates.slice().reverse().map((update, index) => {
                          const updateIndex = progressUpdates.length - 1 - index;
                          return (
                          <div key={`${String(update.createdAt)}-${index}`} className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
                            {update.message && <p className="whitespace-pre-wrap">{update.message}</p>}
                            {update.attachment && <TaskAttachmentLink unassignedReview={unassignedReview} taskId={taskId} attachment={update.attachment} />}
                            <div className="mt-1 text-[10px] text-slate-400">{update.employeeName || team.find((m) => m.employeeId === task.employeeId)?.name || task.employeeId} · {new Date(String(update.createdAt)).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</div>
                            <TaskProgressReplies taskId={taskId} replies={update.replies} />
                            {task.progressUpdates && <TaskProgressReplyForm taskId={taskId} updateIndex={updateIndex} onReply={reply => {
                              setTasks(previous => previous.map(item => String(item._id) !== taskId ? item : {
                                ...item,
                                progressUpdates: item.progressUpdates?.map((note, position) => position !== updateIndex ? note : {
                                  ...note, replies: [...(note.replies || []), reply],
                                }),
                              }));
                            }} />}
                          </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">No progress updates sent yet.</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {!tasks.length && <div className="p-8 text-center text-xs text-slate-500">No active tasks.</div>}
      </section></div>}

    {tab === 'progress' && (
      <section className="overflow-hidden rounded-2xl border border-orange-100 bg-white">
        <header className="space-y-3 border-b border-orange-100 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-slate-900">Team Progress</h2>
            <Link href="/manager/performance" className="text-xs font-semibold text-orange-700">View Performance Goals <ArrowUpRight className="inline h-3 w-3" /></Link>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div role="group" aria-label="Progress period" className="inline-flex rounded-full bg-orange-50 p-1">
              {(['today', 'week', 'lastWeek'] as const).map(period => (
                <button key={period} type="button" aria-pressed={progressPeriod === period} onClick={() => {
                  if (period === progressPeriod) return;
                  setProgress(null);
                  setProgressError(false);
                  setProgressPeriod(period);
                }}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold ${progressPeriod === period ? 'bg-white text-orange-800 shadow-sm' : 'text-slate-600'}`}>
                  {period === 'today' ? 'Today' : period === 'week' ? 'This Week' : 'Last Week'}
                </button>
              ))}
            </div>
            {employeeFilter}
            {progress && <span className="text-xs text-slate-500">{progress.start === progress.end ? progress.start : `${progress.start} to ${progress.end}`} (IST)</span>}
          </div>
          <p className="text-xs text-slate-500">Missing logs count past days with a recorded check-in, excluding approved leave.</p>
        </header>
        {progressError && <p role="alert" className="px-5 py-4 text-sm text-rose-700">Unable to load team progress. Switch tabs and try again.</p>}
        {!progressError && !progress && <p role="status" className="px-5 py-4 text-sm text-slate-500">Loading team progress…</p>}
        {!progressError && progress && visibleTeam.length === 0 && <p className="px-5 py-4 text-sm text-slate-500">No team members found.</p>}
        {!progressError && progress && visibleTeam.map(member => {
          const memberTasks = progressTasks.filter(task => task.employeeId === member.employeeId);
          const done = memberTasks.filter(task => task.status === 'Done').length;
          const percent = memberTasks.length ? Math.round(done / memberTasks.length * 100) : 0;
          const memberReports = progress.reports.filter(report => report.employeeId === member.employeeId);
          const completedCount = memberTasks.filter(task => task.status === 'Done' &&
            (task.review?.completedDate ? isInProgressPeriod(task.review.completedDate) : isInProgressPeriod(task.recurrenceDate || task.dueDate))).length;
          const missed = progress.missingLogs[member.employeeId] || 0;
          const isOpen = expanded === member.employeeId;
          const panelId = `team-progress-${member.employeeId}`;
          return (
            <div key={member.employeeId} className="border-b border-orange-100 last:border-0">
              <button type="button" onClick={() => setExpanded(isOpen ? null : member.employeeId)} aria-expanded={isOpen} aria-controls={panelId}
                className="grid w-full grid-cols-[1fr_auto] items-center gap-4 px-5 py-4 text-left hover:bg-orange-50/40 sm:grid-cols-[1fr_1fr_auto_auto]">
                <span><b className="block text-sm text-slate-900">{member.name}</b><span className="text-xs text-slate-500">{member.designation}</span></span>
                <span className="col-start-1 row-start-2 text-xs sm:col-start-auto sm:row-start-auto">
                  {memberTasks.length > 0 ? (
                    <>
                      <span className="font-semibold text-slate-800">{done}/{memberTasks.length} Done <span className="ml-1 font-normal text-slate-500">{percent}%</span></span>
                      <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-slate-100"><span className="block h-full rounded-full bg-orange-600" style={{ width: `${percent}%` }} /></span>
                    </>
                  ) : <span className="text-slate-500">No task activity for this period</span>}
                </span>
                <span className="col-start-1 row-start-3 text-xs sm:col-start-auto sm:row-start-auto">
                  <span className="block text-slate-700">{memberReports.length} {memberReports.length === 1 ? 'work log' : 'work logs'}</span>
                  <span className={missed ? 'text-rose-700' : 'text-slate-500'}>{missed} missing in this period</span>
                </span>
                <ChevronDown className={`col-start-2 row-start-1 h-4 w-4 text-slate-500 sm:col-start-auto sm:row-start-auto ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              <div id={panelId} hidden={!isOpen} className="space-y-4 bg-orange-50/30 px-5 py-4">
                <h3 className="text-xs font-bold text-slate-800">Task activity</h3>
                {memberTasks.length === 0 && <p className="text-xs text-slate-500">No tasks due or completed in this period.</p>}
                {memberTasks.length > 0 && (
                  <ul className="divide-y divide-orange-100 rounded-xl border border-orange-100 bg-white">
                    {memberTasks.map(task => {
                      const feedback = task.review?.managerComment || task.requestedChanges?.message;
                      const note = taskNote(task);
                      return (
                        <li key={task._id} className="space-y-1 px-4 py-3 text-xs">
                          <div className="flex flex-wrap justify-between gap-2"><b>{task.title}</b><span className="rounded-full bg-orange-50 px-2.5 py-1 font-semibold text-orange-800">{taskStatus(task)}</span></div>
                          <p className="text-slate-500">Due {task.dueDate}</p>
                          {task.review?.completedDate && <p className="text-slate-500">Completed {task.review.completedDate}</p>}
                          {note && <p className="whitespace-pre-wrap text-slate-700">{note}</p>}
                          {task.isBlocked && task.blockerReason && <p className="text-rose-700">{task.blockerReason}</p>}
                          {feedback && <p className="whitespace-pre-wrap text-orange-900"><b>Manager feedback</b> {feedback}</p>}
                          {task.progressUpdates?.filter(update => update.attachment).map(update => (
                            <TaskAttachmentLink unassignedReview={unassignedReview} key={update.attachment?.fileId} taskId={task._id} attachment={update.attachment} />
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                )}
                <h3 className="text-xs font-bold text-slate-800">Clock-out work logs</h3>
                {memberReports.length === 0 && <p className="text-xs text-slate-500">
                  {completedCount > 0 && `${completedCount} ${completedCount === 1 ? 'task' : 'tasks'} completed · `}
                  No clock-out report submitted for this period.
                </p>}
                {memberReports.map(report => (
                  <article key={report._id} className="space-y-2 rounded-xl border border-orange-100 bg-white p-4 text-xs">
                    <div className="flex flex-wrap justify-between gap-2">
                      <b>{report.date}</b><span className="text-slate-600">{report.clockIn || '—'} – {report.clockOut || '—'} · {Number(report.hours || 0).toFixed(1)} hrs · {report.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Pending Review'}</span>
                    </div>
                    <ul className="divide-y divide-orange-50">
                      {report.taskUpdates.map(item => (
                        <li key={item.taskId} className="py-2">
                          <div className="flex flex-wrap justify-between gap-2"><b>{item.taskTitle}</b><span>{item.status}</span></div>
                          {item.note && <p className="mt-1 whitespace-pre-wrap text-slate-600">{item.note}</p>}
                        </li>
                      ))}
                    </ul>
                    {report.extraWork.length > 0 && <ul className="list-disc space-y-1 pl-4">{report.extraWork.map((line, index) => <li key={index}>{line}</li>)}</ul>}
                    {report.blockers && <p className="text-rose-700">{report.blockers}</p>}
                    {report.managerComment && <p className="whitespace-pre-wrap text-orange-900"><b>Manager feedback</b> {report.managerComment}</p>}
                  </article>
                ))}
              </div>
            </div>
          );
        })}
      </section>
    )}
  </div>;
}
