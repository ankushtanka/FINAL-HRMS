'use client';
import { Portal } from '@/components/modals/Portal';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';


import React from 'react';
import {
  X,
  User,
  Mail,
  Phone,
  Building2,
  Briefcase,
  Calendar,
  Clock,
  Shield,
  CheckCircle2,
  CalendarCheck,
  Edit2,
  Send,
} from 'lucide-react';

interface TodayAttendance {
  date: string;
  status: string;
  clockIn?: string | null;
  clockOut?: string | null;
  workHours?: string | number | null;
  // The manager dashboard endpoint uses these names for the same fields.
  checkIn?: string | null;
  checkOut?: string | null;
  workingHours?: string | number | null;
}

interface TeamMember {
  id: string;
  employeeId: string;
  firstName?: string;
  lastName?: string;
  name: string;
  email: string;
  phone?: string;
  department: string;
  designation: string;
  status: string;
  joiningDate?: string;
  photoUrl?: string | null;
  todayAttendance: TodayAttendance;
}

interface TeamMemberProfileModalProps {
  member: TeamMember | null;
  managerName?: string;
  onClose: () => void;
  onOpenEdit?: () => void;
  onOpenAttendance?: () => void;
  onOpenLeave?: () => void;
}

export default function TeamMemberProfileModal({
  member,
  managerName = 'Manager',
  onClose,
  onOpenEdit = () => {},
  onOpenAttendance = () => {},
  onOpenLeave = () => {},
}: TeamMemberProfileModalProps) {
  useBodyScrollLock(Boolean(member));
  if (!member) return null;

  const initials = member.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const getAttendanceBadgeClass = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'present':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'late':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'half day':
      case 'half_day':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'on leave':
      case 'leave':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'absent':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  return (
    <Portal>
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-sm animate-fade-in sm:p-5">
      <div className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-orange-100 bg-white shadow-[0_24px_80px_-24px_rgba(15,23,42,0.45)]">
        {/* Banner and Header */}
        <div className="relative overflow-hidden bg-gradient-to-br from-[#C2410C] via-[#EA580C] to-[#F97316] px-5 py-6 text-white sm:px-7 sm:py-7">
          <div className="pointer-events-none absolute -right-12 -top-20 h-56 w-56 rounded-full border-[28px] border-white/10" />
          <button
            onClick={onClose}
            aria-label="Close profile"
            className="absolute right-4 top-4 z-10 rounded-xl p-2 text-white/80 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="relative flex items-center gap-4 pr-9">
            <div className="flex h-[68px] w-[68px] shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/30 bg-white/15 text-xl font-extrabold text-white shadow-lg shadow-orange-950/10 ring-4 ring-white/10">
              {member.photoUrl ? <img src={member.photoUrl} alt="" className="h-full w-full object-cover" /> : initials}
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-extrabold tracking-tight sm:text-2xl">{member.name}</h2>
                <span className="rounded-full border border-white/20 bg-white/15 px-2.5 py-1 text-[10px] font-bold tracking-wide backdrop-blur-md sm:text-xs">
                  {member.employeeId}
                </span>
              </div>
              <p className="mt-1 text-sm text-orange-50">
                {member.designation} • {member.department}
              </p>
              <div className="flex items-center gap-2 mt-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/15 px-2.5 py-1 text-[11px] font-bold text-white">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  {member.status}
                </span>
                <span className="text-xs text-orange-50/90">
                  Reports to <span className="font-semibold text-white">{managerName}</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {/* Today's Attendance Overview */}
          <div className="rounded-2xl border border-orange-100 bg-gradient-to-br from-[#FFFAF5] to-white p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <CalendarCheck className="h-4 w-4 text-[#EA580C]" />
                Today&apos;s Attendance Status (IST)
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold border ${getAttendanceBadgeClass(
                  member.todayAttendance?.status || 'Not Marked'
                )}`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {member.todayAttendance?.status || 'Not Marked'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 text-center sm:grid-cols-3 sm:gap-3">
              <div className="rounded-xl border border-orange-100 bg-white p-3.5 shadow-sm shadow-orange-950/[0.02]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Clock In</span>
                <p className="mt-1 text-base font-extrabold tabular-nums text-slate-800">
                  {member.todayAttendance?.clockIn || member.todayAttendance?.checkIn || '--:--'}
                </p>
              </div>
              <div className="rounded-xl border border-orange-100 bg-white p-3.5 shadow-sm shadow-orange-950/[0.02]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Clock Out</span>
                <p className="mt-1 text-base font-extrabold tabular-nums text-slate-800">
                  {member.todayAttendance?.clockOut || member.todayAttendance?.checkOut || '--:--'}
                </p>
              </div>
              <div className="rounded-xl border border-orange-100 bg-white p-3.5 shadow-sm shadow-orange-950/[0.02]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Hours</span>
                <p className="mt-1 text-base font-extrabold tabular-nums text-slate-800">
                  {member.todayAttendance?.workHours || member.todayAttendance?.workingHours || '--'}
                </p>
              </div>
            </div>
          </div>

          {/* Details Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-white p-3.5 transition-colors hover:border-orange-200">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-slate-400" /> Email Address
              </span>
              <p className="text-xs font-bold text-slate-800 truncate">{member.email}</p>
            </div>

            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-white p-3.5 transition-colors hover:border-orange-200">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-slate-400" /> Phone Number
              </span>
              <p className="text-xs font-bold text-slate-800">
                {member.phone || 'Not provided'}
              </p>
            </div>

            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-white p-3.5 transition-colors hover:border-orange-200">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-slate-400" /> Department
              </span>
              <p className="text-xs font-bold text-slate-800">{member.department}</p>
            </div>

            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-white p-3.5 transition-colors hover:border-orange-200">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5 text-slate-400" /> Designation
              </span>
              <p className="text-xs font-bold text-slate-800">{member.designation}</p>
            </div>

            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-white p-3.5 transition-colors hover:border-orange-200">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-slate-400" /> Joining Date
              </span>
              <p className="text-xs font-bold text-slate-800">{member.joiningDate || 'N/A'}</p>
            </div>

            <div className="space-y-1 rounded-xl border border-slate-200/80 bg-white p-3.5 transition-colors hover:border-orange-200">
              <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-slate-400" /> Employment Status
              </span>
              <p className="text-xs font-bold text-slate-800">{member.status}</p>
            </div>
          </div>
        </div>

        {/* Modal Footer with Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-orange-100 bg-[#FFFCF9] px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                onClose();
                onOpenEdit();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-sm transition-colors hover:bg-orange-50 cursor-pointer"
            >
              <Edit2 className="h-3.5 w-3.5 text-slate-500" />
              <span>Edit Details</span>
            </button>
            <button
              onClick={() => {
                onClose();
                onOpenAttendance();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 shadow-2xs transition-colors cursor-pointer"
            >
              <CalendarCheck className="h-3.5 w-3.5 text-[#EA580C]" />
              <span>Manage Attendance</span>
            </button>
            <button
              onClick={() => {
                onClose();
                onOpenLeave();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-orange-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-sm transition-colors hover:bg-orange-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5 text-[#EA580C]" />
              <span>Request Leave</span>
            </button>
          </div>

          <button
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-xs font-bold text-slate-500 transition-colors hover:bg-orange-50 hover:text-[#C2410C]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
    </Portal>
  );
}

