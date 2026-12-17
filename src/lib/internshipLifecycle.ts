import type { Db } from 'mongodb';
import { isCompletedIntern } from '@/lib/employmentType';

/**
 * Keeps the stored employee status aligned with the calculated internship phase.
 * Completed interns remain visible in the Interns module, but become Inactive so
 * attendance alerts, check-in and payroll do not treat them as active staff.
 */
export async function deactivateCompletedInterns(
  db: Db,
  organizationId: string,
  today: string,
): Promise<number> {
  if (!organizationId || !today) return 0;

  const candidates = await db.collection('employees').find({
    organizationId,
    $or: [
      { employmentType: { $regex: '^\\s*intern(ship)?\\s*$', $options: 'i' } },
      { role: { $regex: '^\\s*intern(ship)?\\s*$', $options: 'i' } },
      { status: { $regex: '^\\s*intern\\s*$', $options: 'i' } },
    ],
  }, { projection: { _id: 1, employmentType: 1, role: 1, status: 1, employmentStatus: 1, internship: 1 } }).toArray();

  const completedIds = candidates
    .filter((employee) => isCompletedIntern(employee as any, today))
    .map((employee) => employee._id);

  if (!completedIds.length) return 0;

  const result = await db.collection('employees').updateMany(
    { organizationId, _id: { $in: completedIds } },
    {
      $set: {
        status: 'Inactive',
        employmentStatus: 'Completed',
        updatedAt: new Date(),
      },
    },
  );

  return result.modifiedCount;
}
