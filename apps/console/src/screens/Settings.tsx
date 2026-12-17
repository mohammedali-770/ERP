import { label, t, type Lang } from '../i18n.ts';
import type { SettingsSection } from '../settings.ts';
import { Icon } from './Icon.tsx';

/**
 * The settings page (settings.ts): every setting the person may open, by what it is about, each
 * a link to the page that keeps it, and the settings still to come marked "Soon". It holds and
 * writes nothing itself, and asks nothing of the edge.
 */
export function Settings({ lang, sections }: { lang: Lang; sections: readonly SettingsSection[] }) {
  return (
    <section className="settings-page">
      <header className="page-header"><h1>{t(lang, 'nav_settings')}</h1></header>
      <p className="muted">{t(lang, 'settings_intro')}</p>
      {sections.map((s) => (
        <section key={s.titleKey} className="settings-section">
          <h2>{label(lang, s.titleKey)}</h2>
          <ul className="settings-list">
            {s.rows.map((r) => (
              <li key={r.hash}>
                <a className="settings-row" href={r.hash}>
                  <span className="settings-t">
                    <b>{label(lang, r.labelKey)}</b>
                    <span className="muted">{label(lang, r.descKey)}</span>
                  </span>
                  <Icon name="chevR" />
                </a>
              </li>
            ))}
            {(s.soon ?? []).map((r) => (
              <li key={r.labelKey}>
                <div className="settings-row planned" aria-disabled="true">
                  <span className="settings-t">
                    <b>{label(lang, r.labelKey)} <span className="soon">{t(lang, 'menu_soon')}</span></b>
                    <span className="muted">{label(lang, r.descKey)}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
