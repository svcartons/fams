/** What can be said about a new password while it is typed. Runs in the browser only; the server checks again. */
export type Hint = { text: string; state: 'waiting' | 'good' | 'bad' };

export function passwordHints(p: { password: string; again: string; minLen: number; current?: string }): Hint[] {
  const { password, again, minLen, current } = p;
  const missing = minLen - password.length;
  const hints: Hint[] = [
    missing <= 0
      ? { text: `At least ${minLen} characters`, state: 'good' }
      : { text: password ? `${missing} more ${missing === 1 ? 'character' : 'characters'} needed` : `At least ${minLen} characters`, state: 'waiting' },
  ];
  // Only where the old one was typed too. After a forgotten password nobody has it, so only the server can tell
  if (current !== undefined) {
    const same = !!password && password === current;
    hints.push({ text: same ? 'This is your old password' : 'Different from your old password', state: same ? 'bad' : password && current ? 'good' : 'waiting' });
  }
  // Not called wrong while it is still being typed
  const soFar = password.startsWith(again);
  hints.push(again && password === again
    ? { text: 'Both passwords match', state: 'good' }
    : { text: again && !soFar ? 'The two passwords are not the same' : 'Both passwords match', state: again && !soFar ? 'bad' : 'waiting' });
  return hints;
}
