'use client';

import { useMemo, useState } from 'react';
import { CalendarDays, CalendarOff, ChevronDown, ChevronLeft, ChevronRight, Clock, Info, List, MapPin } from 'lucide-react';

type AttendanceLog = {
  _id?: string; id?: string; date?: string; checkIn?: string; checkOut?: string;
  checkInTime?: string; checkOutTime?: string; clockIn?: string; clockOut?: string;
  status?: string; workingHours?: number | string; method?: string; location?: string;
  workMode?: string; notes?: string; note?: string;
};
type LeaveLog = {
  _id?: string; id?: string; startDate?: string; endDate?: string; leaveType?: string;
  status?: string; durationType?: string; session?: string; reason?: string;
};
type Entry = { key: string; date: string; status: 'Present' | 'WFH' | 'Late' | 'Half Day' | 'On Leave' | 'Absent'; inTime?: string; outTime?: string; hours: number; location?: string; note: string; leaveType?: string };

const statusClass: Record<Entry['status'], string> = {
  Present: 'border-emerald-200 bg-emerald-100 text-emerald-800',
  WFH: 'border-violet-300 bg-violet-100 text-violet-900',
  Late: 'border-amber-200 bg-amber-100 text-amber-800',
  'Half Day': 'border-blue-200 bg-blue-100 text-blue-800',
  'On Leave': 'border-rose-300 bg-rose-100 text-rose-900',
  Absent: 'border-red-300 bg-red-100 text-red-900',
};

const toDateKey = (value?: string) => {
  if (!value) return '';
  const match = String(value).match(/^\d{4}-\d{2}-\d{2}/);
  return match?.[0] || '';
};
const minutesFromTime = (value?: string) => {
  if (!value || value === '--:--') return undefined;
  const m = value.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return undefined;
  let h = Number(m[1]) % 12;
  if (m[3].toUpperCase() === 'PM') h += 12;
  return h * 60 + Number(m[2]);
};
const displayDate = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' });
const recordStatus = (record: AttendanceLog): Entry['status'] => {
  const value = (record.status || '').toLowerCase();
  if (value.includes('leave')) return 'On Leave';
  if (value.includes('half')) return 'Half Day';
  if (value.includes('late')) return 'Late';
  if (value.includes('absent')) return 'Absent';
  if (value.includes('home') || record.workMode?.toUpperCase() === 'WFH' || record.location?.toLowerCase().includes('home')) return 'WFH';
  return 'Present';
};

interface Props {
  month: string;
  records: AttendanceLog[];
  leaves: LeaveLog[];
  onMonthChange: (month: string) => void;
}

