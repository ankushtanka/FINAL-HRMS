'use client';
import { Portal } from '@/components/modals/Portal';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import Link from 'next/link';
import {
  Clock,
  RefreshCw,
  CalendarCheck,
  CheckCircle2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  X,
  HelpCircle,
  Calendar,
  UserCheck,
  AlertTriangle,
} from 'lucide-react';
import {
  getISTDateString,
  formatISTTime,
  formatISTDate,
  formatWorkingHours,
} from '@/lib/dateUtils';
import { openCheckInDialog } from '@/components/attendance/checkInDialog';
import { WfhRequestsCard } from '@/components/attendance/WfhWidgets';
import { AttendanceHistory } from '@/components/attendance/AttendanceHistory';
import { InternPolicyCard, PolicyNotice, useInternPolicies } from '@/components/interns/InternPolicyCard';
import { TodaysTasksCard } from '@/components/attendance/TodaysTasksCard';
import { MyWorkLog } from '@/components/attendance/MyWorkLog';
import { EmployeeTrackingPanel } from '@/components/tracking/EmployeeTrackingPanel';
import { ClockOutReportDialog } from '@/components/attendance/ClockOutReportDialog';

interface AttendanceRecord {
  _id?: string;
  id?: string;
  date?: string;
  checkIn?: string;
  checkInTime?: string;
  clockIn?: string;
  checkOut?: string;
  checkOutTime?: string;
  clockOut?: string;
  geo?: { withinGeofence?: boolean; distanceMeters?: number };
  status?: string;
  workingHours?: number | string;
  method?: string;
  location?: string;
  workMode?: string;
  note?: string;
  notes?: string;
}

interface ApprovedLeaveRecord {
  _id?: string;
  id?: string;
  startDate?: string;
  endDate?: string;
  leaveType?: string;
  status?: string;
  reason?: string;
}

