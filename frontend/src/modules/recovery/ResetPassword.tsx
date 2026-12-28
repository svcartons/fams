/** Opened from the emailed link: choose a new password. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { AuthField, AuthInput, AuthLayout, AuthNotice, AuthSubmit } from '../../app/components/layout/AuthLayout';
import { checkResetLink, forgetLink, linkToken, RecoveryError, setNewPassword } from './api';
import { BackToSignIn } from './ForgotPassword';
import { PasswordHints } from './PasswordHints';

export function ResetPassword() {
  const [token] = useState(linkToken);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gone, setGone] = useState(!token);
  const [done, setDone] = useState('');
  const [minLen, setMinLen] = useState(12);

  // An old link says so now, not after a new password has been thought up and typed
  useEffect(() => {
    if (!token) return;
    checkResetLink(token).then((r) => setMinLen(r.minLen), (err) => { if (err instanceof RecoveryError && err.code === 'GONE') setGone(true); });
  }, [token]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== again) return setError('The two passwords are not the same');
    setBusy(true);
    setError('');
    try {
      const { username } = await setNewPassword(token, password);
      forgetLink();
      setDone(username);
    } catch (err) {
      if (err instanceof RecoveryError && err.code === 'GONE') setGone(true);
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AuthLayout title="Your password is changed" subtitle="Every device was signed out. Sign in again with your new password.">
        <p className="mb-4 text-[14px] text-[var(--text)]">Your username is <strong translate="no">{done}</strong></p>
        <Link to="/login" className="fams-btn fams-btn-primary fams-auth-submit w-full">Sign in</Link>
      </AuthLayout>
    );
  }
  if (gone) {
    return (
      <AuthLayout title="This link does not work any more" subtitle="It has been used already, a newer one was sent, or 30 minutes have passed." footer={<BackToSignIn />}>
        <Link to="/forgot-password" className="fams-btn fams-btn-primary fams-auth-submit w-full">Email me a new link</Link>
      </AuthLayout>
    );
  }
  const eye = (
    <button type="button" onClick={() => setShow(!show)} className="fams-auth-input-action" aria-label={show ? 'Hide passwords' : 'Show passwords'}>
      {show ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
    </button>
  );
  return (
    <AuthLayout title="Choose a new password" subtitle="Use one you do not use anywhere else." footer={<BackToSignIn />}>
      <form onSubmit={submit} className="space-y-4">
        {error && <AuthNotice tone="danger">{error}</AuthNotice>}
        <AuthField label="New password" htmlFor="reset-new">
          <AuthInput id="reset-new" icon={Lock} type={show ? 'text' : 'password'} name="new-password" autoComplete="new-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} suffix={eye} />
        </AuthField>
        <AuthField label="New password again" htmlFor="reset-again">
          <AuthInput id="reset-again" icon={Lock} type={show ? 'text' : 'password'} name="confirm-password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
        </AuthField>
        <PasswordHints password={password} again={again} minLen={minLen} />
        <AuthSubmit loading={busy} loadingLabel="Saving…">Change password</AuthSubmit>
      </form>
    </AuthLayout>
  );
}
