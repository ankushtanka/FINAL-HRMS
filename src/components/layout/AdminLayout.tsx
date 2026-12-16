'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { ChevronRight, Home } from 'lucide-react';
import Link from 'next/link';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { useAuthStore } from '@/store/authStore';
import { ManagerLayout } from './ManagerLayout';

/**
 * Admin / employee pages that have a manager-panel version.
 * A manager who opens the old link (bookmark, older notification) is sent to the manager panel instead.
 */
const MANAGER_EQUIVALENTS: Record<string, string> = {
  '/admin/dashboard': '/manager/dashboard',
  '/admin/approvals': '/manager/approvals',
  '/admin/leave': '/manager/leave',
  '/admin/attendance': '/manager/attendance',
  '/admin/attendance/alerts': '/manager/attendance-alerts',
  '/admin/reminders': '/manager/reminders',
  '/admin/notifications': '/manager/notifications',
  '/admin/helpdesk': '/manager/helpdesk',
  '/admin/communication': '/manager/communication',
  '/admin/performance': '/manager/performance',
  '/employee/dashboard': '/manager/dashboard',
  '/employee/assets': '/manager/assets',
  '/employee/leave': '/manager/my-leave',
  '/employee/helpdesk': '/manager/helpdesk',
  '/employee/notifications': '/manager/notifications',
};

interface AdminLayoutProps {
  children: React.ReactNode;
  pageTitle?: string;
  breadcrumbs?: { label: string; href?: string }[];
  allowedRoles?: string[];
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  children,
  breadcrumbs = [],
  allowedRoles,
}) => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const rolesToGuard = allowedRoles || ['HR/Admin', 'Super Admin', 'ADMIN', 'HR', 'SUPER_ADMIN'];

  const pathname = usePathname() || '';
  const router = useRouter();
  const { user } = useAuthStore();
  const roleStr = (user?.role || '').toUpperCase();
  // src/app/manager/layout.tsx already wraps these pages in ManagerLayout, so no second layout here
  const insideManagerPanel = pathname === '/manager' || pathname.startsWith('/manager/');
  const managerTarget = roleStr === 'MANAGER' && !insideManagerPanel ? MANAGER_EQUIVALENTS[pathname] : undefined;

  useEffect(() => {
    if (!managerTarget) return;
    const query = typeof window !== 'undefined' ? window.location.search : '';
    router.replace(`${managerTarget}${query}`);
  }, [managerTarget, router]);
  const isEmployeeRole = roleStr === 'EMPLOYEE' || pathname.startsWith('/employee');
  const isManagerRole = roleStr === 'MANAGER' || pathname.startsWith('/manager');
  const isManagerWorkspace = roleStr === 'MANAGER' && pathname.startsWith('/employee/');
  const isAdminTheme = !isManagerRole || isManagerWorkspace;

  const homeHref = isEmployeeRole ? '/employee/dashboard' : isManagerRole ? '/manager/dashboard' : '/admin/dashboard';
  const homeLabel = isEmployeeRole ? 'Employee' : isManagerRole ? 'Manager' : 'Admin';

  if (insideManagerPanel) {
    return <>{children}</>;
  }

  // Keep manager personal pages inside the same shell as manager-only pages.
  if (isManagerWorkspace && !managerTarget) {
    return <ManagerLayout>{children}</ManagerLayout>;
  }

  if (managerTarget) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-50 text-sm font-medium text-slate-500">
        Opening the manager panel…
      </div>
    );
  }

  return (
    <AuthGuard allowedRoles={rolesToGuard}>
      <div className={`flex h-screen w-full overflow-hidden font-sans antialiased ${
        isAdminTheme ? 'bg-[#FFFBF7] text-[#0F172A] admin-theme' : 'bg-slate-50 text-slate-800'
      }`}>
        {/* Sidebar */}
        <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

        {/* Main Workspace Container */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Top Header */}
          <Header onMenuClick={() => setIsSidebarOpen(true)} />

          {/* Breadcrumb Bar */}
          {breadcrumbs.length > 0 && (
            <div className={`flex items-center gap-2 border-b px-4 sm:px-6 py-2 text-xs shadow-2xs ${
              isAdminTheme
                ? 'border-[#F0E4D6] bg-white text-[#64748B]'
                : 'border-slate-200/80 bg-white text-slate-500'
            }`}>
              <Link
                href={homeHref}
                className={`flex items-center gap-1 font-medium transition-colors ${
                  isAdminTheme ? 'hover:text-[#EA580C]' : 'hover:text-indigo-600'
                }`}
              >
                <Home className={`h-3.5 w-3.5 ${isAdminTheme ? 'text-[#C2410C]' : 'text-slate-400'}`} />
                <span>{homeLabel}</span>
              </Link>
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={idx}>
                  <ChevronRight className={`h-3 w-3 shrink-0 ${isAdminTheme ? 'text-[#FED7AA]' : 'text-slate-400'}`} />
                  {bc.href ? (
                    <Link
                      href={bc.href}
                      className={`font-medium transition-colors ${
                        isAdminTheme ? 'hover:text-[#EA580C] text-[#64748B]' : 'hover:text-indigo-600 text-slate-500'
                      }`}
                    >
                      {bc.label}
                    </Link>
                  ) : (
                    <span className={`font-semibold ${isAdminTheme ? 'text-[#0F172A]' : 'text-slate-900'}`}>{bc.label}</span>
                  )}
                </React.Fragment>
              ))}
            </div>
          )}

          {/* Scrollable Content View */}
          <main className={`flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 ${isAdminTheme ? 'hrms-scrollbar' : ''}`}>
            <div className={`mx-auto max-w-7xl space-y-5 ${pathname.endsWith('/dashboard') ? 'dashboard-theme' : ''}`}>
              {children}
            </div>
          </main>
        </div>
      </div>
    </AuthGuard>
  );
};
