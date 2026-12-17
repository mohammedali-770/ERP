import { useEffect, useState, type FormEvent } from 'react';
import type { Answer, Failure, PayablesDocument, PayablesDocumentRow, PaymentRequest, SupplierInvoice } from '../api.ts';
import type { Ctx } from '../context.ts';
import { photoSize } from '../delivery-photos.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key } from '../i18n.ts';
import { copyUrl, type PreparedCopy } from '../maintenance.ts';
import { holdsDocument, invoiceCopyAdmitted, invoiceCopyBody, proofAdmitted, proofBody } from '../payables-documents.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { readCopy } from './MaintenanceLicenses.tsx';
import { FailureNotice, Field, InDoubt, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/** Who added it: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

/** What one section reads and writes, and its words. */
interface Kind {
  readonly list: () => Promise<Answer<readonly PayablesDocumentRow[]>>;
  readonly one: (copyId: string) => Promise<Answer<PayablesDocument>>;
  /** What a document is added to: an invoice, or a payment as the page read it. */
  readonly to: { readonly invoice: string } | { readonly request: string; readonly expected: string };
  readonly admitted: (docs: readonly PayablesDocumentRow[]) => boolean;
  readonly title: Key;
  readonly hint: Key;
  readonly none: Key;
  readonly addLabel: Key;
  readonly file: string;
  /** What the record is called, for an image's alternative text. */
  readonly name: string;
  /** A record whose stamp moves (a payment taken back) reads again when it does. */
  readonly stamp: string;
}

/**
 * An invoice's scanned copies (0057, D1): offered to whoever records invoices, on an invoice
 * that stands; read by whoever reads it.
 */
export function InvoiceCopies({ ctx, invoice, onDone }: { ctx: Ctx; invoice: SupplierInvoice; onDone: Done }) {
  const { api } = ctx;
  const id = invoice.supplier_invoice_id;
  return <Documents ctx={ctx} onDone={onDone} kind={{
    list: () => api.supplierInvoiceCopies(id),
    one: (copyId) => api.supplierInvoiceCopy(id, copyId),
    to: { invoice: id },
    admitted: (docs) => invoiceCopyAdmitted(ctx.supplierInvoices.records, invoice.state, docs),
    title: 'pdoc_copy_title', hint: 'pdoc_copy_hint', none: 'pdoc_copy_none', addLabel: 'pdoc_copy_add',
    file: `invoice-${invoice.number}`, name: invoice.number, stamp: id,
  }} />;
}

/**
 * A payment's proofs (0057, D2): offered to whoever marks payments paid, while the request is
 * paid, against the paid decision the page read. A payment taken back and paid again starts
 * afresh; the earlier proofs stay listed.
 */
export function PaymentProofs({ ctx, request, onDone }: { ctx: Ctx; request: PaymentRequest; onDone: Done }) {
  const { api } = ctx;
  const id = request.payment_request_id;
  return <Documents ctx={ctx} onDone={onDone} kind={{
    list: () => api.paymentProofs(id),
    one: (copyId) => api.paymentProof(id, copyId),
    to: { request: id, expected: request.as_of_decision_id },
    admitted: (docs) => proofAdmitted(ctx.paymentRequests.raises, request.state, docs),
    title: 'pdoc_proof_title', hint: 'pdoc_proof_hint', none: 'pdoc_proof_none', addLabel: 'pdoc_proof_add',
    file: `payment-${shortId(id)}`, name: request.invoice_number ?? request.recurring_title ?? shortId(id),
    stamp: request.as_of_decision_id,
  }} />;
}

/** The list, without bytes; each opened only when asked for, as a license's copies are. */
function Documents({ ctx, kind, onDone }: { ctx: Ctx; kind: Kind; onDone: Done }) {
  const { lang, onFailure } = ctx;
  const [docs, setDocs] = useState<readonly PayablesDocumentRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  // A document added moves no stamp on its record, so the list is read again on its own word.
  const [reads, setReads] = useState(0);
  const { list, stamp } = kind;

  useEffect(() => {
    let live = true;
    void list().then((answer) => {
      if (!live) return;
      if (answer.ok) setDocs(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => { live = false; };
    // Read again when its record's stamp moves, or a document is added; `list` is made anew each render.
  }, [onFailure, stamp, reads]);

  async function show(copyId: string) {
    if (shown[copyId] !== undefined) {
      setShown(({ [copyId]: _, ...rest }) => rest);
      return;
    }
    const answer = await kind.one(copyId);
    if (answer.ok) setShown((s) => ({ ...s, [copyId]: copyUrl(answer.value) }));
    else if (!onFailure(answer)) setFailure(answer);
  }

  if (docs === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : null;
  return (
    <>
      <h2>{t(lang, kind.title)}</h2>
      <p className="muted">{t(lang, kind.hint)}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {docs.length === 0 ? <p className="muted">{t(lang, kind.none)}</p> : (
        <table className="table">
          <thead><tr><th>#</th><th>{t(lang, 'mnt_copy_added')}</th><th>{t(lang, 'mnt_copy_file')}</th></tr></thead>
          <tbody>
            {docs.map((d) => (
              <tr key={d.copy_id} className={d.current === false ? 'retired' : undefined}>
                <td>{String(d.seq)}</td>
                <td>
                  {formatRiyadh(lang, d.added_at)} · <span dir="ltr" title={d.added_by}>{personLabel(ctx, d.added_by)}</span>
                  {d.current === false ? <div><em>{t(lang, 'pdoc_proof_earlier')}</em></div> : null}
                </td>
                <td>
                  <button type="button" onClick={() => void show(d.copy_id)}>
                    {t(lang, shown[d.copy_id] !== undefined ? 'mnt_copy_hide' : 'mnt_copy_show')} · {d.content_type === 'application/pdf' ? 'PDF' : t(lang, 'mnt_copy_photo')} · {photoSize(d.byte_size)}
                  </button>
                  {shown[d.copy_id] === undefined ? null : d.content_type === 'application/pdf' ? (
                    <div><a href={shown[d.copy_id]} download={`${kind.file}-${d.seq}.pdf`}>{t(lang, 'mnt_copy_download')}</a></div>
                  ) : (
                    <div><img className="delivery-photo" src={shown[d.copy_id]} alt={t(lang, 'mnt_copy_alt', { n: String(d.seq), title: kind.name })} /></div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {kind.admitted(docs) ? <AddDocument ctx={ctx} kind={kind}
        onDone={(outcome) => { setReads((n) => n + 1); onDone(outcome); }} /> : null}
    </>
  );
}

/** One document added (0057), known by its own id. */
function AddDocument({ ctx, kind, onDone }: { ctx: Ctx; kind: Kind; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['copy_id'] as const));
  const [copy, setCopy] = useState<PreparedCopy | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const w = useWrite(ctx, kind.list, onDone, () => {
    setIds(formIds(['copy_id'] as const));
    setCopy(null);
    setFileKey((k) => k + 1);
  }, (seen) => holdsDocument(seen, ids.copy_id));

  async function pick(file: File | undefined) {
    setCopy(null);
    if (file === undefined) return;
    setPreparing(true);
    setCopy(await readCopy(file));
    setPreparing(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (copy === null || !copy.ok) return;
    const to = kind.to;
    if ('request' in to) {
      const id = to.request;
      const body = proofBody(ids, to.expected, copy);
      void w.run(() => api.addPaymentProof(id, body));
      return;
    }
    const id = to.invoice;
    const body = invoiceCopyBody(ids, copy);
    void w.run(() => api.addSupplierInvoiceCopy(id, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'mnt_copy_choose')}>
          <input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={preparing}
            onChange={(e) => void pick(e.target.files?.[0])} />
        </Field>
        {preparing ? <p className="muted">{t(lang, 'mnt_copy_preparing')}</p>
          : copy === null ? null
          : copy.ok ? <p className="muted">{t(lang, 'mnt_copy_ready', { size: photoSize(copy.bytes) })}</p>
          : <Notice tone="info" text={t(lang, `mnt_copy_${copy.problem}`)} />}
        <button type="submit" disabled={w.busy || preparing || copy === null || !copy.ok}>
          {w.busy ? t(lang, 'saving') : t(lang, kind.addLabel)}
        </button>
      </fieldset>
    </form>
  );
}
