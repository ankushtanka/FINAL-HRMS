'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';

const endpoint = '/api/v1/auth/change-password';
const inputClass = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-normal text-slate-900';

async function fetchPasswordStatus(signal?: AbortSignal) {
  const response = await fetch(endpoint, { cache: 'no-store', signal });
  const data = await response.json();
  if (!response.ok || typeof data.hasPassword !== 'boolean') {
    throw new Error(data.message || 'Unable to load password settings.');
  }
  return data.hasPassword as boolean;
}

export function AccountPasswordForm() {
  const [hasPassword, setHasPassword] = useState<boolean>();
  const [reloadCount, setReloadCount] = useState(0);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetchPasswordStatus(controller.signal)
      .then(status => {
        if (!controller.signal.aborted) setHasPassword(status);
      })
      .catch(error => {
        if (!controller.signal.aborted) setError(error.message || 'Unable to load password settings.');
      });
    return () => controller.abort();
  }, [reloadCount]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || hasPassword === undefined) return;
    setError('');
    setSuccess('');
    if (newPassword !== confirmation) {
      setError('New password and confirmation must match.');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, createPassword: !hasPassword }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          setHasPassword(await fetchPasswordStatus().catch(() => hasPassword));
        }
        throw new Error(data.message || 'Unable to save password.');
      }
      setHasPassword(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmation('');
      setShowPasswords(false);
      setSuccess(data.message);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to save password.');
    } finally {
      setSaving(false);
    }
  }

  if (hasPassword === undefined) {
    if (!error) return <p role="status" className="text-xs text-slate-600">Loading password settings…</p>;
    return (
      <div className="space-y-2 text-xs">
        <p role="alert" className="text-rose-700">{error}</p>
        <button type="button" className="font-semibold text-orange-800 hover:underline" onClick={() => {
          setError('');
          setReloadCount(count => count + 1);
        }}>Try again</button>
      </div>
    );
  }

  const passwordType = showPasswords ? 'text' : 'password';
  return (
    <form onSubmit={submit} className="space-y-4 text-xs">
      <fieldset disabled={saving} className="space-y-4">
        {hasPassword ? (
          <label className="block space-y-1 font-semibold text-slate-700">
            <span>Current password</span>
            <input className={inputClass} type={passwordType} autoComplete="current-password" required
              value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} />
          </label>
        ) : (
          <p className="text-slate-600">Create a password to use alongside OTP sign-in.</p>
        )}
        <label className="block space-y-1 font-semibold text-slate-700">
          <span>New password</span>
          <input className={inputClass} type={passwordType} autoComplete="new-password" required maxLength={128}
            value={newPassword} onChange={event => setNewPassword(event.target.value)} />
        </label>
        <label className="block space-y-1 font-semibold text-slate-700">
          <span>Confirm new password</span>
          <input className={inputClass} type={passwordType} autoComplete="new-password" required maxLength={128}
            value={confirmation} onChange={event => setConfirmation(event.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-slate-700">
          <input type="checkbox" checked={showPasswords} onChange={event => setShowPasswords(event.target.checked)} />
          Show passwords
        </label>
      </fieldset>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      {success && <p role="status" className="text-emerald-700">{success}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={saving} className="rounded-xl bg-orange-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
          {saving ? 'Saving…' : hasPassword ? 'Change password' : 'Create password'}
        </button>
        {hasPassword && <Link href="/forgot-password" className="font-semibold text-orange-800 hover:underline">Forgot or never set your password?</Link>}
      </div>
    </form>
  );
}
