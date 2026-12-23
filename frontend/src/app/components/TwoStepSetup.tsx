/** Shown in place of the app when the company requires two-step sign-in and this person has not set it up. */
import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { enableMfa, setupMfa } from '../../api/client';
import { useAuth } from '../hooks/useAuth';
import { AuthField, AuthInput, AuthLayout, AuthNotice, AuthSubmit } from './layout/AuthLayout';

export function TwoStepSetup() {
  const { updateUser, logout } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!setup) {
        setSetup(await setupMfa());
      } else {
        await enableMfa(otp);
        updateUser({ mfaEnabled: true, mfaEnrollmentSuggested: false });
        toast.success('Two-step sign-in is on');
      }
    } catch (err: any) {
      setError(err.message || 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="Set up two-step sign-in"
      subtitle="Your company requires a code from an authenticator app, as well as your password."
      footer={<button type="button" className="fams-auth-link" onClick={logout}>Sign out</button>}
    >
      {error && <AuthNotice tone="danger">{error}</AuthNotice>}
      <form onSubmit={submit} noValidate>
        {!setup ? (
          <AuthNotice>You need an authenticator app on your phone, such as Google Authenticator. Install it first, then continue.</AuthNotice>
        ) : (
          <>
            <AuthNotice>
              In the app, choose to enter a setup key. Name it FAMS and type this key:
              <strong className="block mt-2 font-mono text-[15px] break-all select-all">{setup.secret.match(/.{1,4}/g)?.join(' ')}</strong>
              <a className="fams-auth-link block mt-2" href={setup.otpauthUrl}>On your phone? Open it in the app</a>
            </AuthNotice>
            <AuthField label="6-digit code from the app" htmlFor="two-step-code">
              <AuthInput id="two-step-code" name="otp" icon={ShieldCheck} type="text" inputMode="numeric" autoComplete="one-time-code" required maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" />
            </AuthField>
          </>
        )}
        <AuthSubmit loading={busy} loadingLabel="One moment…" disabled={!!setup && otp.length !== 6}>{setup ? 'Turn on and continue' : 'Continue'}</AuthSubmit>
      </form>
    </AuthLayout>
  );
}
