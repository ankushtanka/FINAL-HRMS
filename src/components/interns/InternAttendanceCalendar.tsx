'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Loader2, X } from 'lucide-react';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { getISTDateString } from '@/lib/dateUtils';

interface CalendarAttendance {
  date: string;
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  workMode: string | null;
  wfhStatus: string | null;
}

interface CalendarLeave {
  startDate: string;
  endDate: string;
  leaveType: string;
  status: string;
  durationType: string;
  session: string | null;
}

interface CalendarWfh {
  date: string;
  status: string;
  reason: string;
}

interface CalendarData {
  attendance: CalendarAttendance[];
  leaves: CalendarLeave[];
  wfh: CalendarWfh[];
  upcomingApprovedLeaves: CalendarLeave[];
}

type EventKind = 'leave' | 'present' | 'absent' | 'wfh';
interface CalendarEvent {
  kind: EventKind;
  label: string;
}

const EVENT_STYLE: Record<EventKind, { chip: string }> = {
  leave: { chip: 'border-rose-200 bg-rose-50 text-rose-700' },
  present: { chip: 'border-green-300 bg-green-100 text-green-800' },
  absent: { chip: 'border-red-200 bg-red-50 text-red-700' },
  wfh: { chip: 'border-violet-200 bg-violet-50 text-violet-700' },
};

const EVENT_TILE_STYLE: Record<EventKind, string> = {
  leave: 'border-rose-300 bg-rose-100 text-rose-900',
  present: 'border-green-400 bg-green-200 text-green-900',
  absent: 'border-red-300 bg-red-100 text-red-900',
  wfh: 'border-violet-300 bg-violet-100 text-violet-900',
};

function monthStart(month: string): Date {
  return new Date(`${month}-01T00:00:00.000Z`);
}

function moveMonth(month: string, amount: number): string {
  const date = monthStart(month);
  date.setUTCMonth(date.getUTCMonth() + amount);
  return date.toISOString().slice(0, 7);
}

function dateIso(month: string, day: number): string {
  return `${month}-${String(day).padStart(2, '0')}`;
}

function formatDate(iso: string, options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString('en-IN', { ...options, timeZone: 'UTC' });
}

function isSunday(iso: string): boolean {
  return new Date(`${iso}T00:00:00.000Z`).getUTCDay() === 0;
}

function coversDate(date: string, leave: CalendarLeave): boolean {
  return date >= leave.startDate && date <= leave.endDate;
}

