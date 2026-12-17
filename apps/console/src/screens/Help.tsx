import { useEffect, useRef, useState } from 'react';
import { label, t, type Lang } from '../i18n.ts';
import { inLang, runs, showMeIndex, type HelpChapter, type HelpTopic } from '../help.ts';
import { Icon } from './Icon.tsx';

function Sentence({ text }: { text: string }) {
  return <>{runs(text).map((r, i) => (r.bold ? <b key={i}>{r.text}</b> : <span key={i}>{r.text}</span>))}</>;
}

/** The controls a step may name: the screen's buttons, links, tabs and field labels, never the guide's own. */
const SHOWN = 'main button, main a, main summary, main label, main [role="tab"], .rail button, .rail a';

/**
 * "Show me": scrolls to the control a step names and makes it glow once. The glow is a CSS
 * animation that removes itself when it ends, so no timer runs; with motion switched off it is
 * a still ring that fades.
 */
function showMe(step: string): boolean {
  const controls = [...document.querySelectorAll<HTMLElement>(SHOWN)]
    .filter((el) => el.closest('.help-panel') === null && el.getClientRects().length > 0);
  const i = showMeIndex(step, controls.map((el) => el.innerText || el.textContent || el.getAttribute('aria-label') || ''));
  if (i === null) return false;
  const el = controls[i]!;
  el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  el.classList.remove('show-me');
  void el.offsetWidth;
  el.classList.add('show-me');
  el.addEventListener('animationend', () => el.classList.remove('show-me'), { once: true });
  return true;
}

/** A guide's words: what the screen is for, its steps and its tips. In the panel, a step naming a control offers "Show me". */
export function HelpBody({ lang, topic, pointing = false }: { lang: Lang; topic: HelpTopic; pointing?: boolean }) {
  const [missed, setMissed] = useState<number | null>(null);
  return (
    <>
      <p className="help-what"><Sentence text={inLang(topic.what, lang)} /></p>
      <h3>{t(lang, 'help_steps')}</h3>
      <ol className="help-steps">
        {topic.steps.map((s, i) => (
          <li key={i}>
            <span className="help-n" aria-hidden="true">{i + 1}</span>
            <span>
              <Sentence text={inLang(s, lang)} />
              {pointing && runs(inLang(s, lang)).some((r) => r.bold) ? (
                <>
                  {' '}
                  <button type="button" className="link help-show" onClick={() => setMissed(showMe(inLang(s, lang)) ? null : i)}>
                    {t(lang, 'help_show_me')}
                  </button>
                  {missed === i ? <span className="muted" role="status"> {t(lang, 'help_not_here')}</span> : null}
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {topic.tips !== undefined && topic.tips.length > 0 ? (
        <div className="help-tips">
          <h3>{t(lang, 'help_tips')}</h3>
          <ul>{topic.tips.map((s, i) => <li key={i}><Sentence text={inLang(s, lang)} /></li>)}</ul>
        </div>
      ) : null}
    </>
  );
}

/**
 * The how-to guide beside the screen (help.ts): what the screen is for, its steps and its tips.
 * Opened from the "?" in the top bar; closed by its own button or Escape. Nothing is asked of
 * the edge, and no timer runs.
 */
export function HelpPanel({ lang, title, topic, onClose }: { lang: Lang; title: string; topic: HelpTopic; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus();
    // Taken on the capture phase and marked handled, so Escape closes the guide alone and
    // never the record panel beside it (whose listener skips a handled key).
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target !== null && target.closest('dialog, .scan-overlay') !== null) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <aside className="help-panel" ref={panel} tabIndex={-1} aria-labelledby="help-title">
      <header>
        <span className="help-badge" aria-hidden="true"><Icon name="help" /></span>
        <div>
          <small>{t(lang, 'help_eyebrow')}</small>
          <h2 id="help-title">{title}</h2>
        </div>
        <button type="button" className="help-x" onClick={onClose} title={t(lang, 'help_close')} aria-label={t(lang, 'help_close')}>
          <Icon name="x" />
        </button>
      </header>
      <div className="help-body"><HelpBody lang={lang} topic={topic} pointing /></div>
    </aside>
  );
}

/**
 * The help page (gap 22): every guide of the screens this person may open, by application, each
 * folded until opened, with a link to its screen. The same words as the "?" panel; nothing is
 * asked of the edge.
 */
export function HelpPage({ lang, chapters, home }: { lang: Lang; chapters: readonly HelpChapter[]; home: HelpTopic | null }) {
  return (
    <section className="help-page">
      <header className="page-header"><h1>{t(lang, 'nav_help')}</h1></header>
      <p className="muted">{t(lang, 'help_page_intro')}</p>
      {home !== null ? (
        <details className="help-guide" open>
          <summary>{t(lang, 'help_page_start')}</summary>
          <div className="help-body"><HelpBody lang={lang} topic={home} /></div>
        </details>
      ) : null}
      {chapters.map((c) => (
        <section key={c.id} className={`help-chapter t-${c.id}`}>
          <h2>{label(lang, c.labelKey)}</h2>
          {c.guides.map((g) => (
            <details key={g.id} className="help-guide">
              <summary>{label(lang, g.labelKey)}</summary>
              <div className="help-body">
                <HelpBody lang={lang} topic={g.topic} />
                <p><a href={`#${g.id}`}>{t(lang, 'help_page_open')}</a></p>
              </div>
            </details>
          ))}
        </section>
      ))}
    </section>
  );
}
