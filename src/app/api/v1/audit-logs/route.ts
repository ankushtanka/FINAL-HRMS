import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/mongodb';
import { checkPermissions, getAuthContext } from '@/lib/auth';
import { sanitizePayload } from '@/lib/audit';

export const dynamic = 'force-dynamic';

/** Organization-scoped audit feed used by the Admin dashboard activity panel. */
export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthContext(req);
    const permission = checkPermissions(auth, ['SUPER_ADMIN', 'ADMIN', 'HR', 'MANAGER']);
    if (!permission.isAllowed) {
      return NextResponse.json({ success: false, message: permission.message }, { status: permission.statusCode });
    }

    const { db } = await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const limit = Math.max(1, Math.min(50, Number(searchParams.get('limit') || 20)));
    const query: Record<string, any> = auth.role === 'SUPER_ADMIN'
      ? {}
      : { organizationId: auth.organizationId };

    const logs = await db.collection('audit_logs')
      .find(query)
      .sort({ timestamp: -1, _id: -1 })
      .limit(limit)
      .toArray();

    return NextResponse.json({
      success: true,
      data: logs.map((log: any) => ({
        id: String(log._id),
        organizationId: log.organizationId,
        employeeId: log.employeeId || null,
        performedBy: log.performedBy || 'System',
        performedByName: log.performedByName || log.performedBy || 'System',
        role: log.role || '',
        action: log.action || 'GENERAL_AUDIT',
        details: sanitizePayload(log.details || {}),
        timestamp: log.timestamp ? new Date(log.timestamp).toISOString() : new Date().toISOString(),
      })),
    });
  } catch (error: any) {
    console.error('Admin audit feed error:', error);
    return NextResponse.json({ success: false, message: error.message || 'Failed to load audit activity.' }, { status: 500 });
  }
}
