import { useEffect, useRef } from 'react';
import { t, type Lang } from '../i18n.ts';
import { inLang, runs, type HelpTopic } from '../help.ts';
import { Icon } from './Icon.tsx';

function Sentence({ text }: { text: string }) {
  return <>{runs(text).map((r, i) => (r.bold ? <b key={i}>{r.text}</b> : <span key={i}>{r.text}</span>))}</>;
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
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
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
      <div className="help-body">
        <p className="help-what"><Sentence text={inLang(topic.what, lang)} /></p>
        <h3>{t(lang, 'help_steps')}</h3>
        <ol className="help-steps">
          {topic.steps.map((s, i) => (
            <li key={i}><span className="help-n" aria-hidden="true">{i + 1}</span><span><Sentence text={inLang(s, lang)} /></span></li>
          ))}
        </ol>
        {topic.tips !== undefined && topic.tips.length > 0 ? (
          <div className="help-tips">
            <h3>{t(lang, 'help_tips')}</h3>
            <ul>{topic.tips.map((s, i) => <li key={i}><Sentence text={inLang(s, lang)} /></li>)}</ul>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
