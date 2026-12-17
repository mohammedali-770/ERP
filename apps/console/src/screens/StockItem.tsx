import { useCallback, useEffect, useRef, useState } from 'react';
import type { Failure, Item, LotRow, LotTraceRow, StockBalance, StockCardRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { label, localName, t } from '../i18n.ts';
import { unitName } from '../items.ts';
import { findBalance, formatQuantity, isNegative, isZero } from '../stock.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';
import { stockPlace } from './StockList.tsx';

/**
 * One item's stock card at the facility worked at (erp.stock_history(), 0020): every
 * decision that touched it, newest first, with what it moved in the base unit or what a
 * count found, and the balance it stands at now. A movement's moment and business day are
 * shown as recorded; a reversal and what it reversed name each other. Paged by seq.
 *
 * Above the card, the lots that hold it here (0029, module 14), first expiry first out as
 * 0029 lists them, each with its state by the facility's day. A lot's story is read only when
 * the person asks for it, and only at this facility, where 0029 reads it. An item no lot
 * holds here shows no lots section: the lots hold only stock above zero.
 */
export function StockItem({ ctx, itemId }: { ctx: Ctx; itemId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const place = stockPlace(ctx, true);
  const facilityId = place.facility?.facility_id ?? null;
  const [item, setItem] = useState<Item | null>(null);
  const [balance, setBalance] = useState<StockBalance | null | undefined>(undefined);
  const [rows, setRows] = useState<readonly StockCardRow[] | null>(null);
  const [lots, setLots] = useState<readonly LotRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest load may draw.
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (facilityId === null) return;
    const mine = ++seq.current;
    const i = await api.getItem(facilityId, itemId);
    if (mine !== seq.current) return;
    if (!i.ok) {
      if (!onFailure(i)) setFailure(i);
      return;
    }
    // The balance is found through the list searched by the item's code, page by page in
    // code order (stock.ts, findBalance); an item never moved here has none.
    const code = i.value.code;
    const [b, c, l] = await Promise.all([
      findBalance((after) => api.stockOnHand({ facilityId, search: code, after, limit: 100 }), itemId, code),
      api.stockCard(facilityId, itemId),
      api.stockLots(facilityId, itemId, true),
    ]);
    if (mine !== seq.current) return;
    for (const a of [b, c, l]) {
      if (!a.ok) {
        if (!onFailure(a)) setFailure(a);
        return;
      }
    }
    if (b.ok && c.ok && l.ok) {
      setItem(i.value);
      setBalance(b.value);
      setLots(l.value);
      setRows(c.value.decisions);
      setNext(c.value.next_before);
      setFailure(null);
    }
  }, [api, onFailure, facilityId, itemId]);

  useEffect(() => {
    setItem(null);
    setBalance(undefined);
    setRows(null);
    setLots([]);
    setNext(null);
    setLoadingMore(false);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  async function older() {
    if (next === null || facilityId === null) return;
    const mine = ++seq.current;
    setLoadingMore(true);
    const answer = await api.stockCard(facilityId, itemId, next);
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      setRows((current) => [...(current ?? []), ...answer.value.decisions]);
      setNext(answer.value.next_before);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  if (place.facility === null) {
    return <section><a href="#current_stock">{t(lang, 'back')}</a>{place.notice}</section>;
  }
  if (item === null || rows === null || balance === undefined) {
    return (
      <section>
        <a href="#current_stock">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const base = unitName(lang, data.units, item.base_unit_key);
  const person = (id: string) => (id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id));

  return (
    <section>
      <a href="#current_stock">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{item.code}</bdi> — {localName(lang, item)}</h1>
        <div className="actions">
          {ctx.seesStockAlerts ? <a className="button" href={`#stock_alerts/items/${item.item_id}`}>{t(lang, 'stock_minimum_link')}</a> : null}
          <a className="button" href={`#items/${item.item_id}`}>{t(lang, 'items')}</a>
        </div>
      </header>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <p>
        {t(lang, 'stock_at', { code: place.facility.code })}:{' '}
        {balance === null ? <em>{t(lang, 'no_stock_record')}</em> : (
          <strong className={isNegative(balance.on_hand) ? 'negative' : undefined}>
            <bdi dir="ltr">{formatQuantity(balance.on_hand)}</bdi> {base}
          </strong>
        )}
        {balance !== null && balance.last_counted_at !== null
          ? <span className="muted"> · {t(lang, 'last_counted')}: {formatRiyadh(lang, balance.last_counted_at)}</span> : null}
      </p>
      {balance !== null && isNegative(balance.on_hand) ? <Notice tone="info" text={t(lang, 'below_zero_hint')} /> : null}

      {lots.length > 0 ? (
        <>
          <h2>{t(lang, 'lots')}</h2>
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'lot')}</th>
                <th>{t(lang, 'lot_begun')}</th>
                <th>{t(lang, 'lot_expires')}</th>
                <th>{t(lang, 'on_hand')}</th>
                <th>{t(lang, 'history')}</th>
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => <LotLine key={lot.lot_id} ctx={ctx} facilityId={place.facility!.facility_id} lot={lot} unit={base} />)}
            </tbody>
          </table>
          <p className="muted">{t(lang, 'lots_hint')}</p>
        </>
      ) : null}

      <h2>{t(lang, 'stock_card')}</h2>
      {rows.length === 0 ? <p className="muted">{t(lang, 'no_stock_decisions')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'occurred_at')}</th>
              <th>{t(lang, 'decision')}</th>
              <th>{t(lang, 'quantity_in')}</th>
              <th>{t(lang, 'quantity_out')}</th>
              <th>{t(lang, 'counted')}</th>
              <th>{t(lang, 'reason')}</th>
              <th>{t(lang, 'decided_by')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.decision_id} className={r.reversed_by_decision_id !== null ? 'retired' : undefined}>
                <td>
                  {formatRiyadh(lang, r.occurred_at)}
                  <div className="muted"><bdi dir="ltr">{r.business_date}</bdi></div>
                </td>
                <td>
                  <a href={`#current_stock/decisions/${r.decision_id}`}>{label(lang, `stock_kind_${r.kind}`)}</a>
                  {r.reversed_by_decision_id !== null ? <div className="muted">{t(lang, 'reversed')}</div> : null}
                </td>
                <td>{isZero(r.quantity_in) ? null : <bdi dir="ltr">{formatQuantity(r.quantity_in)}</bdi>}</td>
                <td>{isZero(r.quantity_out) ? null : <bdi dir="ltr">{formatQuantity(r.quantity_out)}</bdi>}</td>
                <td>{r.counted === null ? null : <bdi dir="ltr">{formatQuantity(r.counted)}</bdi>}</td>
                <td>
                  <bdi>{r.reason}</bdi>
                  {r.override_reason !== null ? <div className="muted">{t(lang, 'override_reason')}: <bdi>{r.override_reason}</bdi></div> : null}
                </td>
                <td dir="ltr" title={r.actor_id}>{person(r.actor_id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted">{t(lang, 'stock_card_hint', { unit: base })}</p>
      {next !== null ? (
        <button type="button" onClick={() => void older()} disabled={loadingMore}>
          {loadingMore ? t(lang, 'loading') : t(lang, 'older')}
        </button>
      ) : null}
    </section>
  );
}

/** A lot's state by the facility's day, as 0029 answers it: words for the four it knows, the key for any other. */
function lotState(lang: Ctx['lang'], lot: LotRow): string {
  return ['expired', 'due', 'in_date', 'unknown'].includes(lot.expiry_state)
    ? label(lang, `lot_state_${lot.expiry_state}`) : lot.expiry_state;
}

/** One lot, and its story below it once asked for: read on the press, never on opening the page. */
function LotLine({ ctx, facilityId, lot, unit }: { ctx: Ctx; facilityId: string; lot: LotRow; unit: string }) {
  const { api, lang, onFailure } = ctx;
  const [trace, setTrace] = useState<readonly LotTraceRow[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setBusy(true);
    const answer = await api.lotTrace(facilityId, lot.lot_id);
    setBusy(false);
    if (answer.ok) {
      setTrace(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  const state = lot.expiry_state;
  return (
    <>
      <tr>
        <td>
          <bdi dir="ltr">{lot.code}</bdi>
          {/* The supplier's batch number, where the receipt that began the lot stated one (0110). */}
          {lot.supplier_lot !== null && lot.supplier_lot !== undefined
            ? <div className="muted">{t(lang, 'lot_supplier_lot')} <bdi dir="ltr">{lot.supplier_lot}</bdi></div> : null}
        </td>
        <td><bdi dir="ltr">{lot.begun_on}</bdi></td>
        <td>
          {lot.expires_on === null ? null : <bdi dir="ltr">{lot.expires_on}</bdi>}{' '}
          <span className={state === 'expired' ? 'pill negative' : 'pill'}>{lotState(lang, lot)}</span>
        </td>
        <td><bdi dir="ltr">{formatQuantity(lot.on_hand)}</bdi> {unit}</td>
        <td>
          <button type="button" onClick={() => void toggle()} aria-expanded={open}>
            {open ? t(lang, 'lot_hide_history') : t(lang, 'history')}
          </button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={5}>
            {failure ? <FailureNotice lang={lang} failure={failure} />
              : busy || trace === null ? <Loading lang={lang} />
              : trace.length === 0 ? <p className="muted">{t(lang, 'lot_no_history')}</p> : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t(lang, 'occurred_at')}</th>
                      <th>{t(lang, 'decision')}</th>
                      <th>{t(lang, 'quantity_in')}</th>
                      <th>{t(lang, 'quantity_out')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trace.map((r) => (
                      <tr key={`${r.relation}-${r.lot_entry_id}`}>
                        <td>
                          {formatRiyadh(lang, r.occurred_at)}
                          <div className="muted"><bdi dir="ltr">{r.business_date}</bdi></div>
                        </td>
                        <td>
                          {r.relation === 'movement'
                            ? <a href={`#current_stock/decisions/${r.decision_id}`}>{label(lang, `stock_kind_${r.kind}`)}</a>
                            : <>{label(lang, `stock_kind_${r.kind}`)}</>}
                          {r.other_lot_code !== null ? (
                            <div className="muted">
                              {t(lang, r.relation === 'made_from' ? 'lot_made_from' : 'lot_went_into')}{' '}
                              <bdi dir="ltr">{r.other_lot_code}</bdi>
                            </div>
                          ) : null}
                        </td>
                        <td>{r.direction === 'in' ? <bdi dir="ltr">{formatQuantity(r.base_quantity)}</bdi> : null}</td>
                        <td>{r.direction === 'out' ? <bdi dir="ltr">{formatQuantity(r.base_quantity)}</bdi> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </td>
        </tr>
      ) : null}
    </>
  );
}
