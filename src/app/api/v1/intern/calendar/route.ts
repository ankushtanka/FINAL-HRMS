import { NextRequest, NextResponse } from 'next/server';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { connectToDatabase } from '@/lib/mongodb';
import { getISTDateString } from '@/lib/dateUtils';

export const dynamic = 'force-dynamic';

/** Returns the signed-in employee's attendance, leave, and WFH events for a calendar month. */
export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const permission = checkPermissions(auth);
    if (!permission.isAllowed) {
      return NextResponse.json({ success: false, message: permission.message }, { status: permission.statusCode });
    }
    if (!auth.employeeId) {
      return NextResponse.json({ success: false, message: 'Your account is not linked to an employee profile.' }, { status: 403 });
    }

    const today = getISTDateString(new Date());
    const requestedMonth = new URL(req.url).searchParams.get('month') || today.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)) {
      return NextResponse.json({ success: false, message: 'Choose a valid calendar month.' }, { status: 400 });
    }

    const monthStart = `${requestedMonth}-01`;
    const monthEnd = new Date(Date.UTC(Number(requestedMonth.slice(0, 4)), Number(requestedMonth.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);

    const { db } = await connectToDatabase();
    const employee = await db.collection('employees').findOne({
      organizationId: auth.organizationId,
      employeeId: auth.employeeId,
    });
    if (!employee) {
      return NextResponse.json({ success: false, message: 'Employee profile was not found.' }, { status: 404 });
    }

    const [attendance, leaveRequests, wfhRequests, upcomingApprovedLeaves] = await Promise.all([
      db.collection('attendance')
        .find({ organizationId: auth.organizationId, employeeId: auth.employeeId, date: { $gte: monthStart, $lte: monthEnd } })
        .project({ date: 1, status: 1, checkIn: 1, checkOut: 1, workingHours: 1, workMode: 1, wfhStatus: 1 })
        .toArray(),
      db.collection('leaves')
        .find({
          organizationId: auth.organizationId,
          employeeId: auth.employeeId,
          startDate: { $lte: monthEnd },
          endDate: { $gte: monthStart },
          status: { $in: ['Pending', 'Approved', 'Rejected'] },
        })
        .project({ startDate: 1, endDate: 1, leaveType: 1, status: 1, durationType: 1, durationDays: 1, session: 1 })
        .toArray(),
      db.collection('wfh_requests')
        .find({
          organizationId: auth.organizationId,
          employeeId: auth.employeeId,
          date: { $gte: monthStart, $lte: monthEnd },
          status: { $in: ['Pending', 'Approved', 'Rejected'] },
        })
        .project({ date: 1, status: 1, reason: 1, source: 1, extensionDays: 1 })
        .toArray(),
      db.collection('leaves')
        .find({
          organizationId: auth.organizationId,
          employeeId: auth.employeeId,
          endDate: { $gte: today },
          status: { $in: ['Approved', 'APPROVED'] },
        })
        .project({ startDate: 1, endDate: 1, leaveType: 1, durationType: 1, session: 1 })
        .sort({ startDate: 1 })
        .limit(8)
        .toArray(),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        month: requestedMonth,
        attendance: attendance.map((record: any) => ({
          date: record.date,
          status: record.status || 'Not Marked',
          checkIn: record.checkIn || null,
          checkOut: record.checkOut || null,
          workingHours: Number(record.workingHours) || 0,
          workMode: record.workMode || null,
          wfhStatus: record.wfhStatus || null,
        })),
        leaves: leaveRequests.map((leave: any) => ({
          startDate: leave.startDate,
          endDate: leave.endDate || leave.startDate,
          leaveType: leave.leaveType || 'Leave',
          status: leave.status,
          durationType: leave.durationType || 'FULL_DAY',
          durationDays: Number(leave.durationDays) || 1,
          session: leave.session || null,
        })),
        wfh: wfhRequests.map((request: any) => ({
          date: request.date,
          status: request.status,
          reason: request.reason || '',
          source: request.source || 'ADVANCE',
          extensionDays: Number(request.extensionDays) || 0,
        })),
        upcomingApprovedLeaves: upcomingApprovedLeaves.map((leave: any) => ({
          startDate: leave.startDate,
          endDate: leave.endDate || leave.startDate,
          leaveType: leave.leaveType || 'Leave',
          durationType: leave.durationType || 'FULL_DAY',
          session: leave.session || null,
        })),
      },
    });
  } catch (error: any) {
    console.error('Intern calendar API error:', error);
    return NextResponse.json({ success: false, message: 'Failed to load the attendance calendar.' }, { status: 500 });
  }
}
