/** Settings > Supervisor access: everyone who can sign in, and a new password for someone who forgot theirs. */
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getUsers, updateUser } from '../../api/client';

type Person = { id: string; username: string; name: string; role: string };

export function SignIns({ me }: { me?: string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    getUsers().then(setPeople).catch((err: Error) => setError(err.message));
  }, []);

  const open = (id: string) => { setEditing(id); setPassword(''); setProblem(''); };
  const save = async (event: React.FormEvent, person: Person) => {
    event.preventDefault();
    setBusy(true);
    setProblem('');
    try {
      await updateUser(person.id, { password });
      toast.success(`New password set for ${person.name}. They were signed out everywhere.`);
      open('');
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const others = people?.filter((p) => p.id !== me) ?? [];
  return (
    <div className="fams-settings-card">
      <div className="fams-settings-card-header">
        <div>
          <h2 className="fams-settings-card-title">People who can sign in</h2>
          <p className="fams-settings-card-desc">Set a new password for someone who forgot theirs. To add a person, use the key button on the Workers page.</p>
        </div>
      </div>
      <div className="fams-settings-card-body">
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        {people && others.length === 0 && <p className="text-sm text-[var(--muted)]">Only you.</p>}
        <ul className="divide-y divide-[var(--border)]">
          {others.map((p) => (
            <li key={p.id} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-[var(--text)]"><strong className="font-medium">{p.name}</strong> <span className="text-[var(--muted)]" translate="no">{p.username}</span> <span className="fams-chip is-out">{p.role}</span></p>
                {editing !== p.id && <button type="button" className="fams-btn fams-btn-outline" onClick={() => open(p.id)}>Set new password</button>}
              </div>
              {editing === p.id && (
                <form onSubmit={(e) => void save(e, p)} className="fams-account-form mt-3">
                  <div className="fams-account-field">
                    <label htmlFor={`new-${p.id}`} className="fams-settings-label">New password for {p.name}</label>
                    <input id={`new-${p.id}`} className="fams-input" autoComplete="off" autoCapitalize="none" spellCheck={false} required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  <p className="fams-settings-hint">Tell them yourself, not in a group chat. They are signed out everywhere.</p>
                  {problem && <p role="alert" className="text-sm text-[var(--danger)]">{problem}</p>}
                  <div className="flex gap-2">
                    <button type="submit" className="fams-btn fams-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
                    <button type="button" className="fams-btn fams-btn-outline" disabled={busy} onClick={() => open('')}>Cancel</button>
                  </div>
                </form>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
