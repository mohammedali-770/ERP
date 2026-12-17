/**
 * The one layout every printed document shares (print.ts builds what goes in it).
 *
 * A document is drawn outside the console's own tree, straight under <body>, and only
 * while a print is asked for: style.css hides everything else on paper while <body>
 * carries `printing`, and hides the document on screen always. So the page a person is
 * looking at never changes when they press Print, and a print asked for without the
 * button (the browser's own menu, Ctrl+P) still leaves out the menu, the top bar and the
 * forms.
 *
 * The document is built when the button is pressed, never before: "printed at" is the
 * moment of printing, and the figures are the order as last read.
 */
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import mark from '../assets/brand/mark.svg';
import { dir, t, type Lang } from '../i18n.ts';
import { printTitle, type Cell, type PrintDoc } from '../print.ts';

/** The class <body> carries while a document is being printed (style.css's print rules read it). */
export const PRINTING = 'printing';

function Runs({ cell }: { cell: Cell }) {
  return <>{cell.map((r, i) => (r.ltr ? <bdi key={i} dir="ltr">{r.text}</bdi> : <span key={i}>{r.text}</span>))}</>;
}

export function PrintSheet({ lang, doc }: { lang: Lang; doc: PrintDoc }) {
  const other: Lang = lang === 'ar' ? 'en' : 'ar';
  const span = doc.columns.length - 1;
  return (
    <article className="print-doc" lang={lang} dir={dir(lang)}>
      <header className="print-head">
        <img className="print-logo" src={mark} alt="" width={48} height={49} />
        <div className="print-company">
          <strong>{t(lang, 'company_name')}</strong>
          <span lang={other}><bdi>{t(other, 'company_name')}</bdi></span>
        </div>
        <div className="print-title">
          <h1>{doc.title}</h1>
          <span lang={other}><bdi>{doc.titleOther}</bdi></span>
          <strong className="print-number"><bdi dir="ltr">{doc.number}</bdi></strong>
        </div>
      </header>

      {doc.stamp !== null ? <p className="print-stamp">{doc.stamp}</p> : null}

      <dl className="print-facts">
        {doc.facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd><Runs cell={f.value} /></dd>
          </div>
        ))}
      </dl>

      <table className="print-lines">
        <thead>
          <tr>{doc.columns.map((c) => <th key={c.label} className={c.numeric ? 'num' : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {doc.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => <td key={j} className={doc.columns[j]?.numeric ? 'num' : undefined}><Runs cell={cell} /></td>)}
            </tr>
          ))}
        </tbody>
        {doc.totals.length > 0 ? (
          <tfoot>
            {doc.totals.map((x) => (
              <tr key={x.label} className={x.strong ? 'strong' : undefined}>
                <th colSpan={span}>{x.label}</th>
                <td className="num"><bdi dir="ltr">{x.value}</bdi></td>
              </tr>
            ))}
          </tfoot>
        ) : null}
      </table>

      {doc.notes.map((n) => <p key={n} className="print-note"><bdi>{n}</bdi></p>)}

      <section className="print-signatures">
        {doc.signatures.map((s) => (
          <div key={s}>
            <strong>{s}</strong>
            <span>{t(lang, 'print_name')}</span>
            <span>{t(lang, 'print_signature')}</span>
            <span>{t(lang, 'print_date')}</span>
          </div>
        ))}
      </section>

      <footer className="print-foot">
        <span>{t(lang, 'print_printed_at', { time: doc.printedAt })}</span>
        <span><bdi dir="ltr">{doc.number}</bdi></span>
      </footer>
    </article>
  );
}

/**
 * A page's printer: `print(build)` builds the document on the press and opens the
 * browser's print window; `sheet` is the document, drawn under <body> while it is asked
 * for. The document's title becomes the page's for the print, so "Save as PDF" suggests
 * a name that says what the file is.
 */
export function usePrint(lang: Lang): {
  print: (build: () => PrintDoc | readonly PrintDoc[] | null, as?: Lang) => void; sheet: ReactElement | null;
} {
  // One document, or a book of them, each on its own page (a staff schedule, ADR-0325).
  const [job, setJob] = useState<{ docs: readonly PrintDoc[]; lang: Lang; n: number } | null>(null);
  // The last job the print window was opened for, so one press opens one window however
  // often the effect runs (React's development mode runs it, cleans it up and runs it again).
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
    document.title = printTitle(job.docs[0]!);
    window.addEventListener('afterprint', done, { once: true });
    // The logo is the top bar's, so it is cached; it is still decoded before the window
    // opens, or a first print could go out without it.
    let live = true;
    const logo = document.querySelector<HTMLImageElement>('.print-root img');
    void (logo === null ? Promise.resolve() : logo.decode()).catch(() => undefined).then(() => {
      if (!live || opened.current === job.n) return;
      opened.current = job.n;
      window.print();
    });
    return () => {
      live = false;
      window.removeEventListener('afterprint', done);
      done();
    };
  }, [job]);

  return {
    print: (build, as) => {
      const built = build();
      if (built === null) return;
      const docs: readonly PrintDoc[] = Array.isArray(built) ? built : [built as PrintDoc];
      if (docs.length > 0) setJob((j) => ({ docs, lang: as ?? lang, n: (j?.n ?? 0) + 1 }));
    },
    sheet: job === null ? null : createPortal(
      <div className="print-root">{job.docs.map((doc, i) => <PrintSheet key={i} lang={job.lang} doc={doc} />)}</div>, document.body),
  };
}

/** The button that prints one document. Hidden on paper, as every button is. */
export function PrintButton({ text, onPrint }: { text: string; onPrint: () => void }) {
  return <button type="button" className="small no-print" onClick={onPrint}>{text}</button>;
}
