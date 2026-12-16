import { useState, type FormEvent } from 'react';
import { TASK_ATTACHMENT_MAX_BYTES, type TaskProgressReply } from '@/types/dailyTasks';
import { TaskAttachmentInput, TaskAttachmentLink, taskRequestBody } from './TaskAttachment';

export function TaskProgressReplies({ taskId, replies }: { taskId: string; replies?: TaskProgressReply[] }) {
  if (!replies?.length) return null;
  return (
    <ul className="mt-2 space-y-2 border-l-2 border-orange-200 pl-3">
      {replies.map(reply => (
        <li key={reply.id}>
          <p className="text-[11px] text-slate-600">
            <strong>{reply.managerName}</strong> · {new Date(reply.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
          </p>
          {reply.message && <p className="whitespace-pre-wrap break-words">{reply.message}</p>}
          <TaskAttachmentLink taskId={taskId} attachment={reply.attachment} />
        </li>
      ))}
    </ul>
  );
}

export function TaskProgressReplyForm({ taskId, updateIndex, onReply }: {
  taskId: string;
  updateIndex: number;
  onReply: (reply: TaskProgressReply) => void;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || (!message.trim() && !file)) return;
    if (file && (!file.size || file.size > TASK_ATTACHMENT_MAX_BYTES)) {
      setError('Choose a file between 1 byte and 3 MB.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/v1/tasks', {
        method: 'PATCH',
        ...taskRequestBody({ taskId, progressReply: { updateIndex, message } }, file),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Unable to send reply.');
      onReply(result.reply);
      setMessage('');
      setFile(undefined);
      setOpen(false);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to send reply.');
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} className="mt-2 font-semibold text-orange-800 hover:underline">Reply</button>;
  }

  return (
    <form onSubmit={sendReply} className="mt-2 space-y-2">
      <textarea aria-label="Reply to progress update" rows={2} maxLength={3000} value={message}
        disabled={saving} onChange={event => setMessage(event.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-white p-2" />
      <TaskAttachmentInput label="Attach a document or image" disabled={saving} allowWordDocument onFileChange={setFile} />
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving || (!message.trim() && !file)} className="rounded-lg bg-orange-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50">
          {saving ? 'Sending…' : 'Send reply'}
        </button>
        <button type="button" disabled={saving} onClick={() => { setOpen(false); setFile(undefined); setError(''); }} className="px-2 font-semibold">Cancel</button>
      </div>
    </form>
  );
}
