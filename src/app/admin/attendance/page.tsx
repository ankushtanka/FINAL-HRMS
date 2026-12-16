'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { Clock, CheckCircle2, XCircle, Calendar, Download, Filter, UserX, Plus, Loader2, Home, RefreshCw } from 'lucide-react';
import { MarkAttendanceModal } from '@/components/modals/MarkAttendanceModal';
import { AttendanceRecord } from '@/types/admin';
import { getISTDateString } from '@/lib/dateUtils';

type Row = AttendanceRecord & {
  _id?: string;
  workMode?: 'OFFICE' | 'WFH';
  wfhStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | null;
  isLate?: boolean;
  isAutoCheckedOut?: boolean;
};

interface EmployeeOption {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  avatar?: string;
}

const STATUS_STYLE: Record<string, string> = {
  Present: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Late: 'bg-amber-50 text-amber-700 border-amber-200',
  Absent: 'bg-rose-50 text-rose-700 border-rose-200',
  'On Leave': 'bg-blue-50 text-blue-700 border-blue-200',
  'Half Day': 'bg-violet-50 text-violet-700 border-violet-200',
  'Work From Home': 'bg-sky-50 text-sky-700 border-sky-200',
  'Early Leave': 'bg-orange-50 text-orange-700 border-orange-200',
};

