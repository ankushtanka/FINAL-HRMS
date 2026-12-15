/**
 * Intern monthly rules:
 * - Sundays are the weekly off and never count as leave.
 * - Up to 2 leave days a month are free. Every leave day over that extends the internship by 3 days
 *   (a half day over the limit extends it by 2 days: 1.5 rounded up).
 * - Up to 3 Work From Home days a month are free. Every WFH day over that extends the internship by 2 days.
 * - Medical leave needs a medical slip; Exam leave needs the exam time table.
 * - Exam leave is approved by HR / Admin only and does not count towards the 2 free days.
 *
 * The extensions are kept in sync with the approved leaves / WFH days: cancelling an approved leave removes
 * the extension it caused.
 *
 * Pure helpers here are also used by the browser (leave form), so keep this file free of server-only imports.
 */
import type { Db } from 'mongodb';
import { syncInternshipExtensions } from '@/lib/internshipExtension';
import { isInternRecord } from '@/lib/employmentType';

export const INTERN_MONTHLY_LEAVE_LIMIT = 2;
export const INTERN_LEAVE_EXTENSION_DAYS = 3;
export const INTERN_MONTHLY_WFH_LIMIT = 3;
export const INTERN_WFH_EXTENSION_DAYS = 2;

export const LEAVE_LIMIT_SOURCE = 'LEAVE_OVER_MONTHLY_LIMIT';
export const WFH_LIMIT_SOURCE = 'WFH_OVER_MONTHLY_LIMIT';

export type ProofKind = 'MEDICAL' | 'EXAM' | null;

export interface InternLeaveTypeOption {
  id: string;
  name: string;
  code: string;
  allowanceDays: number;
  isPaid: boolean;
  description: string;
  proof: ProofKind;
  countsTowardLimit: boolean;
  hrOnly: boolean;
}

/** Leave categories an intern can choose. */
export const INTERN_LEAVE_TYPES: InternLeaveTypeOption[] = [
  {
    id: 'intern-casual',
    name: 'Casual Leave',
    code: 'CL',
    allowanceDays: INTERN_MONTHLY_LEAVE_LIMIT,
    isPaid: true,
    description: 'Personal work, family function or travel.',
    proof: null,
    countsTowardLimit: true,
    hrOnly: false,
  },
  {
    id: 'intern-medical',
    name: 'Medical Leave',
    code: 'ML',
    allowanceDays: INTERN_MONTHLY_LEAVE_LIMIT,
    isPaid: true,
    description: 'Illness or doctor visit. Medical slip / prescription required.',
    proof: 'MEDICAL',
    countsTowardLimit: true,
    hrOnly: false,
  },
  {
    id: 'intern-exam',
    name: 'Exam Leave',
    code: 'EXL',
    allowanceDays: 0,
    isPaid: true,
    description: 'College exam days. Exam time table required. Approved by HR, not counted in the monthly limit.',
    proof: 'EXAM',
    countsTowardLimit: false,
    hrOnly: true,
  },
];

/** Proof needed for an intern leave type (medical slip or exam time table). */
export function requiredProofFor(leaveType: string): ProofKind {
  const t = String(leaveType || '').toLowerCase();
  if (t.includes('medical') || t.includes('sick')) return 'MEDICAL';
  if (t.includes('exam')) return 'EXAM';
  return null;
}

export function proofMessage(kind: Exclude<ProofKind, null>): string {
  return kind === 'MEDICAL'
    ? 'Medical leave needs a medical slip. Please upload the doctor slip / prescription.'
    : 'Exam leave needs the exam time table. Please upload it as proof.';
}

export function isExamLeave(leaveType: string): boolean {
  return String(leaveType || '').toLowerCase().includes('exam');
}

/** Exam leave is not counted towards the monthly free leave days. */
export function countsTowardInternLimit(leaveType: string): boolean {
  return !isExamLeave(leaveType);
}

/** The intern leave type matching a name (Sick Leave is treated as Medical Leave). */
export function findInternLeaveType(leaveType: string): InternLeaveTypeOption | null {
  const t = String(leaveType || '').trim().toLowerCase();
  if (!t) return null;
  const exact = INTERN_LEAVE_TYPES.find((o) => o.name.toLowerCase() === t || o.code.toLowerCase() === t);
  if (exact) return exact;
  if (t.includes('sick') || t.includes('medical')) return INTERN_LEAVE_TYPES[1];
  if (t.includes('exam')) return INTERN_LEAVE_TYPES[2];
  if (t.includes('casual')) return INTERN_LEAVE_TYPES[0];
  return null;
}

/** Check if date is Sunday (YYYY-MM-DD) */
export function isSunday(iso: string): boolean {
  return new Date(`${iso}T00:00:00.000Z`).getUTCDay() === 0;
}

/** Get list of all YYYY-MM-DD dates between start and end */
export function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  const d = new Date(`${start}T00:00:00.000Z`);
  const last = new Date(`${end || start}T00:00:00.000Z`);
  while (d <= last && out.length < 400) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** Count leave days excluding Sundays */
