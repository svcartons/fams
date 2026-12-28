import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, User } from 'lucide-react';
import { AuthField, AuthInput, AuthLayout, AuthNotice, AuthSubmit } from '../../app/components/layout/AuthLayout';
import { askForReset } from './api';

export const BackToSignIn = () => (
  <Link to="/login" className="fams-auth-link inline-flex items-center gap-2"><ArrowLeft className="w-4 h-4" aria-hidden="true" />Back to sign in</Link>
);

export function ForgotPassword() {
  const [username, setUsername] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await askForReset(username);
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <AuthLayout title="Check your email" subtitle={`If “${username.trim()}” has an email saved in FAMS, a link is on its way. It works for 30 minutes.`} footer={<BackToSignIn />}>
        <AuthNotice>
          Nothing after 5 minutes? Look in spam. If it is not there, no email is saved for you: ask your FAMS admin to set a new password.
        </AuthNotice>
        <button type="button" className="fams-btn fams-btn-outline w-full mt-4" onClick={() => setSent(false)}>Try another username</button>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Forgot your password?" subtitle="We will email you a link to choose a new one." footer={<BackToSignIn />}>
      <form onSubmit={submit} className="space-y-4">
        {error && <AuthNotice tone="danger">{error}</AuthNotice>}
        <AuthField label="Username" htmlFor="forgot-username">
          <AuthInput id="forgot-username" icon={User} name="username" autoComplete="username" required autoFocus maxLength={200} value={username} onChange={(e) => setUsername(e.target.value)} />
        </AuthField>
        <AuthSubmit loading={busy} loadingLabel="Sending…">Email me a link</AuthSubmit>
      </form>
    </AuthLayout>
  );
}
