import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Failure, StockBalance, ViewerFacility } from '../api.ts';
import type { Ctx } from '../context.ts';
import { localName, t } from '../i18n.ts';
import { unitName } from '../items.ts';
import { COUNT_LIST_MAX_PAGES, COUNT_LIST_PAGE, COUNT_LIST_SIZES, countList, daysSinceCount, type CountListSize } from '../count-list.ts';
import { BRANCH_STOCK_TYPES, formatQuantity, isNegative, STOCK_FACILITY_TYPES, workingFacility, writableHere } from '../stock.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

/**
 * Where stock is read: the facility being worked at, when it is a warehouse or a factory.
 * Organisation-wide there is no one facility to show, and 0020 would refuse rather than
 * mix them (stock_facility_required); an office holds none. With `branches`, a branch is a
 * place too (0070); without, it says purchasing and minimums are a warehouse's or a factory's.
 */
export function stockPlace(ctx: Ctx, branches = false): { facility: ViewerFacility; notice: null } | { facility: null; notice: ReactNode } {
  const { lang, data, facilityId } = ctx;
  const facility = workingFacility(data.facilities, facilityId);
  if (facility === undefined) return { facility: null, notice: <Notice tone="info" text={t(lang, 'stock_choose_facility')} /> };
  // 0070: the stock pages themselves read and record at a branch; purchasing, minimums and
  // costing, which ask stockPlace(ctx), still do not (ADR-0080).
  if (!(branches ? BRANCH_STOCK_TYPES : STOCK_FACILITY_TYPES).has(facility.facility_type)) {
    const key = facility.facility_type === 'branch' ? 'stock_branch_none' : 'stock_office_none';
    return { facility: null, notice: <Notice tone="info" text={t(lang, key)} /> };
  }
  return { facility, notice: null };
}

/**
 * Whether the facility worked at is closed, read where the person may read facilities.
 * The session's list carries no status, and a closed facility admits no new work (0019's
 * erp.assert_facility_open(), which every stock write meets): offering its forms would
 * offer only a refusal (found in review). Unknown (null) until read, or where it cannot be.
 */
export function useFacilityStatus(ctx: Ctx, facilityId: string | null): 'open' | 'closed' | null {
  const { api, seesFacilities } = ctx;
  const [status, setStatus] = useState<'open' | 'closed' | null>(null);
  useEffect(() => {
    setStatus(null);
    if (facilityId === null || !seesFacilities) return;
    let live = true;
    void api.getFacility(facilityId, facilityId).then((answer) => {
      if (live && answer.ok) setStatus(answer.value.status);
    });
    return () => {
      live = false;
    };
  }, [api, facilityId, seesFacilities]);
  return status;
}

/**
 * The stock at the facility worked at (erp.stock_on_hand(), 0020): every item it holds a
 * balance of, in the item's base unit, with when it was last counted. A balance below zero
 * after an override (D1) is marked, and can be listed alone. Paged by item code.
 */
export function StockList({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const place = stockPlace(ctx, true);
  const facilityId = place.facility?.facility_id ?? null;
  const status = useFacilityStatus(ctx, facilityId);
  const writable = writableHere(ctx.stockWritable, status);
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [negative, setNegative] = useState(false);
  const [view, setView] = useState<'all' | 'count'>('all');
  const [rows, setRows] = useState<readonly StockBalance[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  const query = (id: string, after: string | null) =>
    ({ facilityId: id, search: applied === '' ? null : applied, after, negativeOnly: negative });

  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setNext(null);
    setFailure(null);
    setLoadingMore(false);
    if (facilityId === null) return;
    void api.stockOnHand(query(facilityId, null)).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) {
        setRows(answer.value.balances);
        setNext(answer.value.next_after);
      } else if (!ctx.onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, applied, negative]);

  async function more() {
    if (next === null || facilityId === null) return;
    const mine = ++seq.current;
    setLoadingMore(true);
    const answer = await api.stockOnHand(query(facilityId, next));
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      setRows((current) => [...(current ?? []), ...answer.value.balances]);
      setNext(answer.value.next_after);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }

  if (place.facility === null) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'current_stock')}</h1></header>
        {place.notice}
      </section>
    );
  }

  // As production's recipes and batches: the view shown in bold, the other offered.
  const views = (
    <p className="actions">
      {view === 'all' ? <strong>{t(lang, 'stock_view_all')}</strong>
        : <button type="button" className="small" onClick={() => setView('all')}>{t(lang, 'stock_view_all')}</button>}
      {view === 'count' ? <strong>{t(lang, 'count_list')}</strong>
        : <button type="button" className="small" onClick={() => setView('count')}>{t(lang, 'count_list')}</button>}
    </p>
  );

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'stock_at', { code: place.facility.code })} — {localName(lang, place.facility)}</h1>
        {writable ? (
          <div className="actions">
            <a className="button primary" href="#current_stock/adjust">{t(lang, 'record_movement')}</a>
            <a className="button" href="#current_stock/count">{t(lang, 'record_count')}</a>
            {/* 0030's import is a warehouse's or a factory's: a branch starts from its first count. */}
            {place.facility.facility_type !== 'branch'
              ? <a className="button" href="#current_stock/opening">{t(lang, 'opening_stock')}</a> : null}
          </div>
        ) : null}
      </header>
      <p className="muted">{t(lang, 'stock_hint')}</p>
      {status === 'closed' ? <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />
        : !writable ? <Notice tone="info" text={t(lang, 'read_only_stock')} /> : null}

      {views}
      {view === 'count' ? <CountList ctx={ctx} facilityId={place.facility.facility_id} /> : <>
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setApplied(search.trim()); }}>
        <input
          type="search"
          aria-label={t(lang, 'search')}
          placeholder={t(lang, 'search')}
          maxLength={100}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onBlur={() => setApplied(search.trim())}
        />
        <label className="check">
          <input type="checkbox" checked={negative} onChange={(e) => setNegative(e.target.checked)} />
          {t(lang, 'below_zero_only')}
        </label>
      </form>

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, negative ? 'none_below_zero' : 'no_stock')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'item_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'on_hand')}</th>
              <th>{t(lang, 'last_counted')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item_id} className={r.item_status === 'retired' ? 'retired' : undefined}>
                <td className="code"><a href={`#current_stock/items/${r.item_id}`} dir="ltr">{r.code}</a></td>
                <td>{localName(lang, r)}{r.item_status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}</td>
                <td className={isNegative(r.on_hand) ? 'negative' : undefined}>
                  <bdi dir="ltr">{formatQuantity(r.on_hand)}</bdi> {unitName(lang, data.units, r.base_unit_key)}
                  {isNegative(r.on_hand) ? <> · <strong>{t(lang, 'below_zero')}</strong></> : null}
                </td>
                <td>{r.last_counted_at === null ? <em>{t(lang, 'never_counted')}</em> : formatRiyadh(lang, r.last_counted_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? (
        <button type="button" onClick={() => void more()} disabled={loadingMore}>
          {loadingMore ? t(lang, 'loading') : t(lang, 'more')}
        </button>
      ) : null}
      </>}
    </section>
  );
}