export function countLeaveDaysExcludingSundays(start: string, end: string): number {
  return eachDate(start, end).filter((d) => !isSunday(d)).length;
}

export function monthsInRange(start: string, end: string): string[] {
  return Array.from(new Set(eachDate(start, end || start).map((d) => d.slice(0, 7))));
}

/** First and last day of a YYYY-MM month (string compare safe). */
function monthBounds(month: string): { first: string; last: string } {
  return { first: `${month}-01`, last: `${month}-31` };
}

/** Each counted leave day of a leave inside a month: full day = 1, half day = 0.5, custom hours = its fraction. */
export function leaveDaysInMonth(leave: any, month: string): { date: string; weight: number }[] {
  const type = String(leave.durationType || 'FULL_DAY');
  const weight = type === 'FULL_DAY' ? 1 : type === 'HALF_DAY' ? 0.5 : Math.min(1, Number(leave.durationDays) || 0.5);
  return eachDate(leave.startDate, leave.endDate || leave.startDate)
    .filter((d) => d.startsWith(month) && !isSunday(d))
    .map((date) => ({ date, weight }));
}

/**
 * Days beyond the monthly limit, in date order (the first `limit` days of the month are free).
 * Returns how much of each date is over the limit (1, 0.5, ...).
 */
export function overLimitPortions(days: { date: string; weight: number }[], limit: number): Map<string, number> {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let used = 0;
  const over = new Map<string, number>();
  for (const d of sorted) {
    const before = used;
    used += d.weight;
    const portion = Math.max(0, used - Math.max(limit, before));
    if (portion > 0) over.set(d.date, Math.round(((over.get(d.date) || 0) + portion) * 100) / 100);
  }
  return over;
}

/** Kept for older callers: the dates that are (partly) over the limit. */
export function daysOverLimit(days: { date: string; weight: number }[], limit: number): string[] {
  return Array.from(overLimitPortions(days, limit).keys());
}

/** Extension days for the part of a day that is over the limit (rounded up to whole days). */
export function extensionDaysFor(portion: number, perDay: number): number {
  return Math.ceil(portion * perDay - 1e-9);
}

/** Estimate the change if all pending requests and this request are approved. */
export function previewLeaveMonth(
  month: string,
  previous: { date: string; weight: number }[],
  request: { startDate: string; endDate: string; durationType: string; durationDays: number },
  rules: { leaveLimit: number; leaveExtensionDays: number },
) {
  const added = leaveDaysInMonth(request, month);
  const total = (days: typeof previous) => {
    const portions = overLimitPortions(days, rules.leaveLimit);
    return [...portions.values()].reduce((sum, part) => sum + extensionDaysFor(part, rules.leaveExtensionDays), 0);
  };
  return {
    month,
    days: added.reduce((sum, day) => sum + day.weight, 0),
    extensionDays: total([...previous, ...added]) - total(previous),
  };
}

export function uniqueExtensionRecord(records: { date: string; recordId: string }[], date: string) {
  const ids = new Set(records.filter(record => record.date === date).map(record => record.recordId));
  return ids.size === 1 ? [...ids][0] : undefined;
}

async function approvedCountedLeaves(db: Db, organizationId: string, employeeId: string, month: string) {
  const { first, last } = monthBounds(month);
  const leaves = await db
    .collection('leaves')
    .find({
      organizationId,
      employeeId,
      status: { $in: ['Approved', 'APPROVED'] },
      startDate: { $lte: last },
      endDate: { $gte: first },
    })
    .toArray();
  return leaves.filter((l: any) => countsTowardInternLimit(l.leaveType));
}

/**
 * Leave over 2 days in a month -> internship +3 days per extra day.
 * Re-checks the whole month, so it is safe to call after approve AND after cancel.
 */
export async function applyInternLeaveLimit(db: Db, organizationId: string, employeeId: string, month: string, now?: Date) {
  const employee: any = await db.collection('employees').findOne({ organizationId, employeeId });
  if (!employee || !isInternRecord(employee)) return { extendedDays: 0, changed: false as boolean, newEndDate: undefined as string | undefined };

  const leaves = await approvedCountedLeaves(db, organizationId, employeeId, month);
  const leaveDates = leaves.flatMap(leave => leaveDaysInMonth(leave, month).map(day => ({ ...day, recordId: String(leave._id) })));
  const over = overLimitPortions(leaveDates, INTERN_MONTHLY_LEAVE_LIMIT);
  const desired = Array.from(over.entries()).map(([date, portion]) => ({
    sourceId: date,
    recordId: uniqueExtensionRecord(leaveDates, date),
    days: extensionDaysFor(portion, INTERN_LEAVE_EXTENSION_DAYS),
    reason:
      portion < 1
        ? `Half-day leave on ${date} is over the ${INTERN_MONTHLY_LEAVE_LIMIT} leave days allowed in ${month}`
        : `Leave on ${date} is over the ${INTERN_MONTHLY_LEAVE_LIMIT} leave days allowed in ${month}`,
  }));

  const res = await syncInternshipExtensions(db, {
    organizationId,
    employeeId,
    sourceType: LEAVE_LIMIT_SOURCE,
    sourceIdPrefix: month,
    desired,
    now,
  });
  return {
    extendedDays: desired.reduce((s, d) => s + d.days, 0),
    changed: res.changed,
    newEndDate: res.newEndDate,
  };
}

