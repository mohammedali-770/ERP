import { useEffect, useRef, useState } from 'react';
import { label, t, type Lang } from '../i18n.ts';
import { activeSub, appHref, type MenuGroup } from '../navigation.ts';
import { Icon } from './Icon.tsx';

/**
 * The application switcher in the top bar (Spicy Meal merge plan, Phase A): the application
 * the page shown is in, as a button that drops a menu of every application the person has.
 * On the launcher it names nothing and offers the menu all the same.
 */
export function AppSwitcher({ lang, groups, current }: { lang: Lang; groups: readonly MenuGroup[]; current: MenuGroup | null }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); button.current?.focus(); }
    };
    const onDown = (e: MouseEvent) => {
      if (box.current !== null && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  if (groups.length === 0) return null;
  return (
    <div className="hud-app-box" ref={box}>
      <button ref={button} type="button" className="hud-app" aria-haspopup="true" aria-expanded={open}
              title={t(lang, 'hud_switch_app')} onClick={() => setOpen((o) => !o)}>
        {current !== null
          ? <span className={`gem t-${current.id}`} aria-hidden="true"><Icon name={current.icon} /></span>
          : <span className="gem t-grid" aria-hidden="true"><Icon name="grid" /></span>}
        <span className="hud-app-n">{current !== null ? label(lang, current.labelKey) : t(lang, 'lx_apps')}</span>
        <span className="hud-app-v" aria-hidden="true"><Icon name="chevD" /></span>
      </button>
      {open ? (
        <ul className="pop-menu" aria-label={t(lang, 'hud_switch_app')}>
          {groups.map((g) => (
            <li key={g.id}>
              <a href={appHref(g)} aria-current={current?.id === g.id ? 'true' : undefined} onClick={() => setOpen(false)}>
                <span className={`gem sm t-${g.id}`} aria-hidden="true"><Icon name={g.icon} /></span>
                <span>{label(lang, g.labelKey)}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The tabs under the top bar: the screens of the application the page shown is in, then its
 * planned screens, greyed with "Soon" (owner answer S1). The screen shown is marked; when it has
 * sub-pages, they are a second, smaller row of tabs under it. A row too long for the screen
 * scrolls sideways.
 */
export function AppTabs({ lang, app, navId, hash }: { lang: Lang; app: MenuGroup; navId: string | null; hash: string }) {
  const entry = app.entries.find((e) => e.id === navId) ?? null;
  const sub = entry === null ? null : activeSub(entry, hash);
  return (
    <>
      <nav className="rail" aria-label={t(lang, 'hud_tabs', { app: label(lang, app.labelKey) })}>
        <div className="rail-tabs">
          {app.entries.map((e) => (
            <a key={e.id} href={`#${e.id}`} className={`rail-t${e.id === navId ? ' on' : ''}${e.planned ? ' planned' : ''}`}
               aria-current={e.id === navId && sub === null ? 'page' : undefined}>
              <span>{label(lang, e.labelKey)}</span>
              {e.planned ? <span className="soon">{t(lang, 'menu_soon')}</span> : null}
            </a>
          ))}
        </div>
      </nav>
      {entry !== null && entry.subs.length > 0 ? (
        <nav className="rail rail-subs" aria-label={t(lang, 'hud_sub_tabs', { page: label(lang, entry.labelKey) })}>
          <div className="rail-tabs">
            <a href={`#${entry.id}`} className={`rail-t${sub === null ? ' on' : ''}`} aria-current={sub === null ? 'page' : undefined}>
              {label(lang, entry.labelKey)}
            </a>
            {entry.subs.map((s) => (
              <a key={s.hash} href={s.hash} className={`rail-t${sub === s.hash ? ' on' : ''}`} aria-current={sub === s.hash ? 'page' : undefined}>
                {label(lang, s.labelKey)}
              </a>
            ))}
          </div>
        </nav>
      ) : null}
    </>
  );
}
