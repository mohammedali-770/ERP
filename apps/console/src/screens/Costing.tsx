import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Answer, CostEntry, Failure, Item, LossRow, RecipeCostRow, UsageCostRow, ValuationRow, ValueOnRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { monthOf, monthPeriod } from '../branch-order-reports.ts';
import {
  COST_PAGE, LOSS_REASONS, costingViews, foodCostBand, lossTotals, uncostedRecipes, usageTotals, riyadhToday, valueDay, costInput, costPacks, costStamp, formatBigMinor, formatUnitCost, setCostBody, totalValue, unitCostRiyals, valuationRows,
} from '../costing.ts';
import { formatFactor, shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { unitName } from '../items.ts';
import { formatQuantity, isNegative, writableHere } from '../stock.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useFacilityStatus } from './StockList.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** A cost per base unit in riyals, or the "No cost" mark (C3). */
function UnitCost({ lang, cost, unit }: { lang: Lang; cost: string | null; unit: string }) {
  const riyals = cost === null ? null : unitCostRiyals(cost);
  return riyals === null ? <em>{t(lang, 'no_cost')}</em> : <>{formatUnitCost(lang, riyals, unit)}</>;
}

/**
 * What stock is worth (erp.stock_valuation(), 0033): at the warehouse or factory worked at,
 * or across all of them organisation-wide, each item at its moving average, with the ones
 * that have no cost marked and listable alone (C3). An item's cost card opens only at its
 * own warehouse or factory, where 0033 reads it.
 */
export function CostingList({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const place = ctx.reportPlace;
  const facilityId = place.kind === 'supplier' ? place.facilityId : null;
  const [noCostOnly, setNoCostOnly] = useState(false);
  const [view, setView] = useState<'now' | 'day' | 'losses' | 'recipes' | 'usage'>('now');
  const [rows, setRows] = useState<readonly ValuationRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setFailure(null);
    if (place.kind === 'none') return;
    void api.stockValuation(facilityId).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, place.kind]);

  if (place.kind === 'none') {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'costing')}</h1></header>
        <Notice tone="info" text={t(lang, 'costing_place_none')} />
      </section>
    );
  }

  const org = place.kind === 'org';
  const shown = rows === null ? null : valuationRows(rows, noCostOnly);
  const uncosted = rows === null ? 0 : rows.filter((r) => !r.has_cost).length;

  return (
    <section>
      <header className="page-header">
        <h1>{org ? t(lang, 'costing_org')
          : <>{t(lang, 'costing_at', { code: place.facility.code })} — {localName(lang, place.facility)}</>}</h1>
      </header>
      <p className="views">
        {costingViews(place.kind === 'supplier' ? place.facility.facility_type : null).map((v) => (
          <span key={v}>
            {view === v ? <strong>{t(lang, `costing_view_${v}`)}</strong>
              : <button type="button" className="small" onClick={() => setView(v)}>{t(lang, `costing_view_${v}`)}</button>}{' '}
          </span>
        ))}
      </p>
      {view === 'day' ? <ValueOnDay ctx={ctx} facilityId={facilityId} org={org} />
        : view === 'losses' ? <Losses ctx={ctx} facilityId={facilityId} org={org} />
        : view === 'recipes' && facilityId !== null ? <RecipeCosts ctx={ctx} facilityId={facilityId} />
        : view === 'usage' && facilityId !== null ? <UsageCost ctx={ctx} facilityId={facilityId} />
        : <>
      <p className="muted">{t(lang, 'costing_hint')}</p>
      {org ? <Notice tone="info" text={t(lang, 'costing_card_org_hint')} />
        : !ctx.costingWritable ? <Notice tone="info" text={t(lang, 'read_only_costs')} /> : null}
      {uncosted > 0 ? <Notice tone="info" text={t(lang, 'no_cost_count', { n: uncosted })} /> : null}

      <div className="filters">
        <label className="check">
          <input type="checkbox" checked={noCostOnly} onChange={(e) => setNoCostOnly(e.target.checked)} />
          {t(lang, 'no_cost_only')}
        </label>
      </div>

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {shown === null && failure === null ? <Loading lang={lang} /> : null}
      {shown !== null && shown.length === 0
        ? <p className="muted">{t(lang, noCostOnly ? 'costing_empty_no_cost' : 'costing_empty')}</p> : null}
      {shown !== null && shown.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              {org ? <th>{t(lang, 'facility')}</th> : null}
              <th>{t(lang, 'item_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'on_hand')}</th>
              <th>{t(lang, 'unit_cost')}</th>
              <th>{t(lang, 'stock_value')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.facility_id}:${r.item_id}`} className={r.item_status === 'retired' ? 'retired' : undefined}>
                {org ? <td className="code"><bdi dir="ltr">{r.facility_code}</bdi></td> : null}
                <td className="code">
                  {org ? <bdi dir="ltr">{r.code}</bdi> : <a href={`#costing/items/${r.item_id}`} dir="ltr">{r.code}</a>}
                </td>
                <td>{localName(lang, r)}{r.item_status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}</td>
                <td className={isNegative(r.on_hand) ? 'negative' : undefined}>
                  <bdi dir="ltr">{formatQuantity(r.on_hand)}</bdi> {unitName(lang, data.units, r.base_unit_key)}
                </td>
                <td><UnitCost lang={lang} cost={r.has_cost ? r.unit_cost : null} unit={unitName(lang, data.units, r.base_unit_key)} /></td>
                <td>{formatMinor(lang, r.value_minor)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={org ? 5 : 4}>{t(lang, 'total_value')}</th>
              <th>{formatBigMinor(lang, totalValue(shown))}</th>
            </tr>
          </tfoot>
        </table>
      ) : null}
      </>}
    </section>
  );
}

/** Read one 0040 answer for the inputs given, newest request only, as the list above reads its own. */
function useRead<T>(ctx: Ctx, read: (() => Promise<Answer<readonly T[]>>) | null, deps: readonly unknown[]) {
  const [rows, setRows] = useState<readonly T[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setFailure(null);
    if (read === null) return;
    void read().then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, deps);
  return { rows, failure };
}

/**
 * What stock was worth at the end of a chosen day, as known now (erp.stock_value_on(), 0040).
 * The day is Riyadh's today until another is picked, and is always sent, never left to the
 * edge's clock.
 */
function ValueOnDay({ ctx, facilityId, org }: { ctx: Ctx; facilityId: string | null; org: boolean }) {
  const { api, lang, data } = ctx;
  const today = riyadhToday(new Date());
  const [raw, setRaw] = useState(today);
  const day = valueDay(raw, today);
  const { rows, failure } = useRead<ValueOnRow>(ctx, day === null ? null : () => api.stockValueOn(facilityId, day), [api, facilityId, day]);
  return (
    <>
      <p className="muted">{t(lang, 'value_day_hint')}</p>
      <div className="filters">
        <label>{t(lang, 'value_day')}{' '}
          <input type="date" value={raw} max={today} onChange={(e) => setRaw(e.target.value)} dir="ltr" />
        </label>
      </div>
      {day === null ? <Notice tone="info" text={t(lang, 'value_day_bad')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {day !== null && rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'value_day_empty')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              {org ? <th>{t(lang, 'facility')}</th> : null}
              <th>{t(lang, 'item_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'on_hand')}</th>
              <th>{t(lang, 'stock_value')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.facility_id}:${r.item_id}`}>
                {org ? <td className="code"><bdi dir="ltr">{r.facility_code}</bdi></td> : null}
                <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                <td>{localName(lang, r)}</td>
                <td className={isNegative(r.on_hand) ? 'negative' : undefined}>
                  <bdi dir="ltr">{formatQuantity(r.on_hand)}</bdi> {unitName(lang, data.units, r.base_unit_key)}
                </td>
                <td>{r.has_cost ? formatMinor(lang, r.value_minor) : <em>{t(lang, 'no_cost')}</em>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={org ? 4 : 3}>{t(lang, 'total_value')}</th>
              <th>{formatBigMinor(lang, totalValue(rows))}</th>
            </tr>
          </tfoot>
        </table>
      ) : null}
    </>
  );
}

/**
 * What was lost in a month, by reason and item, at the cost it took out (erp.stock_losses(),
 * 0040): write-offs and count shortfalls, net of reversals. Stock lost while it had no cost is
 * said to have none, so a total never looks complete when it is not (C3).
 */
function Losses({ ctx, facilityId, org }: { ctx: Ctx; facilityId: string | null; org: boolean }) {
  const { api, lang, data } = ctx;
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const period = monthPeriod(month);
  const p = period.ok ? period.period : null;
  const { rows, failure } = useRead<LossRow>(ctx, p === null ? null : () => api.stockLosses(facilityId, p.from, p.to),
    [api, facilityId, p?.from, p?.to]);
  const totals = rows === null ? null : lossTotals(rows);
  return (
    <>
      <p className="muted">{t(lang, 'losses_hint')}</p>
      <div className="filters">
        <label>{t(lang, 'bor_month')}{' '}
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} dir="ltr" />
        </label>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {p !== null && rows === null && failure === null ? <Loading lang={lang} /> : null}
      {totals !== null && totals.unpricedLines > 0
        ? <Notice tone="info" text={t(lang, 'losses_unpriced_count', { n: totals.unpricedLines })} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'losses_empty')}</p> : null}
      {rows !== null && totals !== null && rows.length > 0 ? (
        <>
          <dl className="facts">
            {LOSS_REASONS.filter((r) => totals.byReason.has(r)).map((r) => (
              <div key={r}><dt>{t(lang, `loss_reason_${r}`)}</dt><dd>{formatBigMinor(lang, totals.byReason.get(r)!)}</dd></div>
            ))}
            <div><dt>{t(lang, 'total_losses')}</dt><dd><strong>{formatBigMinor(lang, totals.total)}</strong></dd></div>
          </dl>
          <table className="table">
            <thead>
              <tr>
                {org ? <th>{t(lang, 'facility')}</th> : null}
                <th>{t(lang, 'item_code')}</th>
                <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
                <th>{t(lang, 'loss_reason')}</th>
                <th>{t(lang, 'loss_quantity')}</th>
                <th>{t(lang, 'loss_value')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const unit = unitName(lang, data.units, r.base_unit_key);
                return (
                  <tr key={`${r.facility_id}:${r.item_id}:${r.reason}`}>
                    {org ? <td className="code"><bdi dir="ltr">{r.facility_code}</bdi></td> : null}
                    <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                    <td>{localName(lang, r)}</td>
                    <td>{t(lang, `loss_reason_${r.reason}`)}</td>
                    <td><bdi dir="ltr">{formatQuantity(r.base_quantity)}</bdi> {unit}</td>
                    <td>
                      {formatMinor(lang, r.value_minor)}
                      {/^-?0*(\.0*)?$/.test(r.unpriced_base_quantity) ? null
                        : <> · <em>{t(lang, 'loss_unpriced', { q: `${formatQuantity(r.unpriced_base_quantity)} ${unit}` })}</em></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th colSpan={org ? 5 : 4}>{t(lang, 'total_losses')}</th>
                <th>{formatBigMinor(lang, totals.total)}</th>
              </tr>
            </tfoot>
          </table>
        </>
      ) : null}
    </>
  );
}

/**
 * What each item with a recipe in force costs to make at the factory worked at, at today's
 * averages, and its food cost against each pack a branch is charged for (erp.recipe_costs(),
 * 0130). A recipe with an ingredient that has no cost has no cost either (C3), and says so.
 */
function RecipeCosts({ ctx, facilityId }: { ctx: Ctx; facilityId: string }) {
  const { api, lang, data } = ctx;
  const { rows, failure } = useRead<RecipeCostRow>(ctx, () => api.recipeCosts(facilityId), [api, facilityId]);
  const uncosted = rows === null ? 0 : uncostedRecipes(rows);
  return (
    <>
      <p className="muted">{t(lang, 'recipe_costs_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {uncosted > 0 ? <Notice tone="info" text={t(lang, 'recipe_costs_uncosted', { n: uncosted })} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'recipe_costs_empty')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'item_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'recipe_batch')}</th>
              <th>{t(lang, 'recipe_batch_cost')}</th>
              <th>{t(lang, 'unit_cost')}</th>
              <th>{t(lang, 'recipe_price_pack')}</th>
              <th>{t(lang, 'recipe_pack_cost')}</th>
              <th>{t(lang, 'food_cost')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const unit = unitName(lang, data.units, r.base_unit_key);
              const band = r.food_cost_percent === null ? null : foodCostBand(r.food_cost_percent);
              return (
                <tr key={`${r.item_id}:${r.price_unit_id ?? ''}`}>
                  <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                  <td>{localName(lang, r)}</td>
                  <td><bdi dir="ltr">{formatQuantity(r.yield_quantity)}</bdi> {unitName(lang, data.units, r.yield_unit_key)}</td>
                  <td>{r.batch_cost_minor === null
                    ? <em>{t(lang, 'recipe_lines_uncosted', { n: r.lines_without_cost, of: r.line_count })}</em>
                    : formatMinor(lang, r.batch_cost_minor)}</td>
                  <td><UnitCost lang={lang} cost={r.unit_cost} unit={unit} /></td>
                  <td>{r.price_unit_key === null || r.price_minor === null ? <em>{t(lang, 'recipe_no_price')}</em>
                    : <>{formatMinor(lang, r.price_minor)} / {unitName(lang, data.units, r.price_unit_key)}</>}</td>
                  <td>{r.pack_cost_minor === null ? '—' : formatMinor(lang, r.pack_cost_minor)}</td>
                  <td>{r.food_cost_percent === null ? '—' : (
                    <span className={band === 'high' ? 'negative' : undefined}>
                      <bdi dir="ltr">{r.food_cost_percent}%</bdi>
                      {band === null ? null : <> · <em>{t(lang, `food_cost_${band}`)}</em></>}
                    </span>
                  )}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

/**
 * What the factory worked at used of each ingredient in a month, beside what its recipes
 * expected, and what the difference costs at today's average (erp.production_usage_cost(),
 * 0130). A reversed batch made nothing, and is not counted. The month is Riyadh's, as losses'.
 */
function UsageCost({ ctx, facilityId }: { ctx: Ctx; facilityId: string }) {
  const { api, lang, data } = ctx;
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const period = monthPeriod(month);
  const p = period.ok ? period.period : null;
  const { rows, failure } = useRead<UsageCostRow>(ctx,
    p === null ? null : () => api.productionUsageCost(facilityId, p.from, p.to), [api, facilityId, p?.from, p?.to]);
  const totals = rows === null ? null : usageTotals(rows);
  return (
    <>
      <p className="muted">{t(lang, 'usage_cost_hint')}</p>
      <div className="filters">
        <label>{t(lang, 'bor_month')}{' '}
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} dir="ltr" />
        </label>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {p !== null && rows === null && failure === null ? <Loading lang={lang} /> : null}
      {totals !== null && totals.uncosted > 0
        ? <Notice tone="info" text={t(lang, 'usage_cost_uncosted', { n: totals.uncosted })} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'usage_cost_empty')}</p> : null}
      {rows !== null && totals !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'item_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'usage_batches')}</th>
              <th>{t(lang, 'usage_expected')}</th>
              <th>{t(lang, 'usage_used')}</th>
              <th>{t(lang, 'usage_difference')}</th>
              <th>{t(lang, 'usage_difference_value')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const unit = unitName(lang, data.units, r.base_unit_key);
              return (
                <tr key={r.item_id}>
                  <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                  <td>{localName(lang, r)}</td>
                  <td>{r.batch_count}</td>
                  <td><bdi dir="ltr">{formatQuantity(r.expected)}</bdi> {unit}</td>
                  <td><bdi dir="ltr">{formatQuantity(r.used)}</bdi> {unit}</td>
                  <td className={isNegative(r.difference) ? undefined : 'negative'}>
                    <bdi dir="ltr">{formatQuantity(r.difference)}</bdi> {unit}
                  </td>
                  <td>{r.difference_value_minor === null ? <em>{t(lang, 'no_cost')}</em> : formatMinor(lang, r.difference_value_minor)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={6}>{t(lang, 'usage_total')}</th>
              <th>{formatBigMinor(lang, totals.difference)}</th>
            </tr>
          </tfoot>
        </table>
      ) : null}
    </>
  );
}

/**
 * One item's value at the warehouse or factory worked at: what is held and what it is
 * worth, every cost entry that brought it there (erp.stock_cost_history(), 0033), and, where
 * the person may, a form to set its cost per pack. The form is checked against the last
 * cost set here, which the valuation names (costing.ts, costStamp).
 */
export function CostingItem({ ctx, itemId }: { ctx: Ctx; itemId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const place = ctx.reportPlace;
  const facilityId = place.kind === 'supplier' ? place.facilityId : null;
  const status = useFacilityStatus(ctx, facilityId);
  const writable = writableHere(ctx.costingWritable, status);
  const [item, setItem] = useState<Item | null>(null);
  const [row, setRow] = useState<ValuationRow | null | undefined>(undefined);
  const [stamp, setStamp] = useState<string | null>(null);
  const [entries, setEntries] = useState<readonly CostEntry[] | null>(null);
  const [more, setMore] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // True from a write's answer until the page has read what it left: the form is not
  // offered meanwhile, as its stamp would be the one before the write.
  const [reloading, setReloading] = useState(false);
  const seq = useRef(0);
  const generation = useRef(0);

  const load = useCallback(async () => {
    if (facilityId === null) return;
    const mine = ++seq.current;
    generation.current++;
    setLoadingMore(false);
    const [i, v, h] = await Promise.all([
      api.getItem(facilityId, itemId),
      api.stockValuation(facilityId),
      api.stockCostHistory(facilityId, itemId, null, COST_PAGE),
    ]);
    if (mine !== seq.current) return;
    for (const a of [i, v, h]) {
      if (!a.ok) {
        if (!onFailure(a)) setFailure(a);
        return;
      }
    }
    if (i.ok && v.ok && h.ok) {
      setItem(i.value);
      setRow(v.value.find((r) => r.item_id === itemId) ?? null);
      setStamp(costStamp(v.value, facilityId, itemId));
      setEntries(h.value);
      setMore(h.value.length === COST_PAGE);
      setFailure(null);
      setReloading(false);
    }
  }, [api, onFailure, facilityId, itemId]);

  useEffect(() => {
    setItem(null);
    setRow(undefined);
    setEntries(null);
    setMore(false);
    setLoadingMore(false);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  async function older() {
    if (!more || facilityId === null || entries === null || entries.length === 0 || reloading) return;
    const mine = generation.current;
    setLoadingMore(true);
    const answer = await api.stockCostHistory(facilityId, itemId, entries[entries.length - 1]!.cost_entry_id, COST_PAGE);
    if (mine !== generation.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      setEntries((current) => [...(current ?? []), ...answer.value]);
      setMore(answer.value.length === COST_PAGE);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') }
      : outcome === 'already' ? { tone: 'info', text: t(lang, 'cost_already_recorded') }
        : { tone: 'info', text: t(lang, 'cost_changed') });
    setReloading(true);
    void load();
  };

  if (place.kind !== 'supplier') {
    return (
      <section>
        <a href="#costing">{t(lang, 'back')}</a>
        <Notice tone="info" text={t(lang, place.kind === 'org' ? 'costing_card_org_hint' : 'costing_place_none')} />
      </section>
    );
  }
  if (item === null || entries === null || row === undefined) {
    return (
      <section>
        <a href="#costing">{t(lang, 'back')}</a>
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
      <a href="#costing">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{item.code}</bdi> — {localName(lang, item)}</h1>
        <div className="actions">
          {ctx.seesStock ? <a className="button" href={`#current_stock/items/${item.item_id}`}>{t(lang, 'stock_card')}</a> : null}
        </div>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {status === 'closed' ? <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />
        : !writable ? <Notice tone="info" text={t(lang, 'read_only_costs')} /> : null}

      {row === null ? <p className="muted">{t(lang, 'costing_not_held')}</p> : (
        <>
          <p>
            {t(lang, 'stock_at', { code: place.facility.code })}:{' '}
            <strong className={isNegative(row.on_hand) ? 'negative' : undefined}><bdi dir="ltr">{formatQuantity(row.on_hand)}</bdi> {base}</strong>
          </p>
          <p>
            {t(lang, 'unit_cost')}: <strong><UnitCost lang={lang} cost={row.has_cost ? row.unit_cost : null} unit={base} /></strong>
            {' · '}{t(lang, 'stock_value')}: <strong>{formatMinor(lang, row.value_minor)}</strong>
          </p>
        </>
      )}

      {/* A reload that failed keeps the form withdrawn, its stamp being unknown, and offers the reload again. */}
      {reloading && failure !== null
        ? <button type="button" onClick={() => { setFailure(null); void load(); }}>{t(lang, 'reload')}</button>
        : reloading ? <Loading lang={lang} /> : null}
      {writable && !reloading && item.status === 'active'
        ? <SetCost ctx={ctx} item={item} facilityId={place.facilityId} stamp={stamp} onDone={afterWrite} /> : null}

      <h2>{t(lang, 'cost_history')}</h2>
      {entries.length === 0 ? <p className="muted">{t(lang, 'no_cost_history')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'decided_at')}</th>
              <th>{t(lang, 'cost_movement')}</th>
              <th>{t(lang, 'quantity')}</th>
              <th>{t(lang, 'stock_value')}</th>
              <th>{t(lang, 'cost_on_hand_after')}</th>
              <th>{t(lang, 'cost_value_after')}</th>
              <th>{t(lang, 'cost_unit_after')}</th>
              <th>{t(lang, 'reason')}</th>
              <th>{t(lang, 'decided_by')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.cost_entry_id}>
                <td>{formatRiyadh(lang, e.occurred_at)}</td>
                <td>
                  {e.movement === 'cost_set' ? t(lang, 'movement_cost_set')
                    : <>{label(lang, `movement_${e.movement}`)} · {label(lang, `stock_kind_${e.kind}`)}</>}
                  {e.movement !== 'cost_set' ? <div className="muted">{label(lang, `basis_${e.basis}`)}</div> : null}
                </td>
                <td>{e.movement === 'cost_set' ? null : <><bdi dir="ltr">{formatQuantity(e.base_quantity)}</bdi> {base}</>}</td>
                <td>
                  {e.movement === 'cost_set' && e.price_minor !== null && e.unit_key !== null
                    ? t(lang, 'cost_set_by', { price: formatMinor(lang, e.price_minor), pack: unitName(lang, data.units, e.unit_key) })
                    : formatMinor(lang, e.value_minor)}
                  {e.adjustment_minor !== 0
                    ? <div className="muted">{t(lang, 'cost_revalued', { amount: formatMinor(lang, e.adjustment_minor) })}</div> : null}
                </td>
                <td className={isNegative(e.on_hand_after) ? 'negative' : undefined}>
                  <bdi dir="ltr">{formatQuantity(e.on_hand_after)}</bdi> {base}
                </td>
                <td>{formatMinor(lang, e.value_after_minor)}</td>
                <td><UnitCost lang={lang} cost={e.unit_cost_after} unit={base} /></td>
                <td><bdi>{e.reason}</bdi></td>
                <td dir="ltr" title={e.actor_id}>{person(e.actor_id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more ? (
        <button type="button" onClick={() => void older()} disabled={loadingMore || reloading}>
          {loadingMore ? t(lang, 'loading') : t(lang, 'older')}
        </button>
      ) : null}
    </section>
  );
}

/**
 * A cost per pack, typed in riyals and sent as whole halalas, against the last cost set here
 * as the page read it when the button was pressed (write.ts: built once, retried as sent).
 */
function SetCost({ ctx, item, facilityId, stamp, onDone }: {
  ctx: Ctx; item: Item; facilityId: string; stamp: string | null; onDone: Done;
}) {
  const { api, lang, data } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const packs = costPacks(item.units);
  const basePack = packs.find((u) => u.unit_key === item.base_unit_key)?.item_unit_id ?? '';
  const [unitId, setUnitId] = useState(basePack);
  const [price, setPrice] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  // A pack retired since the form opened is no longer offered: never left chosen.
  useEffect(() => {
    if (unitId !== '' && !packs.some((u) => u.item_unit_id === unitId)) setUnitId('');
  }, [packs, unitId]);
  const w = useWrite(ctx, () => ctx.api.stockValuation(facilityId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setPrice('');
    setReason('');
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const p = costInput(price);
    if (!p.ok) return setProblem(true);
    setProblem(false);
    const body = setCostBody(ids, { facilityId, itemUnitId: unitId, priceMinor: p.value, expectedDecisionId: stamp, reason });
    void w.run(() => api.setStockCost(body));
  }

  if (packs.length === 0) return null;
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'set_cost')}</h3>
      <p className="muted">{t(lang, 'set_cost_hint')}</p>
      {problem ? <Notice tone="error" text={t(lang, 'cost_bad_price')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pack')}>
          <select required value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            <option value="" disabled>—</option>
            {packs.map((u) => (
              <option key={u.item_unit_id} value={u.item_unit_id}>
                {unitName(lang, data.units, u.unit_key)} = {formatFactor(u.factor)} {unitName(lang, data.units, item.base_unit_key)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t(lang, 'cost_per_pack')} hint={t(lang, 'cost_per_pack_hint')}>
          <input dir="ltr" inputMode="decimal" required maxLength={16} value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy || unitId === ''}>
          {w.busy ? t(lang, 'saving') : t(lang, 'set_cost')}
        </button>
      </fieldset>
    </form>
  );
}
