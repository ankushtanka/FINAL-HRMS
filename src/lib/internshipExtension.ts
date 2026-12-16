/**
 * Pushes an intern's internship end date out by a number of days (WFH rejected and not in office,
 * leave / WFH over the monthly limit, ...).
 *
 * - Every extension is recorded once per source (sourceType + sourceId), so running a rule twice never extends twice.
 * - extendedEndDate = planned end date + all extension days, so editing the planned end date later keeps them.
 * - Writes are guarded by internship.extVersion: two approvals at the same moment cannot overwrite each other.
 * - An intern saved without internship dates gets them filled from the joining date (3 months) on first use.
 */
import type { Db } from 'mongodb';
import { defaultInternshipEndDate, isInternRecord, isValidIsoDate } from '@/lib/employmentType';

export interface InternshipExtensionEntry {
  days: number;
  reason: string;
  sourceType: string;
  sourceId: string;
  previousEndDate: string;
  newEndDate: string;
  createdAt: Date;
  recordId?: string;
  waivedDays?: number;
}

export interface ExtensionWaiver {
  kind: 'leave' | 'wfh';
  recordId: string;
  label: string;
  reasonId: string;
  requestedDays: number;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Withdrawn';
  requestedAt: Date;
  approvedDays?: number;
  reviewNoteId?: string;
  reviewedBy?: string;
  reviewedAt?: Date;
  allocations?: { sourceType: string; sourceId: string; days: number }[];
}

/** YYYY-MM-DD plus `days` calendar days. */
export function addDaysToIsoDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Sum of all recorded extension days. */
export function totalExtensionDays(extensions: unknown): number {
  if (!Array.isArray(extensions)) return 0;
  return extensions.reduce((sum: number, e: any) => sum + Math.max(0, (Number(e?.days) || 0) - (Number(e?.waivedDays) || 0)), 0);
}

export type ExtensionResult =
  | { applied: true; newEndDate: string; previousEndDate: string }
  | { applied: false; reason: 'NOT_INTERN' | 'NO_END_DATE' | 'ALREADY_APPLIED' | 'NOT_FOUND' };

type NotApplied = 'NOT_INTERN' | 'NO_END_DATE' | 'NOT_FOUND';

/** Planned internship dates, filled from the joining date when they were never saved. */
function resolveInternshipDates(employee: any): { startDate: string; endDate: string; filled: boolean } | null {
  const internship = employee.internship && typeof employee.internship === 'object' ? employee.internship : {};
  if (isValidIsoDate(internship.startDate) && isValidIsoDate(internship.endDate)) {
    return { startDate: internship.startDate, endDate: internship.endDate, filled: false };
  }
  const joining = typeof employee.joiningDate === 'string' ? employee.joiningDate.slice(0, 10) : '';
  const created = employee.createdAt ? new Date(employee.createdAt).toISOString().slice(0, 10) : '';
  const startDate = isValidIsoDate(internship.startDate) ? internship.startDate : isValidIsoDate(joining) ? joining : created;
  if (!isValidIsoDate(startDate)) return null;
  const endDate = isValidIsoDate(internship.endDate) ? internship.endDate : defaultInternshipEndDate(startDate);
  if (!isValidIsoDate(endDate)) return null;
  return { startDate, endDate, filled: true };
}

/**
 * Reads the intern, lets `change` produce the new extensions list and saves it with a version check.
 * Retries when another request changed the extensions in between.
 */
export async function writeExtensions(
  db: Db,
  organizationId: string,
  employeeId: string,
  change: (existing: InternshipExtensionEntry[], plannedEnd: string, waivers: ExtensionWaiver[]) =>
    InternshipExtensionEntry[] | { extensions: InternshipExtensionEntry[]; waivers: ExtensionWaiver[] } | null,
  now: Date
): Promise<{ ok: true; changed: boolean; newEndDate: string; previousEndDate: string } | { ok: false; reason: NotApplied }> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const employee: any = await db.collection('employees').findOne({ organizationId, employeeId });
    if (!employee) return { ok: false, reason: 'NOT_FOUND' };
    if (!isInternRecord(employee)) return { ok: false, reason: 'NOT_INTERN' };

    const dates = resolveInternshipDates(employee);
    if (!dates) return { ok: false, reason: 'NO_END_DATE' };

    const internship = employee.internship && typeof employee.internship === 'object' ? employee.internship : {};
    const existing: InternshipExtensionEntry[] = Array.isArray(internship.extensions) ? internship.extensions : [];
    const version = Number(internship.extVersion) || 0;
    const previousEndDate = addDaysToIsoDate(dates.endDate, totalExtensionDays(existing));

    const savedWaivers: ExtensionWaiver[] = Array.isArray(internship.extensionWaivers) ? internship.extensionWaivers : [];
    const update = change(existing, dates.endDate, savedWaivers);
    if (!update) return { ok: true, changed: false, newEndDate: previousEndDate, previousEndDate };
    const waivers = Array.isArray(update) ? savedWaivers : update.waivers;
    const entries = Array.isArray(update) ? update : update.extensions;
    let running = dates.endDate;
    const next = entries.map(entry => {
      const waiver = waivers.find(item => item.status === 'Approved' && item.recordId === entry.recordId &&
        item.kind === (entry.sourceType === 'LEAVE_OVER_MONTHLY_LIMIT' ? 'leave' : 'wfh'));
      const allocation = waiver?.allocations?.find(item => item.sourceType === entry.sourceType && item.sourceId === entry.sourceId);
      const waivedDays = Math.min(entry.days, allocation?.days || 0);
      const previousEndDate = running;
      running = addDaysToIsoDate(running, entry.days - waivedDays);
      return { ...entry, waivedDays, previousEndDate, newEndDate: running };
    });

    const total = totalExtensionDays(next);
    const newEndDate = addDaysToIsoDate(dates.endDate, total);
    const { extendedEndDate: _old, ...rest } = internship;
    const newInternship: Record<string, any> = {
      ...rest,
      startDate: dates.startDate,
      endDate: dates.endDate,
      extensions: next,
      ...(waivers.length ? { extensionWaivers: waivers } : {}),
      extVersion: version + 1,
      ...(total > 0 ? { extendedEndDate: newEndDate } : {}),
    };

    const versionFilter = version === 0
      ? { $or: [{ 'internship.extVersion': { $exists: false } }, { 'internship.extVersion': 0 }] }
      : { 'internship.extVersion': version };
    const res = await db.collection('employees').updateOne(
      { _id: employee._id, ...versionFilter },
      { $set: { internship: newInternship, updatedAt: now } }
    );
    if (res.matchedCount === 1) return { ok: true, changed: true, newEndDate, previousEndDate };
    await new Promise((r) => setTimeout(r, 20 + Math.random() * 60));
  }
  throw new Error('Internship extension is being updated by another request. Please try again.');
}

