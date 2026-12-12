import { useEffect } from 'react';
import { Navigate } from 'react-router';
import { useAuth } from '../../hooks/useAuth';

/** The public landing page is a static page at /welcome/ (public/welcome). Signed-in users go straight to Today.
 *  The Vite dev server does not serve a folder's index.html by itself, so dev links the file. */
export function Landing() {
  const { isAuthenticated, authReady } = useAuth();

  useEffect(() => {
    if (authReady && !isAuthenticated) window.location.replace(import.meta.env.DEV ? '/welcome/index.html' : '/welcome/');
  }, [authReady, isAuthenticated]);

  if (authReady && isAuthenticated) return <Navigate to="/today" replace />;
  return null;
}
