import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { getGoogleClientId, kioskGooglePair, kioskUnlock } from '../api';
import { setKioskCompanyName, setStoredKioskToken } from '../token';
import { getDeviceName, setDeviceName } from '../../../app/utils/report';
import { AuthField, AuthInput, AuthSubmit } from '../../../app/components/layout/AuthLayout';
import { PwaInstallButton } from '../../../app/components/PwaInstallButton';

function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  const existing = document.querySelector('script[data-google-gsi]') as HTMLScriptElement | null;
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In')));
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.googleGsi = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In'));
    document.head.appendChild(script);
  });
}

/** Shown while the device has no kiosk token. Stores the token, then calls onPaired(). */
export function PairingScreen({
  pairError,
  setPairError,
  onUnlockStarted,
  onPaired,
}: {
  pairError: string | null;
  setPairError(message: string | null): void;
  onUnlockStarted(): void;
  onPaired(): Promise<void>;
}) {
  const googleBtnRef = useRef<HTMLDivElement>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleConfigError, setGoogleConfigError] = useState<string | null>(null);
  const latest = useRef({ setPairError, onUnlockStarted, onPaired });
  latest.current = { setPairError, onUnlockStarted, onPaired };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needsOtp, setNeedsOtp] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [name, setName] = useState(getDeviceName);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setUnlocking(true);
    onUnlockStarted();
    setPairError(null);
    try {
      const { token, companyName } = await kioskUnlock(username.trim(), password, otp || undefined);
      setStoredKioskToken(token);
      setKioskCompanyName(companyName);
      setPassword('');
      await onPaired();
    } catch (err: any) {
      if (err?.code === 'MFA_REQUIRED') setNeedsOtp(true);
      setPairError(err?.code === 'MFA_REQUIRED' ? 'Enter the 6-digit code from your authenticator app.' : err?.message || 'Sign in failed');
    } finally {
      setUnlocking(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const handleGoogleCredential = async (credential: string) => {
      setGoogleLoading(true);
      latest.current.onUnlockStarted();
      latest.current.setPairError(null);
      try {
        const { token } = await kioskGooglePair(credential);
        setStoredKioskToken(token);
        setKioskCompanyName(null);
        await latest.current.onPaired();
      } catch (err: any) {
        latest.current.setPairError(err?.message || 'Google Sign-In failed. Use an authorized admin account.');
      } finally {
        if (!cancelled) setGoogleLoading(false);
      }
    };

    (async () => {
      try {
        const { clientId } = await getGoogleClientId();
        if (cancelled) return;
        if (!clientId) {
          setGoogleConfigError(
            'Google Sign-In not configured. Add GOOGLE_CLIENT_ID on the server, then reload.'
          );
          return;
        }
        setGoogleConfigError(null);
        await loadGoogleScript();
        if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return;

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) void handleGoogleCredential(response.credential);
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        googleBtnRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(googleBtnRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'rectangular',
          width: Math.min(googleBtnRef.current.offsetWidth || 320, 360),
          logo_alignment: 'left',
        });
      } catch {
        if (!cancelled) {
          setGoogleConfigError('Unable to load Google Sign-In. Check network and try again.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="fams-kiosk-pair">
      <div className="fams-kiosk-pair-card">
        <div className="fams-kiosk-pair-icon">
          <ShieldCheck className="h-8 w-8 text-[var(--accent)]" strokeWidth={1.75} />
        </div>
        <p className="fams-kiosk-pair-eyebrow">FAMS</p>
        <h1 className="fams-kiosk-pair-title">Floor kiosk</h1>
        <p className="fams-kiosk-pair-copy">
          Install this page to the home screen for a full-screen scanner. An admin
          signs in once to set up this device. Nobody stays signed in on it.
        </p>

        <PwaInstallButton variant="kiosk" />

        {googleConfigError && (
          <div className="fams-alert fams-alert-warning mb-4 text-left" role="status">
            {googleConfigError}
          </div>
        )}
        {pairError && (
          <div className="fams-alert fams-alert-danger mb-4 text-left" role="alert">
            {pairError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="text-left">
          <AuthField label="Username">
            <AuthInput value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" required />
          </AuthField>
          <AuthField label="Password">
            <AuthInput type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" required />
          </AuthField>
          {needsOtp && (
            <AuthField label="Authenticator code">
              <AuthInput inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} required />
            </AuthField>
          )}
          <AuthField label="Device name (optional)">
            <AuthInput value={name} onChange={(e) => { setName(e.target.value); setDeviceName(e.target.value); }} placeholder="Gate 1 tablet" maxLength={40} />
          </AuthField>
          <AuthSubmit loading={unlocking}>Set up this device</AuthSubmit>
        </form>

        <a href="/privacy" className="fams-auth-link block text-center text-[12px] my-2">Privacy policy</a>

        <div
          ref={googleBtnRef}
          className="fams-kiosk-google-host"
          aria-busy={googleLoading}
          aria-label="Sign in with Google to unlock kiosk"
        />
        {googleLoading && <p className="fams-kiosk-pair-status">Unlocking device…</p>}
        <p className="fams-kiosk-pair-hint">
          After unlock, this tablet stays paired until an admin regenerates the kiosk token.
        </p>
      </div>
    </div>
  );
}
