import { validateFileMagicBytes } from '@/lib/fileValidation';
import { uploadFileToGridFS } from '@/lib/mongodb';
import { TASK_ATTACHMENT_MAX_BYTES, type TaskAttachment } from '@/types/dailyTasks';

export const TASK_ATTACHMENT_BUCKET = 'taskAttachments';

const mimeTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

export async function readTaskRequest(request: Request): Promise<{ body: any; file: File | null } | null> {
  try {
    if (!request.headers.get('content-type')?.includes('multipart/form-data')) {
      const body = await request.json();
      return body && typeof body === 'object' && !Array.isArray(body) ? { body, file: null } : null;
    }
    const form = await request.formData();
    const payload = form.get('payload');
    const file = form.get('attachment');
    if (typeof payload !== 'string' || typeof file === 'string' || form.getAll('attachment').length > 1) return null;
    const body = JSON.parse(payload);
    return body && typeof body === 'object' && !Array.isArray(body) ? { body, file } : null;
  } catch {
    return null;
  }
}

export async function saveTaskAttachment(file: File, organizationId: string, options?: { allowWordDocument?: boolean }): Promise<{ attachment: TaskAttachment } | { error: string; status: number }> {
  const extension = file.name.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase() || '';
  const mimeType = extension === '.docx' && options?.allowWordDocument
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    : mimeTypes[extension];
  if (!mimeType) return { error: options?.allowWordDocument ? 'Choose a DOCX, PDF, PNG, JPG, or WebP file.' : 'Choose a PNG, JPG, WebP, or PDF file.', status: 400 };
  if (!file.size || file.size > TASK_ATTACHMENT_MAX_BYTES) {
    return { error: 'Choose a file between 1 byte and 3 MB.', status: 400 };
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const validation = validateFileMagicBytes(buffer, file.name);
  if (!validation.valid) return { error: validation.error || 'The attachment is invalid.', status: 400 };
  const fileName = file.name.split(/[\\/]/).at(-1)!.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 180);
  try {
    const fileId = await uploadFileToGridFS(fileName, mimeType, buffer, TASK_ATTACHMENT_BUCKET, { organizationId });
    return { attachment: { fileId, fileName } };
  } catch (error) {
    console.error('[Task attachment] Could not store file in GridFS:', error);
    return { error: 'File storage is temporarily unavailable. Your update was not sent. Please retry shortly.', status: 503 };
  }
}
