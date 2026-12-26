import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { ChevronDown, CalendarDays, LayoutDashboard, Users, FileText, Edit, ScrollText, Settings, LogOut, MoreHorizontal, X, ScanFace, MessageSquareWarning } from 'lucide-react';
import { ReportProblem } from './ReportProblem';
import { SETTINGS_GROUPS, sectionFromSearch, settingsHref } from './settingsSections';
import { useAuth } from '../hooks/useAuth';
import { getCorrectionCount } from '../../api/client';
import { canReview, useReviewCount } from '../../modules/review';

const SUPERVISOR_NAV = [
  { to: '/today', label: 'Today', icon: LayoutDashboard, end: true },
  { to: '/workers', label: 'Workers', icon: Users },
  { to: '/reports', label: 'Reports', icon: FileText },
  { to: '/corrections', label: 'Corrections', icon: Edit, showPending: true },
  { to: '/leave', label: 'Leave and holidays', icon: CalendarDays },
] as const;

const REVIEW_NAV = { to: '/review', label: 'Review', icon: ScanFace } as const;

const ADMIN_EXTRA = [
  { to: '/audit', label: 'Audit log', icon: ScrollText },
  { to: '/settings', label: 'Settings', icon: Settings },
] as const;

function NavItem({ to, label, icon: Icon, end, badge }: {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  badge?: number;
}) {
  return (
    <NavLink to={to} end={end} className="block">
      {({ isActive }) => (
        <div className="fams-nav-link" data-active={isActive}>
          <Icon className="w-4 h-4 shrink-0" strokeWidth={isActive ? 2.25 : 2} />
          <span>{label}</span>
          {badge != null && badge > 0 && (
            <span className="fams-nav-badge">{badge > 99 ? '99+' : badge}</span>
          )}
        </div>
      )}
    </NavLink>
  );
}

