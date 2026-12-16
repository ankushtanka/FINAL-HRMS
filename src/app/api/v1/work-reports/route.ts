import { getUnassignedTaskEmployees, unassignedReviewRoles } from '@/lib/taskReporting';
import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { getISTDateString, parseDateInput } from '@/lib/dateUtils';
import { validateWorkReportPayload } from '@/types/dailyTasks';
import { applyWorkReportTaskUpdates } from '@/lib/taskReviews';

export const dynamic = 'force-dynamic';

async function getManagerTeamIds(db: any, organizationId: string, managerId: string) {
  const members = await db.collection('employees').find(
    { organizationId, $or: [{ managerId }, { reportingTo: managerId }] },
    { projection: { employeeId: 1 } }
  ).toArray();
  return members.map((member: any) => member.employeeId || String(member._id));
}

export async function GET(req: NextRequest) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
  const { db } = await connectToDatabase();
  const { searchParams } = new URL(req.url);
  const query: Record<string, any> = { organizationId: auth.organizationId };
  const date = searchParams.get('date');
  const from = searchParams.get('from');
  const to = searchParams.get('to');
  const employeeId = searchParams.get('employeeId');
  if (searchParams.get('teamProgress') === '1') {
    const access = checkPermissions(auth, 'MANAGER');
    if (!access.isAllowed) {
      return NextResponse.json({ success: false, message: access.message }, { status: access.statusCode });
    }

    const today = getISTDateString();
    const monday = new Date(`${today}T00:00:00Z`);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const period = searchParams.get('period') || 'week';
    if (!['today', 'week', 'lastWeek'].includes(period)) {
      return NextResponse.json({ success: false, message: 'Invalid team progress period.' }, { status: 400 });
    }
    const lastMonday = new Date(monday.getTime() - 7 * 86400000);
    const lastSunday = new Date(monday.getTime() - 86400000);
    const start = period === 'today' ? today : (period === 'lastWeek' ? lastMonday : monday).toISOString().slice(0, 10);
    const end = period === 'lastWeek' ? lastSunday.toISOString().slice(0, 10) : today;
    const range = { $gte: start, $lte: end };
    const teamIds = await getManagerTeamIds(db, auth.organizationId, auth.employeeId || auth.userId);
    const scope = { organizationId: auth.organizationId, employeeId: { $in: teamIds } };
    const [tasks, reports, attendance, leaves, employees] = await Promise.all([
      db.collection('daily_tasks').find({
        ...scope,
        $or: [
          { recurrenceDate: range },
          { recurrence: { $ne: 'Daily' }, dueDate: range },
          { status: 'Done', 'review.completedDate': range },
        ],
      }).sort({ dueDate: -1, createdAt: -1 }).toArray(),
      db.collection('daily_work_reports').find({ ...scope, date: range })
        .sort({ date: -1 }).toArray(),
      db.collection('attendance').find({
        ...scope,
        date: { ...range, $lt: today },
      }, { projection: { employeeId: 1, date: 1, checkIn: 1, checkInTime: 1, clockIn: 1 } }).toArray(),
      db.collection('leaves').find({
        ...scope,
        status: { $in: ['Approved', 'approved', 'APPROVED'] },
      }, { projection: { employeeId: 1, startDate: 1, endDate: 1 } }).toArray(),
      db.collection('employees').find(scope, {
        projection: { employeeId: 1, joiningDate: 1, dateOfJoining: 1 },
      }).toArray(),
    ]);
    const joiningDates = new Map(employees.map(record => {
      const joined = parseDateInput(record.joiningDate) || parseDateInput(record.dateOfJoining);
      return [record.employeeId, joined ? getISTDateString(joined) : ''];
    }));
    const leaveDates = leaves.map(leave => {
      const startDate = parseDateInput(leave.startDate);
      const endDate = parseDateInput(leave.endDate);
      const start = startDate ? getISTDateString(startDate) : '';
      return { employeeId: leave.employeeId, start, end: endDate ? getISTDateString(endDate) : start };
    });
    const expectedDates: Record<string, Set<string>> = Object.create(null);
    for (const record of attendance) {
      if (!record.checkInTime && ![record.checkIn, record.clockIn].some(value => typeof value === 'string' && /\d/.test(value))) continue;
      const joined = joiningDates.get(record.employeeId);
      if (joined && record.date < joined) continue;
      if (leaveDates.some(leave => leave.employeeId === record.employeeId &&
          leave.start && record.date >= leave.start && record.date <= leave.end)) continue;
      (expectedDates[record.employeeId] ??= new Set()).add(record.date);
    }
    const submitted = new Set(reports.map(report => `${report.employeeId}:${report.date}`));
    const missingLogs = Object.fromEntries(Object.entries(expectedDates).map(([id, dates]) => [
      id, [...dates].filter(day => !submitted.has(`${id}:${day}`)).length,
    ]));
    return NextResponse.json({ success: true, data: { tasks, reports, start, end, missingLogs } });
  }
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) query.date = date;
  else if ((from && /^\d{4}-\d{2}-\d{2}$/.test(from)) || (to && /^\d{4}-\d{2}-\d{2}$/.test(to))) {
    query.date = {
      ...(from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? { $gte: from } : {}),
      ...(to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? { $lte: to } : {}),
    };
  }
  if (searchParams.get('unassignedReview') === '1') {
    const access = checkPermissions(auth, [...unassignedReviewRoles]);
    if (!access.isAllowed) return NextResponse.json({ success: false, message: access.message }, { status: access.statusCode });
    const employees = await getUnassignedTaskEmployees(db, auth.organizationId);
    query.employeeId = { $in: employees.map(employee => employee.employeeId || String(employee._id)) };
    query.reviewStatus = { $ne: 'REVIEWED' };
  } else if (auth.role === 'EMPLOYEE') query.employeeId = auth.employeeId || auth.userId;
  else if (auth.role === 'MANAGER') {
    const ids = await getManagerTeamIds(db, auth.organizationId, auth.employeeId || auth.userId);
    query.employeeId = employeeId && ids.includes(employeeId) ? employeeId : { $in: ids };
  } else if (employeeId) query.employeeId = employeeId;
  const reports = await db.collection('daily_work_reports').find(query)
    .sort({ date: -1, submittedAt: -1 })
    .limit(Math.min(Number(searchParams.get('limit')) || 100, 200))
    .toArray();
  return NextResponse.json({ success: true, data: reports });
}