export function AttendanceHistory({ month, records, leaves, onMonthChange }: Props) {
  const [view, setView] = useState<'timeline' | 'calendar'>('timeline');
  const [filter, setFilter] = useState('All');
  const [selectedDate, setSelectedDate] = useState('');
  const monthDate = new Date(`${month}-01T00:00:00`);
  const monthLabel = Number.isNaN(monthDate.getTime()) ? month : monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const entries = useMemo(() => {
    const byDate = new Map<string, Entry>();
    for (const record of records) {
      const date = toDateKey(record.date);
      if (!date || !date.startsWith(month)) continue;
      const inTime = record.checkIn || record.checkInTime || record.clockIn;
      const outTime = record.checkOut || record.checkOutTime || record.clockOut;
      const numericHours = typeof record.workingHours === 'number' ? record.workingHours : Number.parseFloat(String(record.workingHours || 0));
      byDate.set(date, {
        key: record._id || record.id || date, date, status: recordStatus(record), inTime, outTime,
        hours: Number.isFinite(numericHours) ? numericHours : 0,
        location: record.location || (record.workMode?.toUpperCase() === 'WFH' ? 'Work From Home' : undefined),
        note: record.note || record.notes || (recordStatus(record) === 'WFH' ? 'Work from home attendance recorded.' : 'Attendance record from your time log.'),
      });
    }
    for (const leave of leaves) {
      if (!['approved'].includes((leave.status || '').toLowerCase())) continue;
      const start = toDateKey(leave.startDate);
      const end = toDateKey(leave.endDate) || start;
      if (!start || !end) continue;
      const cursor = new Date(`${start}T00:00:00`);
      const last = new Date(`${end}T00:00:00`);
      while (cursor <= last) {
        const date = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
        if (date.startsWith(month) && !byDate.has(date)) {
          byDate.set(date, { key: `${leave._id || leave.id || 'leave'}-${date}`, date, status: 'On Leave', hours: 0, leaveType: leave.leaveType || 'Approved Leave', note: leave.reason || `Approved ${leave.leaveType || 'leave'} · No check-in required.` });
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [records, leaves, month]);

  const filtered = filter === 'All' ? entries : entries.filter((entry) => entry.status === filter);
  const selectedEntry = entries.find((entry) => entry.date === selectedDate);
  const firstWeekday = (new Date(monthDate.getFullYear(), monthDate.getMonth(), 1).getDay() + 6) % 7;
  const daysInMonth = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();
  const previousMonth = () => { const d = new Date(monthDate); d.setMonth(d.getMonth() - 1); onMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };
  const nextMonth = () => { const d = new Date(monthDate); d.setMonth(d.getMonth() + 1); onMonthChange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); };

  return <section className="overflow-hidden rounded-2xl border border-[#F0E4D6] bg-white shadow-xs">
    <div className="flex flex-col gap-4 border-b border-[#F0E4D6] bg-[#FFFBF7] px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-900"><CalendarDays className="h-4 w-4 text-orange-600" />Attendance History</h3>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-[#F0E4D6] bg-white p-0.5">
            <button onClick={previousMonth} aria-label="Previous month" className="rounded-lg p-1.5 text-slate-600 hover:bg-orange-50"><ChevronLeft className="h-4 w-4" /></button>
            <span className="min-w-32 text-center text-xs font-bold text-slate-800">{monthLabel}</span>
            <button onClick={nextMonth} aria-label="Next month" className="rounded-lg p-1.5 text-slate-600 hover:bg-orange-50"><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="inline-flex rounded-xl border border-[#F0E4D6] bg-white p-0.5">
            <button onClick={() => setView('timeline')} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${view === 'timeline' ? 'bg-[#FFF7ED] text-orange-800' : 'text-slate-500'}`}><List className="h-3.5 w-3.5" />Timeline</button>
            <button onClick={() => setView('calendar')} className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${view === 'calendar' ? 'bg-[#FFF7ED] text-orange-800' : 'text-slate-500'}`}><CalendarDays className="h-3.5 w-3.5" />Calendar</button>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {['All', 'Present', 'WFH', 'Late', 'Half Day', 'On Leave', 'Absent'].map((name) => {
          const count = name === 'All' ? entries.length : entries.filter((entry) => entry.status === name).length;
          return <button key={name} onClick={() => setFilter(name)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${filter === name ? 'bg-orange-600 text-white' : 'bg-orange-50 text-slate-700 hover:bg-orange-100'}`}>{name}<span className="tabular-nums opacity-80">{count}</span></button>;
        })}
      </div>
    </div>
    {view === 'timeline' ? <div className="divide-y divide-[#F0E4D6]">
      <div className="hidden grid-cols-[150px_1fr_110px_120px_28px] items-center gap-4 bg-[#FFFBF7] px-6 py-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 md:grid"><span>Date</span><span>Shift Timeline (IST)</span><span className="text-right">Logged</span><span className="text-right">Status</span><span /></div>
      {filtered.length === 0 ? <div className="p-12 text-center text-sm text-slate-400">No attendance records match this month and status.</div> : filtered.map((entry) => {
        const expanded = selectedDate === entry.date;
        const start = minutesFromTime(entry.inTime); const end = minutesFromTime(entry.outTime);
        const left = start === undefined ? 0 : Math.max(0, Math.min(100, ((start - 540) / 540) * 100));
        const width = start === undefined || end === undefined ? 0 : Math.max(3, Math.min(100 - left, ((end - start) / 540) * 100));
        return <div key={entry.key} className={entry.status === 'On Leave' ? 'bg-[#FFFBF7]' : 'bg-white'}>
          <button onClick={() => setSelectedDate(expanded ? '' : entry.date)} aria-expanded={expanded} className="grid w-full grid-cols-1 items-center gap-3 px-5 py-3.5 text-left hover:bg-orange-50/40 md:grid-cols-[150px_1fr_110px_120px_28px] md:gap-4 md:px-6">
            <div className="flex items-center justify-between md:block"><div><div className="text-sm font-bold text-slate-900">{displayDate(entry.date)}</div><div className="text-xs text-slate-500">{entry.date}</div></div><span className={`rounded-full border px-2.5 py-1 text-xs md:hidden ${statusClass[entry.status]}`}>{entry.status}</span></div>
            <div>{entry.status === 'On Leave' ? <div className="flex items-center gap-2 rounded-lg border border-dashed border-[#F0E4D6] bg-[#FFFBF7] px-3 py-2 text-xs text-slate-600"><CalendarOff className="h-3.5 w-3.5 text-cyan-700" /><span className="font-semibold">{entry.leaveType}</span><span className="hidden sm:inline">· No punch required</span></div> : <div className="space-y-1.5"><div className="flex justify-between text-xs"><span className="font-medium text-slate-800">{entry.inTime || '--:--'} – {entry.outTime || '--:--'}</span><span className="md:hidden">{entry.hours} / 8 hrs</span></div><div className="relative h-2.5 overflow-hidden rounded-full bg-orange-50"><span className="absolute bottom-0 left-1/2 top-0 w-px bg-orange-200" />{width > 0 && <span className={`absolute bottom-0 top-0 rounded-full ${entry.status === 'WFH' ? 'bg-violet-500' : entry.status === 'Late' ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ left: `${left}%`, width: `${width}%` }} />}</div></div>}</div>
            <div className="hidden text-right md:block">{entry.status === 'On Leave' ? '—' : <><b className="text-sm text-slate-800">{entry.hours} hrs</b><div className="text-[11px] text-slate-500">of 8h shift</div></>}</div>
            <div className="hidden justify-end md:flex"><span className={`rounded-full border px-2.5 py-1 text-xs ${statusClass[entry.status]}`}>{entry.status}</span></div><div className="hidden justify-end text-slate-500 md:flex"><ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180 text-orange-600' : ''}`} /></div>
          </button>
          {expanded && <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-[#F0E4D6] bg-[#FFFBF7] px-5 py-3.5 text-xs text-slate-600 md:px-6">{entry.location && <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 text-orange-600" />{entry.location}</span>}{entry.status !== 'On Leave' && <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5 text-orange-600" />In {entry.inTime || '--:--'} · Out {entry.outTime || '--:--'} ({entry.hours} hrs)</span>}<span className="inline-flex items-center gap-1.5"><Info className="h-3.5 w-3.5" />{entry.note}</span></div>}
        </div>;
      })}
    </div> : <div className="grid grid-cols-1 divide-y divide-[#F0E4D6] lg:grid-cols-[1fr_320px] lg:divide-x lg:divide-y-0">
      <div className="p-5 md:p-6"><div className="mb-2 grid grid-cols-7 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day) => <div key={day} className="py-1">{day}</div>)}</div><div className="grid grid-cols-7 gap-1.5">{Array.from({ length: firstWeekday }, (_, i) => <div key={`pad-${i}`} className="h-14 rounded-lg bg-slate-50 md:h-16" />)}{Array.from({ length: daysInMonth }, (_, i) => { const day = i + 1; const date = `${month}-${String(day).padStart(2, '0')}`; const entry = entries.find((item) => item.date === date); const selected = selectedDate === date; const shortStatus = entry?.status === 'On Leave' ? 'Leave' : entry?.status === 'Half Day' ? 'Half' : entry?.status === 'Present' ? 'Present' : entry?.status === 'Absent' ? 'Absent' : entry?.status; const compactStatus = entry?.status === 'On Leave' ? 'Lv' : entry?.status === 'Half Day' ? '½' : entry?.status === 'Present' ? 'P' : entry?.status === 'Absent' ? 'A' : shortStatus; const wfhColor = entry?.status === 'WFH' ? { backgroundColor: '#EDE9FE', borderColor: '#C4B5FD', color: '#5B21B6' } : undefined; return <button key={date} onClick={() => setSelectedDate(date)} aria-label={`${displayDate(date)}${entry ? `, ${entry.status}` : ''}`} className={`relative flex h-14 flex-col justify-between rounded-lg border p-2 text-left text-xs md:h-16 ${entry ? statusClass[entry.status] : 'border-[#F0E4D6] bg-white text-slate-700 hover:bg-orange-50'} ${selected ? 'ring-2 ring-orange-500 ring-offset-1' : ''}`} style={wfhColor}><span className="font-bold">{day}</span>{entry && <><span className="absolute right-1 top-1 max-w-[70%] truncate text-[7px] font-extrabold uppercase leading-3 sm:text-[8px] md:text-[9px]" title={shortStatus}><span className="sm:hidden">{compactStatus}</span><span className="hidden sm:inline">{shortStatus}</span></span><span className="max-w-full truncate text-[10px]">{entry.status === 'On Leave' ? 'Leave' : `${entry.hours}h`}</span></>}</button>; })}</div><div className="mt-4 flex flex-wrap gap-3 text-xs text-slate-600">{(['Present','WFH','Late','Half Day','On Leave','Absent'] as const).map((status) => <span key={status} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded border ${statusClass[status]}`} style={status === 'WFH' ? { backgroundColor: '#EDE9FE', borderColor: '#C4B5FD', color: '#5B21B6' } : undefined} />{status}</span>)}</div></div>
      <aside className="bg-[#FFFBF7] p-5 md:p-6"><div className="text-xs font-bold uppercase tracking-wider text-slate-500">Day Details</div><div className="mt-1 text-lg font-extrabold text-slate-900">{selectedEntry ? displayDate(selectedEntry.date) : selectedDate ? displayDate(selectedDate) : 'Select a date'}</div>{selectedEntry ? <div className="mt-4 space-y-3"><span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${statusClass[selectedEntry.status]}`}>{selectedEntry.status}</span><div className="rounded-xl border border-[#F0E4D6] bg-white p-3.5 text-sm"><div className="font-semibold text-slate-900">{selectedEntry.status === 'On Leave' ? selectedEntry.leaveType : `${selectedEntry.hours} working hours`}</div><p className="mt-1.5 text-xs text-slate-600">{selectedEntry.note}</p>{selectedEntry.location && <p className="mt-2 text-xs text-slate-500">{selectedEntry.location}</p>}</div></div> : <p className="mt-4 rounded-xl border border-dashed border-[#F0E4D6] bg-white p-4 text-xs text-slate-500">No attendance or approved leave record for this date.</p>}</aside>
    </div>}
  </section>;
}
