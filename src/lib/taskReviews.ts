import { getTaskReportingManager } from '@/lib/taskReporting';
import { ObjectId, type Db, type Document, type UpdateFilter } from 'mongodb';
import { getISTDateString } from '@/lib/dateUtils';
import { createNotification } from '@/lib/notifications/notificationService';
import type { TaskReview, TaskStatus, TaskUpdateItem } from '@/types/dailyTasks';

interface TaskOwner {
  organizationId: string;
  employeeId: string;
  userId: string;
  name?: string;
}

interface TaskDocument extends Document {
  title: string;
  review?: TaskReview;
}

export async function updateEmployeeTask(
  db: Db,
  taskId: ObjectId,
  owner: TaskOwner,
  status: TaskStatus | undefined,
  updatedAt: Date,
  update: UpdateFilter<Document>,
): Promise<{ review?: TaskReview } | null> {
  const tasks = db.collection<TaskDocument>('daily_tasks');
  const filter = { _id: taskId, organizationId: owner.organizationId, employeeId: owner.employeeId };
  if (status !== 'Done') {
    return tasks.findOneAndUpdate(filter, status ? { ...update, $unset: { review: '' } } : update, {
      returnDocument: 'after',
      projection: { review: 1 },
    });
  }

  const review: TaskReview = {
    submissionId: new ObjectId().toHexString(),
    status: 'PENDING',
    completedDate: getISTDateString(updatedAt),
  };
  const completedTask = await tasks.findOneAndUpdate(
    { ...filter, $or: [{ status: { $ne: 'Done' } }, { review: { $exists: false } }] },
    { ...update, $set: { ...update.$set, review } },
  );
  if (!completedTask) {
    return tasks.findOneAndUpdate({ ...filter, status: 'Done' }, update, {
      returnDocument: 'after',
      projection: { review: 1 },
    });
  }

  try {
    const recipientId = await getTaskReportingManager(db, owner.organizationId, owner.employeeId, owner.userId);
    if (recipientId) await createNotification({
      organizationId: owner.organizationId,
      recipientType: 'MANAGER',
      recipientId,
      eventId: `task-review:${review.submissionId}`,
      eventType: 'task_review_requested',
      category: 'SYSTEM',
      title: 'Task ready for review',
      message: `${owner.name || 'Your team member'} completed "${completedTask.title}".`,
      actionUrl: '/manager/daily-tasks',
    });
  } catch (error) {
    console.error('Failed to send task review notification', error);
  }
  return { review };
}

export async function applyWorkReportTaskUpdates(
  db: Db,
  items: TaskUpdateItem[],
  owner: TaskOwner,
  updatedAt: Date,
): Promise<void> {
  for (const { taskId, status } of items) {
    if (ObjectId.isValid(taskId)) {
      await updateEmployeeTask(db, new ObjectId(taskId), owner, status, updatedAt, { $set: { status, updatedAt } });
    }
  }
}
