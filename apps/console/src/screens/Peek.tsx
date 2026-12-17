import { useEffect, useRef, type ReactNode } from 'react';
import { t, type Lang } from '../i18n.ts';
import { Icon } from './Icon.tsx';

/**
 * The side panel a record opens in beside its list, on a wide window (peek.ts). Close, or
 * Escape, goes back to the list's own address; the record keeps its own address while open.
 */
export function PeekPanel({ lang, closeHash, children }: { lang: Lang; closeHash: string; children: ReactNode }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Escape inside a dialog or a field is theirs; on the panel itself it closes it.
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target !== null && target.closest('dialog, input, select, textarea') !== null) return;
      window.location.hash = closeHash;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeHash]);
  return (
    <aside className="peek" ref={panel} tabIndex={-1} aria-label={t(lang, 'peek_label')}>
      <div className="peek-bar">
        <a className="peek-x" href={closeHash} title={t(lang, 'peek_close')} aria-label={t(lang, 'peek_close')}><Icon name="x" /></a>
      </div>
      <div className="peek-body">{children}</div>
    </aside>
  );
}
