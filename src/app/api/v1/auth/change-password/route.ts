import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { getAuthContext } from '@/lib/auth';
import { verifyPassword, hashPassword } from '@/lib/cryptoAuth';
import { logAuditEvent } from '@/lib/audit';
import { getSecurityConfig, validatePasswordPolicy } from '@/lib/securityPolicy';

export const dynamic = 'force-dynamic';

function failure(message: string, status: number) {
  return NextResponse.json({ success: false, message }, { status });
}

async function getPasswordAccount(req: NextRequest) {
  const auth = await getAuthContext(req);
  if (!auth.isAuthenticated || !auth.userId || !auth.sessionId || !auth.email) return null;

  const { db } = await connectToDatabase();
  const email = auth.email.trim();
  const user = await db.collection('users').findOne(
    {
      email: { $in: [email, email.toLowerCase()] },
      organizationId: auth.organizationId === 'org-default'
        ? { $in: ['org-default', null] }
        : auth.organizationId,
    },
    { projection: { passwordHash: 1, password: 1, salt: 1 } },
  );
  return { auth, db, user };
}

export async function GET(req: NextRequest) {
  try {
    const account = await getPasswordAccount(req);
    if (!account) return failure('Sign in to manage your password.', 401);
    if (!account.user) return failure('Your sign-in account could not be found. Contact HR or your administrator.', 404);
    return NextResponse.json(
      { success: true, hasPassword: Boolean(account.user.passwordHash || account.user.password) },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('Unable to load password settings:', error);
    return failure('Unable to load password settings. Please try again.', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const account = await getPasswordAccount(req);
    if (!account) return failure('Sign in to manage your password.', 401);
    const { auth, db, user } = account;
    if (!user) return failure('Your sign-in account could not be found. Contact HR or your administrator.', 404);

    const body = await req.json().catch(() => null);
    const { currentPassword, newPassword, createPassword } = body ?? {};
    if (typeof newPassword !== 'string' || !newPassword.trim() || newPassword.length > 128) {
      return failure('Enter a new password of up to 128 characters.', 400);
    }

    const storedPassword = user.passwordHash || user.password;
    const creating = createPassword === true;
    if (creating && storedPassword) {
      return failure('A password already exists. Enter your current password or reset it via your registered email.', 409);
    }
    if (!creating) {
      if (!storedPassword) return failure('No password is set yet. Use Create password in Settings.', 409);
      if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 4096) {
        return failure('Enter your current password.', 400);
      }
      if (!verifyPassword(currentPassword, storedPassword, user.salt)) {
        return failure('Current password entered is incorrect.', 400);
      }
      if (verifyPassword(newPassword, storedPassword, user.salt)) {
        return failure('Choose a password different from your current password.', 400);
      }
    }

    const policy = validatePasswordPolicy(newPassword, await getSecurityConfig(db));
    if (!policy.valid) return failure(policy.errors.join(' '), 400);

    const { formatted: passwordHash, salt } = hashPassword(newPassword);
    const result = await db.collection('users').updateOne(
      {
        _id: user._id,
        passwordHash: user.passwordHash ?? null,
        password: user.password ?? null,
        salt: user.salt ?? null,
      },
      {
        $set: { passwordHash, salt, updatedAt: new Date() },
        $unset: { password: '' },
      },
    );
    if (!result.modifiedCount) return failure('Your password settings changed. Reload the page and try again.', 409);

    await db.collection('user_sessions').deleteMany({
      userId: auth.userId,
      organizationId: auth.organizationId,
      sessionId: { $ne: auth.sessionId },
    });
    await logAuditEvent(req, creating ? 'SET_PASSWORD' : 'CHANGE_PASSWORD', {
      details: { email: auth.email, userId: auth.userId },
    });

    return NextResponse.json({
      success: true,
      message: creating
        ? 'Password created. You can now use it to sign in.'
        : 'Password changed. Other sessions were signed out.',
    });
  } catch (error) {
    console.error('Unable to update password:', error);
    return failure('Unable to update password. Please try again.', 500);
  }
}