/** Settings in the main menu: while a Settings page is open, its sections are listed under it. */
function SettingsNav() {
  const location = useLocation();
  const open = location.pathname === '/settings';
  const current = open ? sectionFromSearch(location.search) : null;
  return (
    <div>
      <NavLink to="/settings" className="block" aria-expanded={open}>
        <div className="fams-nav-link" data-active={false} data-open={open}>
          <Settings className="w-4 h-4 shrink-0" strokeWidth={open ? 2.25 : 2} />
          <span>Settings</span>
          <ChevronDown className="fams-nav-chevron w-4 h-4 shrink-0" aria-hidden="true" />
        </div>
      </NavLink>
      {open && (
        <div className="fams-nav-sub" role="group" aria-label="Settings sections">
          {SETTINGS_GROUPS.map((group) => (
            <div key={group.label}>
              <p className="fams-nav-sub-label">{group.label}</p>
              {group.items.map((item) => (
                <Link
                  key={item.id}
                  to={settingsHref(item.id)}
                  className="fams-nav-sub-link"
                  data-active={current === item.id}
                  data-danger={item.danger || undefined}
                  aria-current={current === item.id ? 'page' : undefined}
                  ref={current === item.id ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Navigation() {
  const { user, isAdmin, logout } = useAuth();
  const location = useLocation();
  const [pendingCorrections, setPendingCorrections] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const reviewer = canReview(user?.role);
  const pendingReviews = useReviewCount(reviewer);
  const mainNav = [...SUPERVISOR_NAV, ...(reviewer ? [REVIEW_NAV] : [])];
  const badgeFor = (to: string) => (to === '/corrections' ? pendingCorrections : to === '/review' ? pendingReviews : 0);

  useEffect(() => {
    let active = true;
    const load = () => {
      getCorrectionCount()
        .then(({ pending }) => {
          if (active) setPendingCorrections(pending);
        })
        .catch(() => {});
    };
    // The badge can wait: the screen being opened asks first
    const first = setTimeout(load, 2500);
    const interval = setInterval(load, 60000);
    return () => {
      active = false;
      clearTimeout(first);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  const mobileItems = isAdmin
    ? [
        { to: '/today', label: 'Today', icon: LayoutDashboard, end: true },
        { to: '/workers', label: 'Workers', icon: Users },
        { to: '/reports', label: 'Reports', icon: FileText },
        { to: '/corrections', label: 'Fix', icon: Edit, badge: pendingCorrections },
      ]
    : [
        { to: '/today', label: 'Today', icon: LayoutDashboard, end: true },
        { to: '/workers', label: 'Workers', icon: Users },
        { to: '/reports', label: 'Reports', icon: FileText },
        { to: '/corrections', label: 'Fix', icon: Edit, badge: pendingCorrections },
      ];

  const mobilePageTitle = location.pathname === '/today'
    ? 'Today'
    : location.pathname === '/workers'
      ? 'Workers'
      : location.pathname === '/reports'
        ? 'Reports'
        : location.pathname === '/corrections'
          ? 'Corrections'
          : location.pathname === '/payslips'
            ? 'Payslips'
          : location.pathname === '/leave'
            ? 'Leave and holidays'
          : location.pathname === '/review'
            ? 'Punch review'
          : location.pathname === '/audit'
            ? 'Audit log'
            : location.pathname === '/settings'
              ? 'Settings'
              : 'Operations';

  const mobileMenuItems = [...mainNav, ...(isAdmin ? ADMIN_EXTRA : [])];

  return (
    <>
      <header className="fams-mobile-topbar md:hidden">
        <div className="fams-mobile-topbar-brand">
          <img className="fams-mobile-topbar-mark" src="/images/fams-app-icon.png" alt="" width="36" height="36" />
          <div className="min-w-0">
            <p className="fams-mobile-topbar-product truncate">{user?.companyName ?? 'FAMS'}</p>
            <p className="fams-mobile-topbar-title">{mobilePageTitle}</p>
          </div>
        </div>
        <button
          type="button"
          className="fams-icon-btn"
          onClick={() => setMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          title="Open navigation menu"
        >
          <MoreHorizontal aria-hidden="true" />
        </button>
      </header>

      <aside className="hidden md:flex fams-sidebar flex-shrink-0">
        <div className="h-14 flex items-center px-4 border-b border-[var(--border)]" data-tour="sidebar-brand">
          <div className="min-w-0">
            <img src="/images/fams-logo.png" alt="FAMS" className="fams-logo-lockup" />
            {user?.companyName && <p className="text-[11px] text-[var(--muted)] truncate" title={user.companyName}>{user.companyName}</p>}
          </div>
        </div>

        <nav className="flex-1 py-3 overflow-y-auto no-scrollbar">
          {mainNav.map(item => (
            <NavItem key={item.to} {...item} badge={badgeFor(item.to)} />
          ))}
          {isAdmin && ADMIN_EXTRA.map(item => item.to === '/settings'
            ? <SettingsNav key={item.to} />
            : <NavItem key={item.to} {...item} />)}
        </nav>

        <div className="p-3 border-t border-[var(--border)]">
          <div className="px-3 py-2 mb-1">
            <p className="text-[13px] font-medium text-[var(--text)] truncate">{user?.name}</p>
            <p className="text-[11px] text-[var(--muted)] capitalize">{user?.role}</p>
          </div>
          <button type="button" onClick={() => setReporting(true)} className="fams-nav-link w-full text-[var(--muted)]">
            <MessageSquareWarning className="w-4 h-4" />
            Report a problem
          </button>
          <button type="button" onClick={logout} className="fams-nav-link w-full text-[var(--muted)]">
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      </aside>

      <nav className="fams-mobile-nav md:hidden fixed bottom-0 inset-x-0 z-50 bg-[var(--surface)] border-t border-[var(--border)]" aria-label="Primary navigation">
        <div className="fams-mobile-nav-inner">
          {mobileItems.map(item => {
            const isActive = 'end' in item && item.end
              ? location.pathname === item.to
              : location.pathname.startsWith(item.to);
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} end={'end' in item ? item.end : false} className="fams-mobile-nav-item">
                <Icon className={`w-5 h-5 mb-0.5 ${isActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`} strokeWidth={isActive ? 2.25 : 2} />
                <span className={`text-[10px] font-medium ${isActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}>
                  {item.label}
                </span>
                {'badge' in item && item.badge != null && item.badge > 0 && (
                  <span className="absolute top-1 right-2 min-w-[16px] h-4 px-1 text-[9px] font-bold leading-4 text-center rounded-full bg-[var(--warning)] text-white">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
          <button type="button" className="fams-mobile-nav-item" onClick={() => setMobileMenuOpen(true)} aria-label="Open more navigation" aria-expanded={mobileMenuOpen}>
            <MoreHorizontal className="w-5 h-5 mb-0.5 text-[var(--muted)]" aria-hidden="true" />
            <span className="text-[10px] font-medium text-[var(--muted)]">More</span>
          </button>
        </div>
      </nav>

      {mobileMenuOpen && (
        <>
          <button type="button" className="fams-mobile-menu-backdrop md:hidden" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation menu" />
          <section className="fams-mobile-menu md:hidden" role="dialog" aria-modal="true" aria-label="More navigation">
            <div className="fams-mobile-menu-head">
              <div>
                <p className="fams-mobile-menu-kicker">{user?.companyName ?? 'FAMS'}</p>
                <p className="fams-mobile-menu-user">{user?.name} <span>{user?.role}</span></p>
              </div>
              <button type="button" className="fams-icon-btn" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation menu" title="Close navigation menu">
                <X aria-hidden="true" />
              </button>
            </div>
            <nav className="fams-mobile-menu-links" aria-label="All pages">
              {mobileMenuItems.map(item => {
                const Icon = item.icon;
                return (
                  <NavLink key={item.to} to={item.to} end={'end' in item ? item.end : false} className="fams-mobile-menu-link">
                    <Icon aria-hidden="true" />
                    <span>{item.label}</span>
                    {badgeFor(item.to) > 0 && <span className="fams-mobile-menu-badge">{badgeFor(item.to) > 99 ? '99+' : badgeFor(item.to)}</span>}
                  </NavLink>
                );
              })}
            </nav>
            <button type="button" onClick={() => { setMobileMenuOpen(false); setReporting(true); }} className="fams-mobile-menu-link">
              <MessageSquareWarning aria-hidden="true" />
              <span>Report a problem</span>
            </button>
            <button type="button" onClick={logout} className="fams-mobile-menu-signout">
              <LogOut aria-hidden="true" />
              Sign out
            </button>
          </section>
        </>
      )}
      {reporting && <ReportProblem onClose={() => setReporting(false)} />}
    </>
  );
}
