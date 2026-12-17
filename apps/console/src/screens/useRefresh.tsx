/**
 * Screens that refresh themselves (Spicy Meal merge, Phase E; owner decision 5 of 2026-12-16,
 * docs/program/feature-gap-plan.md; ADR-0021's and ADR-0025's addenda of 2026-12-17).
 *
 * THE CONSOLE'S ONE TIMER. Every 20 seconds, while the shell is shown, the tab is in front and
 * nobody is typing (refresh.ts, mayRefresh), the tick moves; the bell, the home and the waiting
 * lists read again on it, quietly, keeping what they show until the answer arrives.
 *
 * Every request moves the session's idle clock (0014), so an open console now stays signed in
 * until the 12-hour limit, as the owner chose. The Lock button (App.tsx) ends the session at
 * once for a shared computer; a tab in the background asks nothing, so a console left
 * behind a closed lid or another window still signs itself out after 30 minutes.
 */
import { useEffect, useState } from 'react';
import { mayRefresh, REFRESH_EVERY_MS } from '../refresh.ts';

export function useRefreshTick(active: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => {
      if (mayRefresh(document)) setTick((n) => n + 1);
    }, REFRESH_EVERY_MS);
    return () => window.clearInterval(id);
  }, [active]);
  return tick;
}
