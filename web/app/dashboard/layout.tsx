import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/lib/auth';
import NotStaffNotice from './NotStaffNotice';

// Thin layout — just guards auth.
// Sidebar + tab switching live in DashboardShell (client) to avoid server
// round-trips on every tab click.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const profile = await getSessionProfile();
  if (!profile) redirect('/login');

  return (
    <div id="dashboard-root" className="flex h-full">
      {profile.role === 'staff'
        ? children
        : <NotStaffNotice fullName={profile.full_name} />}
    </div>
  );
}
