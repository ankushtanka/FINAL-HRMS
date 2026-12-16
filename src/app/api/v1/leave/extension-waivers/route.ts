import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import type { Db, Document } from 'mongodb';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext } from '@/lib/auth';
import { isInternRecord } from '@/lib/employmentType';
import { countsTowardInternLimit, leaveDaysInMonth, LEAVE_LIMIT_SOURCE, WFH_LIMIT_SOURCE } from '@/lib/internMonthlyPolicy';
import { writeExtensions, type ExtensionWaiver, type InternshipExtensionEntry } from '@/lib/internshipExtension';

export const dynamic = 'force-dynamic';

type Kind = ExtensionWaiver['kind'];
type InternDocument = Document & { role?: string; employmentType?: string; status?: string };
type Source = Pick<InternshipExtensionEntry, 'sourceType' | 'sourceId' | 'days'> & {
  kind: Kind; recordId: string; label: string;
};

class WaiverError extends Error {}

const errorResponse = (message: string, status: number) => NextResponse.json({ success: false, message }, { status });
const canReview = (role: string) => ['HR', 'ADMIN', 'SUPER_ADMIN'].includes(role);

async function sourcesFor(db: Db, organizationId: string, employeeId: string, extensions: InternshipExtensionEntry[]) {
  if (!extensions.length) return [];
  const [leaves, wfh] = await Promise.all([
    db.collection('leaves').find({ organizationId, employeeId, status: { $in: ['Approved', 'APPROVED'] } }).toArray(),
    db.collection('wfh_requests').find({ organizationId, employeeId, status: { $in: ['Approved', 'Rejected'] } }).toArray(),
  ]);
  return extensions.flatMap((entry): Source[] => {
    const { sourceType, sourceId, days } = entry;
    if (sourceType === LEAVE_LIMIT_SOURCE) {
      const matches = leaves.filter(leave => countsTowardInternLimit(leave.leaveType) &&
        leaveDaysInMonth(leave, sourceId.slice(0, 7)).some(day => day.date === sourceId));
      if (matches.length !== 1 || (entry.recordId && entry.recordId !== String(matches[0]._id))) return [];
      const leave = matches[0];
      const dates = leave.endDate && leave.endDate !== leave.startDate
        ? `${leave.startDate} to ${leave.endDate}` : leave.startDate;
      return [{ sourceType, sourceId, days, kind: 'leave', recordId: String(leave._id), label: `${leave.leaveType} · ${dates}` }];
    }
    if (sourceType !== WFH_LIMIT_SOURCE && sourceType !== 'WFH_REJECTED') return [];
    const matches = wfh.filter(row => sourceType === 'WFH_REJECTED'
      ? row.status === 'Rejected' && String(row._id) === sourceId
      : row.status === 'Approved' && row.date === sourceId);
    if (matches.length !== 1 || (entry.recordId && entry.recordId !== String(matches[0]._id))) return [];
    const record = matches[0];
    return [{ sourceType, sourceId, days, kind: 'wfh', recordId: String(record._id), label: `WFH · ${record.date}` }];
  });
}

function internshipData(employee: Document) {
  const extensions: InternshipExtensionEntry[] = Array.isArray(employee.internship?.extensions) ? employee.internship.extensions : [];
  const waivers: ExtensionWaiver[] = Array.isArray(employee.internship?.extensionWaivers) ? employee.internship.extensionWaivers : [];
  return { extensions, waivers };
}

async function listRecords(db: Db, organizationId: string, employee: Document) {
  const { extensions, waivers } = internshipData(employee);
  const sources = await sourcesFor(db, organizationId, employee.employeeId, extensions);
  const detailIds = waivers.flatMap(waiver => [waiver.reasonId, waiver.reviewNoteId]).filter((id): id is string => Boolean(id));
  const details = detailIds.length ? await db.collection('extension_waiver_details').find({
    organizationId, employeeId: employee.employeeId, detailId: { $in: detailIds },
  }).toArray() : [];
  const textById = new Map(details.map(detail => [detail.detailId, detail.text]));
  const records = new Map<string, { kind: Kind; recordId: string; label: string; extensionDays: number; waivedDays: number;
    waiver?: { status: ExtensionWaiver['status']; requestedDays: number; approvedDays?: number; reason: string; reviewNote?: string };
  }>();
  for (const source of sources) {
    const key = `${source.kind}:${source.recordId}`;
    const record = records.get(key) || { kind: source.kind, recordId: source.recordId, label: source.label, extensionDays: 0, waivedDays: 0 };
    record.extensionDays += source.days;
    record.waivedDays += extensions.find(entry => entry.sourceType === source.sourceType && entry.sourceId === source.sourceId)?.waivedDays || 0;
    records.set(key, record);
  }
  for (const waiver of waivers) {
    const key = `${waiver.kind}:${waiver.recordId}`;
    const record = records.get(key) || { kind: waiver.kind, recordId: waiver.recordId, label: waiver.label, extensionDays: 0, waivedDays: 0 };
    records.set(key, { ...record, waiver: {
      status: waiver.status, requestedDays: waiver.requestedDays, approvedDays: waiver.approvedDays,
      reason: textById.get(waiver.reasonId) || '',
      reviewNote: waiver.reviewNoteId ? textById.get(waiver.reviewNoteId) : undefined,
    } });
  }
  return Array.from(records.values());
}

