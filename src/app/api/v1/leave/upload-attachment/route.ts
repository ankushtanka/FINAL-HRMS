import { NextRequest, NextResponse } from 'next/server';
import { uploadFileToGridFS } from '@/lib/mongodb';
import { getAuthContext, checkPermissions } from '@/lib/auth';
import { validateFileMagicBytes } from '@/lib/fileValidation';
import { getSafeErrorMessage } from '@/lib/errorSanitizer';

export const dynamic = 'force-dynamic';

/** Leave documents (medical slip, exam time table, ...): only these kinds, checked by their real content. */
const ALLOWED: Record<string, { detected: string; contentType: string }> = {
  '.pdf': { detected: 'PDF', contentType: 'application/pdf' },
  '.jpg': { detected: 'JPEG', contentType: 'image/jpeg' },
  '.jpeg': { detected: 'JPEG', contentType: 'image/jpeg' },
  '.png': { detected: 'PNG', contentType: 'image/png' },
  '.webp': { detected: 'WEBP', contentType: 'image/webp' },
  '.docx': { detected: 'DOCX/XLSX/ZIP', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  '.doc': { detected: 'DOC/XLS', contentType: 'application/msword' },
};

export async function POST(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const perm = checkPermissions(auth);
    if (!perm.isAllowed) {
      return NextResponse.json({ success: false, message: perm.message }, { status: perm.statusCode });
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json({ success: false, message: 'No file uploaded.' }, { status: 400 });
    }

    // Size limit check (e.g. 10MB limit)
    const MAX_SIZE = 10 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      return NextResponse.json({ success: false, message: 'File size exceeds maximum limit of 10MB.' }, { status: 400 });
    }

    const name = String(file.name || 'document').replace(/[\\/\r\n"]/g, '_').slice(0, 150);
    const dot = name.lastIndexOf('.');
    const ext = dot >= 0 ? name.slice(dot).toLowerCase() : '';
    const allowed = ALLOWED[ext];
    if (!allowed) {
      return NextResponse.json(
        { success: false, message: 'Upload a PDF, JPG, PNG, WEBP, DOC or DOCX file.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const validation = validateFileMagicBytes(buffer, name);
    if (!validation.valid || validation.detectedType !== allowed.detected) {
      return NextResponse.json(
        { success: false, message: validation.error || 'The file content does not match its type. Please upload the original file.' },
        { status: 400 }
      );
    }

    // Content type comes from the checked file, never from the browser; the uploader is recorded
    // so the file can only be attached to this person's own leave request.
    const fileId = await uploadFileToGridFS(name, allowed.contentType, buffer, 'documents', {
      organizationId: auth.organizationId,
      uploadedBy: auth.userId || null,
      employeeId: auth.employeeId || null,
      purpose: 'LEAVE_ATTACHMENT',
    });

    return NextResponse.json({
      success: true,
      message: 'Document uploaded.',
      data: {
        fileId,
        filename: name,
        mimeType: allowed.contentType,
        size: file.size,
      },
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, message: getSafeErrorMessage(error, 'Failed to upload attachment') }, { status: 500 });
  }
}