import { getTaskReportingManager, getUnassignedTaskEmployees, unassignedReviewRoles } from '@/lib/taskReporting';
import { NextRequest, NextResponse } from 'next/server';
import { escapeHtml } from '@/lib/email';
import { sendEmail } from '@/lib/mailer';
import { ObjectId, type Document } from 'mongodb';
import { connectToDatabase, deleteFileFromGridFS, getFileStreamFromGridFS } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { getISTDateString } from '@/lib/dateUtils';
import { createNotification } from '@/lib/notifications/notificationService';
import { updateEmployeeTask } from '@/lib/taskReviews';
import { readTaskRequest, saveTaskAttachment, TASK_ATTACHMENT_BUCKET } from '@/lib/taskAttachments';
import type { TaskProgressReply, TaskProgressUpdate, TaskReview } from '@/types/dailyTasks';

export const dynamic = 'force-dynamic';

async function getManagerTeamIds(db: any, organizationId: string, managerId: string) {
  const members = await db.collection('employees').find(
    { organizationId, $or: [{ managerId }, { reportingTo: managerId }] },
    { projection: { employeeId: 1 } }
  ).toArray();
  return members.map((member: any) => member.employeeId || String(member._id));
}

export async function GET(req: NextRequest) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });

  const { db } = await connectToDatabase();
  const { searchParams } = new URL(req.url);
  const employeeIdParam = searchParams.get('employeeId');
  const query: Record<string, any> = { organizationId: auth.organizationId };
  const dueDate = searchParams.get('date');
  if (auth.role === 'EMPLOYEE') {
    query.employeeId = auth.employeeId || auth.userId;
  } else if (auth.role === 'MANAGER') {
    const ids = await getManagerTeamIds(db, auth.organizationId, auth.employeeId || auth.userId);
    query.employeeId = employeeIdParam && ids.includes(employeeIdParam) ? employeeIdParam : { $in: ids };
  } else if (employeeIdParam) {
    query.employeeId = employeeIdParam;
  }

  const unassigned = searchParams.get('unassignedReview') === '1';
  let employees;
  if (unassigned) {
    const access = checkPermissions(auth, [...unassignedReviewRoles]);
    if (!access.isAllowed) return NextResponse.json({ success: false, message: access.message }, { status: access.statusCode });
    employees = await getUnassignedTaskEmployees(db, auth.organizationId);
    if (!searchParams.has('fileId') && searchParams.get('reviews') !== '1') {
      return NextResponse.json({ success: false, message: 'Review or attachment required.' }, { status: 400 });
    }
    query.employeeId = { $in: employees.map(employee => employee.employeeId || String(employee._id)) };
  }

  const validDate = dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null;
  const taskCollection = db.collection('daily_tasks');

  if (searchParams.has('fileId')) {
    const fileId = searchParams.get('fileId') || '';
    const taskId = searchParams.get('taskId') || '';
    const notFound = () => NextResponse.json({ success: false, message: 'Attachment not found.' }, { status: 404 });
    if (!ObjectId.isValid(fileId) || !ObjectId.isValid(taskId)) return notFound();
    const task = await taskCollection.findOne({
      ...query,
      _id: new ObjectId(taskId),
      $or: [
        { 'attachment.fileId': fileId },
        { 'progressUpdates.attachment.fileId': fileId },
        { 'progressUpdates.replies.attachment.fileId': fileId },
      ],
    }, { projection: { _id: 1 } });
    if (!task) return notFound();
    const file = await getFileStreamFromGridFS(fileId, TASK_ATTACHMENT_BUCKET);
    if (!file) return notFound();
    const preview = searchParams.get('preview') === '1' &&
      ['image/png', 'image/jpeg', 'image/webp'].includes(file.contentType);
    const encodedName = encodeURIComponent(Buffer.from(file.filename).toString('utf8')).replace(/'/g, '%27');
    return new NextResponse(file.stream, {
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `${preview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedName}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  if (searchParams.get('reviews') === '1') {
    const access = checkPermissions(auth, unassigned ? [...unassignedReviewRoles] : 'MANAGER');
    if (!access.isAllowed) {
      return NextResponse.json({ success: false, message: access.message }, { status: access.statusCode });
    }
    const reviews = await taskCollection.find({
      ...query,
      $or: [
        { status: 'Done', 'review.status': 'PENDING' },
        { status: 'Done', 'review.status': 'REVIEWED', 'review.completedDate': validDate || getISTDateString() },
        { status: { $ne: 'Done' }, requestedChanges: { $exists: true } },
      ],
    }).sort({ 'review.completedDate': -1, updatedAt: -1 }).toArray();
    return NextResponse.json({ success: true, data: reviews, employees });
  }

  // A recurring task is a template. Create one independent task instance per current day so an
  // unfinished one-time task carries forward, while a Daily task starts fresh each day.
  if (validDate === getISTDateString()) {
    const templates = await taskCollection.find({
      ...query,
      recurrence: 'Daily',
      recurrenceTemplateId: { $exists: false },
      dueDate: { $lte: validDate },
    }).toArray();
    const now = new Date();
    for (const template of templates) {
      await taskCollection.updateOne(
        {
          organizationId: auth.organizationId,
          employeeId: template.employeeId,
          recurrenceTemplateId: template._id,
          recurrenceDate: validDate,
        },
        {
          $setOnInsert: {
            organizationId: template.organizationId,
            employeeId: template.employeeId,
            assignedBy: template.assignedBy,
            title: template.title,
            description: template.description || '',
            ...(template.attachment ? { attachment: template.attachment } : {}),
            priority: template.priority,
            dueDate: validDate,
            recurrence: 'Daily',
            recurrenceTemplateId: template._id,
            recurrenceDate: validDate,
            status: 'To Do',
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    }
  }

  let taskQuery: Record<string, any>;
  if (validDate) {
    const includeOverdue = searchParams.get('includeOverdue') === '1';
    taskQuery = {
      ...query,
      $or: [
        { recurrence: 'Daily', recurrenceDate: validDate },
        { recurrence: { $ne: 'Daily' }, dueDate: validDate },
        ...(includeOverdue ? [
          { recurrence: { $ne: 'Daily' }, dueDate: { $lt: validDate }, status: { $ne: 'Done' } },
          { dueDate: { $lt: validDate }, status: 'Done', 'review.completedDate': validDate },
          { dueDate: { $lt: validDate }, status: { $ne: 'Done' }, requestedChanges: { $exists: true } },
        ] : []),
      ],
    };
  } else {
    // Manager lists show recurring templates, not every historical daily occurrence.
    taskQuery = { ...query, recurrenceTemplateId: { $exists: false } };
  }

  const tasks = await taskCollection.find(taskQuery).sort({ createdAt: -1 }).toArray();
  const assignerIds = Array.from(new Set(tasks.map((task: any) => String(task.assignedBy || '')).filter(Boolean)));
  const nameById = new Map<string, string>();
  if (assignerIds.length) {
    const people = await db.collection('employees').find(
      { organizationId: auth.organizationId, employeeId: { $in: assignerIds } },
      { projection: { employeeId: 1, name: 1, firstName: 1, lastName: 1 } }
    ).toArray();
    for (const person of people) {
      nameById.set(String(person.employeeId), person.name || `${person.firstName || ''} ${person.lastName || ''}`.trim());
    }
  }
  const data = tasks.map((task: any) => ({
    ...task,
    assignedByName: nameById.get(String(task.assignedBy)) || (task.selfAssigned ? 'Self' : 'Manager'),
  }));
  return NextResponse.json({ success: true, data });
}

export async function POST(req: NextRequest) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
  const request = await readTaskRequest(req);
  if (!request) return NextResponse.json({ success: false, message: 'Invalid task request.' }, { status: 400 });
  const { body, file } = request;
  if (auth.role === 'EMPLOYEE') {
    if (file) return NextResponse.json({ success: false, message: 'Attach files to a progress update.' }, { status: 400 });
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const dueDate = typeof body.dueDate === 'string' ? body.dueDate : '';
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      return NextResponse.json({ success: false, message: 'title and a valid dueDate are required.' }, { status: 400 });
    }
    const { db } = await connectToDatabase();
    const now = new Date();
    const doc = {
      organizationId: auth.organizationId,
      employeeId: auth.employeeId || auth.userId,
      assignedBy: auth.employeeId || auth.userId,
      selfAssigned: true,
      title,
      description: typeof body.description === 'string' ? body.description.trim() : '',
      priority: ({ low: 'Low', medium: 'Medium', high: 'High' } as Record<string, string>)[body.priority] || 'Medium',
      estimatedHours: Number(body.estimatedHours) > 0 ? Number(body.estimatedHours) : 1,
      dueDate,
      recurrence: 'One-time',
      status: 'To Do',
      createdAt: now,
      updatedAt: now,
    };
    const result = await db.collection('daily_tasks').insertOne(doc);
    return NextResponse.json({ success: true, data: { ...doc, _id: result.insertedId } }, { status: 201 });
  }
  const employeeIds: string[] = Array.isArray(body.employeeIds)
    ? body.employeeIds.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id.trim()))
    : typeof body.employeeId === 'string' ? [body.employeeId] : [];
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const dueDate = typeof body.dueDate === 'string' ? body.dueDate : '';
  if (!employeeIds.length || !title || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return NextResponse.json({ success: false, message: 'employeeIds, title, and a valid dueDate are required.' }, { status: 400 });
  }

  const { db } = await connectToDatabase();
  const now = new Date();
  const orgId = auth.organizationId;
  const permittedIds = auth.role === 'MANAGER'
    ? await getManagerTeamIds(db, orgId, auth.employeeId || auth.userId)
    : null;
  const selectedIds = Array.from(new Set(employeeIds)).filter((id) => !permittedIds || permittedIds.includes(id));
  if (!selectedIds.length) return NextResponse.json({ success: false, message: 'No valid team members selected.' }, { status: 400 });

  const uploaded = file ? await saveTaskAttachment(file, orgId) : null;
  if (uploaded && 'error' in uploaded) {
    return NextResponse.json({ success: false, message: uploaded.error }, { status: uploaded.status });
  }
  const docs = selectedIds.map((employeeId) => ({
    organizationId: orgId,
    employeeId,
    assignedBy: auth.employeeId || auth.userId,
    title,
    description: typeof body.description === 'string' ? body.description.trim() : '',
    ...(uploaded ? { attachment: uploaded.attachment } : {}),
    priority: ['Low', 'Medium', 'High'].includes(body.priority) ? body.priority : 'Medium',
    dueDate,
    recurrence: body.recurrence === 'Daily' ? 'Daily' : 'One-time',
    status: 'To Do',
    createdAt: now,
    updatedAt: now,
  }));
  const { insertedIds } = await db.collection('daily_tasks').insertMany(docs);
  const actionUrl = '/employee/daily-tasks';
  const notifications = Promise.allSettled(selectedIds.map((employeeId) => createNotification({
    organizationId: orgId,
    recipientType: 'EMPLOYEE',
    recipientId: employeeId,
    eventType: 'task_assigned',
    category: 'SYSTEM',
    title: 'New Daily Task Assigned',
    message: `${title} (Due: ${dueDate})`,
    actionUrl,
  })));
  const emails = (async () => {
    const recipients = await db.collection('employees').find(
      { organizationId: orgId, employeeId: { $in: selectedIds } },
      { projection: { employeeId: 1, email: 1 } },
    ).toArray();
    const emailByEmployee = new Map(recipients.map(member => [member.employeeId, member.email]));
    const deployedHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL ||
      (deployedHost ? `https://${deployedHost}` : 'http://localhost:3000');
    const taskUrl = new URL(actionUrl, appUrl).href;
    const assignedBy = auth.name || auth.employeeId || 'Your manager';
    const subject = 'New Daily Task Assigned';

    await Promise.all(selectedIds.map(async (employeeId, index) => {
      const email = emailByEmployee.get(employeeId);
      try {
        if (typeof email !== 'string' || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email.trim())) {
          throw new Error('Registered work email is missing or invalid.');
        }
        const delivery = await sendEmail({
          to: email,
          subject,
          text: `You have a new task assigned.\n\nTask: ${title}\nDue date: ${dueDate}\nAssigned by: ${assignedBy}\n\nOpen Daily Tasks: ${taskUrl}`,
          html: `<h2>${subject}</h2><p>You have a new task assigned.</p><p><strong>Task:</strong> ${escapeHtml(title)}<br><strong>Due date:</strong> ${escapeHtml(dueDate)}<br><strong>Assigned by:</strong> ${escapeHtml(assignedBy)}</p><p><a href="${escapeHtml(taskUrl)}" style="display:inline-block;background:#c2410c;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;">Open Daily Tasks</a></p>`,
        });
        if (!delivery.success) throw new Error(delivery.error || 'SMTP delivery failed.');
      } catch (error) {
        console.error('Task assignment email failed', { organizationId: orgId, employeeId, taskId: insertedIds[index], error });
      }
    }));
  })().catch(error => {
    console.error('Unable to prepare task assignment emails', { organizationId: orgId, taskIds: Object.values(insertedIds), error });
  });
  await Promise.all([notifications, emails]);
  return NextResponse.json({ success: true, data: docs }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
  const request = await readTaskRequest(req);
  if (!request) return NextResponse.json({ success: false, message: 'Invalid task update.' }, { status: 400 });
  const { body, file } = request;
  const { taskId, status } = body;
  const progressMessage = typeof body.progressMessage === 'string' ? body.progressMessage.trim() : '';
  if (file && body.progressReply === undefined && (auth.role !== 'EMPLOYEE' || body.reviewSubmissionId !== undefined)) {
    return NextResponse.json({ success: false, message: 'Files can be attached to progress updates and manager replies.' }, { status: 400 });
  }
  if (body.progressMessage !== undefined && (typeof body.progressMessage !== 'string' || (!file && !progressMessage) || progressMessage.length > 3000)) {
    return NextResponse.json({ success: false, message: 'Add an attachment or a progress message of up to 3000 characters.' }, { status: 400 });
  }
  if (typeof taskId !== 'string' || !ObjectId.isValid(taskId)) {
    return NextResponse.json({ success: false, message: 'Invalid taskId.' }, { status: 400 });
  }
  if (body.progressReply !== undefined) {
    if (auth.role !== 'MANAGER') {
      return NextResponse.json({ success: false, message: 'Manager access required.' }, { status: 403 });
    }
    const { updateIndex, message } = body.progressReply ?? {};
    const replyText = typeof message === 'string' ? message.trim() : '';
    if (!Number.isSafeInteger(updateIndex) || updateIndex < 0 || (!replyText && !file) || replyText.length > 3000) {
      return NextResponse.json({ success: false, message: 'Add an attachment or enter a reply of up to 3000 characters.' }, { status: 400 });
    }
    const { db } = await connectToDatabase();
    const tasks = db.collection('daily_tasks');
    // Progress updates are only appended, so their indexes also work for older updates.
    const updatePath = `progressUpdates.${updateIndex}`;
    const filter = { _id: new ObjectId(taskId), organizationId: auth.organizationId, [updatePath]: { $exists: true } };
    const task = await tasks.findOne(filter, { projection: { employeeId: 1, title: 1, dueDate: 1, recurrenceDate: 1 } });
    const managerId = auth.employeeId || auth.userId;
    if (!task || await getTaskReportingManager(db, auth.organizationId, task.employeeId) !== managerId) {
      return NextResponse.json({ success: false, message: 'Progress update not found in your team.' }, { status: 404 });
    }
    const uploaded = file ? await saveTaskAttachment(file, auth.organizationId, { allowWordDocument: true }) : null;
    if (uploaded && 'error' in uploaded) {
      return NextResponse.json({ success: false, message: uploaded.error }, { status: uploaded.status });
    }
    const reply: TaskProgressReply = {
      id: new ObjectId().toHexString(),
      message: replyText,
      ...(uploaded ? { attachment: uploaded.attachment } : {}),
      managerName: auth.name || 'Manager',
      createdAt: new Date(),
    };
    const appendReply: Document = { $push: { [`${updatePath}.replies`]: reply } };
    const result = await tasks.updateOne({ ...filter, employeeId: task.employeeId }, appendReply);
    if (!result.modifiedCount) {
      if (uploaded) await deleteFileFromGridFS(uploaded.attachment.fileId, TASK_ATTACHMENT_BUCKET);
      return NextResponse.json({ success: false, message: 'Progress update no longer exists.' }, { status: 404 });
    }
    try {
      const params = new URLSearchParams({
        attach: taskId,
        update: String(updateIndex),
        reply: reply.id,
        date: task.recurrenceDate || task.dueDate || getISTDateString(),
      });
      await createNotification({
        organizationId: auth.organizationId,
        recipientType: 'EMPLOYEE',
        recipientId: task.employeeId,
        eventId: `task-progress-reply:${reply.id}`,
        eventType: 'task_progress_reply',
        category: 'SYSTEM',
        title: 'Manager replied to your task update',
        message: task.title,
        actionUrl: `/employee/daily-tasks?${params}`,
      });
    } catch (error) {
      console.error('Failed to notify employee of progress reply', error);
    }
    return NextResponse.json({ success: true, reply });
  }
  if (body.reviewSubmissionId !== undefined) {
    const unassigned = new URL(req.url).searchParams.get('unassignedReview') === '1';
    const access = checkPermissions(auth, unassigned ? [...unassignedReviewRoles] : 'MANAGER');
    if (!access.isAllowed) {
      return NextResponse.json({ success: false, message: access.message }, { status: access.statusCode });
    }
    const { reviewSubmissionId, managerComment, decision = 'approve' } = body;
    if (typeof reviewSubmissionId !== 'string' || !ObjectId.isValid(reviewSubmissionId) ||
        typeof managerComment !== 'string' || managerComment.length > 3000 ||
        !['approve', 'requestChanges'].includes(decision)) {
      return NextResponse.json({ success: false, message: 'Invalid review. Feedback must be 3000 characters or fewer.' }, { status: 400 });
    }
    const comment = managerComment.trim();
    const requestsChanges = decision === 'requestChanges';
    if (requestsChanges && !comment) {
      return NextResponse.json({ success: false, message: 'Describe what the employee needs to change.' }, { status: 400 });
    }
    const { db } = await connectToDatabase();
    const teamIds = unassigned
      ? (await getUnassignedTaskEmployees(db, auth.organizationId)).map(employee => employee.employeeId || String(employee._id))
      : await getManagerTeamIds(db, auth.organizationId, auth.employeeId || auth.userId);
    const now = new Date();
    const task = await db.collection('daily_tasks').findOneAndUpdate({
      _id: new ObjectId(taskId),
      organizationId: auth.organizationId,
      employeeId: { $in: teamIds },
      status: 'Done',
      'review.submissionId': reviewSubmissionId,
      'review.status': 'PENDING',
    }, {
      $set: {
        'review.status': requestsChanges ? 'CHANGES_REQUESTED' : 'REVIEWED',
        'review.managerComment': comment,
        'review.reviewedAt': now,
        'review.reviewedBy': auth.employeeId || auth.userId,
        ...(requestsChanges ? {
          status: 'In Progress',
          requestedChanges: { message: comment, date: getISTDateString(now) },
        } : {}),
        updatedAt: now,
      },
    }, { returnDocument: 'after' });
    if (!task) {
      return NextResponse.json({ success: false, message: 'This task review is no longer pending.' }, { status: 409 });
    }
    if (requestsChanges) {
      try {
        await createNotification({
          organizationId: auth.organizationId,
          recipientType: 'EMPLOYEE',
          recipientId: task.employeeId,
          eventId: `task-changes:${reviewSubmissionId}`,
          eventType: 'task_changes_requested',
          category: 'SYSTEM',
          title: 'Changes requested on your task',
          message: `${task.title}: ${comment}`,
          actionUrl: '/employee/daily-tasks',
        });
      } catch (error) {
        console.error('Failed to send task changes notification', error);
      }
    }
    return NextResponse.json({ success: true, data: task });
  }

  const updates: Record<string, any> = { updatedAt: new Date() };
  if (status !== undefined) {
    if (!['To Do', 'In Progress', 'Done'].includes(status)) {
      return NextResponse.json({ success: false, message: 'Invalid task status.' }, { status: 400 });
    }
    updates.status = status;
  }
  if (body.notes !== undefined) {
    if (typeof body.notes !== 'string' || body.notes.length > 3000) {
      return NextResponse.json({ success: false, message: 'Notes must be 3000 characters or fewer.' }, { status: 400 });
    }
    updates.notes = body.notes.trim();
  }
  if (progressMessage) updates.notes = progressMessage;
  if (body.isBlocked !== undefined) {
    if (typeof body.isBlocked !== 'boolean') {
      return NextResponse.json({ success: false, message: 'isBlocked must be a boolean.' }, { status: 400 });
    }
    updates.isBlocked = body.isBlocked;
    if (!body.isBlocked) updates.blockerReason = '';
  }
  if (body.blockerReason !== undefined) {
    if (typeof body.blockerReason !== 'string' || body.blockerReason.trim().length < 3 || body.blockerReason.length > 1000) {
      return NextResponse.json({ success: false, message: 'Please provide a blocker reason (3–1000 characters).' }, { status: 400 });
    }
    updates.blockerReason = body.blockerReason.trim();
  }
  if (body.isBlocked === true && !updates.blockerReason) {
    return NextResponse.json({ success: false, message: 'A blocker reason is required.' }, { status: 400 });
  }
  if (Object.keys(updates).length === 1 && !file) {
    return NextResponse.json({ success: false, message: 'No task changes provided.' }, { status: 400 });
  }
  const filter: Record<string, any> = { _id: new ObjectId(taskId), organizationId: auth.organizationId };
  if (auth.role === 'EMPLOYEE') filter.employeeId = auth.employeeId || auth.userId;
  const { db } = await connectToDatabase();
  if (auth.role === 'MANAGER') {
    filter.employeeId = { $in: await getManagerTeamIds(db, auth.organizationId, auth.employeeId || auth.userId) };
  }
  const hasProgress = Boolean(progressMessage || file);
  const existingTask: any = (body.isBlocked === true || hasProgress) && auth.role === 'EMPLOYEE'
    ? await db.collection('daily_tasks').findOne(filter, { projection: { title: 1 } })
    : null;
  const updateOperation: Record<string, any> = { $set: updates };
  if (file && !existingTask) return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
  const uploaded = file ? await saveTaskAttachment(file, auth.organizationId) : null;
  if (uploaded && 'error' in uploaded) {
    return NextResponse.json({ success: false, message: uploaded.error }, { status: uploaded.status });
  }
  const progressUpdate: TaskProgressUpdate | undefined = hasProgress ? {
    message: progressMessage,
    ...(uploaded ? { attachment: uploaded.attachment } : {}),
    createdAt: updates.updatedAt,
    employeeId: auth.employeeId || auth.userId,
    employeeName: auth.name || 'Employee',
  } : undefined;
  if (progressUpdate) updateOperation.$push = { progressUpdates: progressUpdate };
  let review: TaskReview | undefined;
  if (auth.role === 'EMPLOYEE') {
    const task = await updateEmployeeTask(db, new ObjectId(taskId), {
      organizationId: auth.organizationId,
      employeeId: auth.employeeId || auth.userId,
      userId: auth.userId,
      name: auth.name,
    }, status, updates.updatedAt, updateOperation);
    if (!task) {
      if (uploaded) await deleteFileFromGridFS(uploaded.attachment.fileId, TASK_ATTACHMENT_BUCKET);
      return NextResponse.json({ success: false, message: 'Task not found or its status changed. Refresh and try again.' }, { status: 404 });
    }
    review = task.review;
  } else {
    if (status && status !== 'Done') updateOperation.$unset = { review: '' };
    const taskCollection = db.collection('daily_tasks');
    const completionFilter = status === 'Done'
      ? { ...filter, $or: [{ status: 'Done' }, { requestedChanges: { $exists: false } }] }
      : filter;
    const task = await taskCollection.findOneAndUpdate(completionFilter, updateOperation, {
      returnDocument: 'after',
      projection: { review: 1 },
    });
    if (!task) {
      if (status === 'Done' && await taskCollection.findOne(filter, { projection: { _id: 1 } })) {
        return NextResponse.json({ success: false, message: 'The employee needs to resubmit this task after making the requested changes.' }, { status: 409 });
      }
      return NextResponse.json({ success: false, message: 'Task not found or its status changed. Refresh and try again.' }, { status: 404 });
    }
    review = task.review;
  }
  const employeeId = auth.employeeId || auth.userId;
  if (existingTask && (hasProgress || body.isBlocked === true)) {
    try {
      const recipientId = await getTaskReportingManager(db, auth.organizationId, employeeId, auth.userId);
      const blocked = body.isBlocked === true;
      if (recipientId) await createNotification({
        organizationId: auth.organizationId,
        recipientType: 'MANAGER',
        recipientId,
        eventType: blocked ? 'task_blocked' : 'task_progress_update',
        category: 'SYSTEM',
        title: blocked ? 'Team member reported a task blocker' : 'New task progress update',
        message: blocked ? `${existingTask.title}: ${updates.blockerReason}` : `${auth.name || 'A team member'} sent an update for ${existingTask.title}.`,
        actionUrl: '/manager/daily-tasks',
      });
    } catch (error) {
      console.error('Failed to notify manager of task progress', error);
    }
  }
  return NextResponse.json({ success: true, review: review ?? null, progressUpdate });
}

export async function DELETE(req: NextRequest) {
  const auth = await getAuthContext(req);
  const perm = checkPermissions(auth);
  if (!perm.isAllowed) return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
  if (auth.role === 'EMPLOYEE') {
    return NextResponse.json({ success: false, message: 'Manager access required.' }, { status: 403 });
  }
  const taskId = new URL(req.url).searchParams.get('taskId') || '';
  if (!ObjectId.isValid(taskId)) {
    return NextResponse.json({ success: false, message: 'Invalid taskId.' }, { status: 400 });
  }
  const { db } = await connectToDatabase();
  const filter: Record<string, any> = { _id: new ObjectId(taskId), organizationId: auth.organizationId };
  if (auth.role === 'MANAGER') {
    filter.employeeId = { $in: await getManagerTeamIds(db, auth.organizationId, auth.employeeId || auth.userId) };
  }
  const taskCollection = db.collection('daily_tasks');
  const task = await taskCollection.findOne(filter, { projection: { recurrence: 1, recurrenceTemplateId: 1 } });
  if (!task) return NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
  const templateId = task.recurrenceTemplateId || (task.recurrence === 'Daily' ? task._id : null);
  if (templateId) {
    await taskCollection.deleteOne({ _id: templateId, organizationId: auth.organizationId });
    await taskCollection.deleteMany({ organizationId: auth.organizationId, recurrenceTemplateId: templateId });
    return NextResponse.json({ success: true });
  }
  const result = await taskCollection.deleteOne(filter);
  return result.deletedCount
    ? NextResponse.json({ success: true })
    : NextResponse.json({ success: false, message: 'Task not found.' }, { status: 404 });
}
