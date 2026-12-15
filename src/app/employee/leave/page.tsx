'use client';
import { Portal } from '@/components/modals/Portal';
import { requiredProofFor, proofMessage, countsTowardInternLimit, monthsInRange, previewLeaveMonth } from '@/lib/internMonthlyPolicy';
import { InternPolicyCard, PolicyNotice, useInternPolicies } from '@/components/interns/InternPolicyCard';
import { ExtensionWaiverRecord, useExtensionWaivers } from '@/components/interns/ExtensionWaivers';
import { WfhRequestsCard } from '@/components/attendance/WfhWidgets';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { AdminLayout } from '@/components/layout/AdminLayout';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import {
  CalendarDays,
  CheckCircle2,
  Plus,
  CalendarOff,
  Clock,
  RefreshCw,
  Paperclip,
  Download,
  AlertCircle,
  X,
  FileText,
  Upload,
  ChevronLeft,
  ChevronRight,
  Eye,
  RotateCcw,
  AlertTriangle,
  Flame,
  Zap,
  Sun,
  Moon,
  Home,
} from 'lucide-react';
import { getISTDateString } from '@/lib/dateUtils';
import {
  calculateAuthoritativeDuration,
  getShiftTimeSlots,
  formatLeaveDurationText,
  HalfDaySession,
  LeaveDurationType,
} from '@/lib/leaveUtils';

interface LeaveBalanceCategory {
  code: string;
  name: string;
  total: number;
  used: number;
  pending: number;
  remaining: number;
  isPaid?: boolean;
}

interface LeaveTypeOption {
  id: string;
  name: string;
  code: string;
  allowanceDays: number;
  isPaid: boolean;
  description?: string;
}

interface PersonalLeaveItem {
  _id: string;
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  durationDays: number;
  durationType?: LeaveDurationType;
  session?: HalfDaySession;
  requestedStartTime?: string;
  requestedEndTime?: string;
  requestedHours?: number;
  isUrgent?: boolean;
  isSameDay?: boolean;
  reason: string;
  requestedDate: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  internCancellationNeedsSync?: boolean;
  rejectionReason?: string;
  attachmentFileId?: string;
  attachmentName?: string;
  proofType?: 'MEDICAL' | 'EXAM' | null;
  approver?: string;
    history?: Array<{
    action: string;
    performedBy: string;
    role?: string;
    timestamp: string;
    comments?: string;
  }>;
}

const DEFAULT_LEAVE_TYPES: LeaveTypeOption[] = [
  { id: 'lt-cl', name: 'Casual Leave', code: 'CL', allowanceDays: 12, isPaid: true, description: 'Short-term casual time off' },
  { id: 'lt-sl', name: 'Sick Leave', code: 'SL', allowanceDays: 10, isPaid: true, description: 'Medical or sick leave' },
  { id: 'lt-el', name: 'Earned Leave', code: 'EL', allowanceDays: 15, isPaid: true, description: 'Privilege / earned vacation leave' },
  { id: 'lt-mat', name: 'Maternity / Paternity Leave', code: 'MAT', allowanceDays: 30, isPaid: true, description: 'Parental leave' },
  { id: 'lt-comp', name: 'Compensatory Off', code: 'COMP', allowanceDays: 5, isPaid: true, description: 'Compensatory off for extra work' },
  { id: 'lt-ber', name: 'Bereavement Leave', code: 'BER', allowanceDays: 5, isPaid: true, description: 'Compassionate leave' },
  { id: 'lt-lop', name: 'Unpaid Leave / LOP', code: 'LOP', allowanceDays: 30, isPaid: false, description: 'Loss of pay leave' },
];

