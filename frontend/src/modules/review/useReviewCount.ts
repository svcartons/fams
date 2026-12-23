/** The number of punches waiting for review, for the navigation badge. */
import { useEffect, useState } from 'react';
import { getReviewCount } from './api';

export const REVIEW_CHANGED = 'fams:review-changed';

export function useReviewCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () => {
      getReviewCount()
        .then((r) => active && setCount(r.pending))
        .catch(() => {});
    };
    // The badge can wait: the screen being opened asks first
    const first = setTimeout(load, 2500);
    const id = setInterval(load, 60000);
    window.addEventListener(REVIEW_CHANGED, load);
    return () => {
      active = false;
      clearTimeout(first);
      clearInterval(id);
      window.removeEventListener(REVIEW_CHANGED, load);
    };
  }, [enabled]);
  return count;
}
