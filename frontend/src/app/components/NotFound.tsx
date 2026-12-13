import { useEffect, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import {
  ArrowLeft,
  ChevronRight,
  ClipboardList,
  FileText,
  LayoutGrid,
  LogIn,
  ShieldCheck,
  Building2,
  Users,
  Info,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

type Shortcut = { to: string; title: string; text: string; icon: ReactNode; external?: boolean };

const signedInLinks: Shortcut[] = [
  { to: '/today', title: 'Today', text: 'Who is in, on break or late right now.', icon: <LayoutGrid size={16} /> },
  { to: '/workers', title: 'Workers', text: 'Your worker list, shifts and faces.', icon: <Users size={16} /> },
  { to: '/reports', title: 'Reports', text: 'Daily attendance and the month’s salary.', icon: <FileText size={16} /> },
  { to: '/corrections', title: 'Corrections', text: 'Fix a missed or wrong check-in.', icon: <ClipboardList size={16} /> },
];

const signedOutLinks: Shortcut[] = [
  { to: '/login', title: 'Sign in', text: 'For admins and supervisors.', icon: <LogIn size={16} /> },
  { to: '/register', title: 'Register your company', text: 'Set up FAMS for a new factory.', icon: <Building2 size={16} /> },
  { to: '/welcome/', title: 'About FAMS', text: 'What it does and how it works.', icon: <Info size={16} />, external: true },
  { to: '/privacy', title: 'Privacy policy', text: 'How workers’ data and photos are kept.', icon: <ShieldCheck size={16} /> },
];

/** Shown for any address FAMS does not know. */
export function NotFound() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, authReady } = useAuth();

  useEffect(() => {
    const previous = document.title;
    document.title = 'Page not found · FAMS';
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    document.head.appendChild(robots);
    return () => {
      document.title = previous;
      robots.remove();
    };
  }, []);

  const signedIn = authReady && isAuthenticated;
  const links = signedIn ? signedInLinks : signedOutLinks;
  const canGoBack = typeof window !== 'undefined' && window.history.length > 1;

  return (
    <div className="fams-nf">
      <header className="fams-nf-bar">
        <div className="fams-nf-wrap fams-nf-bar-row">
          <Link to={signedIn ? '/today' : '/'} aria-label="FAMS home" className="fams-nf-brand">
            <img src="/images/fams-logo.png" alt="FAMS" width={720} height={183} />
          </Link>
          {signedIn ? (
            <Link to="/today" className="fams-btn fams-btn-outline">Open FAMS</Link>
          ) : (
            <Link to="/login" className="fams-btn fams-btn-outline">Sign in</Link>
          )}
        </div>
      </header>

      <main className="fams-nf-wrap fams-nf-main" aria-labelledby="nf-title">
        <p className="fams-nf-code">Error 404</p>
        <h1 id="nf-title">We can’t find that page</h1>
        <p className="fams-nf-lead">
          Nothing lives at <span className="fams-nf-path" translate="no">{pathname}</span>. The address may be
          mistyped, or the page has moved.
        </p>

        <div className="fams-nf-actions">
          <Link to={signedIn ? '/today' : '/'} className="fams-btn fams-btn-primary">
            {signedIn ? 'Go to Today' : 'Go to the home page'}
          </Link>
          {canGoBack && (
            <button type="button" onClick={() => navigate(-1)} className="fams-btn fams-btn-outline">
              <ArrowLeft size={14} aria-hidden="true" /> Go back
            </button>
          )}
        </div>

        <section className="fams-nf-links" aria-labelledby="nf-links-title">
          <h2 id="nf-links-title">{signedIn ? 'Pages you may want' : 'Where to go next'}</h2>
          <ul>
            {links.map((l) => {
              const inner = (
                <>
                  <span className="fams-nf-link-icon" aria-hidden="true">{l.icon}</span>
                  <span className="fams-nf-link-text">
                    <b>{l.title}</b>
                    <span>{l.text}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" className="fams-nf-link-arrow" />
                </>
              );
              return (
                <li key={l.to}>
                  {l.external ? <a href={l.to}>{inner}</a> : <Link to={l.to}>{inner}</Link>}
                </li>
              );
            })}
          </ul>
        </section>
      </main>

      <footer className="fams-nf-wrap fams-nf-foot">
        <span>© {new Date().getFullYear()} FAMS</span>
        <span aria-hidden="true">·</span>
        <Link to="/privacy">Privacy</Link>
        <span aria-hidden="true">·</span>
        <span>Need help? Ask your FAMS administrator.</span>
      </footer>
    </div>
  );
}
