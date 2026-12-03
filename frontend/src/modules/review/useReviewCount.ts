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
    load();
    const id = setInterval(load, 60000);
    window.addEventListener(REVIEW_CHANGED, load);
    return () => {
      active = false;
      clearInterval(id);
      window.removeEventListener(REVIEW_CHANGED, load);
    };
  }, [enabled]);
  return count;
}