/** WFH over 3 days in a month -> internship +2 days per extra WFH day. Safe to call again any time. */
export async function applyInternWfhLimit(db: Db, organizationId: string, employeeId: string, month: string, now?: Date) {
  const employee: any = await db.collection('employees').findOne({ organizationId, employeeId });
  if (!employee || !isInternRecord(employee)) return { extendedDays: 0, changed: false as boolean, newEndDate: undefined as string | undefined };

  const { first, last } = monthBounds(month);
  const wfh = await db
    .collection('wfh_requests')
    .find({ organizationId, employeeId, status: 'Approved', date: { $gte: first, $lte: last } })
    .toArray();

  const uniqueDates = Array.from(new Set(wfh.map((w: any) => String(w.date))));
  const over = overLimitPortions(uniqueDates.map((date) => ({ date, weight: 1 })), INTERN_MONTHLY_WFH_LIMIT);
  const desired = Array.from(over.keys()).map((date) => ({
    sourceId: date,
    recordId: uniqueExtensionRecord(wfh.map(row => ({ date: String(row.date), recordId: String(row._id) })), date),
    days: INTERN_WFH_EXTENSION_DAYS,
    reason: `Work From Home on ${date} is over the ${INTERN_MONTHLY_WFH_LIMIT} WFH days allowed in ${month}`,
  }));

  const res = await syncInternshipExtensions(db, {
    organizationId,
    employeeId,
    sourceType: WFH_LIMIT_SOURCE,
    sourceIdPrefix: month,
    desired,
    now,
  });
  return {
    extendedDays: desired.reduce((s, d) => s + d.days, 0),
    changed: res.changed,
    newEndDate: res.newEndDate,
  };
}

/** Re-checks every month a leave touches (call after approving or cancelling an approved leave). */
export async function applyInternLeaveLimitForRange(
  db: Db,
  organizationId: string,
  employeeId: string,
  startDate: string,
  endDate?: string,
  now?: Date
) {
  let newEndDate: string | undefined;
  let changed = false;
  for (const month of monthsInRange(startDate, endDate || startDate)) {
    const r = await applyInternLeaveLimit(db, organizationId, employeeId, month, now);
    if (r.changed) {
      changed = true;
      newEndDate = r.newEndDate;
    }
  }
  return { changed, newEndDate };
}

/** This month's counted leave and WFH days for the intern view (approved and waiting). */
export async function getInternMonthlyUsage(db: Db, organizationId: string, employeeId: string, month: string) {
  const { first, last } = monthBounds(month);
  const leaves = await db
    .collection('leaves')
    .find({
      organizationId,
      employeeId,
      status: { $in: ['Approved', 'APPROVED', 'Pending', 'PENDING'] },
      startDate: { $lte: last },
      endDate: { $gte: first },
    })
    .toArray();
  const sum = (rows: any[]) =>
    Math.round(rows.flatMap((l: any) => leaveDaysInMonth(l, month)).reduce((s, d) => s + d.weight, 0) * 100) / 100;
  const counted = leaves.filter((l: any) => countsTowardInternLimit(l.leaveType));
  const isApproved = (l: any) => String(l.status).toLowerCase() === 'approved';

  const wfh = await db
    .collection('wfh_requests')
    .find({ organizationId, employeeId, status: { $in: ['Approved', 'Pending'] }, date: { $gte: first, $lte: last } })
    .toArray();
  const wfhApproved = new Set(wfh.filter((w: any) => w.status === 'Approved').map((w: any) => w.date)).size;
  const wfhPending = new Set(wfh.filter((w: any) => w.status === 'Pending').map((w: any) => w.date)).size;

  return {
    month,
    countedDays: counted.flatMap(leave => leaveDaysInMonth(leave, month)),
    leaveApproved: sum(counted.filter(isApproved)),
    leavePending: sum(counted.filter((l: any) => !isApproved(l))),
    leaveLimit: INTERN_MONTHLY_LEAVE_LIMIT,
    leaveExtensionDays: INTERN_LEAVE_EXTENSION_DAYS,
    wfhApproved,
    wfhPending,
    wfhLimit: INTERN_MONTHLY_WFH_LIMIT,
    wfhExtensionDays: INTERN_WFH_EXTENSION_DAYS,
    // kept for older screens
    leaveDays: sum(counted.filter(isApproved)),
    wfhDays: wfhApproved,
  };
}
