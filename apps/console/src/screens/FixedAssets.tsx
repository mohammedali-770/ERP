import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, FixedAssetRow, GlAccountRow, Supplier } from '../api.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import {
  addAssetBody, ASSET_CATEGORIES, ASSET_FUNDINGS, assetActions, assetHolds, assetTotals, changeAssetBody, disposeAssetBody,
  MAX_ASSET_INVOICE, MAX_ASSET_NAME, MAX_ASSET_NOTES, MAX_ASSET_REASON, type AssetAction, type AssetDraft, type AssetProblem,
} from '../fixed-assets.ts';
import { formIds } from '../ids.ts';
import { journalRights } from '../journals.ts';
import { localName, t, type Key } from '../i18n.ts';
import { formatMinor } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const money = (lang: Ctx['lang'], v: number | bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;
const riyals = (minor: number) => (minor / 100).toFixed(2);
const problemText = (lang: Ctx['lang'], p: AssetProblem) => t(lang, `fa_problem_${p}` as Key);

/** The places an asset may be kept: the organisation, or any facility the person sees. */
function PlaceSelect({ ctx, value, onChange }: { ctx: Ctx; value: string; onChange: (v: string) => void }) {
  const { lang } = ctx;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t(lang, 'fa_place_organisation')}</option>
      {ctx.data.facilities.map((f) => <option key={f.facility_id} value={f.facility_id}>{f.code} · {localName(lang, f)}</option>)}
    </select>
  );
}

