'use client';

import React, { Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { ClockOutReportDialog } from '@/components/attendance/ClockOutReportDialog';
import { PolicyNotice, useInternPolicies } from '@/components/interns/InternPolicyCard';
import { getISTDateString } from '@/lib/dateUtils';
import { TASK_ATTACHMENT_MAX_BYTES, type TaskAttachment, type TaskChangeRequest, type TaskProgressUpdate, type TaskReview } from '@/types/dailyTasks';
import { TaskProgressReplies } from '@/components/tasks/TaskProgressReplies';
import { TaskAttachmentInput, TaskAttachmentLink, TaskAttachmentPreview, taskRequestBody } from '@/components/tasks/TaskAttachment';
import {
  CheckSquare,
  Clock,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Plus,
  RefreshCw,
  Calendar,
  Tag,
  ArrowRight,
  Sparkles,
  ChevronRight,
  ListTodo,
  Play,
  RotateCcw,
  MessageSquare,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

interface DailyTask {
  _id?: string;
  id?: string;
  title: string;
  description?: string;
  attachment?: TaskAttachment;
  progressUpdates?: TaskProgressUpdate[];
  assignedByName?: string;
  recurrence?: 'One-time' | 'Daily';
  selfAssigned?: boolean;
  priority: 'low' | 'medium' | 'high';
  status: 'pending' | 'in_progress' | 'completed';
  review?: TaskReview | null;
  requestedChanges?: TaskChangeRequest;
  estimatedHours?: number;
  actualHours?: number;
  tags?: string[];
  notes?: string;
  isBlocked?: boolean;
  blockerReason?: string;
  dueDate: string;
}

const toUiStatus = (status: string): DailyTask['status'] =>
  status === 'Done' || status === 'completed' ? 'completed'
    : status === 'In Progress' || status === 'in_progress' ? 'in_progress'
      : 'pending';
const toApiStatus = (status: DailyTask['status']) =>
  status === 'completed' ? 'Done' : status === 'in_progress' ? 'In Progress' : 'To Do';

const ALLOWED_ROLES = [
  'INTERN', 'EMPLOYEE', 'MANAGER', 'HR', 'ADMIN', 'SUPER_ADMIN',
  'Intern', 'Employee', 'HR/Admin', 'Super Admin',
];

export default function EmployeeDailyTasksPage() {
  return <Suspense fallback={<p role="status">Loading daily tasks…</p>}><EmployeeDailyTasks /></Suspense>;
}

function EmployeeDailyTasks() {
  const searchParams = useSearchParams();
  const linkedTaskId = searchParams.get('attach');
  const linkedDate = searchParams.get('date');
  const linkedUpdate = searchParams.get('update');
  const linkedReply = searchParams.get('reply');
  const todayStr = getISTDateString ? getISTDateString() : new Date().toISOString().split('T')[0];
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [tasks, setTasks] = useState<DailyTask[]>([]);
  const [workLogs, setWorkLogs] = useState<any[]>([]);
  const policyState = useInternPolicies();
  const isIntern = policyState.policy?.isIntern === true;
  const [attendanceState, setAttendanceState] = useState<'loading' | 'clockedIn' | 'clockedOut' | 'notClockedIn' | 'unavailable'>('loading');
  const [clockOutOpen, setClockOutOpen] = useState(false);
  const [clockOutDate, setClockOutDate] = useState<string | null>(null);
  const clockOutConfirmed = clockOutDate === todayStr;
  const [loading, setLoading] = useState<boolean>(true);
  const [filter, setFilter] = useState<'all' | 'pending' | 'in_progress' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [activeNotes, setActiveNotes] = useState<Record<string, string>>({});
  const [activeBlockerReasons, setActiveBlockerReasons] = useState<Record<string, string>>({});
  const [taskFeedback, setTaskFeedback] = useState<Record<string, string>>({});
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [savingStatuses, setSavingStatuses] = useState<Record<string, boolean>>({});

  // New task modal / inline form state
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [newEstHours, setNewEstHours] = useState('1');
  const [submitting, setSubmitting] = useState(false);
  const taskRequest = useRef(0);
  const lastScrolledLink = useRef('');

  const fetchTasks = useCallback(async (showLoading = true) => {
    const requestId = ++taskRequest.current;
    try {
      if (showLoading) setLoading(true);
      const params = new URLSearchParams({ date: selectedDate });
      if (selectedDate === todayStr) params.set('includeOverdue', '1');
      const res = await fetch(`/api/v1/tasks?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (requestId !== taskRequest.current) return;
      if (data.success && Array.isArray(data.data)) {
        setTasks(data.data.map((task: any) => ({
          ...task,
          id: String(task._id),
          priority: String(task.priority || 'Medium').toLowerCase(),
          status: toUiStatus(task.status),
          selfAssigned: Boolean(task.selfAssigned),
        })));
      } else if (showLoading) {
        setTasks([]);
      }
    } catch (err) {
      console.error('Failed to load daily tasks', err);
    } finally {
      if (requestId === taskRequest.current) setLoading(false);
    }
  }, [selectedDate, todayStr]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks, linkedReply]);

  useEffect(() => {
    // Closing the native file picker can refocus the page. Keep its form mounted.
    const refreshOnFocus = () => { if (!expandedTaskId) void fetchTasks(false); };
    window.addEventListener('focus', refreshOnFocus);
    return () => window.removeEventListener('focus', refreshOnFocus);
  }, [expandedTaskId, fetchTasks]);

  useEffect(() => {
    if (!linkedTaskId) return;
    if (linkedDate && /^\d{4}-\d{2}-\d{2}$/.test(linkedDate)) setSelectedDate(linkedDate);
    setFilter('all');
    setSearchQuery('');
    setExpandedTaskId(linkedTaskId);
  }, [linkedTaskId, linkedDate, linkedReply]);

  useEffect(() => {
    if (loading || !expandedTaskId || linkedTaskId !== expandedTaskId) return;
    const key = `${linkedTaskId}:${linkedUpdate}:${linkedReply}`;
    if (lastScrolledLink.current === key) return;
    const target = linkedUpdate === null
      ? document.getElementById(`task-controls-${expandedTaskId}`)
      : document.getElementById(`task-update-${expandedTaskId}-${linkedUpdate}`);
    if (target) {
      target.scrollIntoView({ block: 'center' });
      lastScrolledLink.current = key;
    }
  }, [expandedTaskId, linkedTaskId, linkedUpdate, linkedReply, loading, tasks]);

  const fetchWorkLogs = useCallback(() => {
    return fetch('/api/v1/work-reports?limit=30', { cache: 'no-store' })
      .then((response) => response.json())
      .then((result) => setWorkLogs(Array.isArray(result.data) ? result.data : []))
      .catch(() => setWorkLogs([]));
  }, []);
  useEffect(() => { void fetchWorkLogs(); }, [fetchWorkLogs]);



  useEffect(() => {
    if (!isIntern || clockOutConfirmed) return;
    const controller = new AbortController();
    const refreshAttendance = async () => {
      try {
        const response = await fetch(`/api/v1/attendance?date=${todayStr}&limit=1`, {
          cache: 'no-store', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Attendance lookup failed');
        const result = await response.json();
        if (!result.success || !Array.isArray(result.data)) throw new Error('Invalid attendance result');
        if (controller.signal.aborted) return;
        const record = result.data[0];
        const checkIn = record?.checkIn || record?.checkInTime || record?.clockIn;
        const checkOut = record?.checkOut || record?.checkOutTime || record?.clockOut;
        const hasCheckIn = Boolean(checkIn && checkIn !== '--:--');
        const hasCheckOut = Boolean(checkOut && checkOut !== '--:--');
        setAttendanceState(hasCheckIn ? (hasCheckOut ? 'clockedOut' : 'clockedIn') : 'notClockedIn');
      } catch {
        if (!controller.signal.aborted) setAttendanceState('unavailable');
      }
    };
    void refreshAttendance();
    window.addEventListener('focus', refreshAttendance);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refreshAttendance);
    };
  }, [isIntern, todayStr, clockOutConfirmed]);

  // Update status (Pending -> In Progress -> Completed)
  const handleStatusChange = async (taskId: string, nextStatus: 'pending' | 'in_progress' | 'completed') => {
    setSavingStatuses(previous => ({ ...previous, [taskId]: true }));
    setTaskFeedback(previous => ({ ...previous, [taskId]: '' }));
    try {
      const response = await fetch('/api/v1/tasks', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, status: toApiStatus(nextStatus) }),
      });
      if (!response.ok) throw new Error('Task status update failed');
      const { review } = await response.json();
      setTasks(previous => previous.map(task => (task._id || task.id) === taskId
        ? { ...task, status: nextStatus, review }
        : task));
    } catch {
      setTaskFeedback(previous => ({ ...previous, [taskId]: 'Could not update the task status. Please try again.' }));
    } finally {
      setSavingStatuses(previous => ({ ...previous, [taskId]: false }));
    }
  };

  const saveTaskField = async (taskId: string, changes: Record<string, unknown>, file?: File) => {
    const res = await fetch('/api/v1/tasks', { method: 'PATCH', ...taskRequestBody({ taskId, ...changes }, file) });
    if (!res.ok) {
      const result = await res.json().catch(() => null);
      if (result?.message) throw new Error(result.message);
      if (res.status === 413) throw new Error('The server rejected the file size. Choose a smaller file and try again.');
      if (res.status === 401) throw new Error('Your session expired. Sign in again before sending the update.');
      throw new Error(`Could not send the update (HTTP ${res.status}). Please try again.`);
    }
    return res.json() as Promise<{ progressUpdate?: TaskProgressUpdate }>;
  };
  const handleSaveNotes = async (event: React.FormEvent<HTMLFormElement>, taskId: string) => {
    event.preventDefault();
    const form = event.currentTarget;
    const selected = new FormData(form).get('attachment');
    const file = selected && typeof selected !== 'string' && selected.name ? selected : undefined;
    const message = (activeNotes[taskId] || '').trim();
    if (!message && !file) {
      setTaskFeedback((prev) => ({ ...prev, [taskId]: 'Write a progress update or attach a file before sending.' }));
      return;
    }
    if (file && file.size > TASK_ATTACHMENT_MAX_BYTES) {
      setTaskFeedback((prev) => ({ ...prev, [taskId]: 'The attachment must be 3 MB or smaller.' }));
      return;
    }
    try {
      setSavingNoteId(taskId);
      const { progressUpdate } = await saveTaskField(taskId, { progressMessage: message }, file);
      if (progressUpdate) {
        setTasks(previous => previous.map(task => (task._id || task.id) === taskId
          ? { ...task, progressUpdates: [...(task.progressUpdates || []), progressUpdate] }
          : task));
      } else {
        await fetchTasks(false);
      }
      form.reset();
      setActiveNotes((prev) => ({ ...prev, [taskId]: '' }));
      setTaskFeedback((prev) => ({ ...prev, [taskId]: 'Progress update sent to your manager.' }));
    } catch (error) {
      setTaskFeedback((prev) => ({ ...prev, [taskId]: error instanceof Error ? error.message : 'Could not send the update. Please try again.' }));
    } finally {
      setSavingNoteId(null);
    }
  };
  const handleToggleBlocker = async (taskId: string, blocked: boolean) => {
    const blockerReason = (activeBlockerReasons[taskId] || '').trim();
    if (!blocked && blockerReason.length < 3) {
      setTaskFeedback((prev) => ({ ...prev, [taskId]: 'Add a short reason so your manager knows what is blocking the task.' }));
      return;
    }
    try {
      await saveTaskField(taskId, { isBlocked: !blocked, ...(blocked ? {} : { blockerReason }) });
      setTasks((prev) => prev.map((task) => (task._id || task.id) === taskId
        ? { ...task, isBlocked: !blocked, blockerReason: blocked ? '' : blockerReason }
        : task));
      setActiveBlockerReasons((prev) => ({ ...prev, [taskId]: '' }));
      setTaskFeedback((prev) => ({ ...prev, [taskId]: blocked ? 'Blocker cleared.' : 'Blocker sent to your manager.' }));
    } catch {
      setTaskFeedback((prev) => ({ ...prev, [taskId]: 'Could not update the blocker. Please try again.' }));
      fetchTasks();
    }
  };

  // Add self-assigned task
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    try {
      setSubmitting(true);
      const res = await fetch('/api/v1/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc.trim(),
          priority: newPriority,
          estimatedHours: parseFloat(newEstHours) || 1,
          dueDate: selectedDate,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setNewTitle('');
        setNewDesc('');
        setShowAddModal(false);
        fetchTasks();
      }
    } catch (err) {
      console.error('Failed to create task', err);
    } finally {
      setSubmitting(false);
    }
  };

  const filteredTasks = tasks.filter((task) => (filter === 'all' || task.status === filter) &&
    (!searchQuery.trim() || task.title.toLowerCase().includes(searchQuery.toLowerCase()) || task.description?.toLowerCase().includes(searchQuery.toLowerCase())))
    .sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] - { high: 0, medium: 1, low: 2 }[b.priority]));

  const completedCount = tasks.filter((t) => t.status === 'completed').length;
  const inProgressCount = tasks.filter((t) => t.status === 'in_progress').length;
  const pendingCount = tasks.filter((t) => t.status === 'pending').length;
  const progressPct = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  return (
    <AuthGuard allowedRoles={ALLOWED_ROLES}>
      <AdminLayout
        allowedRoles={ALLOWED_ROLES}
        pageTitle="Daily Tasks"
        breadcrumbs={[
          { label: 'Employee', href: '/employee/dashboard' },
          { label: 'Daily Tasks', href: '/employee/daily-tasks' },
        ]}
      >
        <div className="space-y-6 max-w-6xl mx-auto px-4 py-6">
          <PolicyNotice state={policyState} />
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <div className="h-9 w-9 rounded-xl bg-orange-500/10 text-orange-600 flex items-center justify-center font-bold">
                  <CheckSquare className="h-5 w-5" />
                </div>
                <h1 className="text-2xl font-bold text-slate-900">My Daily Tasks</h1>
              </div>
              <p className="text-sm text-slate-500 mt-1">
                View manager-assigned tasks, track progress throughout the day, and report your work.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-xs focus:border-orange-500 focus:outline-hidden"
              />
              <button
                onClick={() => fetchTasks()}
                className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600"
                title="Refresh tasks"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                onClick={() => setShowAddModal(true)}
                className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-orange-700"
              >
                <Plus className="h-4 w-4" />
                Add Task
              </button>
              {isIntern && attendanceState === 'clockedIn' && (
                <button type="button" onClick={() => setClockOutOpen(true)}
                  disabled={Object.values(savingStatuses).some(Boolean) || savingNoteId !== null}
                  className="inline-flex items-center gap-2 rounded-lg border border-orange-300 bg-orange-50 px-4 py-2 text-sm font-semibold text-orange-800 hover:bg-orange-100 disabled:opacity-50">
                  <LogOut className="h-4 w-4" /> Clock Out
                </button>
              )}
              {isIntern && attendanceState === 'clockedOut' && (
                <span role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                  {clockOutConfirmed ? 'Work report submitted. Clocked out.' : 'Clocked out today'}
                </span>
              )}
              {isIntern && attendanceState === 'notClockedIn' && <span className="text-xs text-slate-500">Clock in to enable Clock Out</span>}
              {isIntern && attendanceState === 'unavailable' && <span role="status" className="text-xs text-slate-600">Attendance status unavailable</span>}
            </div>
          </div>

          <div className="rounded-2xl border border-orange-100 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-orange-100 px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-slate-900"><CheckSquare className="h-4 w-4 text-orange-600" />TODAY&apos;S ASSIGNED TASKS</h2>
              <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-700">{completedCount} / {tasks.length} Done</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-b border-orange-100 px-5 py-3">
              {(['all', 'pending', 'in_progress', 'completed'] as const).map((tab) => <button key={tab} onClick={() => setFilter(tab)} className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize ${filter === tab ? 'bg-orange-600 text-white' : 'text-slate-600 hover:bg-orange-50'}`}>{tab.replace('_', ' ')} {tab === 'all' ? tasks.length : tab === 'pending' ? pendingCount : tab === 'in_progress' ? inProgressCount : completedCount}</button>)}
              <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search tasks" className="ml-auto rounded-lg border border-slate-200 px-3 py-1.5 text-xs" />
            </div>

          {/* Task List */}
          {loading ? (
            <div className="p-12 text-center text-sm text-slate-500">
              Loading your tasks...
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="p-12 text-center">
              <ListTodo className="h-10 w-10 text-slate-300 mx-auto mb-3" />
              <h3 className="text-base font-semibold text-slate-800">No tasks found</h3>
              <p className="text-sm text-slate-500 mt-1 max-w-sm mx-auto">
                No tasks assigned for {selectedDate}. Click &ldquo;Add Task&rdquo; above to log self-assigned work.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-orange-100">
              {filteredTasks.map((task) => {
                const taskId = task._id || task.id || '';
                const isCompleted = task.status === 'completed';
                const isInProgress = task.status === 'in_progress';
                const isExpanded = expandedTaskId === taskId;
                const submittedFiles = task.progressUpdates?.filter(update => update.attachment) || [];
                const latestFile = submittedFiles.at(-1);
                const changesRequested = !isCompleted && Boolean(task.requestedChanges);
                const reviewLabel = changesRequested ? 'Changes Requested'
                  : task.review?.status === 'REVIEWED' ? 'Approved by manager'
                    : task.review?.status === 'PENDING' ? 'Pending manager review' : null;

                return (
                  <div
                    key={taskId}
                    className={`p-4 sm:px-5 sm:py-4 transition-colors ${
                      isCompleted
                        ? 'border-emerald-200 bg-emerald-50/20'
                        : isInProgress
                        ? 'border-blue-200 bg-blue-50/10'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className={`text-sm font-bold leading-snug ${isCompleted ? 'text-slate-500 line-through' : 'text-slate-900'}`}>{task.title}</h4>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${task.priority === 'high' ? 'bg-rose-100 text-rose-700' : task.priority === 'medium' ? 'bg-amber-100 text-amber-700' : 'bg-cyan-100 text-cyan-700'}`}>{task.priority}</span>
                          {task.recurrence === 'Daily' && <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-semibold text-orange-700">↻ Daily</span>}
                          {task.isBlocked && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">Blocked</span>}
                        </div>
                        {task.description && <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-slate-600">{task.description}</p>}
                        <p className="mt-1 text-[10px] text-slate-400">Due: {task.dueDate} · Assigned by {task.assignedByName || 'Manager'}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select aria-label={`Status for ${task.title}`} disabled={savingStatuses[taskId]} value={toApiStatus(task.status)} onChange={(event) => handleStatusChange(taskId, toUiStatus(event.target.value))} className="rounded-full border border-orange-200 bg-[#FFFBF7] px-3 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-orange-500/30"><option value="To Do">To Do</option><option value="In Progress">In Progress</option><option value="Done">Done</option></select>
                        {reviewLabel && <span role="status" className="text-xs font-semibold text-orange-800">{reviewLabel}</span>}
                        <button
                          type="button"
                          aria-label={`${isExpanded ? 'Hide updates for' : 'Attach proof or view updates for'} ${task.title}`}
                          aria-expanded={isExpanded}
                          aria-controls={`task-controls-${taskId}`}
                          onClick={() => setExpandedTaskId(isExpanded ? null : taskId)}
                          className="inline-flex min-h-9 items-center gap-1 rounded-full border border-orange-200 bg-white px-3 text-xs font-semibold text-orange-800 hover:bg-orange-50"
                        >
                          {isExpanded ? 'Hide updates' : 'View updates'}
                          {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {(task.attachment || latestFile) && (
                      <div className="mt-3 flex flex-wrap gap-4">
                        {task.attachment && (
                          <div className="min-w-0 space-y-1">
                            <p className="text-xs font-semibold text-slate-600">Assignment attachment</p>
                            <TaskAttachmentPreview taskId={taskId} attachment={task.attachment} />
                          </div>
                        )}
                        {latestFile && (
                          <div className="min-w-0 space-y-1">
                            <p className="text-xs font-semibold text-slate-600">Latest file you sent</p>
                            <TaskAttachmentPreview taskId={taskId} attachment={latestFile.attachment} />
                          </div>
                        )}
                      </div>
                    )}
                    {task.requestedChanges && (
                      <p className="mt-2 whitespace-pre-wrap rounded-lg bg-orange-50 p-2 text-xs text-orange-900">
                        <b>{changesRequested ? 'Changes to make' : 'Previous feedback'}</b> {task.requestedChanges.message}
                        {changesRequested && <span className="mt-1 block">Mark the task Done after making the changes to send it back for review.</span>}
                      </p>
                    )}
                    {task.review?.status === 'REVIEWED' && task.review.managerComment && (
                      <p className="mt-2 whitespace-pre-wrap text-xs text-slate-700"><b>Manager feedback</b> {task.review.managerComment}</p>
                    )}
                    {!isExpanded && taskFeedback[taskId] && <p className="mt-2 text-xs font-medium text-slate-700" role="status">{taskFeedback[taskId]}</p>}
                    {isExpanded && (
                      <div id={`task-controls-${taskId}`} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                            {task.estimatedHours && <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />Est: {task.estimatedHours}h</span>}
                            {task.tags?.length ? <span className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" />{task.tags.join(', ')}</span> : null}
                            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">{task.selfAssigned ? 'Self-assigned' : 'Manager-assigned'}</span>
                          </div>
                          <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${isCompleted ? 'bg-emerald-50 text-emerald-700' : isInProgress ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'}`}>{task.status === 'completed' ? 'Completed' : task.status === 'in_progress' ? 'In Progress' : 'Pending'}</span>
                        </div>

                        <form onSubmit={event => handleSaveNotes(event, taskId)} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                          <label htmlFor={`progress-${taskId}`} className="mb-2 block text-xs font-semibold text-slate-700">Work progress note</label>
                          <textarea id={`progress-${taskId}`} rows={2} maxLength={3000} value={activeNotes[taskId] ?? ''} onChange={(event) => setActiveNotes((prev) => ({ ...prev, [taskId]: event.target.value }))} placeholder="Write a progress update for your manager..." className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs focus:border-orange-500 focus:outline-none" />
                          <TaskAttachmentInput label="Attach a screenshot or proof (optional)" disabled={savingNoteId === taskId} />
                          <div className="flex justify-end">
                            <button type="submit" disabled={savingNoteId === taskId} className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50">{savingNoteId === taskId ? 'Sending…' : 'Send update'}</button>
                          </div>
                          {taskFeedback[taskId] && <p className="text-xs font-medium text-slate-700" role="status">{taskFeedback[taskId]}</p>}
                        </form>
                        {!!task.progressUpdates?.length && (
                          <section className="space-y-2">
                            <h3 className="text-xs font-semibold text-slate-700">Progress updates</h3>
                            {task.progressUpdates.map((update, index) => (
                              <div key={index} id={`task-update-${taskId}-${index}`} className="space-y-1 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                                {update.message && <p className="whitespace-pre-wrap break-words">{update.message}</p>}
                                <TaskAttachmentLink taskId={taskId} attachment={update.attachment} />
                                <p className="text-[11px] text-slate-600">{update.employeeName || 'You'} · {new Date(update.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</p>
                                <TaskProgressReplies taskId={taskId} replies={update.replies} />
                              </div>
                            ))}
                          </section>
                        )}

                        <div className="rounded-xl border border-rose-100 bg-rose-50/40 p-3">
                          {task.isBlocked ? (
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 text-xs text-rose-800"><b>Blocked:</b> {task.blockerReason}</div>
                              <button type="button" onClick={() => handleToggleBlocker(taskId, true)} className="shrink-0 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100">Clear blocker</button>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <label htmlFor={`blocker-${taskId}`} className="block text-xs font-semibold text-slate-700">Blocked? Tell your manager why</label>
                              <textarea id={`blocker-${taskId}`} rows={2} maxLength={1000} value={activeBlockerReasons[taskId] ?? ''} onChange={(event) => setActiveBlockerReasons((prev) => ({ ...prev, [taskId]: event.target.value }))} placeholder="Describe the blocker or help you need..." className="w-full rounded-lg border border-rose-200 bg-white p-2.5 text-xs focus:border-rose-400 focus:outline-none" />
                              <div className="flex justify-end"><button type="button" onClick={() => handleToggleBlocker(taskId, false)} className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">Mark blocked &amp; send</button></div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </div>

          <section className="rounded-2xl border border-orange-100 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-orange-100 px-5 py-4"><h2 className="text-sm font-bold text-slate-900">MY WORK LOG</h2><span className="text-xs text-slate-500">{workLogs.length} submitted</span></div>
            {workLogs.length ? workLogs.map((log) => <div key={String(log._id)} className="border-b border-orange-100 p-5 last:border-0"><div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm font-bold text-slate-800">{log.date} <span className="ml-2 text-xs font-normal text-slate-500">{log.clockIn || ''} – {log.clockOut || ''} ({Number(log.hours || 0).toFixed(1)} hrs)</span></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${log.reviewStatus === 'REVIEWED' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>{log.reviewStatus === 'REVIEWED' ? 'Reviewed' : 'Pending review'}</span></div>{log.taskUpdates?.map((item: any) => <div key={item.taskId} className="mt-2 text-xs text-slate-700">{item.taskTitle} · {item.status}{item.note ? ` — ${item.note}` : ''}</div>)}{log.extraWork?.map((line: string, index: number) => <div key={index} className="mt-2 text-xs text-slate-600">• {line}</div>)}{log.managerComment && <div className="mt-3 rounded-xl bg-orange-50 p-3 text-xs text-slate-700">Manager comment: {log.managerComment}</div>}</div>) : <div className="p-8 text-center text-sm text-slate-500">No work logs submitted yet.</div>}
          </section>

          {/* Add Task Modal */}
          {showAddModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
              <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
                <h3 className="text-lg font-bold text-slate-900">Add Daily Task</h3>
                <form onSubmit={handleCreateTask} className="space-y-3">
                  <div>
                    <label className="text-xs font-semibold text-slate-700">Task Title *</label>
                    <input
                      type="text"
                      required
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. Build API endpoints for reports"
                      className="w-full mt-1 rounded-lg border border-slate-300 p-2 text-sm focus:border-orange-500 focus:outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700">Description / Details</label>
                    <textarea
                      rows={2}
                      value={newDesc}
                      onChange={(e) => setNewDesc(e.target.value)}
                      placeholder="Any specific acceptance criteria or notes..."
                      className="w-full mt-1 rounded-lg border border-slate-300 p-2 text-sm focus:border-orange-500 focus:outline-hidden"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs font-semibold text-slate-700">Priority</label>
                      <select
                        value={newPriority}
                        onChange={(e) => setNewPriority(e.target.value as any)}
                        className="w-full mt-1 rounded-lg border border-slate-300 p-2 text-sm focus:border-orange-500 focus:outline-hidden"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-xs font-semibold text-slate-700">Estimated Hours</label>
                      <input
                        type="number"
                        min="0.5"
                        step="0.5"
                        value={newEstHours}
                        onChange={(e) => setNewEstHours(e.target.value)}
                        className="w-full mt-1 rounded-lg border border-slate-300 p-2 text-sm focus:border-orange-500 focus:outline-hidden"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowAddModal(false)}
                      className="px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg shadow-xs"
                    >
                      {submitting ? 'Adding...' : 'Save Task'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
        <ClockOutReportDialog
          open={clockOutOpen}
          onClose={() => setClockOutOpen(false)}
          onSuccess={() => {
            setAttendanceState('clockedOut');
            setClockOutDate(getISTDateString());
            void fetchTasks(false);
            void fetchWorkLogs();
          }}
        />
      </AdminLayout>
    </AuthGuard>
  );
}
