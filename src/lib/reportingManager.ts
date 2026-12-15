import { isInternRecord } from './employmentType';

export function isReportingManager(person: Record<string, unknown> | null) {
  return Boolean(person?.employeeId && !isInternRecord(person)
    && /^(manager|mgr)$/i.test(String(person.role))
    && /^active$/i.test(String(person.status || person.employmentStatus || 'Active')));
}