export async function POST(req: NextRequest) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
  if (auth.role !== 'EMPLOYEE') {
    return NextResponse.json({ success: false, message: 'Employee access required.' }, { status: 403 });
  }
  const body = await req.json();
  const taskUpdates = Array.isArray(body.taskUpdates) ? body.taskUpdates.filter((item: any) =>
    item && typeof item.taskId === 'string' && typeof item.taskTitle === 'string' &&
    ['To Do', 'In Progress', 'Done'].includes(item.status) && typeof item.note === 'string'
  ) : [];
  const extraWork = Array.isArray(body.extraWork)
    ? body.extraWork.filter((line: unknown): line is string => typeof line === 'string').map((line: string) => line.trim()).filter(Boolean)
    : [];
  const blockers = typeof body.blockers === 'string' ? body.blockers.trim() : '';
  const error = validateWorkReportPayload(taskUpdates, extraWork);
  if (error) return NextResponse.json({ success: false, message: error }, { status: 400 });

  const { db } = await connectToDatabase();
  const orgId = auth.organizationId;
  const today = getISTDateString(new Date());
  const employeeId = auth.employeeId || auth.userId;
  const existing = await db.collection('daily_work_reports').findOne({ organizationId: orgId, employeeId, date: today });
  if (!existing) {
    return NextResponse.json({ success: false, message: 'Submit your report via clock-out first.' }, { status: 409 });
  }
  if (existing?.reviewStatus === 'REVIEWED') {
    return NextResponse.json({ success: false, message: 'This report has already been reviewed and is locked.' }, { status: 409 });
  }
  if (existing && getISTDateString(new Date(existing.submittedAt || existing.createdAt)) !== today) {
    return NextResponse.json({ success: false, message: 'Reports can only be edited on the day they are submitted.' }, { status: 409 });
  }
  const now = new Date();
  await db.collection('daily_work_reports').updateOne(
    { organizationId: orgId, employeeId, date: today },
    {
      $set: { taskUpdates, extraWork, blockers, reviewStatus: 'PENDING', submittedAt: now, updatedAt: now },
      $setOnInsert: { organizationId: orgId, employeeId, date: today, hours: Number(body.hours) || 0, managerComment: '', createdAt: now },
    },
    { upsert: true }
  );
  await applyWorkReportTaskUpdates(db, taskUpdates, {
    organizationId: orgId, employeeId, userId: auth.userId, name: auth.name,
  }, now);
  return NextResponse.json({ success: true });
}
