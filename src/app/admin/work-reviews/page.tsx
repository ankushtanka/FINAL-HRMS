import { AdminLayout } from '@/components/layout/AdminLayout';
import { DailyTasksWorkspace } from '@/components/tasks/DailyTasksWorkspace';

export default function WorkReviewsPage() {
  return (
    <AdminLayout>
      <DailyTasksWorkspace unassignedReview />
    </AdminLayout>
  );
}
