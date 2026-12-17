import { useEffect, useId, useMemo, useState } from 'react';
import { label, t, type Lang } from '../i18n.ts';
import { activeSub, filterMenu, groupOf, type MenuGroup } from '../navigation.ts';
import { labelsMatch, openGroupsStore } from '../screen-search.ts';
import type { StorageLike } from '../session.ts';

/**
 * The sidebar (owner answer S2, 2026-12-17): folding sections that remember which are open,
 * the section of the page shown opened for it, a box that filters the menu, and on a phone a
 * drawer that slides in from the start side and closes when a page is chosen.
 *
 * The logic is navigation.ts's and screen-search.ts's; this is the markup around it. Like the
 * menu before it, it is NOT A CONTROL: it links to hashes, and every route asks the database.
 */
export function Sidebar({ lang, groups, favourites, navId, hash, isHome, personId, storage, drawerOpen, onCloseDrawer }: {
  lang: Lang;
  groups: readonly MenuGroup[];
  /** The person's favourite screens, as entries of the menu (preferences.ts). */
  favourites: readonly { readonly id: string; readonly labelKey: string }[];
  /** The menu id of the page shown (route.ts's navIdOf()), and its hash. */
  navId: string | null;
  hash: string;
  isHome: boolean;
  personId: string;
  storage: StorageLike | null;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
}) {
  const store = useMemo(() => openGroupsStore(storage, personId), [storage, personId]);
  const [open, setOpen] = useState<readonly string[]>(() => store.read());
  useEffect(() => setOpen(store.read()), [store]);
  const [query, setQuery] = useState('');
  const filterId = useId();

  const here = groupOf(groups, navId);
  const filtering = query.trim() !== '';
  const shown = useMemo(() => filterMenu(groups, query, labelsMatch), [groups, query]);

  // A page chosen closes the drawer, and clears the filter that found it.
  useEffect(() => {
    onCloseDrawer();
    setQuery('');
  }, [hash]);

  // The section of the page shown opens, and stays open until closed.
  useEffect(() => {
    if (here === null) return;
    setOpen((current) => {
      if (current.includes(here)) return current;
      const next = [...current, here];
      store.write(next);
      return next;
    });
  }, [here, store]);

  // Escape closes the drawer.
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onCloseDrawer(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen, onCloseDrawer]);

  const toggle = (key: string, isOpen: boolean) => {
    const next = isOpen ? open.filter((k) => k !== key) : [...open, key];
    setOpen(next);
    store.write(next);
  };
  const allOpen = groups.every((g) => open.includes(g.labelKey));
  const setAll = (value: boolean) => {
    const next = value ? groups.map((g) => g.labelKey) : [];
    setOpen(next);
    store.write(next);
  };

  return (
    <>
      {drawerOpen ? <div className="menu-scrim" aria-hidden="true" onClick={onCloseDrawer} /> : null}
      <nav id="console-menu" className={drawerOpen ? 'menu open' : 'menu'} aria-label={t(lang, 'menu_label')}>
        <div className="menu-tools">
          <label className="visually-hidden" htmlFor={filterId}>{t(lang, 'menu_filter')}</label>
          <input id={filterId} type="search" className="menu-filter" placeholder={t(lang, 'menu_filter')}
                 value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          <button type="button" className="link small menu-fold-all" onClick={() => setAll(!allOpen)}>
            {t(lang, allOpen ? 'menu_close_all' : 'menu_open_all')}
          </button>
        </div>
        {!filtering ? (
          <ul className="menu-top">
            <li>
              <a href="#" aria-current={isHome ? 'page' : undefined}>{t(lang, 'home')}</a>
            </li>
          </ul>
        ) : null}
        {!filtering && favourites.length > 0 ? (
          <section className="menu-group favourites">
            <h2 className="menu-group-title">{t(lang, 'nav_favourites')}</h2>
            <ul>
              {favourites.map((e) => (
                <li key={e.id}>
                  <a href={`#${e.id}`} aria-current={navId === e.id ? 'page' : undefined}>{label(lang, e.labelKey)}</a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {shown.map((group) => {
          const isOpen = filtering || open.includes(group.labelKey);
          const listId = `menu-${group.labelKey}`;
          return (
            <section key={group.labelKey} className="menu-group">
              <h2 className="menu-group-title">
                <button type="button" className="menu-group-toggle" aria-expanded={isOpen} aria-controls={listId}
                        disabled={filtering}
                        onClick={() => toggle(group.labelKey, isOpen)}>
                  <span>{label(lang, group.labelKey)}</span>
                  <span className="menu-chevron" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                </button>
              </h2>
              <ul id={listId} hidden={!isOpen}>
                {group.entries.map((entry) => {
                  const sub = activeSub(entry, hash);
                  return (
                    <li key={entry.id} className={entry.planned ? 'planned' : undefined}>
                      <a href={`#${entry.id}`} aria-current={navId === entry.id && sub === null ? 'page' : undefined}>
                        <span>{label(lang, entry.labelKey)}</span>
                        {entry.planned ? <span className="soon">{t(lang, 'menu_soon')}</span> : null}
                      </a>
                      {entry.subs.length > 0 ? (
                        <ul className="menu-subs">
                          {entry.subs.map((s) => (
                            <li key={s.hash}>
                              <a href={s.hash} aria-current={sub === s.hash ? 'page' : undefined}>{label(lang, s.labelKey)}</a>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
        {filtering && shown.length === 0 ? <p className="muted menu-none">{t(lang, 'menu_nothing_found')}</p> : null}
      </nav>
    </>
  );
}
