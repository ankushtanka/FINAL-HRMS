import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { getISTDateString } from '@/lib/dateUtils';
import { isInternRecord } from '@/lib/employmentType';
import { totalExtensionDays } from '@/lib/internshipExtension';
import {
  INTERN_LEAVE_EXTENSION_DAYS,
  INTERN_LEAVE_TYPES,
  INTERN_MONTHLY_LEAVE_LIMIT,
  INTERN_MONTHLY_WFH_LIMIT,
  INTERN_WFH_EXTENSION_DAYS,
  getInternMonthlyUsage,
} from '@/lib/internMonthlyPolicy';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/leave/intern-policy?employeeId=INT004&month=2026-12
 * The intern's monthly leave / WFH usage, the intern leave types, internship dates and extension history.
 * Regular employees get { isIntern: false }.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const perm = checkPermissions(auth);
    if (!perm.isAllowed) {
      return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
    }

    const { searchParams } = new URL(req.url);
    const requested = (searchParams.get('employeeId') || '').trim();
    const monthParam = (searchParams.get('month') || '').trim();
    const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : getISTDateString(new Date()).slice(0, 7);

    const targetEmpId = auth.role === 'EMPLOYEE' ? auth.employeeId : requested || auth.employeeId;
    if (!targetEmpId) {
      return NextResponse.json({ success: true, data: { isIntern: false } });
    }

    const { db } = await connectToDatabase();
    const orgId = auth.organizationId;
    const employee: any = await db.collection('employees').findOne({ organizationId: orgId, employeeId: targetEmpId });
    if (!employee) {
      return NextResponse.json({ success: false, message: 'Employee not found.' }, { status: 404 });
    }

    // A manager sees only their own team
    if (auth.role === 'MANAGER' && targetEmpId !== auth.employeeId) {
      const inTeam = employee.managerId === auth.employeeId || employee.reportingTo === auth.employeeId;
      if (!inTeam) {
        return NextResponse.json({ success: false, message: 'You can only view your own team.' }, { status: 403 });
      }
    }

    if (!isInternRecord(employee)) {
      return NextResponse.json({ success: true, data: { isIntern: false, employeeId: targetEmpId } });
    }

    const usage = await getInternMonthlyUsage(db, orgId, targetEmpId, month);
    const internship = employee.internship && typeof employee.internship === 'object' ? employee.internship : {};
    const extensions = Array.isArray(internship.extensions) ? internship.extensions : [];

    return NextResponse.json({
      success: true,
      data: {
        isIntern: true,
        employeeId: targetEmpId,
        month,
        usage,
        rules: {
          leaveLimit: INTERN_MONTHLY_LEAVE_LIMIT,
          leaveExtensionDays: INTERN_LEAVE_EXTENSION_DAYS,
          wfhLimit: INTERN_MONTHLY_WFH_LIMIT,
          wfhExtensionDays: INTERN_WFH_EXTENSION_DAYS,
        },
        leaveTypes: INTERN_LEAVE_TYPES,
        internship: {
          startDate: internship.startDate || null,
          endDate: internship.endDate || null,
          extendedEndDate: internship.extendedEndDate || null,
          totalExtensionDays: totalExtensionDays(extensions),
          extensions: extensions
            .map((e: any) => ({
              days: Math.max(0, (Number(e.days) || 0) - (Number(e.waivedDays) || 0)),
              reason: String(e.reason || ''),
              sourceType: String(e.sourceType || ''),
              sourceId: String(e.sourceId || ''),
              newEndDate: e.newEndDate || null,
              createdAt: e.createdAt || null,
            }))
            .reverse(),
        },
      },
    });
  } catch (error: any) {
    console.error('Error in GET /api/v1/leave/intern-policy:', error);
    return NextResponse.json({ success: false, message: 'Failed to load the intern leave rules.' }, { status: 500 });
  }
}
