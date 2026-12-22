import { useEffect } from 'react';
import { Navigate } from 'react-router';
import { useAuth } from '../../hooks/useAuth';

/** The public landing page is a static page at /welcome/ (public/welcome). Signed-in users go straight to Today.
 *  The Vite dev server does not serve a folder's index.html by itself, so dev links the file. */
export function Landing() {
  const { isAuthenticated, authReady } = useAuth();

  // Nobody has signed in on this device: go at once, without waiting for the server, which may be asleep
  const known = localStorage.getItem('fams_user') !== null;

  useEffect(() => {
    if ((authReady || !known) && !isAuthenticated) window.location.replace(import.meta.env.DEV ? '/welcome/index.html' : '/welcome/');
  }, [authReady, isAuthenticated, known]);

  if (authReady && isAuthenticated) return <Navigate to="/today" replace />;
  return null;
}
