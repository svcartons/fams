import { useEffect, useState, type ReactNode } from 'react';

/**
 * One tab's content. Once opened it stays on the page, only hidden, so coming back to it is instant and keeps
 * what was typed or chosen there. With `preload` it is made ready soon after the page opens.
 */
export function TabPane({ active, preload = false, children }: { active: boolean; preload?: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(active);
  if (active && !opened) setOpened(true);
  useEffect(() => {
    if (!preload || opened) return;
    const id = setTimeout(() => setOpened(true), 600);
    return () => clearTimeout(id);
  }, [preload, opened]);
  return opened || active ? <div className="fams-tab-pane" hidden={!active}>{children}</div> : null;
}

/** Calls `refresh` each time a tab is shown again: something may have changed while it was hidden. */
export function useShownAgain(active: boolean, refresh: () => void) {
  const [was, setWas] = useState(active);
  useEffect(() => {
    if (active === was) return;
    setWas(active);
    if (active) refresh();
  }, [active, was, refresh]);
}