/** Add an asset (0318's erp.add_fixed_asset()): what it is, where, from when, its cost, its life and how it was paid for. */
function AddForm({ ctx, cash, suppliers, onDone, onClose }: {
  ctx: Ctx; cash: readonly GlAccountRow[]; suppliers: readonly Supplier[]; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const today = riyadhToday(new Date());
  const [ids, setIds] = useState(() => formIds(['decision_id', 'fixed_asset_id'] as const));
  const [draft, setDraft] = useState<AssetDraft>(() => ({
    name: '', category: 'kitchen', facilityId: '', acquiredOn: today, cost: '', vat: '', salvage: '', life: '60', funding: 'paid',
    paidAccountId: '', supplierId: '', openingAccum: '', invoiceNo: '', notes: '',
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const fixedAssetId = ids.fixed_asset_id;
  const set = (patch: Partial<AssetDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const w = useWrite(ctx, () => api.fixedAssets(), onDone, () => {
    setIds(formIds(['decision_id', 'fixed_asset_id'] as const));
  }, (seen) => assetHolds(seen, ids.decision_id, ids.fixed_asset_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = addAssetBody(ids.decision_id, draft, today);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.addFixedAsset(fixedAssetId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'fa_new_title')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'fa_name')}>
          <input type="text" maxLength={MAX_ASSET_NAME} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={t(lang, 'fa_category')}>
          <select value={draft.category} onChange={(e) => set({ category: e.target.value as AssetDraft['category'] })}>
            {ASSET_CATEGORIES.map((c) => <option key={c} value={c}>{t(lang, `fa_category_${c}` as Key)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'fa_place')}><PlaceSelect ctx={ctx} value={draft.facilityId} onChange={(v) => set({ facilityId: v })} /></Field>
        <Field label={t(lang, 'fa_acquired_on')}>
          <input type="date" dir="ltr" max={today} value={draft.acquiredOn} onChange={(e) => set({ acquiredOn: e.target.value })} />
        </Field>
        <Field label={t(lang, 'fa_funding')}>
          <select value={draft.funding} onChange={(e) => set({ funding: e.target.value as AssetDraft['funding'] })}>
            {ASSET_FUNDINGS.map((f) => <option key={f} value={f}>{t(lang, `fa_funding_${f}` as Key)}</option>)}
          </select>
        </Field>
        {draft.funding === 'paid' ? (
          <Field label={t(lang, 'fa_paid_from')}>
            <select value={draft.paidAccountId} onChange={(e) => set({ paidAccountId: e.target.value })}>
              <option value="">{t(lang, 'jv_choose_account')}</option>
              {cash.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
            </select>
          </Field>
        ) : null}
        {draft.funding === 'supplier' ? (
          <Field label={t(lang, 'fa_supplier')}>
            <select value={draft.supplierId} onChange={(e) => set({ supplierId: e.target.value })}>
              <option value="">{t(lang, 'fa_choose_supplier')}</option>
              {suppliers.map((s) => <option key={s.supplier_id} value={s.supplier_id}>{s.code} · {localName(lang, s)}</option>)}
            </select>
          </Field>
        ) : null}
        <Field label={t(lang, 'fa_cost')}>
          <input type="text" inputMode="decimal" dir="ltr" value={draft.cost} onChange={(e) => set({ cost: e.target.value })} />
        </Field>
        {draft.funding !== 'opening' ? (
          <Field label={t(lang, 'fa_vat')}>
            <input type="text" inputMode="decimal" dir="ltr" value={draft.vat} onChange={(e) => set({ vat: e.target.value })} />
          </Field>
        ) : (
          <Field label={t(lang, 'fa_opening_accum')}>
            <input type="text" inputMode="decimal" dir="ltr" value={draft.openingAccum} onChange={(e) => set({ openingAccum: e.target.value })} />
          </Field>
        )}
        <Field label={t(lang, 'fa_salvage')}>
          <input type="text" inputMode="decimal" dir="ltr" value={draft.salvage} onChange={(e) => set({ salvage: e.target.value })} />
        </Field>
        <Field label={t(lang, draft.funding === 'opening' ? 'fa_life_left' : 'fa_life')}>
          <input type="text" inputMode="numeric" dir="ltr" value={draft.life} onChange={(e) => set({ life: e.target.value })} />
        </Field>
        <Field label={t(lang, 'fa_invoice_no')}>
          <input type="text" dir="ltr" maxLength={MAX_ASSET_INVOICE} value={draft.invoiceNo} onChange={(e) => set({ invoiceNo: e.target.value })} />
        </Field>
        <Field label={t(lang, 'fa_notes')}>
          <input type="text" maxLength={MAX_ASSET_NOTES} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'fa_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Change an asset in use (0318's erp.change_fixed_asset()): only months still to come feel it. */
function ChangeForm({ ctx, row, onDone, onClose }: { ctx: Ctx; row: FixedAssetRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [name, setName] = useState(row.name);
  const [facilityId, setFacilityId] = useState(row.facility_id ?? '');
  const [salvage, setSalvage] = useState(riyals(row.salvage_minor));
  const [life, setLife] = useState(String(row.life_months));
  const [invoiceNo, setInvoiceNo] = useState(row.invoice_no ?? '');
  const [notes, setNotes] = useState(row.notes ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const fixedAssetId = row.fixed_asset_id;

  const w = useWrite(ctx, () => api.fixedAssets(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => assetHolds(seen, ids.decision_id, null));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = changeAssetBody(ids.decision_id, row, { name, facilityId, salvage, life, invoiceNo, notes });
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.changeFixedAsset(fixedAssetId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.code}</bdi> · {t(lang, 'fa_change')}</h3>
      <p className="muted">{t(lang, 'fa_change_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'fa_name')}>
          <input type="text" maxLength={MAX_ASSET_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t(lang, 'fa_place')}><PlaceSelect ctx={ctx} value={facilityId} onChange={setFacilityId} /></Field>
        <Field label={t(lang, 'fa_salvage')}>
          <input type="text" inputMode="decimal" dir="ltr" value={salvage} onChange={(e) => setSalvage(e.target.value)} />
        </Field>
        <Field label={t(lang, 'fa_life')}>
          <input type="text" inputMode="numeric" dir="ltr" value={life} onChange={(e) => setLife(e.target.value)} />
        </Field>
        <Field label={t(lang, 'fa_invoice_no')}>
          <input type="text" dir="ltr" maxLength={MAX_ASSET_INVOICE} value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
        </Field>
        <Field label={t(lang, 'fa_notes')}>
          <input type="text" maxLength={MAX_ASSET_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'fa_change')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Sell or write off an asset (0318's erp.dispose_fixed_asset()): the day, what came in and where, and why. */
function DisposeForm({ ctx, row, cash, onDone, onClose }: {
  ctx: Ctx; row: FixedAssetRow; cash: readonly GlAccountRow[]; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const today = riyadhToday(new Date());
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [day, setDay] = useState(today);
  const [proceeds, setProceeds] = useState('');
  const [accountId, setAccountId] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const fixedAssetId = row.fixed_asset_id;

  const w = useWrite(ctx, () => api.fixedAssets(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => assetHolds(seen, ids.decision_id, null));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = disposeAssetBody(ids.decision_id, row, day, proceeds, accountId, reason, today);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.disposeFixedAsset(fixedAssetId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.code}</bdi> · {t(lang, 'fa_dispose')}</h3>
      <p className="muted">{t(lang, 'fa_dispose_hint', { value: formatMinor(lang, row.book_value_minor) })}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'fa_disposed_on')}>
          <input type="date" dir="ltr" min={row.acquired_on} max={today} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label={t(lang, 'fa_proceeds')}>
          <input type="text" inputMode="decimal" dir="ltr" value={proceeds} onChange={(e) => setProceeds(e.target.value)} />
        </Field>
        <Field label={t(lang, 'fa_received_into')}>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t(lang, 'jv_choose_account')}</option>
            {cash.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'fa_reason')}>
          <input type="text" maxLength={MAX_ASSET_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'fa_dispose')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Cancel an asset entered by mistake (0318's erp.cancel_fixed_asset()): every entry it made is mirrored. */
function CancelForm({ ctx, row, onDone, onClose }: { ctx: Ctx; row: FixedAssetRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const fixedAssetId = row.fixed_asset_id;

  const w = useWrite(ctx, () => api.fixedAssets(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => assetHolds(seen, ids.decision_id, null));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(problemText(lang, 'reason'));
    setProblem(null);
    const body = { decision_id: ids.decision_id, reason: why, expected_decision_id: row.as_of_decision_id };
    void w.run(() => api.cancelFixedAsset(fixedAssetId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.code}</bdi> · {t(lang, 'fa_cancel')}</h3>
      <p className="muted">{t(lang, 'fa_cancel_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'fa_reason')}>
          <input type="text" maxLength={MAX_ASSET_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'fa_cancel')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

type Open = { kind: 'new' } | { kind: AssetAction; id: string } | null;

/**
 * Fixed assets (0318, ADR-0319), the Spicy Meal ERP's register: each asset with its cost, what has
 * been depreciated and what it is worth now. The books depreciate it month by month when read.
 * Organisation-wide; read when the page opens, never on a timer.
 */
export function FixedAssets({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = journalRights(ctx.facilityId, ctx.viewer);
  const [rows, setRows] = useState<readonly FixedAssetRow[] | null>(null);
  const [cash, setCash] = useState<readonly GlAccountRow[]>([]);
  const [suppliers, setSuppliers] = useState<readonly Supplier[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void api.fixedAssets().then((a) => {
      if (!live) return;
      if (a.ok) {
        setRows(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, reload]);

  useEffect(() => {
    if (!rights.writes) return;
    let live = true;
    void api.glAccounts().then((a) => {
      if (live && a.ok) setCash(a.value.filter((g) => g.active && g.statement_group === 'cash'));
    });
    // Suppliers are read where they may be; without that right an asset is paid or owned before the books.
    void api.listSuppliers({ facilityId: null, status: 'active', limit: 500 }).then((a) => {
      if (live && a.ok) setSuppliers(a.value.suppliers);
    });
    return () => {
      live = false;
    };
  }, [api, rights.writes]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }

  function start(next: Open) {
    setNotice(null);
    setOpen(next);
  }

  const openRow = open !== null && open.kind !== 'new' ? rows?.find((r) => r.fixed_asset_id === open.id) ?? null : null;
  const listed = rows === null ? null : showAll ? rows : rows.filter((r) => r.status === 'in_use');
  const totals = rows === null ? null : assetTotals(rows);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'fa_title')}</h1>
        {rights.writes ? <button type="button" className="primary" onClick={() => start({ kind: 'new' })} disabled={open !== null}>
          {t(lang, 'fa_add')}
        </button> : null}
      </header>
      <p className="muted">{t(lang, 'fa_hint')}</p>
      <div className="actions" role="group">
        <button type="button" aria-pressed={!showAll} onClick={() => setShowAll(false)}>{t(lang, 'fa_in_use')}</button>
        <button type="button" aria-pressed={showAll} onClick={() => setShowAll(true)}>{t(lang, 'fa_all')}</button>
      </div>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {open?.kind === 'new' ? <AddForm ctx={ctx} cash={cash} suppliers={suppliers} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openRow !== null && open?.kind === 'change'
        ? <ChangeForm key={openRow.fixed_asset_id} ctx={ctx} row={openRow} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openRow !== null && open?.kind === 'dispose'
        ? <DisposeForm key={openRow.fixed_asset_id} ctx={ctx} row={openRow} cash={cash} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openRow !== null && open?.kind === 'cancel'
        ? <CancelForm key={openRow.fixed_asset_id} ctx={ctx} row={openRow} onDone={done} onClose={() => setOpen(null)} /> : null}
      {listed === null ? (failure ? null : <Loading lang={lang} />) : listed.length === 0 ? <p className="muted">{t(lang, 'fa_empty')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'fa_code')}</th><th>{t(lang, 'fa_name')}</th><th>{t(lang, 'fa_category')}</th><th>{t(lang, 'fa_place')}</th>
              <th>{t(lang, 'fa_acquired_on')}</th><th>{t(lang, 'fa_cost')}</th><th>{t(lang, 'fa_depreciated')}</th>
              <th>{t(lang, 'fa_book_value')}</th><th>{t(lang, 'fa_status')}</th>
              <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {listed.map((r) => (
              <tr key={r.fixed_asset_id}>
                <td><bdi dir="ltr">{r.code}</bdi></td>
                <td>
                  <bdi>{r.name}</bdi>
                  {r.reason !== null && r.status !== 'in_use' ? <div className="muted"><bdi>{r.reason}</bdi></div> : null}
                </td>
                <td>{t(lang, `fa_category_${r.category}` as Key)}</td>
                <td>{r.facility_code === null ? t(lang, 'fa_place_organisation') : <bdi dir="ltr">{r.facility_code}</bdi>}</td>
                <td><bdi dir="ltr">{r.acquired_on}</bdi></td>
                <td>{money(lang, r.cost_minor)}</td>
                <td>
                  {money(lang, r.opening_accum_minor + r.depreciated_minor)}
                  <div className="muted">{t(lang, 'fa_months_of', { done: String(r.months_booked), life: String(r.life_months) })}</div>
                </td>
                <td>{r.status === 'in_use' ? money(lang, r.book_value_minor) : null}</td>
                <td>
                  {t(lang, `fa_status_${r.status}` as Key)}
                  {r.disposed_on !== null ? <div className="muted"><bdi dir="ltr">{r.disposed_on}</bdi></div> : null}
                </td>
                <td className="row-actions">
                  {assetActions(r, rights).map((a) => (
                    <button key={a} type="button" onClick={() => start({ kind: a, id: r.fixed_asset_id })} disabled={open !== null}>
                      {t(lang, `fa_${a}` as Key)}
                    </button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
          {totals !== null ? (
            <tfoot>
              <tr>
                <th colSpan={5}>{t(lang, 'fa_totals_in_use')}</th>
                <td>{money(lang, totals.cost)}</td><td>{money(lang, totals.depreciated)}</td><td>{money(lang, totals.book)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}
    </section>
  );
}