export default function AttendancePage() {
  // Dates in India time (so the list is right between midnight and 5:30 AM too)
  const todayStr = getISTDateString(new Date());

  const [statusFilter, setStatusFilter] = useState('All');
  const [fromDate, setFromDate] = useState(todayStr);
  const [toDate, setToDate] = useState(todayStr);

  const [isMarkModalOpen, setIsMarkModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error'>('success');

  const [records, setRecords] = useState<Row[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [isExporting, setIsExporting] = useState(false);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Load the full selected date range so the summary cards stay independent of the table status filter.
  const fetchLiveAttendance = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ limit: '1000' });
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const res = await fetch(`/api/v1/attendance?${params.toString()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success && Array.isArray(data.data)) {
        setRecords(data.data);
        setTotalRecords(Number(data.total) || data.data.length);
      } else {
        setLoadError(data?.message || `Could not load attendance (HTTP ${res.status}).`);
      }
    } catch {
      setLoadError('Server connection error while loading attendance.');
    } finally {
      setIsLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    fetchLiveAttendance();
  }, [fetchLiveAttendance]);

  // Real employees and interns for "Mark Attendance"
  useEffect(() => {
    fetch('/api/v1/employees?limit=1000', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!json?.success || !Array.isArray(json.data)) return;
        setEmployees(
          json.data
            .filter((e: any) => !['Terminated', 'Resigned', 'Inactive'].includes(String(e.status || '')))
            .map((e: any) => ({
              id: String(e._id || e.id || e.employeeId),
              employeeId: e.employeeId,
              firstName: e.firstName || '',
              lastName: e.lastName || '',
              avatar: e.avatar,
            }))
        );
      })
      .catch(() => {});
  }, []);

  const countOf = (...statuses: string[]) => records.filter((r) => statuses.includes(r.status)).length;
  const presentCount = countOf('Present', 'Late', 'Work From Home', 'Half Day', 'Early Leave');
  const wfhCount = countOf('Work From Home');
  const absentCount = countOf('Absent');
  const lateCount = countOf('Late');
  const onLeaveCount = countOf('On Leave');
  const total = records.length;
  const visibleRecords = statusFilter === 'All'
    ? records
    : records.filter((record) => record.status === statusFilter);

  const handleExportLog = async () => {
    if (isExporting) return;
    setIsExporting(true);

    try {
      const queryParams = new URLSearchParams();
      if (statusFilter && statusFilter !== 'All') queryParams.set('status', statusFilter);
      if (fromDate) queryParams.set('from', fromDate);
      if (toDate) queryParams.set('to', toDate);

      const res = await fetch(`/api/v1/attendance/export?${queryParams.toString()}`);

      if (res.ok && res.headers.get('content-type')?.includes('text/csv')) {
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `attendance-log-${todayStr}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);

        showToast('Attendance log exported successfully.', 'success');
      } else {
        const errorData = await res.json().catch(() => ({}));
        showToast(errorData.message || 'No attendance records found for the selected filters.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Unable to export attendance log. Please try again.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleSaveAttendance = async (rec: Omit<AttendanceRecord, 'id' | 'workingHours'>) => {
    try {
      const res = await fetch('/api/v1/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rec),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        fetchLiveAttendance();
        showToast(`Attendance marked for ${rec.employeeName} (${rec.status})`, 'success');
      } else {
        showToast(data?.message || 'Failed to mark attendance', 'error');
      }
    } catch {
      showToast('Server connection error. Attendance was not saved.', 'error');
    }
  };

  const percent = (n: number) => (total > 0 ? ((n / total) * 100).toFixed(1) : '0.0');

  return (
    <AdminLayout pageTitle="Attendance Management" breadcrumbs={[{ label: 'Attendance', href: '/admin/attendance' }]}>
      {/* Toast Notification */}
      {toastMessage && (
        <div
          className={`fixed right-6 top-20 z-50 flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs text-white shadow-xl border ${
            toastType === 'success' ? 'bg-slate-900 border-slate-700' : 'bg-rose-900 border-rose-700'
          }`}
        >
          {toastType === 'success' ? <CheckCircle2 className="h-4 w-4 text-emerald-400" /> : <XCircle className="h-4 w-4 text-rose-400" />}
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Attendance Monitoring</h2>
          <p className="text-xs text-slate-500">Daily check-ins of employees and interns: office, work from home, late and leave days</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchLiveAttendance}
            disabled={isLoading}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
          >
            <RefreshCw className={`h-4 w-4 text-slate-500 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            onClick={() => setIsMarkModalOpen(true)}
            className="flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-md hover:bg-orange-600 active:scale-95 transition"
          >
            <Plus className="h-4 w-4" />
            <span>Mark Attendance</span>
          </button>

          <button
            onClick={handleExportLog}
            disabled={isExporting}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
          >
            {isExporting ? <Loader2 className="h-4 w-4 text-orange-500 animate-spin" /> : <Download className="h-4 w-4 text-slate-500" />}
            <span>{isExporting ? 'Exporting...' : 'Export Log'}</span>
          </button>
        </div>
      </div>

      {/* Stats Summary Grid (for the selected dates) */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>PRESENT</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{presentCount}</p>
          <span className="text-[10px] text-emerald-600 font-semibold">{percent(presentCount)}% turnout (incl. late, WFH, half day)</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>WORK FROM HOME</span>
            <Home className="h-4 w-4 text-sky-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{wfhCount}</p>
          <span className="text-[10px] text-sky-600 font-semibold">{percent(wfhCount)}% from home</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>ABSENT</span>
            <XCircle className="h-4 w-4 text-rose-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{absentCount}</p>
          <span className="text-[10px] text-rose-600 font-semibold">{percent(absentCount)}% absent</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>LATE ARRIVALS</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{lateCount}</p>
          <span className="text-[10px] text-amber-600 font-semibold">{percent(lateCount)}% late</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>ON LEAVE</span>
            <Calendar className="h-4 w-4 text-orange-500" />
          </div>
          <p className="mt-2 text-2xl font-extrabold text-slate-900">{onLeaveCount}</p>
          <span className="text-[10px] text-orange-600 font-semibold">{percent(onLeaveCount)}% on leave</span>
        </div>
      </div>

      {/* Filter Bar with Status & Date Range Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-slate-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 focus:border-orange-500 focus:ring-1 focus:ring-orange-500 focus:outline-none font-medium"
            >
              <option value="All">All Attendance Statuses</option>
              <option value="Present">Present</option>
              <option value="Late">Late</option>
              <option value="Work From Home">Work From Home</option>
              <option value="Half Day">Half Day</option>
              <option value="Absent">Absent</option>
              <option value="On Leave">On Leave</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <span className="font-semibold text-slate-500">From:</span>
            <input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 focus:border-orange-500 focus:ring-1 focus:ring-orange-500 focus:outline-none"
            />
            <span className="font-semibold text-slate-500">To:</span>
            <input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 focus:border-orange-500 focus:ring-1 focus:ring-orange-500 focus:outline-none"
            />
          </div>
        </div>

        <span className="text-xs text-slate-500">
          {totalRecords > records.length ? `Showing ${records.length} of ${totalRecords} records · ` : ''}Working Hours = (Check-out - Check-in) - Break
        </span>
      </div>

      {loadError && (
        <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800" role="alert">
          <span>{loadError}</span>
          <button onClick={fetchLiveAttendance} className="rounded-lg bg-rose-600 px-3 py-1 text-white hover:bg-rose-700">
            Retry
          </button>
        </div>
      )}

      {/* Table vs Empty State */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        {isLoading && records.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin text-orange-500" /> Loading attendance…
          </div>
        ) : visibleRecords.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <UserX className="h-6 w-6" />
            </div>
            <h4 className="mt-3 text-sm font-bold text-slate-800">No attendance data found</h4>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              Adjust filters or click &quot;+ Mark Attendance&quot; above to log employee check-in, biometric punches, or attendance records.
            </p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs">
              <tr className="border-b border-slate-100 bg-slate-50 text-slate-500 font-semibold">
                <th className="px-4 py-3.5">Employee</th>
                <th className="px-4 py-3.5">Date</th>
                <th className="px-4 py-3.5">Check-In</th>
                <th className="px-4 py-3.5">Check-Out</th>
                <th className="px-4 py-3.5">Break</th>
                <th className="px-4 py-3.5">Working Hours</th>
                <th className="px-4 py-3.5">Where / Method</th>
                <th className="px-4 py-3.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleRecords.map((rec) => (
                <tr key={rec._id || rec.id || `${rec.employeeId}-${rec.date}`} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={rec.avatar || 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=100&auto=format&fit=crop&q=80'}
                        alt={rec.employeeName}
                        className="h-8 w-8 rounded-full object-cover"
                      />
                      <div>
                        <p className="font-bold text-slate-900">{rec.employeeName}</p>
                        <p className="text-[10px] text-slate-400">{rec.employeeId}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-slate-700">{rec.date}</td>
                  <td className="px-4 py-3.5 font-semibold text-slate-800">{rec.checkIn}</td>
                  <td className="px-4 py-3.5 font-semibold text-slate-800">
                    {rec.checkOut}
                    {rec.isAutoCheckedOut && <span className="ml-1 text-[9px] font-bold text-amber-600">(auto)</span>}
                  </td>
                  <td className="px-4 py-3.5 text-slate-500">{rec.breakDuration || '--'}</td>
                  <td className="px-4 py-3.5 font-bold text-orange-600">{rec.workingHours}</td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {rec.workMode === 'WFH' ? (
                        <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 border border-sky-200">
                          WFH{rec.wfhStatus === 'PENDING' ? ' · pending' : rec.wfhStatus === 'REJECTED' ? ' · rejected' : ''}
                        </span>
                      ) : rec.location && rec.location !== 'Leave' && rec.status !== 'Absent' ? (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 border border-slate-200">{rec.location}</span>
                      ) : null}
                      {rec.method && <span className="text-[10px] text-slate-400">{rec.method}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                        STATUS_STYLE[rec.status] || 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {rec.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <MarkAttendanceModal isOpen={isMarkModalOpen} onClose={() => setIsMarkModalOpen(false)} employees={employees} onSave={handleSaveAttendance} />
    </AdminLayout>
  );
}
