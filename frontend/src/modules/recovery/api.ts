export class RecoveryError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}
async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/auth${path}`, { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new RecoveryError('Could not reach FAMS. Check the internet and try again.');
  }
  const reply = await res.json().catch(() => ({}));
  if (!res.ok) throw new RecoveryError(reply.error || 'Something went wrong. Try again.', reply.code);
  return reply as T;
}
export const askForReset = (username: string) => post<{ ok: true }>('/forgot-password', { username });
export const checkResetLink = (token: string) => post<{ minLen: number }>('/reset-password/check', { token });
export const setNewPassword = (token: string, password: string) => post<{ username: string }>('/reset-password', { token, password });
export const confirmEmail = (token: string) => post<{ email: string }>('/confirm-email', { token });

/** The secret part of an emailed link is after the #, which a browser never sends, so it stays out of every log. */
export const linkToken = (): string => window.location.hash.slice(1);
/** Once used, it is taken out of the address, so it does not stay in the browser's history. */
export const forgetLink = (): void => window.history.replaceState(null, '', window.location.pathname);