export async function GET(req: NextRequest) {
  const auth = await getAuthContext(req);
  if (!auth.isAuthenticated) return errorResponse('Sign in to see extension waivers.', 401);
  const { db } = await connectToDatabase();
  if (req.nextUrl.searchParams.get('review') === '1') {
    if (!canReview(auth.role)) return errorResponse('HR or Admin access required.', 403);
    const employees = await db.collection('employees').find({
      organizationId: auth.organizationId,
      'internship.extensionWaivers.status': 'Pending',
    }, { projection: { employeeId: 1, name: 1, firstName: 1, lastName: 1, internship: 1 } }).toArray();
    const rows = await Promise.all(employees.map(async employee =>
      (await listRecords(db, auth.organizationId, employee))
        .filter(record => record.waiver?.status === 'Pending')
        .map(record => ({ ...record, employeeId: employee.employeeId,
          employeeName: employee.name || [employee.firstName, employee.lastName].filter(Boolean).join(' ') || employee.employeeId }))
    ));
    return NextResponse.json({ success: true, data: rows.flat() });
  }
  const employee = await db.collection<InternDocument>('employees').findOne({ organizationId: auth.organizationId, employeeId: auth.employeeId || auth.userId });
  return NextResponse.json({ success: true, data: employee && isInternRecord(employee) ? await listRecords(db, auth.organizationId, employee) : [] });
}

export async function POST(req: NextRequest) {
  const auth = await getAuthContext(req);
  if (!auth.isAuthenticated) return errorResponse('Sign in to request or review a waiver.', 401);
  const body = await req.json().catch(() => null);
  const { kind, recordId, action } = body || {};
  if (!['leave', 'wfh'].includes(kind) || typeof recordId !== 'string' || !recordId || recordId.length > 128) {
    return errorResponse('Select a leave or WFH record.', 400);
  }

  const reviewing = action === 'review';
  if (action !== 'request' && !reviewing) return errorResponse('Choose a valid waiver action.', 400);
  if (reviewing && !canReview(auth.role)) return errorResponse('HR or Admin access required.', 403);
  const employeeId = reviewing ? body.employeeId : auth.employeeId || auth.userId;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const reviewNote = typeof body.reviewNote === 'string' ? body.reviewNote.trim() : '';
  const approvedDays = body.approvedDays;
  if (!employeeId || typeof employeeId !== 'string' || (!reviewing && (!reason || reason.length > 1000)) ||
    (reviewing && (!Number.isSafeInteger(approvedDays) || approvedDays < 0 || reviewNote.length > 1000))) {
    return errorResponse('Enter a reason or a valid review decision.', 400);
  }

  try {
    const { db } = await connectToDatabase();
    const employee = await db.collection<InternDocument>('employees').findOne({ organizationId: auth.organizationId, employeeId });
    if (!employee || !isInternRecord(employee)) return errorResponse('Intern record not found.', 404);
    const { extensions } = internshipData(employee);
    const recordSources = (await sourcesFor(db, auth.organizationId, employeeId, extensions))
      .filter(source => source.kind === kind && source.recordId === recordId);
    const now = new Date();
    const detailText = reviewing ? reviewNote : reason;
    const detailId = randomUUID();
    if (detailText) await db.collection('extension_waiver_details').insertOne({
      organizationId: auth.organizationId, employeeId, detailId, text: detailText, createdAt: now,
    });
    let result: Awaited<ReturnType<typeof writeExtensions>>;
    try {
      result = await writeExtensions(db, auth.organizationId, employeeId, (existing, _end, waivers) => {
        const previous = waivers.find(item => item.kind === kind && item.recordId === recordId);
        const active = existing.filter(entry => recordSources.some(source => source.sourceType === entry.sourceType &&
          source.sourceId === entry.sourceId && (!entry.recordId || entry.recordId === recordId)));
        const available = active.reduce((sum, entry) => sum + entry.days, 0);
        if (!reviewing) {
          if (previous) throw new WaiverError('A waiver was already requested for this record.');
          if (!available) throw new WaiverError('There are no active extension days to waive for this record.');
          return { extensions: existing, waivers: [...waivers, {
            kind, recordId, label: recordSources[0].label, reasonId: detailId, requestedDays: available,
            status: 'Pending', requestedAt: now,
          }] };
        }

        if (!previous || previous.status !== 'Pending') throw new WaiverError('This waiver is no longer pending.');
        if (approvedDays > Math.min(available, previous.requestedDays)) throw new WaiverError('Approved days exceed the current eligible extension days.');
        let remaining = approvedDays;
        const allocations = active.flatMap(entry => {
          const days = Math.min(remaining, entry.days);
          remaining -= days;
          return days ? [{ sourceType: entry.sourceType, sourceId: entry.sourceId, days }] : [];
        });
        return {
          extensions: existing.map(entry => active.includes(entry) && allocations.some(item =>
            item.sourceType === entry.sourceType && item.sourceId === entry.sourceId) ? { ...entry, recordId } : entry),
          waivers: waivers.map(item => item === previous ? {
            ...item, approvedDays, status: approvedDays ? 'Approved' : 'Rejected', reviewNoteId: reviewNote ? detailId : undefined,
            reviewedAt: now, reviewedBy: auth.employeeId || auth.userId, allocations,
          } : item),
        };
      }, now);
    } catch (error) {
      if (detailText && error instanceof WaiverError) {
        await db.collection('extension_waiver_details').deleteOne({ organizationId: auth.organizationId, employeeId, detailId });
      }
      throw error;
    }
    if (!result.ok) return errorResponse('Unable to update the internship extension for this employee.', 409);
    return NextResponse.json({ success: true, newEndDate: result.newEndDate });
  } catch (error) {
    if (error instanceof WaiverError) return errorResponse(error.message, 409);
    console.error('Extension waiver update failed', error);
    return errorResponse('Unable to save the extension waiver. Please try again.', 500);
  }
}
