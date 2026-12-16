import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CashPurchase, CashPurchaseRow, Failure, Item, RecordCashPurchaseInput, StockDayRow, SupplierDetail } from '../api.ts';
import { addDays, isDay, lastDay, monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import {
  cashLines, cashReversible, dayIn, MAX_CASH_LINES, MAX_REASON, MAX_SLIP, purchaseHoldsReversal, recordCashBody, reverseCashBody,
  type CashLineProblem, type DraftCashLine,
} from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { formatFactor, shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, ITEM_KINDS, unitName, writeOutcome } from '../items.ts';
import { formatQuantity, stockMoment, WOULD_GO_NEGATIVE } from '../stock.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { ItemFinder } from './Production.tsx';
import { SupplierFinder } from './PurchaseOrders.tsx';
import { MomentFields } from './StockEntry.tsx';
import { stockPlace, useFacilityStatus } from './StockList.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** Every kind of item may be bought for cash (ADR-0041 D2): any active pack of an active item. */
const ANY_KIND: ReadonlySet<string> = new Set(ITEM_KINDS);

/** Who recorded something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

function supplierName(lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }): string {
  return localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
}

function StateText({ lang, reversed }: { lang: Lang; reversed: boolean }) {
  return reversed ? <em>{t(lang, 'cp_state_reversed')}</em> : <>{t(lang, 'cp_state_recorded')}</>;
}

/** The tabs: the purchases, and the day's sheet, each where the person may read it. */
function Tabs({ ctx, current }: { ctx: Ctx; current: 'purchases' | 'day' }) {
  const { lang } = ctx;
  if (!ctx.cashPurchases.sees || !ctx.cashPurchases.seesDay) return null;
  return (
    <p className="actions">
      {current === 'purchases' ? <strong>{t(lang, 'cash_purchases')}</strong> : <a href="#cash_purchases">{t(lang, 'cash_purchases')}</a>}
      {current === 'day' ? <strong>{t(lang, 'stock_day')}</strong> : <a href="#stock_day">{t(lang, 'stock_day')}</a>}
    </p>
  );
}

function lineProblemText(lang: Lang, p: CashLineProblem): string {
  switch (p.kind) {
    case 'no_lines': return t(lang, 'cp_no_lines');
    case 'too_many': return t(lang, 'cp_too_many_lines', { n: MAX_CASH_LINES });
    case 'pack': return t(lang, 'stock_line_pack', { line: p.line });
    case 'quantity': return t(lang, 'stock_line_quantity', { line: p.line });
    case 'amount': return t(lang, 'cp_line_amount', { line: p.line });
    case 'expiry': return t(lang, 'cp_line_expiry', { line: p.line });
    case 'repeat': return t(lang, 'cp_line_repeat', { line: p.line, first: p.first });
    case 'total': return t(lang, 'cp_total_too_much');
  }
}

// --- the list ----------------------------------------------------------------

/**
 * The cash purchases at the warehouse or factory worked at over a month (0034's
 * erp.cash_purchases()), newest first, by the facility's business day. "This month" is
 * Riyadh's, read when the page opens.
 */
export function CashPurchasesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const place = stockPlace(ctx);
  const facilityId = place.facility?.facility_id ?? null;
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [rows, setRows] = useState<readonly CashPurchaseRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const period = monthPeriod(month);

  useEffect(() => {
    const p = monthPeriod(month);
    if (facilityId === null || !p.ok) return;
    let live = true;
    setRows(null);
    void api.cashPurchases({ facilityId, from: p.period.from, to: p.period.to }).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setRows(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId, month]);

  if (place.facility === null) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'cash_purchases')}</h1></header>
        <Notice tone="info" text={t(lang, 'cp_choose_place')} />
      </section>
    );
  }
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'cash_purchases')} · <bdi dir="ltr">{place.facility.code}</bdi></h1>
        {ctx.cashPurchases.records ? <a className="button primary" href="#cash_purchases/new">{t(lang, 'cp_record')}</a> : null}
      </header>
      <Tabs ctx={ctx} current="purchases" />
      <div className="actions">
        <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))}>{t(lang, 'bor_prev_month')}</button>
        <Field label={t(lang, 'bor_month')}>
          <input type="month" dir="ltr" value={month} onChange={(e) => { if (monthPeriod(e.target.value).ok) setMonth(e.target.value); }} />
        </Field>
        <button type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))}>{t(lang, 'bor_next_month')}</button>
      </div>
      {period.ok ? <p className="muted">{t(lang, 'bor_period_shown', { from: period.period.from, last: lastDay(period.period) })}</p> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'cp_no_purchases')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'cp_bought_at')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'cp_slip')}</th>
              <th>{t(lang, 'cp_lines')}</th><th>{t(lang, 'cp_total')}</th><th>{t(lang, 'cp_state')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.decision_id} className={p.reversed_by_decision_id !== null ? 'retired' : undefined}>
                <td><a href={`#cash_purchases/${p.decision_id}`}>{formatRiyadh(lang, p.occurred_at)}</a></td>
                <td><bdi dir="ltr">{p.supplier_code}</bdi> — {supplierName(lang, p)}</td>
                <td><bdi dir="ltr">{p.slip_number ?? '—'}</bdi></td>
                <td>{p.line_count}</td>
                <td><bdi dir="ltr">{formatMinor(lang, p.total_minor, p.currency)}</bdi></td>
                <td><StateText lang={lang} reversed={p.reversed_by_decision_id !== null} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// --- recording one -------------------------------------------------------------

