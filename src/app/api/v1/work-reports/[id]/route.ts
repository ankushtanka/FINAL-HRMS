import { getUnassignedTaskEmployees, unassignedReviewRoles } from '@/lib/taskReporting';
import { NextRequest, NextResponse } from 'next/server';
import { ObjectId } from 'mongodb';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
  if (auth.role === 'EMPLOYEE') {
    return NextResponse.json({ success: false, message: 'Manager access required.' }, { status: 403 });
  }
  if (!ObjectId.isValid(params.id)) return NextResponse.json({ success: false, message: 'Invalid report id.' }, { status: 400 });

  const body = await req.json();
  const { db } = await connectToDatabase();
  const filter: Record<string, any> = { _id: new ObjectId(params.id), organizationId: auth.organizationId };
  if (new URL(req.url).searchParams.get('unassignedReview') === '1') {
    const access = checkPermissions(auth, [...unassignedReviewRoles]);
    if (!access.isAllowed) return NextResponse.json({ success: false, message: access.message }, { status: access.statusCode });
    const employees = await getUnassignedTaskEmployees(db, auth.organizationId);
    filter.employeeId = { $in: employees.map(employee => employee.employeeId || String(employee._id)) };
    filter.reviewStatus = { $ne: 'REVIEWED' };
  } else if (auth.role === 'MANAGER') {
    const managerId = auth.employeeId || auth.userId;
    const members = await db.collection('employees').find(
      { organizationId: auth.organizationId, $or: [{ managerId }, { reportingTo: managerId }] },
      { projection: { employeeId: 1 } }
    ).toArray();
    filter.employeeId = { $in: members.map((member: any) => member.employeeId || String(member._id)) };
  }

  const updateFields: Record<string, any> = { updatedAt: new Date() };
  if (typeof body.managerComment === 'string') updateFields.managerComment = body.managerComment.trim();
  if (body.markReviewed === true) {
    updateFields.reviewStatus = 'REVIEWED';
    updateFields.reviewedAt = new Date();
    updateFields.reviewedBy = auth.employeeId || auth.userId;
  }
  if (Object.keys(updateFields).length === 1) {
    return NextResponse.json({ success: false, message: 'No report changes provided.' }, { status: 400 });
  }
  const result = await db.collection('daily_work_reports').updateOne(filter, { $set: updateFields });
  return result.matchedCount
    ? NextResponse.json({ success: true })
    : NextResponse.json({ success: false, message: 'Work report not found.' }, { status: 404 });
}
