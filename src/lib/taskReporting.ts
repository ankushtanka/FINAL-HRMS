import type { Db } from 'mongodb';

export const unassignedReviewRoles = ['HR', 'ADMIN'] as const;

export async function getUnassignedTaskEmployees(db: Db, organizationId: string) {
  return db.collection('employees').find({
    organizationId,
    managerId: { $in: [null, /^\s*$/] },
    reportingTo: { $in: [null, /^\s*$/] },
  }, { projection: { employeeId: 1, name: 1, firstName: 1, lastName: 1, designation: 1 } }).toArray();
}

export async function getTaskReportingManager(db: Db, organizationId: string, employeeId: string, userId?: string) {
  const employee = await db.collection('employees').findOne(
    { organizationId, ...(userId ? { $or: [{ employeeId }, { userId }] } : { employeeId }) },
    { projection: { managerId: 1, reportingTo: 1 } },
  );
  return [employee?.managerId, employee?.reportingTo]
    .find((id): id is string => typeof id === 'string' && Boolean(id.trim()))
    ?.trim();
}
