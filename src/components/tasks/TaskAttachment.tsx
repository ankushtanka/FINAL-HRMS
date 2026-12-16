import { Paperclip } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import { TASK_ATTACHMENT_ACCEPT, type TaskAttachment } from '@/types/dailyTasks';

const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;

export function TaskAttachmentInput({ label, disabled, allowWordDocument, onFileChange }: {
  label: string;
  disabled?: boolean;
  allowWordDocument?: boolean;
  onFileChange?: (file?: File) => void;
}) {
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File>();
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    const form = inputRef.current?.form;
    const clearSelection = () => {
      setSelectedFile(undefined);
      onFileChange?.();
    };
    form?.addEventListener('reset', clearSelection);
    return () => form?.removeEventListener('reset', clearSelection);
  }, [onFileChange]);

  useEffect(() => {
    if (!selectedFile || !IMAGE_FILE.test(selectedFile.name)) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  return (
    <div className="space-y-1 text-xs text-slate-600">
      <p className="font-medium">{label}</p>
      <label className="relative flex min-h-11 w-fit max-w-full items-center gap-2 rounded-lg border border-orange-200 bg-white px-3 py-2 font-semibold text-orange-800 focus-within:ring-2 focus-within:ring-orange-500">
        <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{selectedFile ? 'Change file' : 'Choose file'}</span>
        <input ref={inputRef} name="attachment" type="file" aria-label={label} aria-describedby={hintId}
          accept={allowWordDocument ? `${TASK_ATTACHMENT_ACCEPT},.docx` : TASK_ATTACHMENT_ACCEPT} disabled={disabled}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            setSelectedFile(file);
            onFileChange?.(file);
          }}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
      </label>
      {selectedFile && (
        <div className="space-y-1 rounded-lg border border-orange-100 bg-orange-50/50 p-2">
          <p role="status" className="break-all font-medium text-slate-700">Selected: {selectedFile.name}</p>
          {previewUrl && IMAGE_FILE.test(selectedFile.name) && (
            <Image src={previewUrl} alt={selectedFile.name} width={200} height={120} unoptimized
              className="h-auto max-h-28 w-auto max-w-full rounded-md object-contain" />
          )}
        </div>
      )}
      <p id={hintId} className="text-[11px] text-slate-500">{allowWordDocument ? 'DOCX, PDF, PNG, JPG, or WebP' : 'PNG, JPG, WebP, or PDF'} up to 3 MB.</p>
    </div>
  );
}

export function TaskAttachmentLink({ taskId, attachment, unassignedReview }: { taskId?: string; attachment?: TaskAttachment; unassignedReview?: boolean }) {
  if (!taskId || !attachment) return null;
  const query = new URLSearchParams({ taskId, fileId: attachment.fileId });
  if (unassignedReview) query.set('unassignedReview', '1');
  return (
    <a href={`/api/v1/tasks?${query}`} download={attachment.fileName}
      className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-orange-50 px-2 py-1 text-xs font-medium text-orange-800 hover:underline">
      <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="break-all">{attachment.fileName}</span>
    </a>
  );
}

export function TaskAttachmentPreview({ taskId, attachment }: { taskId?: string; attachment?: TaskAttachment }) {
  if (!taskId || !attachment) return null;
  const query = new URLSearchParams({ taskId, fileId: attachment.fileId, preview: '1' });
  return (
    <div className="space-y-1.5">
      {IMAGE_FILE.test(attachment.fileName) && (
        <a href={`/api/v1/tasks?${query}`} target="_blank" rel="noreferrer" aria-label={`Open screenshot ${attachment.fileName}`} className="block w-fit">
          <Image src={`/api/v1/tasks?${query}`} alt={attachment.fileName} width={240} height={144} unoptimized
            className="h-auto max-h-36 w-auto max-w-full rounded-lg border border-orange-100 bg-white object-contain" />
        </a>
      )}
      <TaskAttachmentLink taskId={taskId} attachment={attachment} />
    </div>
  );
}

export function taskRequestBody(payload: Record<string, unknown>, file?: File) {
  if (!file) return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
  const body = new FormData();
  body.set('payload', JSON.stringify(payload));
  body.set('attachment', file);
  return { body };
}
