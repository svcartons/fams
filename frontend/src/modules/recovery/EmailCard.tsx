/** Settings > My account: where a forgotten-password link goes. */
import { useState } from 'react';
import { startEmailChange } from '../../api/client';

export function EmailCard({ email, hasPassword }: { email?: string | null; hasPassword: boolean }) {
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      setSentTo((await startEmailChange(address, password)).email);
      setEditing(false);
      setAddress('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <div className="fams-settings-card">
      <div className="fams-settings-card-header">
        <div>
          <h2 className="fams-settings-card-title">Email for a forgotten password</h2>
          <p className="fams-settings-card-desc">{email ? 'A link to choose a new password is sent here.' : 'Without one, only an admin can set a new password for you.'}</p>
        </div>
      </div>
      <div className="fams-settings-card-body fams-account-form">
        {sentTo && <p role="status" className="text-sm text-[var(--text)]">We sent a link to <strong>{sentTo}</strong>. Open it within an hour to finish.</p>}
        {!editing ? (
          <>
            <p className="text-sm text-[var(--text)]">{email ?? 'No email saved'}</p>
            <div><button type="button" className={`fams-btn ${email ? 'fams-btn-outline' : 'fams-btn-primary'}`} disabled={!hasPassword} onClick={() => { setEditing(true); setSentTo(''); }}>{email ? 'Change email' : 'Add email'}</button></div>
            {!hasPassword && <p className="fams-settings-hint">You sign in with Google. Set a password below first.</p>}
          </>
        ) : (
          <form onSubmit={submit} className="fams-account-form">
            <div className="fams-account-field">
              <label htmlFor="recovery-email" className="fams-settings-label">New email</label>
              <input id="recovery-email" type="email" autoComplete="email" required autoFocus maxLength={254} className="fams-input" value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            <div className="fams-account-field">
              <label htmlFor="recovery-password" className="fams-settings-label">Your password</label>
              <input id="recovery-password" type="password" autoComplete="current-password" required className="fams-input" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
            <div className="flex gap-2">
              <button type="submit" className="fams-btn fams-btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send link'}</button>
              <button type="button" className="fams-btn fams-btn-outline" disabled={busy} onClick={() => { setEditing(false); setError(''); setPassword(''); }}>Cancel</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
