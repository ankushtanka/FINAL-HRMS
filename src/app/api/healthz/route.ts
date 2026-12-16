import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

// GET /api/healthz - liveness/readiness probe for Kubernetes.
// Intentionally does not touch MongoDB so a DB blip does not restart the pod.
export async function GET() {
  return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
