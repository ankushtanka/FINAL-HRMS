import { NextRequest, NextResponse } from 'next/server';
import { MongoServerError, ObjectId } from 'mongodb';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { logAuditEvent } from '@/lib/audit';
import {
  getISTDateString,
  getISTTimeString,
  formatISTTime,
  formatISTDate,
  calculateWorkingHours,
} from '@/lib/dateUtils';
import {
  createAttendanceAlert,
  formatDurationMinutes,
  parseTimeToMinutes,
} from '@/lib/attendanceAlerts';
import { startAttendanceAlertsCronJob } from '@/jobs/attendanceAlertsJob';
import { parseGeo } from '@/lib/geo';
import { sendEmail } from '@/lib/mailer';
import { applyWorkReportTaskUpdates } from '@/lib/taskReviews';
import { validateWorkReportPayload, type TaskUpdateItem } from '@/types/dailyTasks';
import { isExcludedFromOperationalProcessing, isInternRecord } from '@/lib/employmentType';
import { deactivateCompletedInterns } from '@/lib/internshipLifecycle';
import { getShiftTimeSlots } from '@/lib/leaveUtils';
import {
  checkOfficeLocation,
  isLateCheckIn,
  loadShiftRules,
  normalizeWorkMode,
  shiftStartMinutes,
  summarizePunchGeo,
} from '@/lib/officeAttendance';
import {
  WORK_SUMMARY_MAX_LENGTH,
  WORK_SUMMARY_MIN_LENGTH,
  createWfhRequest,
  findWfhRequestForDate,
} from '@/lib/wfh';

export const dynamic = 'force-dynamic';

/** A real punch time (not empty and not the '--:--' placeholder used on leave days). */
function hasPunch(value: unknown): boolean {
  if (typeof value === 'string') {
    const text = value.trim();
    return text !== '' && text !== '--:--';
  }
  return Boolean(value);
}

