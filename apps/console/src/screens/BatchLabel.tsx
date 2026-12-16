/**
 * Batch labels (labels.ts builds one; barcode.ts draws its bars). Printed as print.ts's
 * documents are: drawn under <body> only while a print is asked for, so the page a person
 * looks at never changes. Each copy is its own 60 × 40 mm page (style.css's `label` page),
 * for a label printer's roll; on an office printer each lands top-left of a sheet.
 *
 * The lot is read when Print is pressed, never before: a label says what the lot is now.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Failure, ProductionBatch } from '../api.ts';
import { code128Bars } from '../barcode.ts';
import type { Ctx } from '../context.ts';
import { dir, t, type Lang } from '../i18n.ts';
import { batchLabel, batchLot, LABEL_COPIES_MAX, parseCopies, type BatchLabel } from '../labels.ts';
import { PRINTING } from './Print.tsx';
import { FailureNotice, Field, Notice } from './ui.tsx';

/** The bars, scaled to the label's width; the code as text beneath. */
export function Barcode({ code }: { code: string }) {
  const drawn = code128Bars(code);
  if (drawn === null) return null;
  return (
    <svg className="label-barcode" viewBox={`0 0 ${drawn.width} 40`} preserveAspectRatio="none" role="img" aria-label={code}>
      {drawn.bars.map((b) => <rect key={b.x} x={b.x} y={0} width={b.w} height={40} fill="#000000" />)}
    </svg>
  );
}

export function LabelSheet({ lang, label }: { lang: Lang; label: BatchLabel }) {
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const name = lang === 'ar' ? label.nameAr || label.nameEn : label.nameEn || label.nameAr;
  const otherName = lang === 'ar' ? label.nameEn : label.nameAr;
  return (
    <article className="label" lang={lang} dir={dir(lang)}>
      <strong className="label-name"><bdi>{name}</bdi></strong>
      {otherName !== '' && otherName !== name ? <span className="label-other" lang={other}><bdi>{otherName}</bdi></span> : null}
      <dl className="label-dates">
        <div><dt>{t(lang, 'label_made')}</dt><dd><bdi dir="ltr">{label.madeOn}</bdi></dd></div>
        <div className="label-use-by"><dt>{t(lang, 'label_use_by')}</dt><dd><bdi dir="ltr">{label.useBy ?? '—'}</bdi></dd></div>
      </dl>
      {label.barcode ? <Barcode code={label.lotCode} /> : null}
      <span className="label-code"><bdi dir="ltr">{label.lotCode}</bdi></span>
    </article>
  );
}

/**
 * The batch page's labels: how many, and Print. Offered only to someone who reads stock
 * here, since the lot is read with stock's rights (0029's erp.stock_lots()).
 */
export function BatchLabels({ ctx, batch, facilityId }: { ctx: Ctx; batch: ProductionBatch; facilityId: string }) {
  const { api, lang, onFailure } = ctx;
  const [copies, setCopies] = useState('1');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [job, setJob] = useState<{ label: BatchLabel; copies: number; n: number } | null>(null);
  const opened = useRef(0);

  useEffect(() => {
    if (job === null || opened.current === job.n) return;
    const body = document.body;
    const title = document.title;
    const done = () => {
      body.classList.remove(PRINTING);
      document.title = title;
    };
    body.classList.add(PRINTING);
    document.title = job.label.lotCode;
    window.addEventListener('afterprint', done, { once: true });
    opened.current = job.n;
    // One frame for the portal to be laid out before the window opens.
    const frame = window.requestAnimationFrame(() => window.print());
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('afterprint', done);
      done();
    };
  }, [job]);

  const press = async () => {
    const n = parseCopies(copies);
    setFailure(null);
    if (n === null) {
      setProblem(t(lang, 'label_copies_invalid', { max: String(LABEL_COPIES_MAX) }));
      return;
    }
    setProblem(null);
    setBusy(true);
    const answer = await api.stockLots(facilityId, batch.item_id, false);
    setBusy(false);
    if (!answer.ok) {
      if (!onFailure(answer)) setFailure(answer);
      return;
    }
    const lot = batchLot(batch, answer.value);
    if (lot === null) {
      setProblem(t(lang, 'label_no_lot'));
      return;
    }
    const label = batchLabel(batch, lot);
    setJob((j) => ({ label, copies: n, n: (j?.n ?? 0) + 1 }));
  };

  return (
    <section className="no-print">
      <h2>{t(lang, 'label_heading')}</h2>
      <p className="muted">{t(lang, 'label_hint')}</p>
      {problem !== null ? <Notice tone="error" text={problem} /> : null}
      {failure !== null ? <FailureNotice lang={lang} failure={failure} /> : null}
      <div className="actions">
        <Field label={t(lang, 'label_copies')}>
          <input type="text" inputMode="numeric" dir="ltr" size={3} value={copies} disabled={busy}
            onChange={(e) => setCopies(e.target.value)} />
        </Field>
        <button type="button" disabled={busy} onClick={() => void press()}>{t(lang, 'label_print')}</button>
      </div>
      {job === null ? null : createPortal(
        <div className="print-root label-root">
          {Array.from({ length: job.copies }, (_, i) => <LabelSheet key={i} lang={lang} label={job.label} />)}
        </div>,
        document.body,
      )}
    </section>
  );
}
