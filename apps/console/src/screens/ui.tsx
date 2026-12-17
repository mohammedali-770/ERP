import type { ReactNode } from 'react';
import type { Failure } from '../api.ts';
import type { Lang } from '../i18n.ts';
import { t } from '../i18n.ts';
import { failureMessage } from '../messages.ts';

/** A message above a form or a list: a failure, a success, or a plain note. */
export function Notice({ tone, text, detail, lines }: {
  tone: 'error' | 'ok' | 'info'; text: string; detail?: string | null; lines?: readonly string[] | undefined;
}) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <p>{text}</p>
      {lines && lines.length > 0 ? <ul className="notice-lines">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
      {detail ? <pre className="notice-detail" dir="ltr">{detail}</pre> : null}
    </div>
  );
}

export function FailureNotice({ lang, failure }: { lang: Lang; failure: Failure }) {
  const m = failureMessage(lang, failure);
  return <Notice tone="error" text={m.text} detail={m.detail} lines={m.lines} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

/** The reason every decision records (0012: item_decision_reason_is_stated). */
export function ReasonField({ lang, value, onChange }: { lang: Lang; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={t(lang, 'reason')} hint={t(lang, 'reason_hint')}>
      <input type="text" required maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

export function Loading({ lang }: { lang: Lang }) {
  return <p className="loading" role="status">{t(lang, 'loading')}</p>;
}

/** After an unanswered write: the same change again, or a fresh look at what is saved. */
export function InDoubt({ lang, busy, onRetry, onStartOver }: {
  lang: Lang; busy: boolean; onRetry: () => void; onStartOver: () => void;
}) {
  return (
    <div className="notice notice-error" role="alert">
      <p>{t(lang, 'in_doubt')}</p>
      <div className="actions">
        <button type="button" className="primary" disabled={busy} onClick={onRetry}>{t(lang, 'retry')}</button>
        <button type="button" disabled={busy} onClick={onStartOver}>{t(lang, 'start_over')}</button>
      </div>
    </div>
  );
}

/** Hands the person a file of what is shown. Nothing is sent anywhere: the text is already here. */
export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