export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const perm = checkPermissions(auth);
    if (!perm.isAllowed) {
      return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
    }

    const { db } = await connectToDatabase();
    const orgId = auth.organizationId;
    await deactivateCompletedInterns(db, orgId, getISTDateString(new Date())).catch((error) =>
      console.warn('[Attendance] Internship lifecycle sync skipped:', error),
    );
    startAttendanceAlertsCronJob();

    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date');
    const employeeId = searchParams.get('employeeId');
    const statusParam = searchParams.get('status');
    const monthParam = searchParams.get('month'); // YYYY-MM
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limitParam = searchParams.get('limit');
    // HR / admin screens list a whole date range at once
    const maxLimit = ['SUPER_ADMIN', 'ADMIN', 'HR', 'MANAGER'].includes(auth.role) ? 1000 : 100;
    const limit = Math.max(1, Math.min(maxLimit, parseInt(limitParam || '50', 10) || 50));
    const fromParam = (searchParams.get('from') || '').trim();
    const toParam = (searchParams.get('to') || '').trim();
    const isIsoDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

    let query: any = { organizationId: orgId };
    if (date) query.date = date;
    if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
      query.date = { $regex: `^${monthParam}` };
    }
    if (!date && (isIsoDay(fromParam) || isIsoDay(toParam))) {
      query.date = {
        ...(isIsoDay(fromParam) ? { $gte: fromParam } : {}),
        ...(isIsoDay(toParam) ? { $lte: toParam } : {}),
      };
    }
    if (employeeId) query.employeeId = employeeId;
    if (statusParam && statusParam !== 'All') query.status = statusParam;

    if (auth.role === 'EMPLOYEE' && auth.employeeId) {
      query.employeeId = auth.employeeId;
    } else if (auth.role === 'MANAGER' && auth.employeeId) {
      const team = await db.collection('employees').find({
        organizationId: orgId,
        $or: [{ managerId: auth.employeeId }, { reportingTo: auth.employeeId }, { employeeId: auth.employeeId }],
      }).toArray();
      const teamEmpIds = team.map((e) => e.employeeId || e._id.toString());
      query.employeeId = { $in: teamEmpIds };
    }

    const totalCount = await db.collection('attendance').countDocuments(query);

    let queryCursor = db.collection('attendance').find(query).sort({ date: -1, createdAt: -1 });
    if (limit > 0) {
      queryCursor = queryCursor.skip((page - 1) * limit).limit(limit);
    }

    const rawRecords = await queryCursor.toArray();
    const employeeIds = Array.from(new Set(rawRecords.map((record: any) => String(record.employeeId || '')).filter(Boolean)));
    const employeeObjectIds = employeeIds.filter(ObjectId.isValid).map((id) => new ObjectId(id));
    const employeeDocs = employeeIds.length
      ? await db.collection('employees').find({
          organizationId: orgId,
          $or: [
            { employeeId: { $in: employeeIds } },
            ...(employeeObjectIds.length ? [{ _id: { $in: employeeObjectIds } }] : []),
          ],
        }, {
          projection: { employeeId: 1, firstName: 1, lastName: 1, name: 1, avatar: 1, photoUrl: 1 },
        }).toArray()
      : [];
    const employeeById = new Map<string, any>();
    for (const employee of employeeDocs) {
      const employeeName = `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.name || '';
      const details = { employeeName, avatar: employee.avatar || employee.photoUrl || '' };
      if (employee.employeeId) employeeById.set(String(employee.employeeId), details);
      if (employee._id) employeeById.set(String(employee._id), details);
    }

    const attendanceRecords = rawRecords.map((r) => {
      const formattedDate = formatISTDate(r.date || r.createdAt);
      const checkInVal = r.checkIn || r.clockIn;
      const checkOutVal = r.checkOut || r.clockOut;
      const employee = employeeById.get(String(r.employeeId || ''));

      const checkInFormatted = checkInVal ? formatISTTime(r.checkInTime || checkInVal) : '--:--';
      const checkOutFormatted = checkOutVal ? formatISTTime(r.checkOutTime || checkOutVal) : '--:--';

      let computedWorkingHours = r.workingHours;
      if (computedWorkingHours === undefined || computedWorkingHours === null || computedWorkingHours === 0) {
        if (checkInVal && checkOutVal) {
          computedWorkingHours = calculateWorkingHours(
            r.checkInTime || r.createdAt,
            r.checkOutTime || r.updatedAt,
            checkInVal,
            checkOutVal
          );
        } else {
          computedWorkingHours = 0;
        }
      }

      return {
        ...r,
        employeeName: r.employeeName || employee?.employeeName || 'Employee',
        avatar: r.avatar || employee?.avatar || '',
        // Listings carry only the location check result, never raw coordinates
        geo: summarizePunchGeo(r.geo),
        checkOutGeo: summarizePunchGeo(r.checkOutGeo),
        date: formattedDate,
        checkIn: checkInFormatted,
        checkOut: checkOutFormatted,
        workingHours: typeof computedWorkingHours === 'number' ? Math.round(computedWorkingHours * 10) / 10 : computedWorkingHours,
      };
    });

    return NextResponse.json({
      success: true,
      count: attendanceRecords.length,
      total: totalCount,
      page: limit > 0 ? page : 1,
      limit: limit > 0 ? limit : totalCount,
      totalPages: limit > 0 ? Math.ceil(totalCount / limit) : 1,
      data: attendanceRecords,
    });
  } catch (error: any) {
    console.error('Attendance API Error:', error);
    return NextResponse.json({ success: false, message: error.message || 'Failed to fetch attendance records' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const perm = checkPermissions(auth);
    if (!perm.isAllowed) {
      return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
    }

    const body = await req.json();
    const { action, employeeId, date, checkIn, checkOut, status, method, location, geo } = body;

    const now = new Date();
    const today = getISTDateString(now);
    const isClockAction = action === 'CLOCK_IN' || action === 'CLOCK_OUT';
    const elevatedRoles = ['SUPER_ADMIN', 'ADMIN', 'HR'];
    const requestedEmployeeId = typeof employeeId === 'string' ? employeeId.trim() : '';
    const targetEmpId =
      auth.role === 'EMPLOYEE' || (auth.role === 'MANAGER' && isClockAction)
        ? auth.employeeId || ''
        : requestedEmployeeId || auth.employeeId || '';

    if (!targetEmpId) {
      return NextResponse.json({ success: false, message: 'A valid employee profile is required.' }, { status: 400 });
    }
    if (action && !isClockAction) {
      return NextResponse.json({ success: false, message: 'Unsupported attendance action.' }, { status: 400 });
    }
    if (!isClockAction && !elevatedRoles.includes(auth.role) && auth.role !== 'MANAGER') {
      return NextResponse.json({ success: false, message: 'Only HR, administrators, or managers may record manual attendance.' }, { status: 403 });
    }

    let targetDate = today;
    if (!isClockAction) {
      const manualDate = typeof date === 'string' ? date.trim() : '';
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(manualDate) ? new Date(`${manualDate}T00:00:00.000Z`) : null;
      if (!parsedDate || parsedDate.toISOString().slice(0, 10) !== manualDate || manualDate > today) {
        return NextResponse.json({ success: false, message: 'Attendance date must be a valid date no later than today.' }, { status: 400 });
      }
      targetDate = manualDate;
    }
    const nowTimeStr = getISTTimeString(now); // Formatted in Asia/Kolkata!

    const { db, client } = await connectToDatabase();
    const orgId = auth.organizationId;
    await deactivateCompletedInterns(db, orgId, today).catch((error) =>
      console.warn('[Attendance] Internship lifecycle sync skipped:', error),
    );
    const targetEmployee = await db.collection('employees').findOne({
      organizationId: orgId,
      $or: [{ employeeId: targetEmpId }, { id: targetEmpId }],
    });
    if (!targetEmployee) {
      return NextResponse.json({ success: false, message: 'Employee was not found in your organization.' }, { status: 404 });
    }
    if (isExcludedFromOperationalProcessing(targetEmployee as any, today) && (isClockAction || targetDate === today)) {
      return NextResponse.json(
        { success: false, code: 'EMPLOYEE_NOT_ACTIVE', message: 'This employee is not active for attendance processing.' },
        { status: 400 },
      );
    }
    if (auth.role === 'MANAGER' && !isClockAction && targetEmpId !== auth.employeeId) {
      const isTeamMember = targetEmployee.managerId === auth.employeeId || targetEmployee.reportingTo === auth.employeeId;
      if (!isTeamMember) {
        return NextResponse.json({ success: false, message: 'Managers may only record attendance for their team.' }, { status: 403 });
      }
    }

    const empName = `${targetEmployee.firstName || ''} ${targetEmployee.lastName || ''}`.trim() || targetEmployee.name || auth.name;

    // Handle Clock-In Action
    if (action === 'CLOCK_IN') {
      const workMode = normalizeWorkMode(body.workMode);

      // A full-day leave approved for today: nothing to punch in for
      const leaveToday = await db.collection('leaves').findOne({
        organizationId: orgId,
        employeeId: targetEmpId,
        status: { $in: ['Approved', 'APPROVED'] },
        startDate: { $lte: targetDate },
        endDate: { $gte: targetDate },
        $or: [{ durationType: 'FULL_DAY' }, { durationDays: { $gte: 1 } }],
      });
      if (leaveToday) {
        return NextResponse.json(
          { success: false, code: 'ON_LEAVE', message: `You are on approved ${leaveToday.leaveType || 'leave'} today, so check-in is not needed.` },
          { status: 400 }
        );
      }

      // An approved half-day leave today: the person works the other half and checks in for it
      const halfDayLeave = await db.collection('leaves').findOne({
        organizationId: orgId,
        employeeId: targetEmpId,
        status: { $in: ['Approved', 'APPROVED'] },
        startDate: { $lte: targetDate },
        endDate: { $gte: targetDate },
        durationType: { $in: ['HALF_DAY', 'CUSTOM_HOURS'] },
      });

      const existingToday = await db.collection('attendance').findOne({
        organizationId: orgId,
        employeeId: targetEmpId,
        date: targetDate,
      });
      // Older half-day leave rows were written with expected times but no real check-in: not a punch
      const isLeavePlaceholder = Boolean(
        existingToday && existingToday.leaveId && !existingToday.checkInTime && existingToday.status === 'Half Day'
      );
      const alreadyIn = !isLeavePlaceholder && (hasPunch(existingToday?.checkIn) || hasPunch(existingToday?.checkInTime));
      const alreadyOut = !isLeavePlaceholder && (hasPunch(existingToday?.checkOut) || hasPunch(existingToday?.checkOutTime));
      if (alreadyIn && !alreadyOut) {
        return NextResponse.json(
          { success: false, message: 'You are already checked in for today.' },
          { status: 400 }
        );
      }
      if (alreadyIn && alreadyOut) {
        // Checking in again would overwrite today's completed attendance
        return NextResponse.json(
          { success: false, code: 'DAY_COMPLETED', message: 'You have already checked in and checked out today.' },
          { status: 400 }
        );
      }

      const attRules = await loadShiftRules(db, orgId);

      // Office: must be at an office when the location rule is on. WFH: location is stored for the record only.
      let geoDoc: Record<string, any> | null = null;
      let officeName: string | null = null;
      if (workMode === 'OFFICE') {
        const officeCheck = checkOfficeLocation(attRules, geo, now);
        if (!officeCheck.ok) {
          return NextResponse.json(
            { success: false, code: officeCheck.code, message: officeCheck.message },
            { status: officeCheck.status }
          );
        }
        geoDoc = officeCheck.geoDoc;
        officeName = officeCheck.office?.name || null;
      } else {
        const wfhGeo = parseGeo(geo);
        geoDoc = wfhGeo ? { ...wfhGeo, capturedAt: now } : null;
      }

      // WFH approved in advance counts as approved; a rejected one means office only; otherwise it waits for mentor / HR
      let wfhStatus: 'APPROVED' | 'PENDING' | null = null;
      let wfhRequest: any = null;
      if (workMode === 'WFH') {
        wfhRequest = await findWfhRequestForDate(db, orgId, targetEmpId, targetDate);
        if (wfhRequest?.status === 'Rejected') {
          return NextResponse.json(
            {
              success: false,
              code: 'WFH_REJECTED',
              message: 'Your Work From Home request for today was rejected. Please check in from the office.',
            },
            { status: 400 }
          );
        }
        wfhStatus = wfhRequest?.status === 'Approved' ? 'APPROVED' : 'PENDING';
      }

      // First half on leave: the working day starts with the second half
      const halfDaySession = halfDayLeave ? (halfDayLeave.session === 'SECOND_HALF' ? 'SECOND_HALF' : 'FIRST_HALF') : null;
      const lateRules =
        halfDayLeave && halfDayLeave.durationType === 'HALF_DAY' && halfDaySession === 'FIRST_HALF'
          ? { ...attRules, workStartTime: getShiftTimeSlots(attRules).secondHalf.startTime }
          : attRules;
      const isLate = isLateCheckIn(lateRules, nowTimeStr);
      // A check-in after the configured absence cutoff counts as a half day.
      const halfDayCutoff = parseTimeToMinutes(attRules.cutoffTime || attRules.absentCutoffTime || '11:30 AM') ?? 11 * 60 + 30;
      const afterHalfDayCutoff = (parseTimeToMinutes(nowTimeStr) ?? 0) > halfDayCutoff;
      const calculatedStatus = halfDayLeave || afterHalfDayCutoff
        ? 'Half Day'
        : workMode === 'WFH'
          ? 'Work From Home'
          : isLate
            ? 'Late'
            : 'Present';

      const clockInDoc: Record<string, any> = {
        organizationId: orgId,
        employeeId: targetEmpId,
        employeeName: empName || 'Employee',
        date: targetDate,
        checkIn: nowTimeStr,
        checkInTime: now,
        checkOut: '',
        checkOutTime: null,
        status: calculatedStatus,
        workMode,
        isLate,
        wfhStatus,
        wfhRequestId: wfhRequest ? String(wfhRequest._id) : null,
        method: method || 'Web',
        location: workMode === 'WFH' ? 'Work From Home' : officeName || 'Office HQ',
        geo: geoDoc,
        checkOutGeo: null,
        workingHours: 0,
        ...(halfDayLeave
          ? { leaveId: String(halfDayLeave._id), leaveSession: halfDaySession, notes: existingToday?.notes || `Approved Half-Day Leave (${halfDayLeave.leaveType})` }
          : {}),
        updatedAt: now,
      };

      await db.collection('attendance').updateOne(
        { organizationId: orgId, employeeId: targetEmpId, date: targetDate },
        { $set: clockInDoc, $setOnInsert: { createdAt: now } },
        { upsert: true }
      );

      // Same-day WFH without a request: create one so it shows up in the Approval Center
      if (workMode === 'WFH' && !wfhRequest) {
        try {
          const created = await createWfhRequest(db, {
            organizationId: orgId,
            employee: targetEmployee,
            date: targetDate,
            reason: '',
            source: 'CHECK_IN',
            requestedBy: { name: auth.name || empName, userId: auth.userId, role: auth.role },
            now,
          });
          clockInDoc.wfhRequestId = String(created._id);
          await db.collection('attendance').updateOne(
            { organizationId: orgId, employeeId: targetEmpId, date: targetDate },
            { $set: { wfhRequestId: clockInDoc.wfhRequestId } }
          );
        } catch (wfhErr) {
          console.error('[Attendance] Could not create the WFH request:', wfhErr);
        }
      }

      await logAuditEvent(req, 'CLOCK_IN', { employeeId: targetEmpId, details: { ...clockInDoc, geo: summarizePunchGeo(geoDoc) } });

      if (isLate) {
        try {
          const workStartTime = attRules.workStartTime || '10:00 AM';
          const diffMins = Math.max(1, (parseTimeToMinutes(nowTimeStr) ?? 0) - shiftStartMinutes(attRules));
          const formattedDur = formatDurationMinutes(diffMins);

          createAttendanceAlert(db, {
            organizationId: orgId,
            employeeId: targetEmpId,
            employeeName: empName,
            employeeCode: targetEmployee.employeeId || targetEmpId,
            department: targetEmployee.department,
            designation: targetEmployee.designation,
            managerId: targetEmployee.managerId || targetEmployee.reportingTo,
            alertType: 'LATE_ARRIVAL',
            date: targetDate,
            time: nowTimeStr,
            expectedTime: workStartTime,
            actualTime: nowTimeStr,
            diffMinutes: diffMins,
            message: `Employee arrived late${workMode === 'WFH' ? ' (Work From Home)' : ''}: checked in at ${nowTimeStr} (${formattedDur} after scheduled start ${workStartTime}).`,
            status: 'PENDING',
            employeeEmail: targetEmployee.email,
          }).catch((err) => console.error('[Attendance] Auto late alert error:', err));
        } catch (e) {
          console.warn('[Attendance] Late alert generation warning:', e);
        }
      }

      let message = calculatedStatus === 'Half Day'
        ? `Checked in at ${nowTimeStr} (marked Half Day).`
        : isLate
          ? `Checked in at ${nowTimeStr} (marked Late).`
          : `Checked in at ${nowTimeStr}.`;
      if (halfDayLeave) message = `${message} Half-day leave today (${halfDaySession === 'FIRST_HALF' ? 'first half' : 'second half'}).`;
      if (workMode === 'OFFICE' && officeName) message = `${message} Location: ${officeName}.`;      if (workMode === 'WFH') {
        message = wfhStatus === 'APPROVED'
          ? `${message} Work From Home (already approved).`
          : `${message} Work From Home is waiting for approval from your mentor / HR.`;
      }

      return NextResponse.json({
        success: true,
        message,
        data: { ...clockInDoc, geo: summarizePunchGeo(geoDoc) },
      });
    }

    // Handle Clock-Out Action
    if (action === 'CLOCK_OUT') {
      const existingToday = await db.collection('attendance').findOne({
        organizationId: orgId,
        employeeId: targetEmpId,
        date: targetDate,
      });

      const outPlaceholder = Boolean(
        existingToday && existingToday.leaveId && !existingToday.checkInTime && existingToday.status === 'Half Day'
      );
      if (!existingToday || outPlaceholder || (!hasPunch(existingToday.checkIn) && !hasPunch(existingToday.checkInTime))) {
        return NextResponse.json(
          { success: false, message: 'Cannot check out without checking in first.' },
          { status: 400 }
        );
      }

      if (hasPunch(existingToday.checkOut) || hasPunch(existingToday.checkOutTime)) {
        return NextResponse.json(
          { success: false, message: 'You have already checked out for today.' },
          { status: 400 }
        );
      }

      // All employees and interns provide a daily work summary before checkout.
      const workSummary = typeof body.workSummary === 'string' ? body.workSummary.trim() : '';
      if (workSummary.length < WORK_SUMMARY_MIN_LENGTH) {
        return NextResponse.json(
          {
            success: false,
            code: 'WORK_SUMMARY_REQUIRED',
            message: `Write what you worked on today (at least ${WORK_SUMMARY_MIN_LENGTH} characters) before checking out.`,
          },
          { status: 400 }
        );
      }
      if (workSummary.length > WORK_SUMMARY_MAX_LENGTH) {
        return NextResponse.json(
          { success: false, code: 'WORK_SUMMARY_TOO_LONG', message: `Keep the work summary under ${WORK_SUMMARY_MAX_LENGTH} characters.` },
          { status: 400 }
        );
      }

      const workReport = body.workReport && typeof body.workReport === 'object' ? body.workReport : null;
      const isIntern = isInternRecord(targetEmployee as { employmentType?: unknown; status?: unknown; role?: unknown }) ||
        /intern/i.test(targetEmployee.designation || '');
      const submittedTaskUpdates: TaskUpdateItem[] = Array.isArray(workReport?.taskUpdates)
        ? workReport.taskUpdates.filter((item: any) =>
            item && typeof item.taskId === 'string' && typeof item.taskTitle === 'string' &&
            ['To Do', 'In Progress', 'Done'].includes(item.status) && typeof item.note === 'string'
          )
        : [];
      const submittedExtraWork = Array.isArray(workReport?.extraWork)
        ? workReport.extraWork.filter((line: unknown): line is string => typeof line === 'string').map((line: string) => line.trim()).filter(Boolean)
        : [];
      if (isIntern) {
        const reportError = validateWorkReportPayload(submittedTaskUpdates, submittedExtraWork);
        if (reportError) {
          return NextResponse.json({ success: false, code: 'WORK_REPORT_REQUIRED', message: reportError }, { status: 400 });
        }
      }

      // Calculate working hours using timestamps as source of truth
      const hoursWorked = calculateWorkingHours(
        existingToday.checkInTime || existingToday.createdAt,
        now,
        existingToday.checkIn,
        nowTimeStr
      );

      const attRules = await loadShiftRules(db, orgId);
      let checkOutGeo: Record<string, any> | null;
      if (normalizeWorkMode(existingToday.workMode || existingToday.status) === 'OFFICE') {
        const officeCheck = checkOfficeLocation(attRules, geo, now, 'check out');
        if (!officeCheck.ok) {
          return NextResponse.json(
            { success: false, code: officeCheck.code, message: officeCheck.message },
            { status: officeCheck.status }
          );
        }
        checkOutGeo = officeCheck.geoDoc;
      } else {
        const outGeo = parseGeo(geo);
        checkOutGeo = outGeo ? { ...outGeo, capturedAt: now } : null;
      }
      const updateData: Record<string, any> = {
        checkOut: nowTimeStr,
        checkOutTime: now,
        workingHours: hoursWorked,
        checkOutGeo,
        workSummary,
        updatedAt: now,
      };

      const halfDayThresholdHours = Number(attRules.halfDayThresholdHours) || 4;
      if (hoursWorked < halfDayThresholdHours) {
        updateData.status = 'Half Day';
      } else if (existingToday.status === 'Work From Home' || existingToday.workMode === 'WFH') {
        updateData.status = 'Work From Home';
      } else if (existingToday.status === 'Late' || existingToday.isLate) {
        updateData.status = 'Late';
      } else {
        updateData.status = 'Present';
      }

      const attendance = db.collection('attendance');
      const key = { organizationId: orgId, employeeId: targetEmpId, date: targetDate };
      let taskSyncFailed = false;
      if (isIntern && workReport) {
        const managerId = targetEmployee.managerId || targetEmployee.reportingTo || '';
        const openPunch = {
          ...key,
          _id: existingToday._id,
          checkOut: existingToday.checkOut ?? null,
          checkOutTime: existingToday.checkOutTime ?? null,
        };
        const reports = db.collection('daily_work_reports');
        const report = {
          _id: new ObjectId(),
          organizationId: orgId,
          employeeId: targetEmpId,
          managerId,
          date: targetDate,
          attendanceId: String(existingToday._id),
          clockIn: existingToday.checkIn || formatISTTime(existingToday.checkInTime),
          clockOut: nowTimeStr,
          hours: hoursWorked,
          taskUpdates: submittedTaskUpdates,
          extraWork: submittedExtraWork,
          blockers: typeof workReport.blockers === 'string' ? workReport.blockers.trim() : '',
          submittedAt: now,
          reviewStatus: 'PENDING',
          managerComment: '',
          updatedAt: now,
          createdAt: now,
        };

        let saved = false;
        try {
          try {
            saved = await client.withSession(session => session.withTransaction(async () => {
              const punch = await attendance.updateOne(openPunch, { $set: updateData }, { session });
              if (!punch.matchedCount) return false;
              await reports.insertOne(report, { session });
              return true;
            }));
          } catch (error) {
            // Standalone MongoDB has no transactions. Reserve the unique daily report first.
            if (!(error instanceof MongoServerError && error.code === 20 && /transaction numbers/i.test(error.message))) throw error;
            await reports.insertOne(report);
            try {
              const punch = await attendance.updateOne(openPunch, { $set: updateData });
              saved = punch.matchedCount === 1;
            } finally {
              // A lost response can mean the punch actually committed.
              if (!saved && !await attendance.findOne({ ...key, checkOutTime: now })) {
                await reports.deleteOne({ _id: report._id });
              }
            }
          }
        } catch (error) {
          if (!(error instanceof MongoServerError && error.code === 11000)) {
            console.error('[Attendance] Intern checkout failed:', error);
            return NextResponse.json({ success: false, message: 'Checkout could not be confirmed. Refresh attendance and try again.' }, { status: 503 });
          }
        }
        if (!saved) {
          return NextResponse.json({ success: false, message: 'Attendance or work report already changed. Refresh attendance.' }, { status: 409 });
        }

        try {
          await applyWorkReportTaskUpdates(db, submittedTaskUpdates, {
            organizationId: orgId, employeeId: targetEmpId, userId: auth.userId, name: empName,
          }, now);
        } catch (error) {
          taskSyncFailed = true;
          console.error('[Attendance] Report saved but task updates failed:', error);
        }

        if (managerId) {
          try {
            await db.collection('notifications').insertOne({
              organizationId: orgId,
              recipientEmployeeId: managerId,
              title: 'Daily Work Report Submitted',
              message: `${empName} clocked out (${hoursWorked} hrs) and submitted their daily work log.`,
              type: 'WORK_REPORT_SUBMITTED',
              read: false,
              createdAt: now,
            });
            const managerQuery: Record<string, any> = { organizationId: orgId };
            if (ObjectId.isValid(String(managerId))) {
              managerQuery.$or = [{ employeeId: String(managerId) }, { _id: new ObjectId(String(managerId)) }];
            } else {
              managerQuery.employeeId = String(managerId);
            }
            const manager = await db.collection('employees').findOne(managerQuery, { projection: { email: 1, name: 1, firstName: 1, lastName: 1 } });
            if (manager?.email) {
              const reportText = [
                `Daily work report from ${empName} (${targetDate})`,
                `Clock out: ${nowTimeStr} | Hours: ${hoursWorked}`,
                ...submittedTaskUpdates.map((item) => `- ${item.taskTitle}: ${item.status}${item.note ? ` — ${item.note}` : ''}`),
                ...submittedExtraWork.map((line: string) => `- ${line}`),
                workReport.blockers?.trim() ? `Blockers: ${workReport.blockers.trim()}` : '',
              ].filter(Boolean).join('\n');
              const escapedText = reportText.replace(/[&<>"']/g, (char: string) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
              await sendEmail({
                to: manager.email,
                subject: `Daily work report: ${empName} — ${targetDate}`,
                text: reportText,
                html: `<div style="font-family:Arial,sans-serif;white-space:pre-wrap">${escapedText}</div>`,
              });
            }
          } catch (error) {
            console.error('[Attendance] Work report notification failed:', error);
          }
        }
      } else {
        await attendance.updateOne(key, { $set: updateData });
      }

      await logAuditEvent(req, 'CLOCK_OUT', { employeeId: targetEmpId, details: { ...updateData, checkOutGeo: summarizePunchGeo(updateData.checkOutGeo) } });

      try {
        const workEndTime = attRules.workEndTime || '06:00 PM';
        const shiftEndMins = parseTimeToMinutes(workEndTime) || 1080;
        const [timePart, modifier] = nowTimeStr.split(' ');
        let [hours, minutes] = timePart.split(':').map(Number);
        if (modifier === 'PM' && hours < 12) hours += 12;
        if (modifier === 'AM' && hours === 12) hours = 0;
        const checkOutMins = hours * 60 + minutes;

        if (checkOutMins < shiftEndMins) {
          const diffMins = shiftEndMins - checkOutMins;
          const formattedDur = formatDurationMinutes(diffMins);

          createAttendanceAlert(db, {
            organizationId: orgId,
            employeeId: targetEmpId,
            employeeName: empName,
            employeeCode: targetEmployee.employeeId || targetEmpId,
            department: targetEmployee.department,
            designation: targetEmployee.designation,
            managerId: targetEmployee.managerId || targetEmployee.reportingTo,
            alertType: 'EARLY_DEPARTURE',
            date: targetDate,
            time: nowTimeStr,
            expectedTime: workEndTime,
            actualTime: nowTimeStr,
            diffMinutes: diffMins,
            message: `Employee departed early: checked out at ${nowTimeStr} (${formattedDur} before scheduled shift end ${workEndTime}).`,
            status: 'PENDING',
            employeeEmail: targetEmployee.email,
          }).catch((err) => console.error('[Attendance] Auto early departure alert error:', err));
        }
      } catch (earlyErr) {
        console.warn('[Attendance] Early departure check notice:', earlyErr);
      }

      return NextResponse.json({
        success: true,
        message: taskSyncFailed
          ? 'Checked out and report saved. Please check your daily tasks and retry any missing updates.'
          : `Checked out at ${nowTimeStr}.`,
        data: {
          ...existingToday,
          ...updateData,
          geo: summarizePunchGeo(existingToday.geo),
          checkOutGeo: summarizePunchGeo(updateData.checkOutGeo),
        },
      });
    }

    const allowedStatuses = ['Present', 'Absent', 'Late', 'Half Day', 'Early Leave', 'Work From Home', 'On Leave'];
    const requestedStatus = typeof status === 'string' ? status.trim() : 'Present';
    const statusKey = requestedStatus.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    const manualStatus = allowedStatuses.find(
      (allowedStatus) => allowedStatus.toLowerCase() === statusKey
    ) || '';
    // Absent / On Leave have no punch times and no hours
    const noPunch = manualStatus === 'Absent' || manualStatus === 'On Leave';
    const normalizeManualTime = (value: unknown): string | null => {
      if (typeof value !== 'string') return null;
      const normalized = value.trim().toUpperCase().replace(/\u00A0/g, ' ').replace(/\s+/g, ' ');
      const twelveHour = normalized.match(/^(\d{1,2}):(\d{2})\s*(A\.?M\.?|P\.?M\.?)$/);
      if (twelveHour) {
        const hours = Number(twelveHour[1]);
        const minutes = Number(twelveHour[2]);
        if (hours < 1 || hours > 12 || minutes > 59) return null;
        const period = twelveHour[3].startsWith('A') ? 'AM' : 'PM';
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${period}`;
      }

      const twentyFourHour = normalized.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
      if (!twentyFourHour) return null;
      const hours = Number(twentyFourHour[1]);
      const period = hours >= 12 ? 'PM' : 'AM';
      const twelveHourValue = hours % 12 || 12;
      return `${String(twelveHourValue).padStart(2, '0')}:${twentyFourHour[2]} ${period}`;
    };
    const checkInValue = noPunch ? '--:--' : normalizeManualTime(checkIn ?? '10:00 AM') || '';
    const checkOutValue = noPunch ? '--:--' : normalizeManualTime(checkOut ?? '06:00 PM') || '';
    if (!allowedStatuses.includes(manualStatus)) {
      return NextResponse.json({ success: false, message: 'Choose a valid attendance status.' }, { status: 400 });
    }
    if (!noPunch && (!checkInValue || !checkOutValue)) {
      return NextResponse.json({ success: false, message: 'Enter check-in and check-out times like 10:00 AM or 18:00.' }, { status: 400 });
    }
    // Hours from the times minus the break, unless the caller sent them
    const breakText = typeof body.breakDuration === 'string' ? body.breakDuration.toLowerCase() : '1 hr';
    const breakMatch = breakText.match(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)/);
    const breakHours = breakMatch ? (breakMatch[2].startsWith('h') ? Number(breakMatch[1]) : Number(breakMatch[1]) / 60) : 0;
    const inMins = parseTimeToMinutes(checkInValue);
    const outMins = parseTimeToMinutes(checkOutValue);
    const computedHours =
      noPunch || inMins === null || outMins === null || outMins <= inMins
        ? 0
        : Math.max(0, Math.round(((outMins - inMins) / 60 - breakHours) * 10) / 10);
    const workingHoursValue = noPunch ? 0 : body.workingHours !== undefined && body.workingHours !== '' ? Number(body.workingHours) : computedHours;
    if (!Number.isFinite(workingHoursValue) || workingHoursValue < 0 || workingHoursValue > 24) {
      return NextResponse.json({ success: false, message: 'Working hours must be between 0 and 24.' }, { status: 400 });
    }

    // Direct manual attendance upsert (HR / Admin / Super Admin / permitted manager)
    const attendanceDoc = {
      organizationId: orgId,
      employeeId: targetEmployee.employeeId || targetEmpId,
      employeeName: empName || 'Employee',
      date: targetDate,
      checkIn: checkInValue,
      checkOut: checkOutValue,
      // Manual times replace any punch timestamps, so lists show the times HR entered
      checkInTime: null,
      checkOutTime: null,
      breakDuration: noPunch ? '--' : body.breakDuration || '1 hr',
      workingHours: workingHoursValue,
      status: manualStatus,
      isLate: manualStatus === 'Late',
      workMode: manualStatus === 'Work From Home' ? 'WFH' : 'OFFICE',
      ...(manualStatus === 'Work From Home' ? { wfhStatus: 'APPROVED' } : {}),
      method: method || 'Web',      location: location || (manualStatus === 'Work From Home' ? 'Work From Home' : 'Office HQ'),
      updatedAt: now,
    };

    await db.collection('attendance').updateOne(
      { organizationId: orgId, employeeId: targetEmployee.employeeId || targetEmpId, date: targetDate },
      { $set: attendanceDoc, $setOnInsert: { createdAt: now } },
      { upsert: true }
    );

    await logAuditEvent(req, 'RECORD_ATTENDANCE', { employeeId: targetEmpId, details: attendanceDoc });

    return NextResponse.json({
      success: true,
      message: 'Attendance record saved successfully.',
      data: attendanceDoc,
    });
  } catch (error: any) {
    console.error('Error in POST /api/v1/attendance:', error);
    return NextResponse.json({ success: false, message: error.message || 'Failed to save attendance' }, { status: 500 });
  }
}