/** A line as the form holds it: the item, its active packs, and what was typed. */
interface FormLine extends DraftCashLine {
  readonly key: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly baseUnitKey: string;
  readonly packs: Item['units'];
}

/**
 * A cash purchase at the warehouse or factory worked at (0034's erp.record_cash_purchase()):
 * one registered, active supplier and the slip's lines, each an active pack of an active
 * item, how much came in and what was paid for the line. It goes into stock as one receipt
 * with no order (ADR-0041 D1, D2).
 */
export function CashPurchaseNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const place = stockPlace(ctx);
  const status = useFacilityStatus(ctx, place.facility?.facility_id ?? null);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [supplier, setSupplier] = useState<SupplierDetail | null>(null);
  const [supplierFailure, setSupplierFailure] = useState<Failure | null>(null);
  const [lines, setLines] = useState<readonly FormLine[]>([]);
  const [slip, setSlip] = useState('');
  const [when, setWhen] = useState<'now' | 'stated'>('now');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const keySeq = useRef(0);
  const pick = useRef(0);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RecordCashPurchaseInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review, on stock).
  const out = useRef(false);
  // A supplier chosen and lines typed are work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => lines.length > 0 || supplier !== null);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, lines.length, supplier]);

  if (place.facility === null) {
    return <section><a href="#cash_purchases">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'cp_choose_place')} /></section>;
  }
  if (status === 'closed') return <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />;
  if (!ctx.cashPurchases.records) return <Notice tone="info" text={t(lang, 'cp_read_only')} />;
  const facilityId = place.facility.facility_id;

  async function choose(supplierId: string) {
    const mine = ++pick.current;
    setSupplierFailure(null);
    const answer = await api.getSupplier(facilityId, supplierId);
    if (mine !== pick.current) return;
    if (answer.ok) setSupplier(answer.value);
    else if (!ctx.onFailure(answer)) setSupplierFailure(answer);
  }

  async function send(body: RecordCashPurchaseInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.recordCashPurchase(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      ctx.navigate({ screen: 'cash_purchase', decisionId: body.decision_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !ctx.onFailure(answer)) setFailure(answer);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (supplier === null) return setProblem(t(lang, 'cp_choose_supplier'));
    const bad = (dateRef.current?.validity.badInput ?? false) || (timeRef.current?.validity.badInput ?? false);
    const moment = stockMoment(when, date, time, bad);
    if (!moment.ok) return setProblem(t(lang, 'stock_bad_moment'));
    const built = cashLines(lines);
    if (!built.ok) return setProblem(lineProblemText(lang, built.problem));
    setProblem(null);
    void send(recordCashBody(ids, { facilityId, supplierId: supplier.supplier_id, boughtAt: moment.value, lines: built.value, slip }));
  }

  /** Is the purchase there? Then the lost attempt recorded it. If not, nothing was recorded yet: a new id. */
  async function startOver() {
    setBusy(true);
    const found = await api.getCashPurchase(facilityId, ids.decision_id);
    setBusy(false);
    if (found.ok) {
      ctx.navigate({ screen: 'cash_purchase', decisionId: ids.decision_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!ctx.onFailure(found)) {
      setFailure(found);
    }
  }

  const change = (key: string, patch: Partial<DraftCashLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = (item: Item) => {
    const packs = item.units.filter((u) => u.status === 'active');
    setLines((ls) => [...ls, {
      key: `l${++keySeq.current}`, code: item.code, name_en: item.name_en, name_ar: item.name_ar, baseUnitKey: item.base_unit_key,
      packs, itemUnitId: packs.length === 1 ? packs[0]!.item_unit_id : '', quantity: '', amount: '', expiry: '', vat: false,
    }]);
  };
  const unit = (key: string) => unitName(lang, data.units, key);
  // The total, once every line reads: what 0034 will record.
  const built = cashLines(lines);

  return (
    <section>
      <a href="#cash_purchases">{t(lang, 'back')}</a>
      <h1>{t(lang, 'cp_record')} · <bdi dir="ltr">{place.facility.code}</bdi></h1>
      <p className="muted">{t(lang, 'cp_record_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={inDoubt || busy}>
          {supplier === null ? (
            <SupplierFinder ctx={ctx} facilityId={facilityId} onPick={(s) => void choose(s.supplier_id)} />
          ) : (
            <p>
              {t(lang, 'supplier')}: <strong><bdi dir="ltr">{supplier.code}</bdi> — {localName(lang, supplier)}</strong>{' '}
              {/* Any pack may be bought from any supplier (D2): the lines stay. */}
              <button type="button" className="small" onClick={() => { pick.current++; setSupplier(null); }}>{t(lang, 'po_change_supplier')}</button>
            </p>
          )}
          {supplierFailure ? <FailureNotice lang={lang} failure={supplierFailure} /> : null}

          <h2>{t(lang, 'cp_lines')}</h2>
          {lines.length === 0 ? <p className="muted">{t(lang, 'cp_no_lines')}</p> : (
            <table className="table cash-lines">
              <thead>
                <tr>
                  <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th><th>{t(lang, 'quantity')}</th>
                  <th>{t(lang, 'cp_paid')}</th><th>{t(lang, 'cp_vat')}</th><th>{t(lang, 'cp_expiry')}</th><th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td>{i + 1}</td>
                    <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
                    <td>
                      <select aria-label={t(lang, 'pack')} required value={l.itemUnitId} onChange={(e) => change(l.key, { itemUnitId: e.target.value })}>
                        <option value="" disabled>—</option>
                        {l.packs.map((u) => (
                          <option key={u.item_unit_id} value={u.item_unit_id}>
                            {unit(u.unit_key)} = {formatFactor(u.factor)} {unit(l.baseUnitKey)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input aria-label={t(lang, 'quantity')} dir="ltr" inputMode="decimal" required maxLength={19}
                        value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} />
                    </td>
                    <td>
                      <input aria-label={t(lang, 'cp_paid')} dir="ltr" inputMode="decimal" required maxLength={16}
                        value={l.amount} onChange={(e) => change(l.key, { amount: e.target.value })} />
                    </td>
                    <td>
                      <input aria-label={t(lang, 'cp_vat')} type="checkbox"
                        checked={l.vat} onChange={(e) => change(l.key, { vat: e.target.checked })} />
                    </td>
                    <td>
                      <input aria-label={t(lang, 'cp_expiry')} type="date" dir="ltr"
                        value={l.expiry} onChange={(e) => change(l.key, { expiry: e.target.value })} />
                    </td>
                    <td>
                      <button type="button" className="small" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>{t(lang, 'remove')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted">{t(lang, 'cp_lines_hint')}</p>
          {lines.length < MAX_CASH_LINES ? <ItemFinder ctx={ctx} kinds={ANY_KIND} activeOnly actionKey="add_line" onPick={add} /> : null}
          <dl className="facts">
            <dt>{t(lang, 'cp_total')}</dt>
            <dd><strong><bdi dir="ltr">{built.ok ? formatMinor(lang, Number(built.total)) : '—'}</bdi></strong></dd>
          </dl>

          <MomentFields lang={lang} legend={t(lang, 'cp_bought_at')} when={when} setWhen={setWhen} date={date} setDate={setDate}
            time={time} setTime={setTime} dateRef={dateRef} timeRef={timeRef} />
          <Field label={t(lang, 'cp_slip')} hint={t(lang, 'cp_slip_hint')}>
            <input type="text" dir="ltr" maxLength={MAX_SLIP} value={slip} onChange={(e) => setSlip(e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={busy || supplier === null}>{busy ? t(lang, 'saving') : t(lang, 'cp_record')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one purchase ------------------------------------------------------------

/**
 * One cash purchase at the facility worked at, whole (0034's erp.get_cash_purchase()): who
 * sold it, its lines with what was paid and, for an item kept by expiry, the lot it began.
 * A purchase is never changed; a mistake is reversed whole, through the purchase.
 */
export function CashPurchasePage({ ctx, decisionId }: { ctx: Ctx; decisionId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const place = stockPlace(ctx);
  const facilityId = place.facility?.facility_id ?? null;
  const status = useFacilityStatus(ctx, facilityId);
  const [purchase, setPurchase] = useState<CashPurchase | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (facilityId === null) return;
    const mine = ++seq.current;
    const answer = await api.getCashPurchase(facilityId, decisionId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setPurchase(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, decisionId]);

  useEffect(() => {
    setPurchase(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (facilityId === null) {
    return <section><a href="#cash_purchases">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'cp_choose_place')} /></section>;
  }
  if (purchase === null) {
    return (
      <section>
        <a href="#cash_purchases">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'decision_already_recorded') }
      : { tone: 'ok', text: t(lang, 'saved') });
    void load();
  };
  const unit = (key: string) => unitName(lang, data.units, key);
  const reversed = purchase.reversed_by_decision_id !== null;
  return (
    <section>
      <a href="#cash_purchases">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>
          <bdi dir="ltr">{purchase.supplier_code}</bdi> — {supplierName(lang, purchase)} · <StateText lang={lang} reversed={reversed} />
        </h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'cp_bought_at')}</dt><dd>{formatRiyadh(lang, purchase.occurred_at)}</dd>
        <dt>{t(lang, 'business_date')}</dt><dd><bdi dir="ltr">{purchase.business_date}</bdi></dd>
        <dt>{t(lang, 'supplier')}</dt>
        <dd>
          {ctx.seesSuppliers ? <a href={`#suppliers/${purchase.supplier_id}`} dir="ltr">{purchase.supplier_code}</a> : <bdi dir="ltr">{purchase.supplier_code}</bdi>}
          {' '}— {supplierName(lang, purchase)}
        </dd>
        <dt>{t(lang, 'cp_slip')}</dt><dd><bdi dir="ltr">{purchase.slip_number ?? '—'}</bdi></dd>
        <dt>{t(lang, 'cp_total')}</dt><dd><strong><bdi dir="ltr">{formatMinor(lang, purchase.total_minor, purchase.currency)}</bdi></strong></dd>
        <dt>{t(lang, 'decided_by')}</dt><dd><span dir="ltr" title={purchase.bought_by}>{personLabel(ctx, purchase.bought_by)}</span></dd>
        {ctx.seesStock ? (
          <>
            <dt>{t(lang, 'bo_stock_movement')}</dt>
            <dd><a href={`#current_stock/decisions/${purchase.decision_id}`}>{t(lang, 'stock_kind_receipt')}</a></dd>
          </>
        ) : null}
        {reversed ? (
          <>
            <dt>{t(lang, 'cp_reversed_at')}</dt>
            <dd>
              {purchase.reversed_at === null ? '—' : formatRiyadh(lang, purchase.reversed_at)}
              {ctx.seesStock ? <> · <a href={`#current_stock/decisions/${purchase.reversed_by_decision_id}`}>{t(lang, 'stock_kind_reversal')}</a></> : null}
            </dd>
            <dt>{t(lang, 'cp_reversal_reason')}</dt><dd><bdi>{purchase.reversal_reason ?? '—'}</bdi></dd>
          </>
        ) : null}
      </dl>

      <h2>{t(lang, 'cp_lines')}</h2>
      <table className="table">
        <thead>
          <tr>
            <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'cp_base')}</th>
            <th>{t(lang, 'cp_paid')}</th><th>{t(lang, 'cp_vat')}</th><th>{t(lang, 'cp_expiry')}</th>
          </tr>
        </thead>
        <tbody>
          {purchase.lines.map((l) => (
            <tr key={l.line_no}>
              <td>{l.line_no}</td>
              <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
              <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unit(l.unit_key)}</td>
              <td><bdi dir="ltr">{formatQuantity(l.base_quantity)}</bdi> {unit(l.base_unit_key)}</td>
              <td><bdi dir="ltr">{formatMinor(lang, l.amount_minor, purchase.currency)}</bdi></td>
              <td>{t(lang, l.vat_included ? 'yes' : 'no')}</td>
              <td><bdi dir="ltr">{l.expires_on ?? '—'}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>

      {cashReversible(purchase, ctx.cashPurchases, status)
        ? <ReversePurchase ctx={ctx} purchase={purchase} facilityId={facilityId} onDone={onDone} /> : null}
    </section>
  );
}

/**
 * A purchase taken back whole (0034's erp.reverse_cash_purchase()): what came in leaves stock
 * in one stock decision; the purchase stays, marked reversed. 0020's own stock route refuses
 * a receipt, so this is the only way back.
 */
function ReversePurchase({ ctx, purchase, facilityId, onDone }: { ctx: Ctx; purchase: CashPurchase; facilityId: string; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState('');
  const w = useWrite(ctx, () => ctx.api.getCashPurchase(facilityId, purchase.decision_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
    setOverride('');
  }, (seen) => purchaseHoldsReversal(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = purchase.decision_id;
    const body = reverseCashBody(ids, { facilityId, reason, overrideReason: ctx.stockOverride ? override : '' });
    void w.run(() => api.reverseCashPurchase(id, body));
  }

  if (!open) return <p className="actions"><button type="button" className="danger" onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'cp_reverse')}</button></p>;
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'cp_reverse_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.failure?.constraint === WOULD_GO_NEGATIVE
        ? <Notice tone="info" text={t(lang, ctx.stockOverride ? 'override_offer' : 'override_not_held')} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'cp_reversal_reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {ctx.stockOverride ? (
          <Field label={t(lang, 'override_reason')} hint={t(lang, 'override_reason_hint')}>
            <input type="text" maxLength={MAX_REASON} value={override} onChange={(e) => setOverride(e.target.value)} />
          </Field>
        ) : null}
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cp_reverse')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

// --- the day's sheet -----------------------------------------------------------

/**
 * The day's stock at the warehouse or factory worked at (0034's erp.stock_day()): per item
 * that held or moved anything, what it held when the business day began, what moved by kind,
 * and what it held when the day ended. All of it read from the ledger, never typed, so it
 * never disagrees with the stock (ADR-0041 §5). "Today" is Riyadh's, read when the page opens.
 */
export function StockDay({ ctx }: { ctx: Ctx }) {
  const { api, lang, data, onFailure } = ctx;
  const place = stockPlace(ctx);
  const facilityId = place.facility?.facility_id ?? null;
  const [day, setDay] = useState(() => dayIn(new Date()));
  const [rows, setRows] = useState<readonly StockDayRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    if (facilityId === null || !isDay(day)) return;
    let live = true;
    setRows(null);
    void api.stockDay(facilityId, day).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setRows(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId, day]);

  if (place.facility === null) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'stock_day')}</h1></header>
        {place.notice}
      </section>
    );
  }
  const unit = (key: string) => unitName(lang, data.units, key);
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'stock_day')} · <bdi dir="ltr">{place.facility.code}</bdi></h1></header>
      <Tabs ctx={ctx} current="day" />
      <p className="muted">{t(lang, 'sd_hint')}</p>
      <div className="actions">
        <button type="button" onClick={() => setDay((d) => addDays(d, -1))}>{t(lang, 'sd_prev_day')}</button>
        <Field label={t(lang, 'sd_day')}>
          <input type="date" dir="ltr" value={day} onChange={(e) => { if (isDay(e.target.value)) setDay(e.target.value); }} />
        </Field>
        <button type="button" onClick={() => setDay((d) => addDays(d, 1))}>{t(lang, 'sd_next_day')}</button>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'sd_nothing')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'item_code')}</th><th>{t(lang, 'sd_opening')}</th><th>{t(lang, 'sd_moved')}</th><th>{t(lang, 'sd_closing')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item_id}>
                <td>
                  {ctx.seesStock ? <a href={`#current_stock/items/${r.item_id}`} dir="ltr">{r.code}</a> : <bdi dir="ltr">{r.code}</bdi>}
                  {' '}— {localName(lang, r)} · {label(lang, `kind_${r.item_kind}`)}
                </td>
                <td><bdi dir="ltr">{formatQuantity(r.opening)}</bdi> {unit(r.base_unit_key)}</td>
                <td>
                  {r.moved.length === 0 ? '—' : (
                    <ul className="plain-list">
                      {r.moved.map((m) => (
                        <li key={`${m.kind}-${m.direction}`}>
                          {label(lang, `stock_kind_${m.kind}`)}{' '}
                          <bdi dir="ltr">{m.direction === 'in' ? '+' : '−'}{formatQuantity(m.base_quantity)}</bdi> {unit(r.base_unit_key)}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td><strong><bdi dir="ltr">{formatQuantity(r.closing)}</bdi></strong> {unit(r.base_unit_key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
