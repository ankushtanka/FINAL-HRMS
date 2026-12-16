'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, ChevronRight } from 'lucide-react';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { ManagerSidebar } from './ManagerSidebar';
import { ManagerHeader } from './ManagerHeader';

interface ManagerLayoutProps {
  children: React.ReactNode;
  pageTitle?: string;
  breadcrumbs?: Array<{ label: string; href?: string }>;
  showBreadcrumbs?: boolean;
  contentClassName?: string;
  allowedRoles?: string[];
}

export const ManagerLayout: React.FC<ManagerLayoutProps> = ({
  children,
  pageTitle,
  breadcrumbs = [],
  showBreadcrumbs,
  contentClassName,
  allowedRoles = ['MANAGER', 'SUPER_ADMIN', 'ADMIN', 'HR'],
}) => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const pathname = usePathname();

  // Derive title if not explicitly provided
  const routeLabels: Record<string, string> = {
    '/manager/dashboard': 'Dashboard',
    '/manager/team': 'My Team',
    '/manager/employees': 'Team Employees',
    '/manager/approvals': 'Team Approvals',
    '/manager/reminders': 'Team Reminders',
    '/manager/attendance-alerts': 'Attendance Alerts',
    '/manager/assets': 'My Assets',
    '/manager/my-leave': 'My Leave & WFH',
    '/manager/attendance': 'Attendance',
    '/manager/leave': 'Leave Management',
    '/manager/performance': 'Performance',
    '/manager/daily-tasks': 'Daily Tasks',
    '/manager/communication': 'Messages',
    '/manager/notifications': 'Notifications',
    '/manager/helpdesk': 'Helpdesk',
    '/manager/settings': 'Settings',
    '/employee/profile': 'My Profile',
    '/employee/attendance': 'My Attendance',
    '/employee/payroll': 'My Payroll',
    '/employee/documents': 'My Documents',
    '/employee/performance': 'My Performance',
  };

  const currentLabel =
    pageTitle ||
    routeLabels[pathname] ||
    pathname.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') ||
    'Dashboard';

  const hasExplicitBreadcrumbs = breadcrumbs && breadcrumbs.length > 0;
  const shouldRenderBreadcrumbs =
    showBreadcrumbs !== undefined ? showBreadcrumbs : hasExplicitBreadcrumbs;

  return (
    <AuthGuard allowedRoles={allowedRoles}>
      <div className="flex h-screen w-full overflow-hidden bg-[#FFFBF7] font-sans text-[#0F172A] antialiased admin-theme">
        {/* Shared Manager Sidebar */}
        <ManagerSidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
        />

        {/* Main Workspace Container */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Shared Manager Header */}
          <ManagerHeader
            onMenuClick={() => setIsSidebarOpen(true)}
            pageTitle={pageTitle || currentLabel}
          />

          {/* Breadcrumb Sub-bar (rendered only when explicitly passed or requested) */}
          {shouldRenderBreadcrumbs && hasExplicitBreadcrumbs && (
            <div className="flex items-center gap-2 border-b border-[#F0E4D6] bg-white px-4 sm:px-6 py-2 text-xs text-[#64748B] shadow-2xs">
              <Link
                href="/manager/dashboard"
                className="flex items-center gap-1 hover:text-[#EA580C] font-medium transition-colors"
              >
                <Home className="h-3.5 w-3.5 text-[#C2410C]" />
                <span>Manager</span>
              </Link>
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={idx}>
                  <ChevronRight className="h-3 w-3 text-[#FED7AA] shrink-0" />
                  {bc.href ? (
                    <Link
                      href={bc.href}
                      className="hover:text-[#EA580C] font-medium transition-colors"
                    >
                      {bc.label}
                    </Link>
                  ) : (
                    <span className="font-semibold text-[#0F172A]">{bc.label}</span>
                  )}
                </React.Fragment>
              ))}
            </div>
          )}

          {/* Scrollable Content View with clean, compact top spacing */}
          <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 hrms-scrollbar">
            <div className={`${contentClassName || 'mx-auto max-w-7xl space-y-5'} ${pathname === '/manager/dashboard' ? 'dashboard-theme' : ''}`}>
              {children}
            </div>
          </main>
        </div>
      </div>
    </AuthGuard>
  );
};