export default function EmployeeLeavePage() {
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'success' | 'error'>('success');
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);

  // Balances & Leave Types & Requests
  const [balances, setBalances] = useState<Record<string, LeaveBalanceCategory>>({});
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeOption[]>(DEFAULT_LEAVE_TYPES);
  const [myRequests, setMyRequests] = useState<PersonalLeaveItem[]>([]);
  const policyState = useInternPolicies();
  const internPolicy = policyState.policy;
  const isIntern = internPolicy?.isIntern === true;
  const waivers = useExtensionWaivers(isIntern);
  const leaveWaiverSummary = (recordId?: string) => {
    const record = waivers.records.find(item => item.kind === 'leave' && item.recordId === recordId);
    if (!record) return null;
    const days = record.extensionDays - record.waivedDays;
    return <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
      {days > 0 && <span className="font-medium text-orange-800">+{days} extension {days === 1 ? 'day' : 'days'}</span>}
      {record.waiver && <span className="rounded-full border border-[#F0E4D6] bg-[#FFF7ED] px-2 py-0.5 font-semibold text-slate-700">
        Waiver {record.waiver.status.toLowerCase()}
      </span>}
    </div>;
  };
  const renderWaiver = (kind: 'leave' | 'wfh', recordId?: string) => (
    <ExtensionWaiverRecord record={waivers.records.find(record => record.kind === kind && record.recordId === recordId)} onSaved={waivers.refresh} />
  );

  // Pagination & Filtering
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRequestsCount, setTotalRequestsCount] = useState(0);
  const [pageSize] = useState(15);
  const [filterStatus, setFilterStatus] = useState('All');
  const [filterLeaveType, setFilterLeaveType] = useState('All');
  const [filterUrgency, setFilterUrgency] = useState('All');
  const [filterDurationType, setFilterDurationType] = useState('All');

  // Apply Modal state
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);
  const [wfhOpenKey, setWfhOpenKey] = useState(0);
  const [selectedLeaveType, setSelectedLeaveType] = useState('Casual Leave');
  const [selectedReasonTemplate, setSelectedReasonTemplate] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [durationType, setDurationType] = useState<LeaveDurationType>('FULL_DAY');
  const [session, setSession] = useState<HalfDaySession>('FIRST_HALF');
  const [customStartTime, setCustomStartTime] = useState('09:00 AM');
  const [customEndTime, setCustomEndTime] = useState('01:30 PM');
  const [isUrgent, setIsUrgent] = useState(false);
  const [reason, setReason] = useState('');

  // Attachment state
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [uploadedFileId, setUploadedFileId] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Modals
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [requestToCancel, setRequestToCancel] = useState<PersonalLeaveItem | null>(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [selectedDetailRequest, setSelectedDetailRequest] = useState<PersonalLeaveItem | null>(null);

  // Global background scroll lock while any leave modal is open
  useBodyScrollLock(Boolean(isApplyModalOpen || (cancelModalOpen && requestToCancel) || (detailModalOpen && selectedDetailRequest)));

  const todayIST = useMemo(() => getISTDateString(), []);
  const shiftSlots = useMemo(() => getShiftTimeSlots(), []);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToastMessage(msg);
    setToastType(type);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Live Calculated Duration
  const calculatedDurationDetails = useMemo(() => {
    if (!startDate) return null;
    return calculateAuthoritativeDuration({
      durationType,
      startDate,
      endDate: durationType === 'FULL_DAY' ? endDate || startDate : startDate,
      session,
      customStartTime,
      customEndTime,
      shiftConfig: shiftSlots,
    });
        }, [durationType, startDate, endDate, session, customStartTime, customEndTime, shiftSlots]);

  // Proof (medical slip / exam time table) is an intern rule; regular employees keep the normal policy
  const proofKindFor = useCallback((type: string) => (isIntern ? requiredProofFor(type) : null), [isIntern]);
  const selectedProofKind = proofKindFor(selectedLeaveType);

  const lastDay = durationType === 'FULL_DAY' ? endDate : startDate;
  const previewMonths = useMemo(() =>
    isApplyModalOpen && isIntern && countsTowardInternLimit(selectedLeaveType) &&
    calculatedDurationDetails?.isValid && startDate && lastDay
      ? monthsInRange(startDate, lastDay) : [],
    [isApplyModalOpen, isIntern, selectedLeaveType, calculatedDurationDetails, startDate, lastDay]);
  const monthly = useInternPolicies(previewMonths);
  const preview = (monthly.policies ?? []).flatMap(policy => {
    if (!policy.usage || !policy.month || !policy.rules || !calculatedDurationDetails) return [];
    return [previewLeaveMonth(policy.month, policy.usage.countedDays, {
      startDate, endDate: lastDay, durationType, durationDays: calculatedDurationDetails.durationDays,
    }, policy.rules)];
  }).filter(row => row.days > 0);
  const extensionDays = preview.reduce((total, row) => total + row.extensionDays, 0);
  const policyPending = !internPolicy || monthly.loading || monthly.failed;

  const fetchData = useCallback(async () => {
    setIsLoading(true);

    setIsError(false);
    try {
      const params = new URLSearchParams();
      if (filterStatus && filterStatus !== 'All') params.append('status', filterStatus);
      if (filterLeaveType && filterLeaveType !== 'All') params.append('leaveType', filterLeaveType);
      if (filterUrgency && filterUrgency !== 'All') params.append('urgency', filterUrgency);
      if (filterDurationType && filterDurationType !== 'All') params.append('durationType', filterDurationType);
      params.append('page', String(currentPage));
      params.append('limit', String(pageSize));
      params.append('mine', 'true');

      const [balRes, typesRes, requestsRes] = await Promise.all([
        fetch('/api/v1/leave/balances').catch(() => null),
        fetch('/api/v1/leave/types').catch(() => null),
        fetch(`/api/v1/leave?${params.toString()}`).catch(() => null),
      ]);

      if (balRes && balRes.ok) {
                const balData = await balRes.json();
        if (balData.success && balData.data?.balances) {
          setBalances(balData.data.balances);
        }
      }

      if (typesRes && typesRes.ok) {
        const typesData = await typesRes.json();
        if (typesData.success && Array.isArray(typesData.data) && typesData.data.length > 0) {
          setLeaveTypes(typesData.data);
          if (!selectedLeaveType) {
            setSelectedLeaveType(typesData.data[0].name);
          }
        }
      }

      if (requestsRes && requestsRes.ok) {
        const reqData = await requestsRes.json();
        if (reqData.success && reqData.data?.leaves) {
          setMyRequests(reqData.data.leaves);
          setTotalRequestsCount(reqData.data.pagination?.total || reqData.data.leaves.length);
          setTotalPages(reqData.data.pagination?.totalPages || 1);
        }
      } else {
        setIsError(true);
      }
    } catch (err) {
      console.error('Error fetching employee leave data:', err);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  }, [filterStatus, filterLeaveType, filterUrgency, filterDurationType, currentPage, pageSize, selectedLeaveType]);

  const effectiveLeaveTypes = useMemo(() => {
    if (isIntern && internPolicy?.leaveTypes?.length) return internPolicy.leaveTypes as LeaveTypeOption[];
    if (leaveTypes && leaveTypes.length > 0) return leaveTypes;
    if (balances && Object.keys(balances).length > 0) {
      return Object.keys(balances).map((name) => ({
        id: `lt-${name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        name,
        code: name.substring(0, 3).toUpperCase(),
        allowanceDays: balances[name]?.total || 12,
        isPaid: !name.toLowerCase().includes('unpaid') && !name.toLowerCase().includes('lop'),
      }));
    }
    return DEFAULT_LEAVE_TYPES;
  }, [leaveTypes, balances, isIntern, internPolicy]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Handle File Upload to GridFS
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      showToast('Attachment must be smaller than 10MB.', 'error');
      return;
    }

    setIsUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/v1/leave/upload-attachment', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (data.success && data.data?.fileId) {
        setUploadedFileId(data.data.fileId);
        setUploadedFileName(data.data.filename);
        setAttachmentFile(file);
        showToast('Document uploaded successfully to GridFS storage!');
      } else {
        showToast(data.message || 'File upload failed.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Error uploading file.', 'error');
    } finally {
      setIsUploading(false);
      // Lets the same file be picked again after removing it
      e.target.value = '';
    }
  };

  // Remove attached file
  const handleRemoveFile = () => {
        setUploadedFileId(null);
    setUploadedFileName(null);
    setAttachmentFile(null);
  };


  // Submit Leave Request
  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (policyPending) return;
    if (!selectedLeaveType || !startDate) {
      showToast('Please fill all required fields.', 'error');
      return;
    }

    if (durationType === 'FULL_DAY' && !endDate) {
      showToast('End date is required for full-day leave.', 'error');
      return;
    }

    if (!calculatedDurationDetails || !calculatedDurationDetails.isValid) {
      showToast(calculatedDurationDetails?.errorMessage || 'Invalid leave duration calculation.', 'error');
      return;
    }

    // Intern medical / exam leave requires document upload
    const proofKind = proofKindFor(selectedLeaveType);
    if (proofKind && !uploadedFileId) {
            showToast(proofMessage(proofKind), 'error');
      return;
    }


    setIsSubmitting(true);
    try {
      const res = await fetch('/api/v1/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leaveType: selectedLeaveType,
          startDate,
          endDate: durationType === 'FULL_DAY' ? endDate : startDate,
          durationType,
          session: durationType === 'HALF_DAY' ? session : undefined,
          requestedStartTime: durationType === 'CUSTOM_HOURS' ? customStartTime : undefined,
          requestedEndTime: durationType === 'CUSTOM_HOURS' ? customEndTime : undefined,
          reason,
          isUrgent,
          attachmentFileId: uploadedFileId,
          attachmentName: uploadedFileName,
        }),
      });

      const data = await res.json();
      if (data.success) {
        showToast(data.message || 'Leave request submitted successfully.');
        setIsApplyModalOpen(false);
        setStartDate('');
        setEndDate('');
        setDurationType('FULL_DAY');
        setSession('FIRST_HALF');
        setIsUrgent(false);
        setReason('');
        setUploadedFileId(null);
        setUploadedFileName(null);
        setAttachmentFile(null);
        policyState.retry();
        fetchData();
      } else {
        showToast(data.message || 'Unable to submit leave request.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Unable to submit leave request.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Cancel Personal Leave Request
  const handleCancelRequest = async () => {
    if (!requestToCancel) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/v1/leave/${requestToCancel._id || requestToCancel.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'Cancelled' }),
      });

      const data = await res.json();
      if (data.success) {
        showToast('Leave request cancelled successfully.');
        setCancelModalOpen(false);
        setRequestToCancel(null);
        policyState.retry();
        await Promise.all([fetchData(), waivers.refresh()]);
      } else {
        showToast(data.message || 'Unable to cancel the request.', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Unable to cancel the request.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetFilters = () => {
    setFilterStatus('All');
    setFilterLeaveType('All');
    setFilterUrgency('All');
    setFilterDurationType('All');
    setCurrentPage(1);
  };

  const setQuickSameDay = () => {
    setStartDate(todayIST);
    setEndDate(todayIST);
    if (durationType === 'FULL_DAY') {
      setDurationType('HALF_DAY');
    }
  };

  const balanceEntries = Object.entries(balances);

  return (
    <AuthGuard allowedRoles={['EMPLOYEE', 'SUPER_ADMIN', 'ADMIN', 'HR', 'MANAGER']}>
      <AdminLayout
        allowedRoles={['EMPLOYEE', 'SUPER_ADMIN', 'ADMIN', 'HR', 'MANAGER']}
        pageTitle="Leave"
        breadcrumbs={[
          { label: 'My Workspace', href: '/employee/dashboard' },
          { label: 'Leave', href: '/employee/leave' },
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
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            )}
            <span className="font-medium">{toastMessage}</span>
          </div>
        )}

        <div className="space-y-6">
          {/* Page Header */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-950">Leave Management</h1>
              <p className="text-xs font-medium text-slate-500 mt-0.5">
                Apply for Full-Day, Same-Day Half-Day, or Urgent Leave, and track your allowance balance.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { policyState.retry(); void fetchData(); void waivers.refresh(); }}
                disabled={isLoading}
                className="inline-flex items-center gap-2 rounded-xl border border-[#F0E4D6] bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 disabled:opacity-50 transition-all cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span>Refresh Data</span>
              </button>
              <button
                onClick={() => setWfhOpenKey(Date.now())}
                className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-bold text-blue-700 shadow-2xs hover:bg-blue-100 transition-all cursor-pointer"
              >
                <Home className="h-4 w-4" />
                <span>Request WFH</span>
              </button>
              <button
                disabled={!internPolicy}
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  setDurationType('FULL_DAY');
                  setIsUrgent(false);
                  setIsApplyModalOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-bold text-[#081220] shadow-sm hover:bg-[#EA580C] transition-all cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Apply for Leave</span>
              </button>
            </div>
          </div>

          <PolicyNotice state={policyState} />
          {/* Global Error Alert */}
          {isError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>Unable to load leave information. Please check your connection.</span>
              </div>
              <button
                onClick={() => { policyState.retry(); void fetchData(); void waivers.refresh(); }}
                className="rounded-xl bg-rose-600 px-3 py-1.5 font-bold text-white shadow-xs hover:bg-rose-700 transition-all cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* Pulse Skeleton Loading State */}
          {isLoading ? (
            <div className="space-y-6 animate-pulse">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-28 rounded-2xl bg-slate-200/80"></div>
                ))}
              </div>
              <div className="h-64 rounded-2xl bg-slate-200/80"></div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Interns: monthly limit card instead of the yearly balance */}
              {isIntern && <InternPolicyCard policy={internPolicy} />}

              {isIntern && waivers.error && <p role="alert" className="text-xs text-rose-700">{waivers.error} <button type="button" onClick={waivers.refresh} className="underline">Retry</button></p>}
              <WfhRequestsCard openKey={wfhOpenKey} renderWaiver={id => renderWaiver('wfh', id)} />

              {/* Leave Balance Cards */}
              <div className={`space-y-3 ${!internPolicy || isIntern ? 'hidden' : ''}`}>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">Leave Balance Summary</h2>                {balanceEntries.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#F0E4D6] bg-white p-6 text-center text-xs text-slate-400">
                    No leave balance available.
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {balanceEntries.map(([key, cat]) => (
                      <div key={key} className="rounded-xl border border-[#F0E4D6] bg-white p-4 shadow-2xs space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900 truncate max-w-[120px]">{cat.name || key}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${
                              cat.isPaid !== false
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {cat.isPaid !== false ? 'Paid' : 'Unpaid'}
                          </span>
                        </div>

                        <p className="text-2xl font-black text-[#C2410C]">
                          {cat.remaining} <span className="text-xs font-medium text-slate-400">Days remaining</span>
                        </p>

                        <div className="flex items-center justify-between text-[10px] text-slate-500 border-t border-[#F0E4D6] pt-2 font-mono">
                          <span>Quota: <strong className="text-slate-800">{cat.total}</strong></span>
                          <span>Used: <strong className="text-slate-800">{cat.used}</strong></span>
                          <span>Pending: <strong className="text-amber-600">{cat.pending}</strong></span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Leave Requests Table */}
              <div className="rounded-xl border border-[#F0E4D6] bg-white shadow-xs overflow-hidden">
                {/* Filter Bar */}
                <div className="border-b border-[#F0E4D6] p-4 flex flex-col sm:flex-row items-center justify-between gap-3 bg-[#FFFBF7]">
                  <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-[#C2410C]" />
                    <span>My Leave Requests</span>
                  </h3>

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    {/* Status Filter */}
                    <select
                      value={filterStatus}
                      onChange={(e) => {
                        setFilterStatus(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="rounded-xl border border-[#F0E4D6] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 outline-none"
                    >
                      <option value="All">All Statuses</option>
                      <option value="Pending">Pending</option>
                      <option value="Approved">Approved</option>
                      <option value="Rejected">Rejected</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>

                    {/* Urgency Filter */}
                    <select
                      value={filterUrgency}
                      onChange={(e) => {
                        setFilterUrgency(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="rounded-xl border border-[#F0E4D6] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 outline-none"
                    >
                      <option value="All">All Urgencies</option>
                      <option value="Urgent">🚨 Urgent Requests</option>
                      <option value="Normal">Normal Requests</option>
                    </select>

                    {/* Duration Type Filter */}
                    <select
                      value={filterDurationType}
                      onChange={(e) => {
                        setFilterDurationType(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="rounded-xl border border-[#F0E4D6] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 outline-none"
                    >
                      <option value="All">All Durations</option>
                      <option value="FULL_DAY">Full Day</option>
                      <option value="HALF_DAY">Half Day</option>
                      <option value="CUSTOM_HOURS">Custom Hours</option>
                    </select>

                    {/* Leave Type Filter */}
                    <select
                      value={filterLeaveType}
                      onChange={(e) => {
                        setFilterLeaveType(e.target.value);
                        setCurrentPage(1);
                      }}
                      className="rounded-xl border border-[#F0E4D6] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 outline-none"
                    >
                      <option value="All">All Categories</option>
                      {effectiveLeaveTypes.map((t) => (
                        <option key={t.id || t.name} value={t.name}>
                          {t.name}
                        </option>
                      ))}
                    </select>

                    {(filterStatus !== 'All' || filterLeaveType !== 'All' || filterUrgency !== 'All' || filterDurationType !== 'All') && (
                      <button
                        onClick={handleResetFilters}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#F0E4D6] bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-200 cursor-pointer"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Table Feed */}
                {myRequests.length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400 space-y-2">
                    <CalendarOff className="h-10 w-10 text-slate-300 mx-auto" />
                    <p className="font-bold text-slate-700 text-sm">No leave requests found.</p>
                    <p className="text-xs text-slate-400 max-w-xs mx-auto">
                      Submitted full-day, half-day, or urgent leave requests will appear here.
                    </p>
                  </div>
                ) : (
                  <>
                  <div className="hidden max-h-[580px] overflow-auto overscroll-contain lg:block" style={{ scrollbarWidth: 'thin' }}>
                    <table className="w-full min-w-[960px] table-fixed text-left text-xs text-slate-600">
                      <colgroup><col className="w-[18%]" /><col className="w-[20%]" /><col className="w-[8%]" /><col className="w-[14%]" /><col className="w-[10%]" /><col className="w-[10%]" /><col className="w-[20%]" /></colgroup>
                      <thead className="sticky top-0 z-10 border-b border-[#F0E4D6] bg-[#FFF7ED] text-[10px] font-bold uppercase tracking-wider text-slate-600">
                        <tr><th className="px-4 py-3">Request</th><th className="px-4 py-3">Dates &amp; time</th><th className="px-4 py-3">Duration</th><th className="px-4 py-3">Request info</th><th className="px-4 py-3">Submitted</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0E4D6]">
                        {myRequests.map((req) => {
                          const requestId = req._id || req.id;
                          const statusStyle = req.status === 'Approved' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : req.status === 'Rejected' ? 'border-rose-200 bg-rose-50 text-rose-700' : req.status === 'Cancelled' ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-amber-200 bg-amber-50 text-amber-700';
                          return <tr key={requestId} className="group transition-colors hover:bg-[#FFFBF7]">
                            <td className="px-4 py-3"><div className="font-bold text-slate-900">{req.leaveType}</div><div className="mt-1 font-mono text-[10px] text-slate-400">ID {(requestId || '').substring(0, 8)}</div>{leaveWaiverSummary(requestId)}</td>
                            <td className="px-4 py-3"><div className="font-semibold text-slate-800">{req.startDate === req.endDate ? req.startDate : <>{req.startDate}<span className="px-1.5 text-slate-400">to</span>{req.endDate}</>}</div>{req.durationType === 'HALF_DAY' && <div className="mt-1 text-[10px] font-semibold text-[#C2410C]">{req.session === 'SECOND_HALF' ? 'Second half' : 'First half'}{req.requestedStartTime && req.requestedEndTime ? ` · ${req.requestedStartTime}–${req.requestedEndTime}` : ''}</div>}{req.durationType === 'CUSTOM_HOURS' && req.requestedStartTime && <div className="mt-1 text-[10px] font-semibold text-[#C2410C]">{req.requestedStartTime}–{req.requestedEndTime}</div>}</td>
                            <td className="px-4 py-3 font-bold text-[#C2410C]">{formatLeaveDurationText(req)}</td>
                            <td className="px-4 py-3"><div className="flex flex-wrap items-center gap-1.5">{req.isUrgent ? <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-1 text-[9px] font-extrabold text-amber-700"><Flame className="h-3 w-3 fill-amber-500" />Urgent</span> : <span className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-semibold text-slate-500">Normal</span>}{req.startDate === todayIST && <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-1 text-[9px] font-bold text-blue-700">Today</span>}</div>{req.attachmentFileId ? <a href={`/api/v1/leave/${requestId}/attachment/${req.attachmentFileId}`} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex max-w-full items-center gap-1 text-[10px] font-semibold text-[#C2410C] hover:underline"><Paperclip className="h-3 w-3 shrink-0" /><span className="truncate">{req.attachmentName || 'View attachment'}</span><Download className="h-3 w-3 shrink-0" /></a> : <span className="mt-1.5 block text-[10px] text-slate-400">No attachment</span>}</td>
                            <td className="px-4 py-3 text-slate-500">{req.requestedDate || '—'}</td>
                            <td className="px-4 py-3"><span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusStyle}`}>{req.status}</span></td>
                            <td className="px-4 py-3 text-right"><div className="flex items-center justify-end gap-2"><button onClick={() => { setSelectedDetailRequest(req); setDetailModalOpen(true); }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#F0E4D6] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-orange-800 transition hover:bg-[#FFF1E0]"><Eye className="h-3.5 w-3.5" />Details</button>{(req.internCancellationNeedsSync || req.status.toLowerCase() === 'pending' || (req.status.toLowerCase() === 'approved' && req.startDate > todayIST)) && <button onClick={() => { setRequestToCancel(req); setCancelModalOpen(true); }} className="whitespace-nowrap rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100">{req.internCancellationNeedsSync ? 'Retry update' : 'Cancel'}</button>}</div></td>
                          </tr>;
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="space-y-3 p-3 lg:hidden">
                    {myRequests.map((req) => {
                      const requestId = req._id || req.id;
                      const statusStyle = req.status === 'Approved' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : req.status === 'Rejected' ? 'border-rose-200 bg-rose-50 text-rose-700' : req.status === 'Cancelled' ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-amber-200 bg-amber-50 text-amber-700';
                      return <article key={requestId} className="rounded-xl border border-[#F0E4D6] bg-white p-4 shadow-2xs">
                        <div className="flex items-start justify-between gap-3"><div><h4 className="font-bold text-slate-900">{req.leaveType}</h4><p className="mt-1 font-mono text-[10px] text-slate-400">ID {(requestId || '').substring(0, 8)}</p></div><span className={`inline-flex shrink-0 rounded-full border px-2.5 py-1 text-[10px] font-bold ${statusStyle}`}>{req.status}</span></div>
                        <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-[#F7EFE5] pt-3 text-xs"><div><span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">Dates</span><span className="mt-1 block font-semibold text-slate-800">{req.startDate === req.endDate ? req.startDate : `${req.startDate} to ${req.endDate}`}</span></div><div><span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">Duration</span><span className="mt-1 block font-bold text-[#C2410C]">{formatLeaveDurationText(req)}</span></div><div><span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">Priority</span><span className={`mt-1 inline-flex items-center gap-1 font-semibold ${req.isUrgent ? 'text-amber-700' : 'text-slate-600'}`}>{req.isUrgent && <Flame className="h-3 w-3" />}{req.isUrgent ? 'Urgent' : 'Normal'}{req.startDate === todayIST ? ' · Today' : ''}</span></div><div><span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-400">Submitted</span><span className="mt-1 block text-slate-600">{req.requestedDate || '—'}</span></div></div>
                        {req.durationType === 'HALF_DAY' && <p className="mt-2 text-[11px] font-semibold text-[#C2410C]">{req.session === 'SECOND_HALF' ? 'Second half' : 'First half'}{req.requestedStartTime && req.requestedEndTime ? ` · ${req.requestedStartTime}–${req.requestedEndTime}` : ''}</p>}
                        <div className="mt-3 flex items-center justify-between border-t border-[#F7EFE5] pt-3">{req.attachmentFileId ? <a href={`/api/v1/leave/${requestId}/attachment/${req.attachmentFileId}`} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-[55%] items-center gap-1 text-[11px font-semibold text-[#C2410C]"><Paperclip className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{req.attachmentName || 'Attachment'}</span><Download className="h-3 w-3 shrink-0" /></a> : <span className="text-[10px] text-slate-400">No attachment</span>}<div className="flex items-center gap-1"><button onClick={() => { setSelectedDetailRequest(req); setDetailModalOpen(true); }} className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#F0E4D6] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-orange-800 transition hover:bg-[#FFF1E0]"><Eye className="h-3.5 w-3.5" />Details</button>{(req.internCancellationNeedsSync || req.status.toLowerCase() === 'pending' || (req.status.toLowerCase() === 'approved' && req.startDate > todayIST)) && <button onClick={() => { setRequestToCancel(req); setCancelModalOpen(true); }} className="whitespace-nowrap rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-700">Cancel</button>}</div></div>
                        {leaveWaiverSummary(requestId)}
                      </article>;
                    })}
                  </div>
                  </>
                )}

                {/* Pagination Footer */}
                {totalRequestsCount > 0 && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#F0E4D6] bg-[#FFFBF7] px-4 py-3 text-xs text-slate-500">
                    <div>
                      Showing <span className="font-bold text-slate-800">{myRequests.length}</span> of{' '}
                      <span className="font-bold text-slate-800">{totalRequestsCount}</span> leave requests
                    </div>
                    {totalPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#F0E4D6] bg-white px-2.5 py-1 font-semibold text-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="h-4 w-4" />
                        <span>Previous</span>
                      </button>
                      <span className="px-2 font-medium text-slate-700">
                        Page {currentPage} of {totalPages}
                      </span>
                      <button
                        disabled={currentPage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#F0E4D6] bg-white px-2.5 py-1 font-semibold text-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        <span>Next</span>
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Apply for Leave Modal */}
                    {/* Apply for Leave Modal */}
          {isApplyModalOpen && (
            <Portal>
              <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs animate-in fade-in duration-200">
                <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl bg-white shadow-2xl text-xs text-slate-800 border border-slate-100 flex flex-col">
                  
                  {/* Clean Modal Header */}
                  <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-orange-600 border border-orange-200/60">
                        <CalendarDays className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Apply for Leave</h3>
                        <p className="text-[11px] text-slate-400 font-medium">Submit your time-off request for review & approval</p>
                      </div>
                    </div>
                    <button
                      onClick={() => setIsApplyModalOpen(false)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors cursor-pointer"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <form onSubmit={handleSubmitLeave} className="p-6 space-y-4">
                    
                    {/* Category Selection */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                                                <label className="font-bold text-slate-800">Leave Category <span className="text-rose-500">*</span></label>
                        {selectedLeaveType && !isIntern && (
                          <span className="text-[10px] font-bold text-orange-700 bg-orange-50 border border-orange-200/80 px-2 py-0.5 rounded-full">
                            {balances[selectedLeaveType]?.remaining !== undefined
                              ? `${balances[selectedLeaveType].remaining} days available`
                              : 'Available'}
                          </span>
                        )}
                        {isIntern && internPolicy?.usage && !startDate && (
                          <span className="text-[10px] font-bold text-orange-700 bg-orange-50 border border-orange-200/80 px-2 py-0.5 rounded-full">
                            {Math.max(0, internPolicy.usage.leaveLimit - internPolicy.usage.leaveApproved - internPolicy.usage.leavePending)} free day(s) left this month
                          </span>
                        )}
                      </div>
                      <select
                        required
                        value={selectedLeaveType}
                        onChange={(e) => setSelectedLeaveType(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 outline-none cursor-pointer transition-all"
                      >
                        <option value="" disabled>-- Select Leave Category --</option>
                        {effectiveLeaveTypes.map((t) => {
                          if (isIntern) {
                            return (
                              <option key={t.id || t.name} value={t.name}>
                                {t.name}
                                {requiredProofFor(t.name) === 'MEDICAL' ? ' (medical slip needed)' : requiredProofFor(t.name) === 'EXAM' ? ' (exam time table needed, not counted)' : ''}
                              </option>
                            );
                          }
                          const remainingDays = balances[t.name]?.remaining;
                          const balanceNotice = remainingDays !== undefined ? `${remainingDays} days left` : `${t.allowanceDays || 12} days/yr`;
                          return (
                            <option key={t.id || t.name} value={t.name}>
                              {t.name} ({balanceNotice} • {t.isPaid ? 'Paid' : 'Unpaid'})
                            </option>
                          );
                        })}
                      </select>

                      {/* Dynamic Proof Required Banner (interns) */}
                      {(() => {
                        const proofKind = selectedProofKind;
                        if (proofKind === 'MEDICAL') {
                          return (
                            <div className="mt-2 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/70 p-2.5 text-[11px] text-rose-900 animate-in fade-in">
                              <span className="text-sm">🏥</span>
                              <div>
                                <span className="font-bold">Medical Document Mandatory:</span>
                                <span className="text-rose-700 ml-1">A doctor&apos;s prescription or medical certificate is required.</span>
                              </div>
                            </div>
                          );
                        }
                        if (proofKind === 'EXAM') {
                          return (
                            <div className="mt-2 flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 p-2.5 text-[11px] text-indigo-900 animate-in fade-in">
                              <span className="text-sm">📚</span>
                              <div>
                                <span className="font-bold">Exam Schedule Mandatory:</span>
                                <span className="text-indigo-700 ml-1">Attach an exam timetable or hall ticket. HR approval is required; approved exam leave will not count toward the monthly limit.</span>
                              </div>
                            </div>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    {/* Duration Type Segmented Tabs */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="font-bold text-slate-800">Duration Type <span className="text-rose-500">*</span></label>
                        <button
                          type="button"
                          onClick={setQuickSameDay}
                          className="text-[11px] font-bold text-orange-600 hover:text-orange-700 hover:underline cursor-pointer"
                        >
                          ⚡ Apply for Today ({todayIST})
                        </button>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
                        <button
                          type="button"
                          onClick={() => {
                            setDurationType('FULL_DAY');
                            if (!endDate) setEndDate(startDate);
                          }}
                          className={`rounded-lg py-2 text-xs font-bold transition-all cursor-pointer ${
                            durationType === 'FULL_DAY'
                              ? 'bg-white text-orange-600 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Full Day
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDurationType('HALF_DAY');
                            setEndDate(startDate);
                          }}
                          className={`rounded-lg py-2 text-xs font-bold transition-all cursor-pointer ${
                            durationType === 'HALF_DAY'
                              ? 'bg-white text-orange-600 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Half Day (0.5)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDurationType('CUSTOM_HOURS');
                            setEndDate(startDate);
                          }}
                          className={`rounded-lg py-2 text-xs font-bold transition-all cursor-pointer ${
                            durationType === 'CUSTOM_HOURS'
                              ? 'bg-white text-orange-600 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Custom Hours
                        </button>
                      </div>
                    </div>

                    {/* Date Pickers */}
                    {durationType === 'FULL_DAY' ? (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">Start Date <span className="text-rose-500">*</span></label>
                          <input
                            type="date"
                            required
                            value={startDate}
                            onChange={(e) => {
                              setStartDate(e.target.value);
                              if (!endDate || endDate < e.target.value) setEndDate(e.target.value);
                            }}
                            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 font-semibold text-slate-800 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 outline-none"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">End Date <span className="text-rose-500">*</span></label>
                          <input
                            type="date"
                            required
                            value={endDate}
                            min={startDate}
                            onChange={(e) => setEndDate(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 font-semibold text-slate-800 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 outline-none"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">Leave Date <span className="text-rose-500">*</span></label>
                        <div className="flex items-center gap-2">
                          <input
                            type="date"
                            required
                            value={startDate}
                            onChange={(e) => {
                              setStartDate(e.target.value);
                              setEndDate(e.target.value);
                            }}
                            className="flex-1 rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 font-semibold text-slate-800 focus:bg-white focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10 outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setStartDate(todayIST);
                              setEndDate(todayIST);
                            }}
                            className={`rounded-xl border px-3.5 py-2.5 text-xs font-bold cursor-pointer transition-all ${
                              startDate === todayIST
                                ? 'border-orange-400 bg-orange-50 text-orange-700'
                                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            Today
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Half-Day Session Selection */}
                    {durationType === 'HALF_DAY' && (
                      <div className="space-y-1.5">
                        <label className="font-bold text-slate-800 block">Select Session <span className="text-rose-500">*</span></label>
                        <div className="grid grid-cols-2 gap-2.5">
                          <label
                            className={`flex flex-col rounded-xl border p-2.5 cursor-pointer transition-all ${
                              session === 'FIRST_HALF'
                                ? 'border-orange-500 bg-orange-50/50 text-orange-900 shadow-xs'
                                : 'border-slate-200 bg-slate-50/50 hover:bg-slate-100'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold flex items-center gap-1.5">
                                <Sun className="h-3.5 w-3.5 text-amber-500" />
                                <span>First Half</span>
                              </span>
                              <input
                                type="radio"
                                name="halfDaySession"
                                value="FIRST_HALF"
                                checked={session === 'FIRST_HALF'}
                                onChange={() => setSession('FIRST_HALF')}
                                className="accent-orange-500"
                              />
                            </div>
                            <span className="text-[10px] text-slate-500 mt-1">
                              {shiftSlots.firstHalf.startTime} - {shiftSlots.firstHalf.endTime} (Morning)
                            </span>
                          </label>

                          <label
                            className={`flex flex-col rounded-xl border p-2.5 cursor-pointer transition-all ${
                              session === 'SECOND_HALF'
                                ? 'border-orange-500 bg-orange-50/50 text-orange-900 shadow-xs'
                                : 'border-slate-200 bg-slate-50/50 hover:bg-slate-100'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold flex items-center gap-1.5">
                                <Moon className="h-3.5 w-3.5 text-indigo-500" />
                                <span>Second Half</span>
                              </span>
                              <input
                                type="radio"
                                name="halfDaySession"
                                value="SECOND_HALF"
                                checked={session === 'SECOND_HALF'}
                                onChange={() => setSession('SECOND_HALF')}
                                className="accent-orange-500"
                              />
                            </div>
                            <span className="text-[10px] text-slate-500 mt-1">
                              {shiftSlots.secondHalf.startTime} - {shiftSlots.secondHalf.endTime} (Afternoon)
                            </span>
                          </label>
                        </div>
                      </div>
                    )}

                    {/* Custom Hours Interval */}
                    {durationType === 'CUSTOM_HOURS' && (
                      <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">Start Time <span className="text-rose-500">*</span></label>
                          <input
                            type="text"
                            required
                            value={customStartTime}
                            placeholder="09:00 AM"
                            onChange={(e) => setCustomStartTime(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white p-2 text-xs font-semibold outline-none focus:border-orange-500"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-slate-700 block mb-1">End Time <span className="text-rose-500">*</span></label>
                          <input
                            type="text"
                            required
                            value={customEndTime}
                            placeholder="01:30 PM"
                            onChange={(e) => setCustomEndTime(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white p-2 text-xs font-semibold outline-none focus:border-orange-500"
                          />
                        </div>
                      </div>
                    )}

                    {/* Calculated Duration & Sunday-skip Notice */}
                    {calculatedDurationDetails && calculatedDurationDetails.isValid && (
                      <div className="rounded-xl bg-orange-50/80 p-3 border border-orange-200/80 space-y-1 text-orange-950">
                        <div className="flex items-center justify-between font-bold">
                          <span>Calculated Duration:</span>
                          <span className="text-sm font-black text-orange-600">
                            {formatLeaveDurationText({
                              durationDays: calculatedDurationDetails.durationDays,
                              durationType: calculatedDurationDetails.durationType,
                              session: calculatedDurationDetails.session,
                              requestedHours: calculatedDurationDetails.requestedHours,
                              requestedStartTime: calculatedDurationDetails.requestedStartTime,
                              requestedEndTime: calculatedDurationDetails.requestedEndTime,
                            })}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-orange-800/80 font-medium pt-0.5 border-t border-orange-200/50">
                          <span>Shift: {shiftSlots.workStartTime} - {shiftSlots.workEndTime}</span>
                          <span>Sundays are excluded automatically</span>
                        </div>
                      </div>
                    )}

                    {/* Reason for Leave */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="font-bold text-slate-800">Reason for Leave <span className="text-rose-500">*</span></label>
                      </div>

                      <select
                        value={selectedReasonTemplate}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSelectedReasonTemplate(val);
                          if (val && val !== 'OTHER') {
                            setReason(val);
                          }
                        }}
                        className="w-full mb-1.5 rounded-xl border border-slate-200 bg-slate-50/50 p-2 font-semibold text-xs text-slate-700 focus:bg-white focus:border-orange-500 outline-none cursor-pointer"
                      >
                        <option value="">-- Choose Reason Template (Optional) --</option>
                        <option value="Personal Emergency / Urgent Personal Matter">Personal Emergency / Urgent Personal Matter</option>
                        <option value="Medical Sickness / Viral Fever / Unwell">Medical Sickness / Viral Fever / Unwell</option>
                        <option value="Doctor Consultation / Clinic Appointment">Doctor Consultation / Clinic Appointment</option>
                        <option value="Family Function / Wedding / Ceremony">Family Function / Wedding / Ceremony</option>
                        <option value="Out of Station / Hometown Travel">Out of Station / Hometown Travel</option>
                        <option value="Urgent Domestic Work / Home Maintenance">Urgent Domestic Work / Home Maintenance</option>
                        <option value="Academic Exam / Certification Preparation">Academic Exam / Certification Preparation</option>
                        <option value="OTHER">Other / Custom Reason (Type below)</option>
                      </select>

                      <textarea
                        required
                        placeholder="Please describe reason or details..."
                        value={reason}
                        onChange={(e) => {
                          setReason(e.target.value);
                          if (selectedReasonTemplate && e.target.value !== selectedReasonTemplate) {
                            setSelectedReasonTemplate('OTHER');
                          }
                        }}
                        rows={2}
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-2.5 font-medium text-xs text-slate-800 focus:border-orange-500 focus:bg-white outline-none"
                      />
                    </div>

                    {/* Urgent Checkbox (Compact Sleek Design) */}
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                      <div className="flex items-center gap-2">
                        <Flame className={`h-4 w-4 ${isUrgent ? 'text-rose-500 fill-rose-500' : 'text-slate-400'}`} />
                        <div>
                          <p className="font-bold text-slate-800 text-xs">Mark as Urgent Leave</p>
                          <p className="text-[10px] text-slate-500">Flags for fast management review (for emergencies)</p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={isUrgent}
                        onChange={(e) => setIsUrgent(e.target.checked)}
                        className="h-4 w-4 rounded accent-orange-600 cursor-pointer"
                      />
                    </div>

                    {/* Modern Supporting Document Upload Zone */}
                    {(() => {
                      const proofKind = selectedProofKind;
                      const isMandatory = Boolean(proofKind);                      const isMissing = isMandatory && !uploadedFileId;

                      return (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label className="font-bold text-slate-800">
                              Supporting Document{' '}
                              {isMandatory ? (
                                <span className="text-rose-600 font-bold">* (Mandatory for {proofKind === 'MEDICAL' ? 'Medical' : 'Exam'})</span>
                              ) : (
                                <span className="text-slate-400 font-normal">(Optional)</span>
                              )}
                            </label>
                            {isMissing && (
                              <span className="text-[10px] font-bold text-rose-600 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                                File Required
                              </span>
                            )}
                          </div>

                          {!uploadedFileId ? (
                            <label
                              className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed p-4 transition-all cursor-pointer ${
                                isMissing
                                  ? 'border-rose-300 bg-rose-50/40 hover:bg-rose-50/70'
                                  : 'border-slate-200 bg-slate-50/40 hover:bg-slate-50 hover:border-slate-300'
                              }`}
                            >
                              <div className={`rounded-full p-2 ${isMissing ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-500'}`}>
                                <Upload className="h-4 w-4" />
                              </div>
                              <div className="text-center">
                                <span className="font-bold text-slate-700 block text-xs">
                                  {isUploading
                                    ? 'Uploading document...'
                                    : isMandatory
                                    ? `Upload ${proofKind === 'MEDICAL' ? 'Doctor Prescription / Medical Slip' : 'Exam Date Sheet'}`
                                    : 'Click to attach supporting file'}
                                </span>
                                <span className="text-[10px] text-slate-400 block mt-0.5">
                                  PDF, PNG, JPG, or DOCX (Max 10MB)
                                </span>
                              </div>
                              <input
                                type="file"
                                onChange={handleFileUpload}
                                className="hidden"
                                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                                disabled={isUploading}
                              />
                            </label>
                          ) : (
                            /* Uploaded File Card with Remove Button */
                            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                              <div className="flex items-center gap-2.5 truncate max-w-[320px]">
                                <div className="rounded-lg bg-emerald-100 p-1.5 text-emerald-700">
                                  <FileText className="h-4 w-4" />
                                </div>
                                <div className="truncate">
                                  <p className="font-bold text-emerald-950 text-xs truncate">{uploadedFileName}</p>
                                  <span className="text-[10px] text-emerald-700 font-semibold flex items-center gap-1">
                                    <CheckCircle2 className="h-3 w-3" /> Attached & Verified
                                  </span>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={handleRemoveFile}
                                className="text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-white transition-colors cursor-pointer"
                                title="Remove file"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Intern Policy Reminder (interns only, with this month's real usage) */}
                    <PolicyNotice state={monthly} />
                    {isIntern && internPolicy?.rules && !monthly.failed && !monthly.loading && (
                      <div role="status" className={`rounded-xl p-3 text-xs leading-relaxed ${extensionDays > 0 ? 'bg-amber-50 text-amber-900' : 'bg-blue-50 text-blue-900'}`}>
                        {!countsTowardInternLimit(selectedLeaveType) ? (
                          <span>Exam leave does not count towards your monthly limit.</span>
                        ) : preview.length ? (
                          <>
                            <b>Estimated internship extension: {extensionDays} day(s)</b>
                            {preview.map(row => (
                              <div key={row.month}>
                                {new Date(row.month + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
                                {' - '}{row.days} leave day(s) requested, +{row.extensionDays} extension day(s)
                              </div>
                            ))}
                            <p>Assumes all pending requests are approved. Sundays are excluded.</p>
                          </>
                        ) : (
                          <span>{internPolicy.rules.leaveLimit} free leave days per month. Each extra full day adds {internPolicy.rules.leaveExtensionDays} days to your internship. Sundays are excluded.</span>
                        )}
                      </div>
                    )}

                    {/* Footer Actions */}                    <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
                      <button
                        type="button"
                        onClick={() => setIsApplyModalOpen(false)}
                        className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          isSubmitting || policyPending ||
                          isUploading ||
                          !calculatedDurationDetails?.isValid ||
                          Boolean(selectedProofKind && !uploadedFileId)
                        }                        className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        {isSubmitting ? (
                          <>
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            <span>Submitting...</span>
                          </>
                        ) : (
                          <span>Submit Application</span>
                        )}
                      </button>
                    </div>

                  </form>
                </div>
              </div>
            </Portal>
          )}
          
        </div>
                  {/* Details Modal */}
          {detailModalOpen && selectedDetailRequest && (
            <Portal>
              <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
                <div role="dialog" aria-modal="true" aria-labelledby="leave-details-title" className="flex max-h-[calc(100dvh_-_2rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#F0E4D6] bg-white text-xs text-slate-800 shadow-2xl animate-fade-in">
                  <div className="flex shrink-0 items-center justify-between border-b border-[#F0E4D6] bg-[#FFF7ED] px-4 py-3.5 text-sm font-bold text-slate-900 sm:px-5">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[#C2410C]" />
                      <h2 id="leave-details-title">Leave Request Details</h2>
                    </div>
                    <button onClick={() => setDetailModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="min-h-0 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
                    <div className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-[#F0E4D6] bg-[#FFFBF7] p-3.5 text-xs font-medium text-slate-700 sm:grid-cols-3">
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Request ID:</span>
                        <span className="font-bold text-slate-900 font-mono">{(selectedDetailRequest._id || selectedDetailRequest.id).substring(0, 10)}</span>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Leave Type:</span>
                        <span className="font-bold text-slate-900">{selectedDetailRequest.leaveType}</span>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Priority Level:</span>
                        <span>
                          {selectedDetailRequest.isUrgent ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800 border border-amber-300">
                              <Flame className="h-3 w-3 text-amber-600 fill-amber-500" />
                              <span>URGENT / EMERGENCY</span>
                            </span>
                          ) : (
                            <span className="text-slate-700 font-semibold">Standard Application</span>
                          )}
                        </span>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Duration Type:</span>
                        <span className="font-bold text-orange-700">
                          {selectedDetailRequest.durationType === 'HALF_DAY'
                            ? `Half Day (${selectedDetailRequest.session === 'SECOND_HALF' ? 'Second Half' : 'First Half'})`
                            : selectedDetailRequest.durationType === 'CUSTOM_HOURS'
                            ? 'Custom Hours'
                            : 'Full Day'}
                        </span>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Date Range:</span>
                        <span className="font-bold text-slate-900">{selectedDetailRequest.startDate} to {selectedDetailRequest.endDate}</span>
                      </div>
                      {selectedDetailRequest.requestedStartTime && selectedDetailRequest.requestedEndTime && (
                        <div className="min-w-0 space-y-1">
                          <span className="block text-[11px] text-slate-600">Time Interval:</span>
                          <span className="font-bold text-orange-600 font-mono">
                            {selectedDetailRequest.requestedStartTime} → {selectedDetailRequest.requestedEndTime}
                          </span>
                        </div>
                      )}
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Total Duration:</span>
                        <span className="font-bold text-orange-600">{formatLeaveDurationText(selectedDetailRequest)}</span>
                      </div>
                      <div className="col-span-full min-w-0 space-y-1 border-t border-[#F0E4D6] pt-2">
                        <span className="block text-[11px] text-slate-600">Reason:</span>
                        <span className="block whitespace-pre-wrap break-words font-semibold text-slate-900">{selectedDetailRequest.reason || 'None provided'}</span>
                      </div>
                      <div className="col-span-full min-w-0 space-y-1 border-t border-[#F0E4D6] pt-2">
                        <span className="block text-[11px] text-slate-600">Document:</span>
                        {selectedDetailRequest.attachmentFileId ? (
                          <a
                            href={`/api/v1/leave/${selectedDetailRequest._id || selectedDetailRequest.id}/attachment/${selectedDetailRequest.attachmentFileId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-bold text-[#C2410C] hover:underline truncate"
                          >
                            <Paperclip className="h-3 w-3 shrink-0" />
                            <span className="truncate max-w-[180px]">
                              {selectedDetailRequest.proofType === 'MEDICAL' ? 'Medical slip: ' : selectedDetailRequest.proofType === 'EXAM' ? 'Exam time table: ' : ''}
                              {selectedDetailRequest.attachmentName || 'Open'}
                            </span>
                          </a>
                        ) : (
                          <span className="text-slate-400 italic">None</span>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Submitted On:</span>
                        <span className="font-bold text-slate-900">{selectedDetailRequest.requestedDate}</span>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <span className="block text-[11px] text-slate-600">Approver Role:</span>
                        <span className="font-bold text-slate-800">{selectedDetailRequest.approver || 'Manager / HR'}</span>
                      </div>
                    </div>

                    {/* Workflow Timeline Indicator */}
                    <div className="space-y-2 rounded-xl bg-slate-50/70 p-3 border border-[#F0E4D6] text-[11px]">
                      <span className="font-bold text-slate-500 uppercase tracking-wider block">Approval status</span>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 font-medium">
                        <span className="text-emerald-600 font-bold">1. Submitted</span>
                        <span>→</span>
                        <span className={selectedDetailRequest.status === 'Pending' ? 'text-amber-600 font-bold' : 'text-emerald-600 font-bold'}>2. Manager Review</span>
                        <span>→</span>
                        <span
                          className={
                            selectedDetailRequest.status === 'Approved'
                              ? 'text-emerald-600 font-bold'
                              : selectedDetailRequest.status === 'Rejected'
                              ? 'text-rose-600 font-bold'
                              : 'text-slate-400'
                          }
                        >
                          3. {selectedDetailRequest.status}
                        </span>
                      </div>
                    </div>

                    {selectedDetailRequest.rejectionReason && (
                      <div className="rounded-xl bg-rose-50 p-3 border border-rose-200 text-rose-800 text-xs">
                        <span className="font-bold">Rejection Reason:</span>
                        <p className="mt-0.5">{selectedDetailRequest.rejectionReason}</p>
                      </div>
                    )}

                    {waivers.records.some(record => record.kind === 'leave' && record.recordId === (selectedDetailRequest._id || selectedDetailRequest.id)) && (
                      <section className="rounded-xl border border-[#F0E4D6] bg-[#FFFBF7] p-4">
                        <h3 className="text-sm font-bold text-slate-900">Internship Extension</h3>
                        {renderWaiver('leave', selectedDetailRequest._id || selectedDetailRequest.id)}
                      </section>
                    )}

                  </div>
                  <div className="flex shrink-0 justify-end border-t border-[#F0E4D6] bg-white px-4 py-3 sm:px-5">
                    <button
                      onClick={() => setDetailModalOpen(false)}
                      className="rounded-xl border border-[#F0E4D6] bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </Portal>
          )}

          {/* Cancel Confirmation Modal */}
          {cancelModalOpen && requestToCancel && (
            <Portal>
              <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
                <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl text-xs text-slate-800 space-y-3">
                  <div className="flex items-center gap-2 font-bold text-sm text-slate-900 border-b border-[#F0E4D6] pb-3">
                    <CalendarOff className="h-4 w-4 text-amber-600" />
                    <span>Cancel Leave Request</span>
                  </div>

                  <p className="text-slate-600">
                    Are you sure you want to cancel your <span className="font-bold text-slate-900">{requestToCancel.leaveType}</span> request ({requestToCancel.startDate} to{' '}
                    {requestToCancel.endDate})?
                    {requestToCancel.status === 'Approved' && isIntern && (
                      <span className="mt-2 block">Your internship extension days will be recalculated after cancellation.</span>
                    )}
                  </p>

                  <div className="flex justify-end gap-2 border-t border-[#F0E4D6] pt-3">
                    <button
                      onClick={() => {
                        setCancelModalOpen(false);
                        setRequestToCancel(null);
                      }}
                      className="rounded-xl border border-[#F0E4D6] px-3 py-1.5 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Keep Request
                    </button>
                    <button
                      onClick={handleCancelRequest}
                      disabled={isSubmitting}
                      className="rounded-xl bg-rose-600 px-3.5 py-1.5 font-bold text-white shadow-xs hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      Confirm Cancellation
                    </button>
                  </div>
                </div>
              </div>
            </Portal>
          )}
      </AdminLayout>
    </AuthGuard>
  );
}
