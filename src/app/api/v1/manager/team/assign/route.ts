import { lockReportingChanges, reportingBusyMessage, endsTeamAssignment, reportingLine, reportingLoopMessage } from '@/lib/reportingHierarchy';
import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { logAuditEvent } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  let releaseReporting: (() => Promise<void>) | null = null;
  try {
    const auth = await getAuthContext(req);
    const perm = checkPermissions(auth);
    if (!perm.isAllowed) {
      return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
    }

    if (auth.role === 'EMPLOYEE') {
      return NextResponse.json(
        { success: false, message: 'Access Denied: Manager authorization required.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { employeeId, employeeIds } = body;

    const targetEmpIds: string[] = [];
    if (Array.isArray(employeeIds) && employeeIds.length > 0) {
      targetEmpIds.push(...employeeIds);
    } else if (employeeId) {
      targetEmpIds.push(employeeId);
    }

    if (!targetEmpIds.length || targetEmpIds.some(id => typeof id !== 'string' || !id.trim())) {
      return NextResponse.json(
        { success: false, message: 'At least one employeeId is required.' },
        { status: 400 }
      );
    }

    const { db } = await connectToDatabase();
    const orgId = auth.organizationId;
    const managerEmpId = auth.employeeId || auth.userId;

    releaseReporting = await lockReportingChanges(db, orgId);
    if (!releaseReporting) return NextResponse.json({ success: false, message: reportingBusyMessage }, { status: 409 });

    const manager = await db.collection('employees').findOne(
      { organizationId: orgId, employeeId: managerEmpId },
      { projection: { status: 1, employmentStatus: 1 } },
    );
    if (endsTeamAssignment(manager?.status || manager?.employmentStatus)) {
      return NextResponse.json({ success: false, message: 'Inactive managers cannot add team members.' }, { status: 409 });
    }

    // Check the whole batch by canonical employee ID before changing any reporting lines.
    const targets = await db.collection('employees').find({
      organizationId: orgId,
      $or: [{ employeeId: { $in: targetEmpIds } }, { id: { $in: targetEmpIds } }],
    }, { projection: { employeeId: 1 } }).toArray();
    const filteredTargetIds = targets.map(person => person.employeeId || person._id.toString());
    if (!filteredTargetIds.length) {
      return NextResponse.json({ success: false, message: 'No matching team members found.' }, { status: 400 });
    }
    const ancestors = await reportingLine(db, orgId, managerEmpId);
    if (filteredTargetIds.some(id => ancestors.has(id))) {
      return NextResponse.json({ success: false, message: reportingLoopMessage }, { status: 409 });
    }

    const now = new Date();
    const result = await db.collection('employees').updateMany(
      { organizationId: orgId, _id: { $in: targets.map(person => person._id) } },
      { $set: { manager: managerEmpId, managerId: managerEmpId, reportingTo: managerEmpId, updatedAt: now } },
    );

    // Also sync in users collection if exists
    await db.collection('users').updateMany(
      {
        organizationId: orgId,
        employeeId: { $in: filteredTargetIds },
      },
      {
        $set: {
          managerId: managerEmpId,
          reportingTo: managerEmpId,
          updatedAt: now,
        },
      }
    );

    await logAuditEvent(req, 'ASSIGN_TEAM_MEMBER', {
      employeeId: managerEmpId,
      details: {
        managerId: managerEmpId,
        assignedEmployees: filteredTargetIds,
        modifiedCount: result.modifiedCount,
      },
    });

    return NextResponse.json({
      success: true,
      message: `Successfully added ${result.modifiedCount} employee(s) to your team.`,
      data: { modifiedCount: result.modifiedCount },
    });
  } catch (error: any) {
    console.error('Error assigning team members:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to assign team member.' },
      { status: 500 }
    );
  } finally {
    await releaseReporting?.();
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const perm = checkPermissions(auth);
    if (!perm.isAllowed) {
      return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
    }

    if (auth.role === 'EMPLOYEE') {
      return NextResponse.json(
        { success: false, message: 'Access Denied: Manager authorization required.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    let employeeId = searchParams.get('employeeId')?.trim();

    if (!employeeId) {
      try {
        const body = await req.json();
        employeeId = body.employeeId?.trim();
      } catch {
        // empty body ok
      }
    }

    if (!employeeId) {
      return NextResponse.json(
        { success: false, message: 'Employee ID is required to remove from team.' },
        { status: 400 }
      );
    }

    const { db } = await connectToDatabase();
    const orgId = auth.organizationId;
    const managerEmpId = auth.employeeId || auth.userId;

    // Verify employee belongs to this manager or caller is HR/Admin
    const filter: any = {
      organizationId: orgId,
      $or: [{ employeeId }, { id: employeeId }],
    };

    if (auth.role === 'MANAGER') {
      filter.$and = [
        {
          $or: [
            { managerId: managerEmpId },
            { reportingTo: managerEmpId },
          ],
        },
      ];
    }

    const now = new Date();

    const emp = await db.collection('employees').findOne(filter);
    if (!emp && auth.role === 'MANAGER') {
      return NextResponse.json(
        { success: false, message: 'Member not found in your team.' },
        { status: 404 }
      );
    }

    const result = await db.collection('employees').updateOne(
      { organizationId: orgId, employeeId: emp?.employeeId || employeeId },
      {
        $set: {
          manager: null,
          managerId: null,
          reportingTo: null,
          updatedAt: now,
        },
      }
    );

    // Also update users collection
    await db.collection('users').updateOne(
      { organizationId: orgId, employeeId: emp?.employeeId || employeeId },
      {
        $set: {
          managerId: null,
          reportingTo: null,
          updatedAt: now,
        },
      }
    );

    await logAuditEvent(req, 'UNASSIGN_TEAM_MEMBER', {
      employeeId: managerEmpId,
      details: {
        managerId: managerEmpId,
        removedEmployeeId: employeeId,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Employee successfully removed from your team.',
    });
  } catch (error: any) {
    console.error('Error removing team member:', error);
    return NextResponse.json(
      { success: false, message: 'Failed to remove member from team.' },
      { status: 500 }
    );
  }
}

