/** The Lunch button: the next face confirmed shortly after a tap is a lunch punch. No React. */

export const LUNCH_SELECT_MS = 20_000;

export function createLunchMode() {
  let until = 0;
  const selected = (now: number) => now < until;
  return {
    select(now: number) {
      until = now + LUNCH_SELECT_MS;
    },
    cancel() {
      until = 0;
    },
    selected,
    /** The type of the punch about to be made; the selection is used up. */
    take(now: number): 'auto' | 'lunch-break' {
      const type = selected(now) ? 'lunch-break' : 'auto';
      until = 0;
      return type;
    },
  };
}
