/** Opened from the emailed link. It waits for a press, because some mail apps open links by themselves to check them. */
import { useState } from 'react';
import { Link } from 'react-router';
import { AuthLayout, AuthNotice } from '../../app/components/layout/AuthLayout';
import { confirmEmail, forgetLink, linkToken, RecoveryError } from './api';

export function ConfirmEmail() {
  const [token] = useState(linkToken);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [gone, setGone] = useState(!token);
  const [email, setEmail] = useState('');

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      setEmail((await confirmEmail(token)).email);
      forgetLink();
    } catch (err) {
      if (err instanceof RecoveryError && err.code === 'GONE') setGone(true);
      else setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const open = <Link to="/today" className="fams-btn fams-btn-primary fams-auth-submit w-full">Open FAMS</Link>;
  if (email) return <AuthLayout title="Your email is saved" subtitle={`If you forget your password, FAMS will send a link to ${email}.`}>{open}</AuthLayout>;
  if (gone) return <AuthLayout title="This link does not work any more" subtitle="Add your email again in Settings, under My account.">{open}</AuthLayout>;
  return (
    <AuthLayout title="Confirm your email" subtitle="FAMS will use it only for your account, such as a forgotten password.">
      {error && <div className="mb-4"><AuthNotice tone="danger">{error}</AuthNotice></div>}
      <button type="button" className="fams-btn fams-btn-primary fams-auth-submit w-full" disabled={busy} onClick={() => void confirm()}>{busy ? 'Saving…' : 'Confirm'}</button>
    </AuthLayout>
  );
}