export async function extendInternship(
  db: Db,
  params: { organizationId: string; employeeId: string; days: number; reason: string; sourceType: string; sourceId: string; now?: Date }
): Promise<ExtensionResult> {
  const { organizationId, employeeId, days, reason, sourceType, sourceId } = params;
  const now = params.now || new Date();
  let alreadyApplied = false;
  const result = await writeExtensions(
    db,
    organizationId,
    employeeId,
    (existing, plannedEnd) => {
      if (existing.some((e) => e.sourceType === sourceType && e.sourceId === sourceId)) {
        alreadyApplied = true;
        return null;
      }
      const before = addDaysToIsoDate(plannedEnd, totalExtensionDays(existing));
      const entry: InternshipExtensionEntry = {
        days,
        reason,
        sourceType,
        sourceId,
        ...(sourceType === 'WFH_REJECTED' ? { recordId: sourceId } : {}),
        previousEndDate: before,
        newEndDate: addDaysToIsoDate(before, days),
        createdAt: now,
      };
      return [...existing, entry];
    },
    now
  );
  if (!result.ok) return { applied: false, reason: result.reason };
  if (alreadyApplied || !result.changed) return { applied: false, reason: 'ALREADY_APPLIED' };
  return { applied: true, newEndDate: result.newEndDate, previousEndDate: result.previousEndDate };
}

/**
 * Makes the recorded extensions of one rule (sourceType) for one period (sourceId starting with `sourceIdPrefix`,
 * e.g. "2026-12") exactly match `desired`: adds missing ones, removes ones that no longer apply (leave cancelled),
 * and updates changed day counts. Other extensions are left alone.
 */
export async function syncInternshipExtensions(
  db: Db,
  params: {
    organizationId: string;
    employeeId: string;
    sourceType: string;
    sourceIdPrefix: string;
    desired: Array<{ sourceId: string; days: number; reason: string; recordId?: string }>;
    now?: Date;
  }
): Promise<{ changed: boolean; added: number; removed: number; newEndDate?: string; reason?: NotApplied }> {
  const { organizationId, employeeId, sourceType, sourceIdPrefix, desired } = params;
  const now = params.now || new Date();
  let added = 0;
  let removed = 0;
  const result = await writeExtensions(
    db,
    organizationId,
    employeeId,
    (existing, plannedEnd) => {
      added = 0;
      removed = 0;
      const inScope = (e: InternshipExtensionEntry) => e.sourceType === sourceType && String(e.sourceId).startsWith(sourceIdPrefix);
      const wanted = new Map(desired.filter((d) => d.days > 0).map((d) => [d.sourceId, d]));
      const kept: InternshipExtensionEntry[] = [];
      for (const e of existing) {
        if (!inScope(e)) {
          kept.push(e);
          continue;
        }
        const w = wanted.get(String(e.sourceId));
        if (w && Number(w.days) === Number(e.days) && w.recordId === e.recordId) {
          kept.push(e);
          wanted.delete(String(e.sourceId));
        } else {
          removed++;
        }
      }
      // Rebuild the running end dates so the history reads correctly
      let running = addDaysToIsoDate(plannedEnd, totalExtensionDays(kept));
      const additions = Array.from(wanted.values()).sort((a, b) => a.sourceId.localeCompare(b.sourceId));
      for (const w of additions) {
        const entry: InternshipExtensionEntry = {
          days: w.days,
          reason: w.reason,
          sourceType,
          sourceId: w.sourceId,
          ...(w.recordId ? { recordId: w.recordId } : {}),
          previousEndDate: running,
          newEndDate: addDaysToIsoDate(running, w.days),
          createdAt: now,
        };
        running = entry.newEndDate;
        kept.push(entry);
        added++;
      }
      return added === 0 && removed === 0 ? null : kept;
    },
    now
  );
  if (!result.ok) return { changed: false, added: 0, removed: 0, reason: result.reason };
  return { changed: result.changed, added, removed, newEndDate: result.newEndDate };
}
