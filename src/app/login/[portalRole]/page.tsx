import { redirect } from 'next/navigation';
import type { LoginPortalRole } from '@/lib/roleUtils';

const PORTALS = new Set<LoginPortalRole>(['admin', 'manager', 'employee', 'intern']);

export default function RoleLoginAlias({ params }: { params: { portalRole: string } }) {
  const portalRole = params.portalRole.toLowerCase() as LoginPortalRole;
  if (!PORTALS.has(portalRole)) redirect('/login');
  redirect(`/login?portalRole=${portalRole}`);
}
