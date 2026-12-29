import React, { Suspense, useState, useCallback } from 'react';
import { Routes, Route, Navigate, Outlet } from 'react-router';
import { Toaster } from 'sonner';
import { useAuth } from './hooks/useAuth';
import { canReview, loadPunchReview } from '../modules/review';
import { DailyBackup } from '../modules/backup';
import { loadPayslips, loadSharedPayslip } from '../modules/payslips';
import { loadConfirmEmail, loadForgotPassword, loadResetPassword } from '../modules/recovery';
import { Navigation } from './components/Navigation';
import { TourOrchestrator } from './components/tour/TourOrchestrator';

const Login = React.lazy(() => import('./components/Login').then(m => ({ default: m.Login })));
const TwoStepSetup = React.lazy(() => import('./components/TwoStepSetup').then(m => ({ default: m.TwoStepSetup })));
const Today = React.lazy(() => import('./components/Today').then(m => ({ default: m.Today })));
const WorkerDirectory = React.lazy(() => import('./components/WorkerDirectory').then(m => ({ default: m.WorkerDirectory })));
const Reports = React.lazy(() => import('./components/Reports').then(m => ({ default: m.Reports })));
const ManualCorrections = React.lazy(() => import('./components/ManualCorrections').then(m => ({ default: m.ManualCorrections })));
const AuditLogs = React.lazy(() => import('./components/AuditLogs').then(m => ({ default: m.AuditLogs })));
const Settings = React.lazy(() => import('./components/Settings').then(m => ({ default: m.Settings })));
const KioskMode = React.lazy(() => import('../modules/kiosk').then(m => ({ default: m.KioskMode })));
const ForgotPassword = React.lazy(loadForgotPassword);
const ResetPassword = React.lazy(loadResetPassword);
const ConfirmEmail = React.lazy(loadConfirmEmail);
const Register = React.lazy(() => import('./components/Register').then(m => ({ default: m.Register })));
const Setup = React.lazy(() => import('./components/Setup').then(m => ({ default: m.Setup })));
const Landing = React.lazy(() => import('./components/landing/Landing').then(m => ({ default: m.Landing })));
const PunchReview = React.lazy(loadPunchReview);
const Payslips = React.lazy(loadPayslips);
const SharedPayslip = React.lazy(loadSharedPayslip);
const LeaveAndHolidays = React.lazy(() => import('../modules/leave').then(m => ({ default: m.LeaveAndHolidays })));
const Privacy = React.lazy(() => import('./components/Privacy').then(m => ({ default: m.Privacy })));
const NotFound = React.lazy(() => import('./components/NotFound').then(m => ({ default: m.NotFound })));
const OwnerDashboard = React.lazy(() => import('../modules/owner/OwnerDashboard').then(m => ({ default: m.OwnerDashboard })));

function AuthRedirect({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth();
  if (isAuthenticated) return <Navigate to="/today" replace />;
  return <>{children}</>;
}

function ProtectedShell() {
  const { isAuthenticated, isAdmin, user, authReady } = useAuth();
  const [tourDismissed, setTourDismissed] = useState(false);
  const handleTourComplete = useCallback(() => setTourDismissed(true), []);

  if (!authReady) {
    return (
      <div className="fams-page flex items-center justify-center min-h-screen">
        <p className="text-[13px] text-[var(--muted)]">Loading…</p>
      </div>
    );
  }

  if (!isAuthenticated) return <Navigate to="/login" replace />;

  // The server refuses everything else until this is done
  if (user?.mfaEnrollmentSuggested && !user.mfaEnabled) return <TwoStepSetup />;

  const showTour = user && user.hasSeenOnboarding === false && !tourDismissed;

  return (
    <>
      <div className="fams-app-shell flex flex-col md:flex-row bg-[var(--canvas)] overflow-hidden">
        <Navigation />
        <main className="fams-app-main flex-1 min-h-0 min-w-0">
          <div className="fams-app-scroll size-full overflow-y-auto pb-16 md:pb-0">
            {isAdmin && <DailyBackup />}
            <Outlet />
          </div>
        </main>
      </div>
      {showTour && <TourOrchestrator onComplete={handleTourComplete} />}
    </>
  );
}

function AdminGate({ children }: { children: React.ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <Navigate to="/today" replace />;
  return <>{children}</>;
}

function ReviewGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (!canReview(user?.role)) return <Navigate to="/today" replace />;
  return <>{children}</>;
}

const PageLoader = () => (
  <div className="fams-page flex items-center justify-center min-h-screen">
    <p className="text-[13px] text-[var(--muted)]">Loading…</p>
  </div>
);

export default function App() {
  return (
    <div className="size-full bg-[var(--canvas)]">
      <Toaster position="top-right" richColors toastOptions={{ style: { fontSize: '13px', borderRadius: '6px' } }} />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<AuthRedirect><Login /></AuthRedirect>} />
          <Route path="/forgot-password" element={<AuthRedirect><ForgotPassword /></AuthRedirect>} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/confirm-email" element={<ConfirmEmail />} />
          <Route path="/setup" element={<AuthRedirect><Setup /></AuthRedirect>} />
          <Route path="/p" element={<SharedPayslip />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/owner" element={<OwnerDashboard />} />
          <Route path="/register" element={<AuthRedirect><Register /></AuthRedirect>} />
          <Route path="/kiosk" element={<div className="size-full bg-white"><KioskMode /></div>} />

          <Route element={<ProtectedShell />}>
            <Route path="/today" element={<Today />} />
            <Route path="/live" element={<Navigate to="/today" replace />} />
            <Route path="/workers" element={<WorkerDirectory />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/daily-report" element={<Navigate to="/reports?tab=attendance" replace />} />
            <Route path="/salary-calculator" element={<Navigate to="/reports?tab=payroll" replace />} />
            <Route path="/corrections" element={<ManualCorrections />} />
            <Route path="/review" element={<ReviewGate><PunchReview /></ReviewGate>} />
            <Route path="/payslips" element={<ReviewGate><Payslips /></ReviewGate>} />
            <Route path="/leave" element={<ReviewGate><LeaveAndHolidays /></ReviewGate>} />
            <Route path="/festival" element={<Navigate to="/leave?tab=festival" replace />} />
            <Route path="/audit" element={<AdminGate><AuditLogs /></AdminGate>} />
            <Route path="/settings" element={<AdminGate><Settings /></AdminGate>} />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </div>
  );
}