export default function EmployeeAttendancePage() {
  const [logs, setLogs] = useState<AttendanceRecord[]>([]);
  const [approvedLeaves, setApprovedLeaves] = useState<ApprovedLeaveRecord[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(15);

  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [isClocking, setIsClocking] = useState(false);
  const [clockOutOpen, setClockOutOpen] = useState(false);
  const policyState = useInternPolicies();
  const isIntern = policyState.policy?.isIntern === true;
  const [editingLog, setEditingLog] = useState(false);
  const [logRefresh, setLogRefresh] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());


  // Filters
  const [filterMonth, setFilterMonth] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');

  // Modals & Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error'>('success');
  const [selectedRecord, setSelectedRecord] = useState<AttendanceRecord | null>(null);

  // Application-wide background scroll lock while attendance details modal is open
  useBodyScrollLock(Boolean(selectedRecord));

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const fetchAttendance = useCallback(async () => {
    setIsLoading(true);
    setIsError(false);
    try {
      const params = new URLSearchParams();
      if (filterMonth) params.append('month', filterMonth);
      if (filterStatus && filterStatus !== 'All') params.append('status', filterStatus);
      params.append('page', String(currentPage));
      params.append('limit', String(pageSize));

      const res = await fetch(`/api/v1/attendance?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setLogs(data.data || []);
          setTotalRecords(data.total || data.data?.length || 0);
          setTotalPages(data.totalPages || 1);
        } else {
          setIsError(true);
        }
      } else {
        setIsError(true);
      }
    } catch (err) {
      console.error('Error fetching personal attendance logs:', err);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  }, [filterMonth, filterStatus, currentPage, pageSize]);

  useEffect(() => {
    fetchAttendance();
  }, [fetchAttendance]);

  // Determine Today's Attendance State using India Standard Time (Asia/Kolkata).
  // Today's record and the month summary are loaded on their own, so the history filters / pages
  // never hide today's check-in and the summary covers the whole month (not one page).
  const todayStr = getISTDateString(new Date());
  const summaryMonth = filterMonth || todayStr.slice(0, 7);
  const [todayRecordState, setTodayRecordState] = useState<AttendanceRecord | null>(null);
  const [monthLogs, setMonthLogs] = useState<AttendanceRecord[]>([]);

  const fetchTodayAndMonth = useCallback(async () => {
    try {
      const [todayRes, monthRes] = await Promise.all([
        fetch(`/api/v1/attendance?date=${todayStr}&limit=5`, { cache: 'no-store' }),
        fetch(`/api/v1/attendance?month=${summaryMonth}&limit=100`, { cache: 'no-store' }),
      ]);
      const todayJson = await todayRes.json().catch(() => null);
      const monthJson = await monthRes.json().catch(() => null);
      if (todayJson?.success && Array.isArray(todayJson.data)) setTodayRecordState(todayJson.data[0] || null);
      if (monthJson?.success && Array.isArray(monthJson.data)) setMonthLogs(monthJson.data);
    } catch {
      /* the history list shows its own error */
    }
  }, [todayStr, summaryMonth]);

  useEffect(() => {
    fetchTodayAndMonth();
  }, [fetchTodayAndMonth, logs]);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/leave?mine=true&limit=100', { cache: 'no-store' })
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (active && data?.success && Array.isArray(data.data?.leaves)) setApprovedLeaves(data.data.leaves);
      })
      .catch(() => { /* Attendance history remains usable if leave data is unavailable. */ });
    return () => { active = false; };
  }, []);

  const todayRecord =
    todayRecordState ||
    logs.find((rec) => {
      const recDate = rec.date ? formatISTDate(rec.date) : '';
      return recDate === todayStr;
    });

  const rawIn = todayRecord?.checkIn || todayRecord?.checkInTime || todayRecord?.clockIn;
  const rawOut = todayRecord?.checkOut || todayRecord?.checkOutTime || todayRecord?.clockOut;

  const hasCheckIn = Boolean(rawIn && rawIn !== '--:--');
  const hasCheckOut = Boolean(rawOut && rawOut !== '--:--');

  const isCheckedIn = hasCheckIn && !hasCheckOut;
  const isCheckedOut = hasCheckIn && hasCheckOut;

  // Running timer while checked in
  useEffect(() => {
    if (!isCheckedIn) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isCheckedIn]);

  const liveElapsed = (() => {
    if (!isCheckedIn || !todayRecord?.checkInTime) return null;
    const start = new Date(todayRecord.checkInTime).getTime();
    if (isNaN(start)) return null;
    const total = Math.max(0, Math.floor((nowTick - start) / 1000));
    const h = String(Math.floor(total / 3600)).padStart(2, '0');
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const sec = String(total % 60).padStart(2, '0');
    return `${h}:${m}:${sec}`;
  })();

  // Monthly summary metrics calculated from fetched logs
  const summaryMetrics = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
     let totalHours = 0;

    monthLogs.forEach((rec) => {
      const st = (rec.status || '').toUpperCase();
      // Worked days: office, late, work from home and half days all count as present
      if (['PRESENT', 'CHECKED OUT', 'LATE', 'WORK FROM HOME', 'HALF DAY', 'EARLY LEAVE'].includes(st)) present += 1;
      if (st === 'LATE') late += 1;
      if (st === 'ABSENT') absent += 1;

      if (rec.workingHours) {
        const hrs = typeof rec.workingHours === 'number' ? rec.workingHours : parseFloat(String(rec.workingHours));
        if (!isNaN(hrs)) totalHours += hrs;
      }
    });

    return {
      presentDays: present,
      lateDays: late,
      absentDays: absent,
      totalHours: Math.round(totalHours * 10) / 10,
    };
  }, [monthLogs]);

  // Handle Clock-In / Clock-Out toggle
    const handleClockToggle = async () => {
    if (isCheckedOut || isClocking) return;

    if (isCheckedIn) {
      setClockOutOpen(true);
      return;
    }

    setIsClocking(true);
    try {
      // Check In asks "Office or Work From Home" and checks the location; Check Out uses the saved work mode to apply the office location rule
      const result = await openCheckInDialog();
      if (!result) return; // dialog closed
      if (result.success) {
        showToast(result.message);
        fetchAttendance();
        fetchTodayAndMonth();
      } else {
        showToast(result.message || 'Unable to update attendance. Please try again.', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Unable to update attendance. Please try again.', 'error');
    } finally {
      setIsClocking(false);
    }
  };

  const getStatusBadge = (status?: string) => {
    const st = (status || 'Present').toUpperCase();
    if (st === 'PRESENT') {
      return <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200">Present</span>;
    }
    if (st === 'LATE') {
      return <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-700 border border-amber-200">Late</span>;
    }
    if (st === 'ABSENT') {
      return <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700 border border-rose-200">Absent</span>;
    }
    if (st === 'LEAVE') {
      return <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[10px] font-bold text-blue-700 border border-blue-200">Leave</span>;
    }
    return <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-600 border border-[#F0E4D6]">{status || 'Incomplete'}</span>;
  };

  return (
    <AuthGuard allowedRoles={['EMPLOYEE', 'SUPER_ADMIN', 'ADMIN', 'HR', 'MANAGER']}>
      <AdminLayout
        allowedRoles={['EMPLOYEE', 'SUPER_ADMIN', 'ADMIN', 'HR', 'MANAGER']}
        pageTitle="Attendance"
        breadcrumbs={[
          { label: 'My Workspace', href: '/employee/dashboard' },
          { label: 'Attendance', href: '/employee/attendance' },
        ]}
      >
        {/* Toast Alert */}
        {toastMessage && (
          <div
            className={`fixed right-6 top-20 z-50 flex items-center gap-2 rounded-xl px-4 py-3 text-xs text-white shadow-2xl animate-fade-in ${
              toastType === 'success' ? 'bg-slate-900 border border-emerald-500/40' : 'bg-rose-950 border border-rose-500/40'
            }`}
          >
            {toastType === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertCircle className="h-4 w-4 text-rose-400" />
            )}
            <span className="font-medium">{toastMessage}</span>
          </div>
        )}

        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-950">Attendance</h1>
              <p className="text-xs font-medium text-slate-500 mt-0.5">
                Track your working hours and attendance history in India Standard Time (IST).
              </p>
            </div>
            <button
              onClick={fetchAttendance}
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-xl border border-[#F0E4D6] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition-all cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Refresh Data</span>
            </button>
          </div>

          {/* Global Error State */}
          {isError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>Unable to load attendance. Please check your connection.</span>
              </div>
              <button
                onClick={fetchAttendance}
                className="rounded-xl bg-rose-600 px-3 py-1.5 font-bold text-white shadow-xs hover:bg-rose-700 transition-all cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* Pulse Skeleton Loading State */}
          {isLoading ? (
            <div className="space-y-6 animate-pulse">
              <div className="h-32 w-full rounded-2xl bg-slate-200/80"></div>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-24 rounded-xl bg-slate-200/80"></div>
                ))}
              </div>
              <div className="h-64 rounded-2xl bg-slate-200/80"></div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Today's Attendance Section */}
              <div className="rounded-xl border border-[#F0E4D6] bg-white p-5 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-5">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FFF7ED] text-orange-600 border border-[#FED7AA]">
                    <CalendarCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Today ({todayStr}) • IST</span>
                    <h2 className="text-base font-extrabold text-slate-900">
                      Status:{' '}
                      <span className={isCheckedOut ? 'text-slate-600' : isCheckedIn ? 'text-emerald-600' : 'text-amber-600'}>
                        {isCheckedOut ? 'Checked Out' : isCheckedIn ? 'Checked In' : 'Not Marked'}
                      </span>
                    </h2>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-center text-xs font-mono">
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-[#F0E4D6] min-w-[90px]">
                    <span className="text-[10px] text-slate-400 font-sans block">Clock In</span>
                    <span className="font-bold text-slate-900">{formatISTTime(rawIn)}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-[#F0E4D6] min-w-[90px]">
                    <span className="text-[10px] text-slate-400 font-sans block">Clock Out</span>
                    <span className="font-bold text-slate-900">{formatISTTime(rawOut)}</span>
                  </div>
                  <div className="bg-slate-50 p-2.5 rounded-xl border border-[#F0E4D6] min-w-[90px]">
                    <span className="text-[10px] text-slate-400 font-sans block">Working Hours</span>
                    <span className="font-bold text-[#C2410C]">
                      {liveElapsed ?? formatWorkingHours(todayRecord?.workingHours)}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-center gap-2">
                  <button
                    onClick={handleClockToggle}
                    disabled={isClocking || isCheckedOut}
                    className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold shadow-xs transition-all ${
                      isCheckedOut
                        ? 'bg-slate-100 text-slate-400 border border-[#F0E4D6] cursor-not-allowed'
                        : isCheckedIn
                        ? 'bg-rose-600 hover:bg-rose-500 text-white cursor-pointer'
                        : 'bg-orange-500 hover:bg-orange-600 text-white cursor-pointer'
                    }`}
                  >
                    <Clock className="h-4 w-4" />
                    <span>
                      {isClocking
                        ? 'Checking In...'
                        : isCheckedOut
                        ? 'Attendance Complete'
                        : isCheckedIn
                        ? 'Check Out'
                        : 'Check In'}
                    </span>
                  </button>
                  {isIntern && isCheckedOut && (
                    <button
                      onClick={() => { setEditingLog(true); setClockOutOpen(true); }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#F0E4D6] bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-orange-50"
                    >
                      Edit Today&apos;s Log
                    </button>
                  )}
                </div>
              </div>

              {/* Live tracking: consent, start/stop, status indicator */}
              <EmployeeTrackingPanel checkedIn={isCheckedIn} />
              
                                    <WfhRequestsCard />
              <PolicyNotice state={policyState} />
              <InternPolicyCard policy={policyState.policy} />
              {isIntern && <TodaysTasksCard refreshKey={logRefresh} />}

              {/* Monthly Summary Cards */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-xl border border-[#F0E4D6] bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Present Days</span>
                    <UserCheck className="h-4 w-4 text-emerald-600" />
                  </div>
                  <p className="mt-2 text-xl font-black text-emerald-600">{summaryMetrics.presentDays}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">Incl. late, WFH and half days · {summaryMonth}</p>
                </div>
                <div className="rounded-xl border border-[#F0E4D6] bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Late Days</span>
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                  </div>
                  <p className="mt-2 text-xl font-black text-amber-600">{summaryMetrics.lateDays}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">Past grace period</p>
                </div>

                <div className="rounded-xl border border-[#F0E4D6] bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Absent Days</span>
                    <AlertCircle className="h-4 w-4 text-rose-600" />
                  </div>
                  <p className="mt-2 text-xl font-black text-rose-600">{summaryMetrics.absentDays}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">Unexcused absence</p>
                </div>

                <div className="rounded-xl border border-[#F0E4D6] bg-white p-4 shadow-2xs">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Total Working Hours</span>
                    <Clock className="h-4 w-4 text-orange-600" />
                  </div>
                  <p className="mt-2 text-xl font-black text-orange-600">{formatWorkingHours(summaryMetrics.totalHours)}</p>
                  <p className="mt-0.5 text-[10px] text-slate-400">Total logged</p>
                </div>
              </div>

              {isIntern && (
                <MyWorkLog refreshKey={logRefresh} onEditToday={() => { setEditingLog(true); setClockOutOpen(true); }} />
              )}
              <AttendanceHistory
                month={summaryMonth}
                records={monthLogs}
                leaves={approvedLeaves}
                onMonthChange={(month) => {
                  setFilterMonth(month);
                  setCurrentPage(1);
                }}
              />
            </div>
          )}

          {/* Attendance Details Modal */}
          {selectedRecord && (
            <Portal>
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
              <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 animate-fade-in text-xs">
                <div className="flex items-center justify-between border-b border-[#F0E4D6] pb-3">
                  <div className="flex items-center gap-2 font-extrabold text-sm text-slate-900">
                    <CalendarCheck className="h-4 w-4 text-orange-600" />
                    <span>Attendance Record ({formatISTDate(selectedRecord.date)})</span>
                  </div>
                  <button onClick={() => setSelectedRecord(null)} className="text-slate-400 hover:text-slate-700 p-1">
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-3 rounded-xl bg-slate-50 p-4 text-xs font-medium text-slate-700 border border-[#F0E4D6]">
                  <div className="flex justify-between border-b border-[#F0E4D6]/60 pb-2">
                    <span className="text-slate-400">Date:</span>
                    <span className="font-bold text-slate-900">{formatISTDate(selectedRecord.date)}</span>
                  </div>
                  <div className="flex justify-between border-b border-[#F0E4D6]/60 pb-2">
                    <span className="text-slate-400">Clock In Time (IST):</span>
                    <span className="font-bold text-slate-900 font-mono">
                      {formatISTTime(selectedRecord.checkIn || selectedRecord.checkInTime || selectedRecord.clockIn)}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-[#F0E4D6]/60 pb-2">
                    <span className="text-slate-400">Clock Out Time (IST):</span>
                    <span className="font-bold text-slate-900 font-mono">
                      {formatISTTime(selectedRecord.checkOut || selectedRecord.checkOutTime || selectedRecord.clockOut)}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-[#F0E4D6]/60 pb-2">
                    <span className="text-slate-400">Total Hours:</span>
                    <span className="font-bold text-orange-600 font-mono">
                      {formatWorkingHours(selectedRecord.workingHours)}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-[#F0E4D6]/60 pb-2">
                    <span className="text-slate-400">Method / Location:</span>
                    <span className="font-bold text-slate-900">{selectedRecord.method || 'Web'} • {selectedRecord.location || 'Office HQ'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Attendance Status:</span>
                    <span>{getStatusBadge(selectedRecord.status)}</span>
                  </div>
                </div>

                {/* Helpdesk Correction Prompt */}
                <div className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED]/70 p-3 flex items-center justify-between text-orange-950">
                  <div className="flex items-center gap-2">
                    <HelpCircle className="h-4 w-4 text-orange-600 shrink-0" />
                    <span className="font-semibold text-[11px]">Need to correct attendance?</span>
                  </div>
                  <Link
                    href="/employee/helpdesk"
                    className="font-bold text-xs text-orange-700 hover:text-orange-900 underline"
                  >
                    Contact HR →
                  </Link>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={() => setSelectedRecord(null)}
                    className="rounded-xl border border-[#F0E4D6] bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
        </Portal>
          )}
        </div>
        <ClockOutReportDialog
          open={clockOutOpen}
          isEditing={editingLog}
          onClose={() => { setClockOutOpen(false); setEditingLog(false); }}
          onSuccess={() => {
            const wasEditing = editingLog;
            setClockOutOpen(false);
            setEditingLog(false);
            setLogRefresh((n) => n + 1);
            showToast(wasEditing ? 'Work log updated.' : 'Work report submitted and you are checked out.');
            if (!wasEditing) { fetchAttendance(); fetchTodayAndMonth(); }
          }}
        />
      </AdminLayout>
    </AuthGuard>
  );
}