/**
 * Today's count list (count-list.ts): every balance here read, page after page, as the list
 * above reads them, and the items longest without a count shown first. Read when opened and
 * when asked again, never on a timer.
 */
function CountList({ ctx, facilityId }: { ctx: Ctx; facilityId: string }) {
  const { api, lang, data } = ctx;
  const [size, setSize] = useState<CountListSize>(COUNT_LIST_SIZES[0]);
  const [all, setAll] = useState<readonly StockBalance[] | null>(null);
  const [read, setRead] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setAll(null);
    setFailure(null);
    void (async () => {
      const found: StockBalance[] = [];
      let after: string | null = null;
      for (let page = 0; page < COUNT_LIST_MAX_PAGES; page++) {
        const answer = await api.stockOnHand({ facilityId, search: null, after, limit: COUNT_LIST_PAGE, negativeOnly: false });
        if (mine !== seq.current) return;
        if (!answer.ok) {
          if (!ctx.onFailure(answer)) setFailure(answer);
          return;
        }
        found.push(...answer.value.balances);
        after = answer.value.next_after;
        if (after === null) break;
      }
      setNow(Date.now());
      setAll(found);
    })();
    return () => {
      seq.current++;
    };
  }, [api, facilityId, read]);

  const rows = all === null ? null : countList(all, size);
  return (
    <>
      <p className="muted">{t(lang, 'count_list_hint')}</p>
      <form className="filters" onSubmit={(e) => e.preventDefault()}>
        <label className="check">
          {t(lang, 'count_list_size')}{' '}
          <select value={size} onChange={(e) => setSize(COUNT_LIST_SIZES.find((k) => String(k) === e.target.value) ?? COUNT_LIST_SIZES[0])}>
            {COUNT_LIST_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button type="button" className="small" onClick={() => setRead((n) => n + 1)} disabled={all === null && failure === null}>
          {t(lang, 'count_list_refresh')}
        </button>
      </form>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'no_stock')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>{t(lang, 'item_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'on_hand')}</th>
              <th>{t(lang, 'last_counted')}</th>
              <th>{t(lang, 'count_list_days')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const days = daysSinceCount(r.last_counted_at, now);
              return (
                <tr key={r.item_id} className={r.item_status === 'retired' ? 'retired' : undefined}>
                  <td>{i + 1}</td>
                  <td className="code"><a href={`#current_stock/items/${r.item_id}`} dir="ltr">{r.code}</a></td>
                  <td>{localName(lang, r)}{r.item_status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}</td>
                  <td className={isNegative(r.on_hand) ? 'negative' : undefined}>
                    <bdi dir="ltr">{formatQuantity(r.on_hand)}</bdi> {unitName(lang, data.units, r.base_unit_key)}
                  </td>
                  <td>{r.last_counted_at === null ? <em>{t(lang, 'never_counted')}</em> : formatRiyadh(lang, r.last_counted_at)}</td>
                  <td>{days === null ? '—' : <bdi dir="ltr">{days}</bdi>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
