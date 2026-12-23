import React, { createContext, useContext, useState, useEffect } from 'react';
import {
  completeOnboarding as apiCompleteOnboarding,
  getSession,
  logout as apiLogout,
  setStoredSessionToken,
} from '../../api/client';
import { disconnectSocket } from '../utils/socket';
import { forgetAll } from '../utils/lastSeen';

export interface User {
  id: string;
  username: string;
  name: string;
  role: string;
  avatarUrl?: string;
  hasSeenOnboarding?: boolean;
  hasPassword?: boolean;
  authProvider?: string;
  mfaEnabled?: boolean;
  mfaEnrollmentSuggested?: boolean;
  companyName?: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (user: User, token: string) => void;
  logout: () => void;
  updateUser: (updatedUser: Partial<User>) => void;
  completeOnboarding: () => Promise<void>;
  isAuthenticated: boolean;
  isAdmin: boolean;
  authReady: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function readKnownUser(): User | null {
  if (/^\/(kiosk|owner)\b/.test(window.location.pathname)) return null;
  try {
    const saved = JSON.parse(localStorage.getItem('fams_user') ?? 'null') as User | null;
    return saved?.id && saved.role ? saved : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Whoever was signed in on this device opens the app at once; the server checks them at the same time
  // and still decides, request by request, what they may see.
  const [known] = useState(readKnownUser);
  const [user, setUser] = useState<User | null>(known);
  const [token, setToken] = useState<string | null>(known ? 'cookie-session' : null);
  const [authReady, setAuthReady] = useState(known !== null);

  useEffect(() => {
    // Kiosk is device-token auth; skip admin session probe (expected 403 without login).
    // The owner dashboard signs in by itself too
    if (/^\/(kiosk|owner)\b/.test(window.location.pathname)) {
      setAuthReady(true);
      return;
    }

    const storedUser = localStorage.getItem('fams_user');
    getSession()
      .then(({ user: sessionUser }) => {
        setUser(sessionUser);
        setToken('cookie-session');
        localStorage.setItem('fams_user', JSON.stringify(sessionUser));
      })
      .catch((err: { status?: number }) => {
        // A sleeping server or a dropped line is not a no: only the server's own refusal signs anyone out
        if (known && err.status !== 401 && err.status !== 403) return;
        setUser(null);
        setToken(null);
        setStoredSessionToken(null);
        forgetAll();
        if (storedUser) localStorage.removeItem('fams_user');
      })
      .finally(() => setAuthReady(true));
  }, []);

  // An admin has just started requiring two-step sign-in: the server says so on the next request
  useEffect(() => {
    const ask = () => setUser((u) => (u ? { ...u, mfaEnabled: false, mfaEnrollmentSuggested: true } : u));
    window.addEventListener('fams:two-step-setup', ask);
    return () => window.removeEventListener('fams:two-step-setup', ask);
  }, []);

  const login = (newUser: User, newToken: string) => {
    setUser(newUser);
    setToken('cookie-session');
    // Keep JWT for Authorization header — cookie alone can fail through Vercel→Render rewrites.
    if (newToken) setStoredSessionToken(newToken);
    localStorage.setItem('fams_user', JSON.stringify(newUser));
  };

  const updateUser = (updates: Partial<User>) => {
    if (!user) return;
    const newUser = { ...user, ...updates };
    setUser(newUser);
    localStorage.setItem('fams_user', JSON.stringify(newUser));
  };

  const completeOnboarding = async () => {
    try {
      await apiCompleteOnboarding();
      updateUser({ hasSeenOnboarding: true });
    } catch (e) {
      console.error('Failed to complete onboarding', e);
    }
  };

  const logout = () => {
    apiLogout().catch(() => {}).finally(() => {
      disconnectSocket();
      setUser(null);
      setToken(null);
      setStoredSessionToken(null);
      forgetAll();
      localStorage.removeItem('fams_user');
      window.location.assign('/');
    });
  };

  return (
    <AuthContext.Provider value={{
      user,
      token,
      login,
      logout,
      updateUser,
      completeOnboarding,
      isAuthenticated: !!token,
      isAdmin: user?.role === 'admin',
      authReady,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
