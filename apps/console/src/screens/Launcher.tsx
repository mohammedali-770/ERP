import { useId, useMemo, useState, type ReactNode } from 'react';
import { label, t, type Lang } from '../i18n.ts';
import { foundHref, greetingKey, launcherSearch, riyadhHour, tileCount } from '../launcher.ts';
import { appHref, type MenuGroup } from '../navigation.ts';
import type { ScreenEntry } from '../screen-search.ts';
import { Icon } from './Icon.tsx';
import logo from '../assets/brand/mark.svg';

/**
 * The launcher (Spicy Meal merge plan, Phase A, 2026-12-17; owner answer 1: his launcher and
 * tabs): a stage with a greeting, the day in both calendars and a search box; the person's
 * favourites and recent screens on a dock; one tile per application they may open; and under
 * them what is waiting for them (the home cards, `children`).
 *
 * The logic is launcher.ts's and navigation.ts's. NOT A CONTROL: every tile is a link, and
 * every route asks the database (CAP-P04).
 */
export function Launcher({ lang, groups, person, place, favourites, recent, children }: {
  lang: Lang;
  groups: readonly MenuGroup[];
  person: string;
  /** Where the person is working, as the facility picker names it. */
  place: string;
  favourites: readonly ScreenEntry[];
  recent: readonly ScreenEntry[];
  children?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const now = useMemo(() => new Date(), []);
  const found = useMemo(() => launcherSearch(groups, query), [groups, query]);
  const searching = query.trim() !== '';
  const gregorian = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', {
    timeZone: 'Asia/Riyadh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
  const hijri = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-islamic-umalqura-nu-latn' : 'en-GB-u-ca-islamic-umalqura', {
    timeZone: 'Asia/Riyadh', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
  const recentOnly = recent.filter((r) => !favourites.some((f) => f.id === r.id)).slice(0, 6);

  const tile = (g: MenuGroup, i: number) => {
    const count = tileCount(g);
    return (
      <a key={g.id} className={`app-card t-${g.id}`} href={appHref(g)} style={{ ['--i' as string]: Math.min(i, 14) }}>
        <span className="app-bg" aria-hidden="true"><i className="app-aura" /><i className="app-mark"><Icon name={g.icon} /></i></span>
        <span className={`gem app-ic t-${g.id}`} aria-hidden="true"><Icon name={g.icon} /></span>
        <span className="app-t">
          <b className="app-n">{label(lang, g.labelKey)}</b>
          <span className="app-d">{label(lang, g.descKey)}</span>
        </span>
        <span className="app-f">
          <span className="app-c">{t(lang, count.key, { n: count.n })}</span>
          <span className="app-go" aria-hidden="true"><Icon name="chevR" /></span>
        </span>
      </a>
    );
  };
  const chip = (e: ScreenEntry, fav: boolean) => (
    <a key={e.id} className={fav ? 'lx-chip fav' : 'lx-chip'} href={`#${e.id}`}>
      <Icon name={fav ? 'star' : 'clock'} /><span>{label(lang, e.labelKey)}</span>
    </a>
  );

  return (
    <div className="lx">
      <header className="lx-hero">
        <div className="lx-copy">
          <p className="lx-eyebrow">{t(lang, 'app_title')}</p>
          <h1 className="lx-hi">{t(lang, greetingKey(riyadhHour(now)))}{lang === 'ar' ? '،' : ','} <b>{person}</b></h1>
          <p className="lx-meta"><span>{place}</span><span>{gregorian}</span><span>{hijri}</span></p>
          <div className="lx-search">
            <Icon name="search" />
            <label htmlFor={searchId} className="visually-hidden">{t(lang, 'lx_search')}</label>
            <input id={searchId} type="search" placeholder={t(lang, 'lx_search')} autoComplete="off" spellCheck={false}
                   value={query} onChange={(e) => setQuery(e.target.value)}
                   onKeyDown={(e) => {
                     if (e.key === 'Escape' && query !== '') { e.stopPropagation(); setQuery(''); }
                     if (e.key === 'Enter') {
                       const first = found.screens[0] !== undefined ? foundHref(found.screens[0]) : (found.apps[0] ? appHref(found.apps[0]) : null);
                       if (first !== null) window.location.hash = first;
                     }
                   }} />
          </div>
        </div>
        <div className="lx-medal" aria-hidden="true"><img className="lx-logo" src={logo} alt="" /></div>
      </header>

      {searching ? (
        <div className="lx-body">
          {found.apps.length > 0 ? (
            <section className="lx-sec">
              <h2 className="lx-h">{t(lang, 'lx_apps')}</h2>
              <div className="lx-grid">{found.apps.map(tile)}</div>
            </section>
          ) : null}
          {found.screens.length > 0 ? (
            <section className="lx-sec">
              <h2 className="lx-h">{t(lang, 'lx_screens')}</h2>
              <div className="lx-hits">
                {found.screens.map((hit) => (
                  <a key={foundHref(hit)} className={hit.entry.planned ? 'lx-hit planned' : 'lx-hit'} href={foundHref(hit)}>
                    <span className={`gem sm t-${hit.app.id}`} aria-hidden="true"><Icon name={hit.app.icon} /></span>
                    <b>{label(lang, (hit.sub ?? hit.entry).labelKey)}</b>
                    <small>{hit.entry.planned ? t(lang, 'menu_soon')
                      : hit.sub !== null ? `${label(lang, hit.app.labelKey)} · ${label(lang, hit.entry.labelKey)}` : label(lang, hit.app.labelKey)}</small>
                    <span className="app-go" aria-hidden="true"><Icon name="chevR" /></span>
                  </a>
                ))}
              </div>
            </section>
          ) : null}
          {found.apps.length === 0 && found.screens.length === 0 ? <p className="lx-none">{t(lang, 'lx_nothing')}</p> : null}
        </div>
      ) : (
        <div className="lx-body">
          {favourites.length > 0 || recentOnly.length > 0 ? (
            <div className="lx-dock">
              {favourites.length > 0 ? (
                <section className="lx-sec">
                  <h2 className="lx-h">{t(lang, 'lx_favourites')}</h2>
                  <div className="lx-chips">{favourites.map((f) => chip(f, true))}</div>
                </section>
              ) : null}
              {recentOnly.length > 0 ? (
                <section className="lx-sec">
                  <h2 className="lx-h">{t(lang, 'lx_recent')}</h2>
                  <div className="lx-chips">{recentOnly.map((r) => chip(r, false))}</div>
                </section>
              ) : null}
            </div>
          ) : null}
          <section className="lx-sec">
            <h2 className="lx-h">{t(lang, 'lx_apps')}</h2>
            <div className="lx-grid">{groups.map(tile)}</div>
          </section>
          {children}
        </div>
      )}
    </div>
  );
}
