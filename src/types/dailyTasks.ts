export type TaskPriority = 'Low' | 'Medium' | 'High';
export type TaskStatus = 'To Do' | 'In Progress' | 'Done';
export type TaskRecurrence = 'One-time' | 'Daily';
export type ReportReviewStatus = 'PENDING' | 'REVIEWED' | 'MISSING';
export type TaskReviewDecision = 'approve' | 'requestChanges';

export const TASK_ATTACHMENT_ACCEPT = '.png,.jpg,.jpeg,.webp,.pdf';
export const TASK_ATTACHMENT_MAX_BYTES = 3 * 1024 * 1024;

export interface TaskAttachment {
  fileId: string;
  fileName: string;
}

export interface TaskReview {
  submissionId: string;
  status: 'PENDING' | 'REVIEWED' | 'CHANGES_REQUESTED';
  completedDate: string;
  managerComment?: string;
}

export interface TaskChangeRequest {
  message: string;
  date: string;
}

export interface DailyTask {
  _id?: string;
  organizationId: string;
  employeeId: string;
  assignedBy: string;
  title: string;
  description?: string;
  attachment?: TaskAttachment;
  priority: TaskPriority;
  dueDate: string;
  recurrence: TaskRecurrence;
  recurrenceTemplateId?: string;
  recurrenceDate?: string;
  status: TaskStatus;
  review?: TaskReview;
  requestedChanges?: TaskChangeRequest;
  notes?: string;
  progressUpdates?: TaskProgressUpdate[];
  isBlocked?: boolean;
  blockerReason?: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface TaskUpdateItem {
  taskId: string;
  taskTitle: string;
  status: TaskStatus;
  note: string;
}

export interface TaskProgressUpdate {
  message: string;
  attachment?: TaskAttachment;
  createdAt: Date | string;
  employeeId?: string;
  employeeName?: string;
  replies?: TaskProgressReply[];
}

export interface TaskProgressReply {
  id: string;
  message: string;
  attachment?: TaskAttachment;
  managerName: string;
  createdAt: Date | string;
}

export interface DailyWorkReport {
  _id?: string;
  organizationId: string;
  employeeId: string;
  managerId?: string;
  date: string;
  attendanceId?: string;
  clockIn?: string;
  clockOut?: string;
  hours: number;
  taskUpdates: TaskUpdateItem[];
  extraWork: string[];
  blockers: string;
  submittedAt: Date | string;
  reviewStatus: ReportReviewStatus;
  managerComment: string;
  reviewedAt?: Date | string;
}

export function validateWorkReportPayload(
  taskUpdates: TaskUpdateItem[] = [],
  extraWork: string[] = []
): string | null {
  const hasTaskProgress = taskUpdates.some(
    (item) => item.note?.trim().length > 0 || item.status === 'Done' || item.status === 'In Progress'
  );
  const hasExtraWork = extraWork.some((line) => line.trim().length > 0);
  return hasTaskProgress || hasExtraWork
    ? null
    : 'Please update at least one assigned task or add a summary of what you worked on today before clocking out.';
}
