import type { Db } from 'mongodb';

export const reportingBusyMessage = 'Another reporting change is being saved. Refresh the team and try again.';

// Serialize validation and writes across app instances. MongoDB's unique _id
// makes competing upserts mutually exclusive, even on a standalone server.
export async function lockReportingChanges(db: Db, organizationId: string) {
  const locks = db.collection<{ _id: string; owner: string; expiresAt: Date }>('reporting_locks');
  const owner = crypto.randomUUID();
  try {
    await locks.updateOne(
      { _id: organizationId, expiresAt: { $lte: new Date() } },
      { $set: { owner, expiresAt: new Date(Date.now() + 120_000) } },
      { upsert: true },
    );
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000) return null;
    throw error;
  }
  return async () => {
    // Expiration recovers a lock if a worker exits without releasing it.
    await locks.deleteOne({ _id: organizationId, owner }).catch(error =>
      console.error('Could not release reporting lock', error)
    );
  };
}

export function endsTeamAssignment(status: unknown): boolean {
  return typeof status === 'string' &&
    /^(resigned|terminated|former employee|inactive|disabled|suspended)$/i.test(status.trim());
}

/** Follow both reporting fields because older profiles may have only one of them. */
export async function reportingLine(db: Db, organizationId: string, managerId: string) {
  const ids = new Set<string>();
  let layer = [managerId];
  while (layer.length) {
    for (const id of layer) ids.add(id);
    const people = await db.collection('employees').find(
      { organizationId, employeeId: { $in: layer } },
      { projection: { managerId: 1, reportingTo: 1 } },
    ).toArray();
    const next = new Set<string>();
    for (const person of people) {
      for (const parent of [person.managerId, person.reportingTo]) {
        if (typeof parent === 'string' && parent.trim() && !ids.has(parent.trim())) next.add(parent.trim());
      }
    }
    layer = [...next];
  }
  return ids;
}

/** Hide this employee and managers below them from the HR picker. */
export function excludedManagerIds(managers: Record<string, any>[], employeeId: string | null) {
  const excluded = new Set<string>();
  if (!employeeId) return excluded;

  const children = new Map<string, string[]>();
  for (const person of managers) {
    for (const parent of new Set([person.managerId, person.reportingTo])) {
      if (!parent) continue;
      const reports = children.get(parent) || [];
      reports.push(person.employeeId);
      children.set(parent, reports);
    }
  }
  const pending = [employeeId];
  while (pending.length) {
    const id = pending.pop()!;
    if (excluded.has(id)) continue;
    excluded.add(id);
    for (const child of children.get(id) || []) pending.push(child);
  }
  return excluded;
}

export const reportingLoopMessage = 'This assignment would create a reporting loop. Choose a different manager.';

export async function wouldCreateReportingLoop(
  db: Db, organizationId: string, employeeId: string, managerId: string,
) {
  if (!managerId || !employeeId) return false;
  return (await reportingLine(db, organizationId, managerId)).has(employeeId);
}

/** Clear the departing manager's direct reports only, leaving subordinate teams intact. */
export async function unassignDirectReports(db: Db, organizationId: string, managerId: string) {
  if (!organizationId || !managerId) return;
  const filter = {
    organizationId,
    $or: [
      { managerId },
      { reportingTo: managerId },
      { manager: managerId, managerId: { $in: [null, ''] }, reportingTo: { $in: [null, ''] } },
    ],
  };
  const update = { $set: { manager: '', managerId: '', reportingTo: '', updatedAt: new Date() } };
  await db.collection('employees').updateMany(filter, update);
  await db.collection('users').updateMany(filter, update);
}