export function InternAttendanceCalendar({ buttonClassName }: { buttonClassName?: string }) {
  const today = getISTDateString(new Date());
  const [isOpen, setIsOpen] = useState(false);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selectedDate, setSelectedDate] = useState(today);
  const [data, setData] = useState<CalendarData>({ attendance: [], leaves: [], wfh: [], upcomingApprovedLeaves: [] });
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  useBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setIsLoading(true);
    setError('');
    fetch(`/api/v1/intern/calendar?month=${month}`, { cache: 'no-store' })
      .then(async (response) => {
        const json = await response.json().catch(() => null);
        if (!response.ok || !json?.success) throw new Error(json?.message || 'Could not load this month.');
        if (active) setData(json.data);
      })
      .catch((requestError: Error) => {
        if (active) setError(requestError.message || 'Could not load this month.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, month]);

  const days = useMemo(() => {
    const firstDay = monthStart(month);
    const daysInMonth = new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth() + 1, 0)).getUTCDate();
    const mondayOffset = (firstDay.getUTCDay() + 6) % 7;
    const totalCells = Math.ceil((mondayOffset + daysInMonth) / 7) * 7;
    return Array.from({ length: totalCells }, (_, index) => {
      const day = index - mondayOffset + 1;
      return day > 0 && day <= daysInMonth ? dateIso(month, day) : null;
    });
  }, [month]);

  const attendanceByDate = useMemo(() => new Map(data.attendance.map((record) => [record.date, record])), [data.attendance]);
  const wfhByDate = useMemo(() => new Map(data.wfh.map((request) => [request.date, request])), [data.wfh]);

  const eventsForDate = (date: string): CalendarEvent[] => {
    const attendance = attendanceByDate.get(date);
    const approvedLeave = isSunday(date) ? [] : data.leaves.filter(
      (leave) => leave.status.toLowerCase() === 'approved' && coversDate(date, leave)
    );
    const request = wfhByDate.get(date);
    const events: CalendarEvent[] = [];

    if (approvedLeave.length) {
      const first = approvedLeave[0];
      const halfDay = first.durationType === 'HALF_DAY'
        ? ` · ${first.session === 'SECOND_HALF' ? 'Second' : 'First'} half`
        : '';
      events.push({ kind: 'leave', label: `${first.leaveType}${halfDay}` });
    }

    const rejectedWfh = String(attendance?.wfhStatus || request?.status || '').toLowerCase() === 'rejected';
    const isWfh = attendance?.workMode === 'WFH' || attendance?.status === 'Work From Home' || request?.status.toLowerCase() === 'approved';
    if (rejectedWfh || attendance?.status === 'Absent') {
      events.push({ kind: 'absent', label: 'Absent' });
    } else if (isWfh) {
      events.push({ kind: 'wfh', label: 'WFH' });
    } else if (attendance && ['Present', 'Late', 'Half Day', 'Early Leave'].includes(attendance.status)) {
      events.push({ kind: 'present', label: 'Present' });
    }

    return events;
  };

  const selectedAttendance = attendanceByDate.get(selectedDate);
  const selectedLeaves = isSunday(selectedDate)
    ? []
    : data.leaves.filter((leave) => leave.status.toLowerCase() === 'approved' && coversDate(selectedDate, leave));
  const selectedWfh = wfhByDate.get(selectedDate);
  const monthLabel = monthStart(month).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const changeMonth = (amount: number) => {
    const nextMonth = moveMonth(month, amount);
    setMonth(nextMonth);
    setSelectedDate(`${nextMonth}-01`);
  };

  const openApprovedLeave = (leave: CalendarLeave) => {
    const date = leave.startDate < today ? today : leave.startDate;
    setMonth(date.slice(0, 7));
    setSelectedDate(date);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={buttonClassName || 'inline-flex items-center gap-2 rounded-xl border border-[#F0E4D6] bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 shadow-2xs transition-colors hover:border-[#FED7AA] hover:bg-[#FFF7ED]'}
        aria-haspopup="dialog"
      >
        <CalendarDays className="h-4 w-4 text-[#C2410C]" aria-hidden="true" />
        My Attendance Calendar
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-[120]">
          <button type="button" className="absolute inset-0 bg-slate-950/40" onClick={() => setIsOpen(false)} aria-label="Close attendance calendar" />
          <aside role="dialog" aria-modal="true" aria-labelledby="intern-calendar-title" className="absolute inset-y-0 right-0 flex w-full max-w-sm flex-col border-l border-[#F0E4D6] bg-white shadow-2xl">
            <header className="flex items-center justify-between border-b border-[#F0E4D6] px-4 py-3.5">
              <div>
                <h2 id="intern-calendar-title" className="flex items-center gap-2 text-base font-extrabold text-slate-900">
                  <CalendarDays className="h-4 w-4 text-[#C2410C]" /> My Attendance
                </h2>
                <p className="mt-0.5 text-[11px] text-slate-500">Attendance and approved leave dates</p>
              </div>
              <button type="button" onClick={() => setIsOpen(false)} className="rounded-lg p-2 text-slate-500 hover:bg-[#FFF7ED] hover:text-slate-800" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-4">
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => changeMonth(-1)} className="rounded-lg border border-[#F0E4D6] p-1.5 text-slate-600 hover:bg-[#FFF7ED]" aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-sm font-bold text-slate-800">{monthLabel}</span>
                <button type="button" onClick={() => changeMonth(1)} className="rounded-lg border border-[#F0E4D6] p-1.5 text-slate-600 hover:bg-[#FFF7ED]" aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-[10px] font-semibold text-slate-600">
                {([['present', 'Present'], ['absent', 'Absent'], ['wfh', 'WFH'], ['leave', 'Approved leave']] as [EventKind, string][]).map(([kind, label]) => (
                  <span key={kind} className="inline-flex items-center gap-1.5"><i className={`h-2.5 w-2.5 rounded-sm border ${EVENT_TILE_STYLE[kind]}`} />{label}</span>
                ))}
              </div>

              {error ? (
                <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800" role="alert">{error}</div>
              ) : (
                <div className="relative mt-3">
                  {isLoading && <div className="absolute inset-0 z-10 flex justify-center bg-white/70 pt-12"><Loader2 className="h-5 w-5 animate-spin text-[#C2410C]" aria-label="Loading" /></div>}
                  <div className="grid grid-cols-7 text-center text-[10px] font-bold text-slate-500">
                    {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => <span key={`${day}-${index}`} className="pb-1">{day}</span>)}
                  </div>
                  <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-[#F0E4D6]">
                    {days.map((date, index) => {
                      if (!date) return <span key={`blank-${index}`} className="h-11 border-b border-r border-[#F7EFE5] bg-[#FFFBF7]/50" />;
                      const events = eventsForDate(date);
                      const mainEvent = events[0];
                      const selected = selectedDate === date;
                      const isToday = today === date;
                      return (
                        <button key={date} type="button" onClick={() => setSelectedDate(date)} aria-pressed={selected}
                          aria-label={`${formatDate(date)}${events.length ? `: ${events.map((event) => event.label).join(', ')}` : ': no attendance mark'}`}
                          className={`flex h-11 flex-col items-center justify-center border-b border-r border-[#F7EFE5] text-[11px] ${mainEvent ? EVENT_TILE_STYLE[mainEvent.kind] : selected ? 'bg-[#FFF1E0] text-slate-800' : 'text-slate-700 hover:bg-[#FFFBF7]'}`}>
                          <span className={`flex h-5 w-5 items-center justify-center rounded-full font-semibold ${isToday && !mainEvent ? 'bg-[#EA580C] text-white' : ''}`}>{Number(date.slice(-2))}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <section className="mt-4 rounded-xl border border-[#F0E4D6] bg-[#FFFBF7] p-3">
                <h3 className="text-xs font-bold text-slate-900">{formatDate(selectedDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h3>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {eventsForDate(selectedDate).length ? eventsForDate(selectedDate).map((event, index) => (
                    <span key={`${event.kind}-${index}`} className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${EVENT_STYLE[event.kind].chip}`}>{event.label}</span>
                  )) : <span className="text-[11px] text-slate-500">No attendance mark.</span>}
                </div>
                {selectedAttendance?.checkIn && <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-slate-600"><Clock3 className="h-3 w-3" />In {selectedAttendance.checkIn}{selectedAttendance.checkOut ? ` · Out ${selectedAttendance.checkOut}` : ''}</p>}
                {selectedLeaves.map((leave, index) => <p key={`${leave.startDate}-${index}`} className="mt-1 text-[11px] text-slate-600">Approved: {leave.leaveType}{leave.durationType === 'HALF_DAY' ? ` · ${leave.session === 'SECOND_HALF' ? 'second' : 'first'} half` : ''}</p>)}
                {selectedWfh?.reason && <p className="mt-1 text-[11px] text-slate-600">WFH: {selectedWfh.reason}</p>}
              </section>

              <section className="mt-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">Upcoming approved leave</h3>
                <div className="mt-2 divide-y divide-[#F0E4D6] rounded-xl border border-[#F0E4D6] bg-white">
                  {data.upcomingApprovedLeaves.length ? data.upcomingApprovedLeaves.slice(0, 5).map((leave, index) => (
                    <button key={`${leave.startDate}-${index}`} type="button" onClick={() => openApprovedLeave(leave)} className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#FFFBF7]">
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-slate-800">{leave.leaveType}</span>
                        <span className="mt-0.5 block text-[10px] text-slate-500">{formatDate(leave.startDate)}{leave.endDate !== leave.startDate ? ` – ${formatDate(leave.endDate, { day: 'numeric', month: 'short' })}` : ''}</span>
                      </span>
                      <span className="shrink-0 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[9px] font-bold text-rose-700">Approved</span>
                    </button>
                  )) : <p className="px-3 py-3 text-[11px] text-slate-500">No upcoming approved leave.</p>}
                </div>
              </section>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
