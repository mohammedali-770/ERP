import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  ProductionPlan as ProductionPlanAnswer,
  Failure, Item, ProductionBatch, ProductionBatchRow, RecipeRow, RecipeVersion, RecordBatchInput, RequirementRow, YieldRow,
} from '../api.ts';
import { lastDay, monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { formatFactor, shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { labelsOffered } from '../labels.ts';
import { isUnanswered, unitName, writeOutcome } from '../items.ts';
import {
  batchHoldsDecision, batchLines, expectedInPack, holdsVersion, holdsWithdrawal, INPUT_KINDS, MAX_NOTE, MAX_PRODUCTION_LINES,
  OUTPUT_KINDS, productionQuantity, RECIPE_MOVED, recipeLines, recordBatchBody, reverseBatchBody, setRecipeBody, versionState,
  withdrawable, withdrawRecipeBody, type DraftProductionLine, type ProductionLineProblem,
} from '../production.ts';
import { batchesShown, toleranceOf, yieldByBatch, yieldCell } from '../production-yield.ts';
import { isPositive, planDay, planDayDefault } from '../ordering-help.ts';
import { formatQuantity, isNegative, stockMoment, WOULD_GO_NEGATIVE } from '../stock.ts';
import { formatRiyadh, momentInput } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { BatchLabels } from './BatchLabel.tsx';
import { MomentFields } from './StockEntry.tsx';
import { useFacilityStatus } from './StockList.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';
import { itemByScan, ScanButton } from './Scan.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** Who recorded something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

/** Where the person works, when production is not there: a warehouse, a branch or an office. */
function placeNotice(ctx: Ctx) {
  return ctx.productionPlace.kind === 'none' ? <Notice tone="info" text={t(ctx.lang, 'pr_choose_place')} /> : null;
}

/** The tabs: recipes everywhere production is read, batches at a factory. */
function Tabs({ ctx, current }: { ctx: Ctx; current: 'recipes' | 'batches' | 'plan' }) {
  const { lang } = ctx;
  if (!ctx.production.seesBatches) return null;
  return (
    <p className="actions">
      {current === 'recipes' ? <strong>{t(lang, 'pr_recipes')}</strong> : <a href="#production">{t(lang, 'pr_recipes')}</a>}
      {current === 'batches' ? <strong>{t(lang, 'pr_batches')}</strong> : <a href="#production/batches">{t(lang, 'pr_batches')}</a>}
      {current === 'plan' ? <strong>{t(lang, 'pl_tab')}</strong> : <a href="#production/plan">{t(lang, 'pl_tab')}</a>}
    </p>
  );
}

function lineProblemText(lang: Lang, p: ProductionLineProblem): string {
  switch (p.kind) {
    case 'no_lines': return t(lang, 'pr_no_lines');
    case 'too_many': return t(lang, 'pr_too_many_lines', { n: MAX_PRODUCTION_LINES });
    case 'pack': return t(lang, 'stock_line_pack', { line: p.line });
    case 'quantity': return t(lang, 'stock_line_quantity', { line: p.line });
    case 'output': return t(lang, 'pr_line_is_output', { line: p.line });
    case 'repeat': return t(lang, 'pr_line_repeat', { line: p.line, first: p.first });
  }
}

/** A pack a line may be stated in. */
interface Pack {
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
  readonly status: 'active' | 'retired';
}

/** A line as a form holds it: the item, the packs it may be in, the pack chosen and the quantity typed. */
interface FormLine extends DraftProductionLine {
  readonly key: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly baseUnitKey: string;
  readonly packs: readonly Pack[];
  /** On a batch, a line of the recipe in force: stated, "0" allowed, and never removed. */
  readonly fromRecipe: boolean;
  /** On a batch's recipe line, in the base unit: what the recipe expects, and what the factory holds. */
  readonly expectedBase: string | null;
  readonly onHand: string | null;
}

function lineOfItem(key: string, item: Item, activeOnly: boolean): FormLine {
  const packs = item.units.filter((u) => !activeOnly || u.status === 'active');
  const base = packs.find((u) => u.unit_key === item.base_unit_key) ?? (packs.length === 1 ? packs[0] : undefined);
  return {
    key, itemId: item.item_id, code: item.code, name_en: item.name_en, name_ar: item.name_ar, baseUnitKey: item.base_unit_key,
    packs, itemUnitId: base?.item_unit_id ?? '', quantity: '', fromRecipe: false, expectedBase: null, onHand: null,
  };
}

/**
 * Finds an item of the kinds asked, at the brand of the place worked at. `activeOnly`: a
 * recipe and what a batch makes are new work, on active items; what a batch uses may be a
 * retired item still on the shelf.
 */
export function ItemFinder({ ctx, kinds, activeOnly, actionKey, onPick }: {
  ctx: Ctx; kinds: ReadonlySet<string>; activeOnly: boolean; actionKey: 'add_line' | 'pr_choose'; onPick: (item: Item) => void;
}) {
  const { api, lang } = ctx;
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<readonly Item[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  async function find(typed = search) {
    const q = typed.trim();
    if (q === '') return;
    const mine = ++seq.current;
    // A scan first (ADR-0300 B3): a handheld scanner types its code and presses Enter, and the
    // camera hands its code here. Nothing matched is a name to search, as before.
    const at = ctx.facilityId;
    const scanned = await itemByScan(ctx, at, q);
    if (mine !== seq.current) return;
    if (scanned !== null && kinds.has(scanned.item_kind) && (!activeOnly || scanned.status === 'active')) {
      setFound([scanned]);
      setFailure(null);
      return;
    }
    const answer = await api.listItems({ facilityId: at, status: activeOnly ? 'active' : 'all', search: q, limit: 50 });
    if (mine !== seq.current) return;
    if (answer.ok) {
      setFound(answer.value.items.filter((i) => kinds.has(i.item_kind)));
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <div className="finder">
      <Field label={t(lang, 'find_item')} hint={t(lang, 'find_item_hint')}>
        <input
          type="search"
          maxLength={100}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }}
        />
      </Field>
      <button type="button" className="small" onClick={() => void find()}>{t(lang, 'search')}</button>
      <ScanButton ctx={ctx} onCode={(code) => { setSearch(code); void find(code); }} />
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {found !== null && found.length === 0 ? <p className="muted">{t(lang, 'no_items_match')}</p> : null}
      {found !== null && found.length > 0 ? (
        <ul className="plain-list">
          {found.map((i) => (
            <li key={i.item_id}>
              <button type="button" className="small" onClick={() => onPick(i)}>{t(lang, actionKey)}</button>{' '}
              <bdi dir="ltr">{i.code}</bdi> — {localName(lang, i)} · {label(lang, `kind_${i.item_kind}`)}
              {i.status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The lines of a recipe or a batch: one per item, each in a pack, with its quantity. */
function Lines({ ctx, lines, setLines, batch }: {
  ctx: Ctx; lines: readonly FormLine[]; setLines: (f: (l: readonly FormLine[]) => readonly FormLine[]) => void; batch: boolean;
}) {
  const { lang, data } = ctx;
  const unit = (key: string) => unitName(lang, data.units, key);
  const change = (key: string, patch: Partial<DraftProductionLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  if (lines.length === 0) return <p className="muted">{t(lang, 'pr_no_lines')}</p>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th>
          {batch ? <><th>{t(lang, 'pr_expected')}</th><th>{t(lang, 'pr_on_hand')}</th></> : null}
          <th>{batch ? t(lang, 'pr_used') : t(lang, 'quantity')}</th><th />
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
                    {u.status === 'retired' ? ` (${t(lang, 'status_retired')})` : ''}
                  </option>
                ))}
              </select>
            </td>
            {batch ? (
              <>
                <td>{l.expectedBase === null ? '—' : <><bdi dir="ltr">{formatQuantity(l.expectedBase)}</bdi> {unit(l.baseUnitKey)}</>}</td>
                <td>{l.onHand === null ? '—' : <><bdi dir="ltr">{formatQuantity(l.onHand)}</bdi> {unit(l.baseUnitKey)}</>}</td>
              </>
            ) : null}
            <td>
              <input aria-label={t(lang, 'quantity')} dir="ltr" inputMode="decimal" required maxLength={19}
                value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} />
            </td>
            <td>
              {l.fromRecipe ? <span className="muted">{t(lang, 'pr_recipe_line')}</span>
                : <button type="button" className="small" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>{t(lang, 'remove')}</button>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// --- recipes -----------------------------------------------------------------

/**
 * Every item with a recipe, where the person works: a factory reads its brand's, the
 * organisation every brand's (0028's erp.recipes()). Each shows the version in force and the
 * next one set ahead.
 */
export function RecipesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, data, onFailure } = ctx;
  const place = ctx.productionPlace;
  const facilityId = place.kind === 'none' ? undefined : place.facilityId;
  const [rows, setRows] = useState<readonly RecipeRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    if (facilityId === undefined || !ctx.production.seesRecipes) return;
    let live = true;
    setRows(null);
    void api.recipes(facilityId).then((answer) => {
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
  }, [api, onFailure, facilityId, ctx.production.seesRecipes]);

  const unit = (key: string) => unitName(lang, data.units, key);
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'production')}</h1></header>
      {placeNotice(ctx)}
      <Tabs ctx={ctx} current="recipes" />
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {ctx.production.setsRecipes ? (
        <details>
          <summary>{t(lang, 'pr_new_recipe')}</summary>
          <p className="muted">{t(lang, 'pr_new_recipe_hint')}</p>
          <ItemFinder ctx={ctx} kinds={OUTPUT_KINDS} activeOnly actionKey="pr_choose"
            onPick={(i) => ctx.navigate({ screen: 'production_recipe', itemId: i.item_id })} />
        </details>
      ) : null}
      {place.kind === 'none' ? null : rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? (
        <p className="muted">{t(lang, 'pr_no_recipes')}</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'item_code')}</th><th>{t(lang, 'pr_item')}</th><th>{t(lang, 'pr_yield')}</th><th>{t(lang, 'pr_lines')}</th>
              <th>{t(lang, 'effective_from')}</th><th>{t(lang, 'pr_next')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item_id} className={r.item_status === 'retired' ? 'retired' : undefined}>
                <td><a href={`#production/recipes/${r.item_id}`}><bdi dir="ltr">{r.code}</bdi></a></td>
                <td>{localName(lang, r)} · {label(lang, `kind_${r.item_kind}`)}</td>
                <td>
                  {r.recipe_id === null || r.yield_quantity === null || r.unit_key === null ? <em>{t(lang, 'pr_none_in_force')}</em>
                    : <><bdi dir="ltr">{formatQuantity(r.yield_quantity)}</bdi> {unit(r.unit_key)}</>}
                </td>
                <td>{r.recipe_id === null ? '—' : r.line_count}</td>
                <td>{r.effective_from === null ? '—' : formatRiyadh(lang, r.effective_from)}</td>
                <td>{r.next_effective_from === null ? '—' : formatRiyadh(lang, r.next_effective_from)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const RECIPE_IDS = ['decision_id', 'recipe_id'] as const;

/**
 * One item's recipe: every version ever set, newest first, the one in force marked
 * (MNU-011), a new version from now or from a moment ahead, and the withdrawal of one set
 * ahead before its moment (P1). A version is never edited: a change is a new one.
 */
export function RecipeItem({ ctx, itemId }: { ctx: Ctx; itemId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const place = ctx.productionPlace;
  const facilityId = place.kind === 'none' ? undefined : place.facilityId;
  const [item, setItem] = useState<Item | null>(null);
  const [versions, setVersions] = useState<readonly RecipeVersion[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [refusal, setRefusal] = useState<Failure | null>(null);
  const [held, setHeld] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (facilityId === undefined) return;
    const mine = ++seq.current;
    const [i, v] = await Promise.all([api.getItem(facilityId, itemId), api.itemRecipes(facilityId, itemId)]);
    if (mine !== seq.current) return;
    if (i.ok && v.ok) {
      setItem(i.value);
      setVersions(v.value);
      setNow(Date.now());
      setFailure(null);
      return;
    }
    const f = !i.ok ? i : !v.ok ? v : null;
    if (f !== null && !onFailure(f)) setFailure(f);
  }, [api, onFailure, facilityId, itemId]);

  useEffect(() => {
    setItem(null);
    setVersions(null);
    setBanner(null);
    setRefusal(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setRefusal(null);
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'decision_already_recorded') }
      : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') } : { tone: 'info', text: t(lang, 'pr_recipe_moved') });
    void load();
  };
  const page: PageHooks = {
    started: () => {
      setBanner(null);
      setRefusal(null);
    },
    // A refusal saying the recipe moved reads it again; the refusal stays above, since the form may be gone.
    refused: (f) => {
      if (f.constraint === null || !RECIPE_MOVED.has(f.constraint)) return;
      setRefusal(f);
      void load();
    },
    doubt: (on) => setHeld((n) => n + (on ? 1 : -1)),
    held: held > 0,
  };

  if (place.kind === 'none') return <section><a href="#production">{t(lang, 'back')}</a>{placeNotice(ctx)}</section>;
  if (item === null || versions === null) {
    return (
      <section>
        <a href="#production">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const unit = (key: string) => unitName(lang, data.units, key);
  const makes = OUTPUT_KINDS.has(item.item_kind) && item.status === 'active';
  const inForce = versions.find((v) => v.in_force) ?? null;
  return (
    <section>
      <a href="#production">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{item.code}</bdi> — {localName(lang, item)}</h1>
      </header>
      {refusal ? <FailureNotice lang={lang} failure={refusal} /> : banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <p className="muted">{label(lang, `kind_${item.item_kind}`)}{item.status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}</p>
      {!OUTPUT_KINDS.has(item.item_kind) ? <Notice tone="info" text={t(lang, 'pr_not_made')} /> : null}

      {ctx.production.setsRecipes && makes
        ? <SetVersion key={inForce?.recipe_id ?? 'none'} ctx={ctx} item={item} facilityId={place.facilityId} from={inForce} page={page} onDone={onDone} />
        : null}

      <h2>{t(lang, 'pr_versions')}</h2>
      {versions.length === 0 ? <p className="muted">{t(lang, 'pr_no_versions')}</p> : null}
      {/* The Spicy Meal ERP edits a recipe in place (owner Q4): the recipe in force and any set
          ahead are shown; the versions it replaced are kept underneath, folded away. */}
      {[false, true].map((earlier) => {
        const shown = versions.filter((v) => {
          const s = versionState(v, now);
          return (s === 'withdrawn' || s === 'superseded') === earlier;
        });
        if (shown.length === 0) return null;
        const cards = shown.map((v) => {
            const state = versionState(v, now);
            return (
              <article key={v.recipe_id} className={state === 'withdrawn' || state === 'superseded' ? 'card retired' : 'card'}>
                <h3>
                  {formatRiyadh(lang, v.effective_from)} · {state === 'in_force' ? <strong>{t(lang, 'pr_state_in_force')}</strong>
                    : state === 'withdrawn' ? <em>{t(lang, 'pr_state_withdrawn')}</em> : label(lang, `pr_state_${state}`)}
                </h3>
                <p>
                  {t(lang, 'pr_yields', { quantity: formatQuantity(v.yield_quantity), pack: unit(v.unit_key) })}{' '}
                  (<bdi dir="ltr">{formatQuantity(v.yield_base)}</bdi> {unit(item.base_unit_key)})
                </p>
                <table className="table">
                  <thead>
                    <tr><th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'pr_base_quantity')}</th></tr>
                  </thead>
                  <tbody>
                    {v.lines.map((l) => (
                      <tr key={l.line_no}>
                        <td>{l.line_no}</td>
                        <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
                        <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unit(l.unit_key)}</td>
                        <td><bdi dir="ltr">{formatQuantity(l.base_quantity)}</bdi> {unit(l.base_unit_key)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="muted">
                  {t(lang, 'pr_set_by', { who: personLabel(ctx, v.set_by), when: formatRiyadh(lang, v.set_at) })} · <bdi>{v.set_reason}</bdi>
                </p>
                {ctx.production.setsRecipes && withdrawable(v, now)
                  ? <WithdrawVersion ctx={ctx} version={v} itemId={item.item_id} facilityId={place.facilityId} page={page} onDone={onDone} />
                  : null}
              </article>
            );
        });
        return earlier
          ? <details key="earlier" className="earlier-versions"><summary>{t(lang, 'pr_earlier_versions', { count: String(shown.length) })}</summary>{cards}</details>
          : <div key="current">{cards}</div>;
      })}
    </section>
  );
}

/** The version in force's lines, to start a new one from: each in the pack it is stated in. */
function linesFrom(v: RecipeVersion | null, keySeq: { current: number }): FormLine[] {
  if (v === null) return [];
  return v.lines.map((l) => ({
    key: `l${++keySeq.current}`, itemId: l.item_id, code: l.code, name_en: l.name_en, name_ar: l.name_ar, baseUnitKey: l.base_unit_key,
    packs: [{ item_unit_id: l.item_unit_id, unit_key: l.unit_key, factor: l.factor, status: 'active' }],
    itemUnitId: l.item_unit_id, quantity: formatQuantity(l.quantity), fromRecipe: false, expectedBase: null, onHand: null,
  }));
}

/**
 * A new version (0028's erp.set_recipe()): what it yields and what it uses, from now or from
 * a moment ahead, never before now (MNU-011). It starts from the version in force; a change is
 * a new version, and the one before keeps every batch it made.
 */
function SetVersion({ ctx, item, facilityId, from, page, onDone }: {
  ctx: Ctx; item: Item; facilityId: string | null; from: RecipeVersion | null; page: PageHooks; onDone: Done;
}) {
  const { api, lang, data } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(RECIPE_IDS));
  const packs = item.units.filter((u) => u.status === 'active');
  const keySeq = useRef(0);
  const [yieldUnitId, setYieldUnitId] = useState(() => from?.yield_unit_id ?? (packs.length === 1 ? packs[0]!.item_unit_id : ''));
  const [yieldQuantity, setYieldQuantity] = useState(() => (from === null ? '' : formatQuantity(from.yield_quantity)));
  const [lines, setLines] = useState<readonly FormLine[]>(() => linesFrom(from, keySeq));
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('00:00');
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.itemRecipes(facilityId, item.item_id), onDone, () => {
    setIds(formIds(RECIPE_IDS));
    setOpen(false);
    setReason('');
  }, (seen) => holdsVersion(seen, ids.recipe_id), undefined, page);
  // Lines typed are work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    if (!open) return undefined;
    setLeaveGuard(() => true);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, open]);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const made = productionQuantity(yieldQuantity, false);
    if (yieldUnitId === '' || !made.ok) return setProblem(t(lang, 'pr_bad_yield'));
    const bad = (dateRef.current?.validity.badInput ?? false) || (timeRef.current?.validity.badInput ?? false);
    const moment = momentInput(when, date, time, bad);
    if (!moment.ok) return setProblem(t(lang, 'price_bad_moment'));
    const built = recipeLines(lines, item.item_id);
    if (!built.ok) return setProblem(lineProblemText(lang, built.problem));
    setProblem(null);
    const body = setRecipeBody(ids, {
      facilityId, yieldUnitId, yieldQuantity: made.value, lines: built.value, effectiveFrom: moment.value, reason,
    });
    void w.run(() => api.setRecipe(body));
  }

  const add = (picked: Item) => setLines((ls) => [...ls, lineOfItem(`l${++keySeq.current}`, picked, true)]);

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held} onClick={() => setOpen(true)}>
          {t(lang, from === null ? 'pr_set_first' : 'pr_set_new')}
        </button>
      </p>
    );
  }
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, from === null ? 'pr_set_first' : 'pr_set_new')}</h3>
      <p className="muted">{t(lang, 'pr_set_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pr_yield_pack')}>
          <select required value={yieldUnitId} onChange={(e) => setYieldUnitId(e.target.value)}>
            <option value="" disabled>—</option>
            {packs.map((u) => (
              <option key={u.item_unit_id} value={u.item_unit_id}>
                {unitName(lang, data.units, u.unit_key)} = {formatFactor(u.factor)} {unitName(lang, data.units, item.base_unit_key)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t(lang, 'pr_yield_quantity')} hint={t(lang, 'pr_yield_hint')}>
          <input dir="ltr" inputMode="decimal" required maxLength={19} value={yieldQuantity} onChange={(e) => setYieldQuantity(e.target.value)} />
        </Field>
        <h4>{t(lang, 'pr_lines')}</h4>
        <ItemFinder ctx={ctx} kinds={INPUT_KINDS} activeOnly actionKey="add_line" onPick={add} />
        <Lines ctx={ctx} lines={lines} setLines={setLines} batch={false} />
        {/* An explicit choice: a blank date is never read as "now" (transfer-prices.ts, momentInput). */}
        <div className="field" role="radiogroup" aria-label={t(lang, 'effective_from')}>
          <span className="field-label">{t(lang, 'effective_from')}</span>
          <label className="check">
            <input type="radio" name="recipe-when" checked={when === 'now'} onChange={() => setWhen('now')} />
            {t(lang, 'effective_now')}
          </label>
          <label className="check">
            <input type="radio" name="recipe-when" checked={when === 'later'} onChange={() => setWhen('later')} />
            {t(lang, 'effective_later')}
          </label>
        </div>
        {when === 'later' ? (
          <>
            <Field label={t(lang, 'effective_date')} hint={t(lang, 'effective_date_hint')}>
              <input ref={dateRef} type="date" dir="ltr" required value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label={t(lang, 'effective_time')}>
              <input ref={timeRef} type="time" dir="ltr" required value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
          </>
        ) : null}
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pr_set_save')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A version set ahead, taken back before its moment (0028's erp.withdraw_recipe()). A withdrawal is final. */
function WithdrawVersion({ ctx, version, itemId, facilityId, page, onDone }: {
  ctx: Ctx; version: RecipeVersion; itemId: string; facilityId: string | null; page: PageHooks; onDone: Done;
}) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.itemRecipes(facilityId, itemId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => holdsWithdrawal(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = version.recipe_id;
    const body = withdrawRecipeBody(ids, { facilityId, reason });
    void w.run(() => api.withdrawRecipe(id, body));
  }

  if (!open) {
    return <button type="button" className="small danger" disabled={page.held} onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'pr_withdraw')}</button>;
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'pr_withdraw_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="danger small" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pr_withdraw')}</button>
        <button type="button" className="small" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

// --- batches -----------------------------------------------------------------

/** The factory worked at, or a notice saying batches are a factory's. */
function factoryOf(ctx: Ctx): string | null {
  return ctx.productionPlace.kind === 'factory' && ctx.production.seesBatches ? ctx.productionPlace.facilityId : null;
}

/**
 * The factory's batches over a month (0028's erp.production_batches()), newest first, by the
 * factory's business day. "This month" is Riyadh's, read when the page opens. Beside each, its
 * yield check (0036's erp.production_yield(), ADR-0044): the line that strayed furthest from the
 * recipe, flagged past the tolerance the database states. The two are read together; if the
 * check cannot be read, the batches still are, without it.
 */
export function BatchesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, data, onFailure } = ctx;
  const facilityId = factoryOf(ctx);
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [rows, setRows] = useState<readonly ProductionBatchRow[] | null>(null);
  const [yields, setYields] = useState<readonly YieldRow[] | null>(null);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const period = monthPeriod(month);

  useEffect(() => {
    const p = monthPeriod(month);
    if (facilityId === null || !p.ok) return;
    let live = true;
    setRows(null);
    setYields(null);
    const q = { facilityId, from: p.period.from, to: p.period.to };
    void Promise.all([api.productionBatches(q), api.productionYield(q)]).then(([answer, checked]) => {
      if (!live) return;
      if (answer.ok) {
        setRows(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
      setYields(checked.ok ? checked.value : null);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId, month]);

  const unit = (key: string) => unitName(lang, data.units, key);
  if (facilityId === null) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'pr_batches')}</h1></header>
        <Notice tone="info" text={t(lang, 'pr_batches_at_factory')} />
      </section>
    );
  }
  const byBatch = yields === null ? null : yieldByBatch(yields);
  const tolerance = yields === null ? null : toleranceOf(yields);
  const shown = rows === null ? null : batchesShown(rows, byBatch, flaggedOnly);
  const flaggedCount = yields === null ? 0 : yields.filter((y) => y.flagged).length;
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'pr_batches')}</h1>
        {ctx.production.recordsBatches ? <a className="button primary" href="#production/batches/new">{t(lang, 'pr_record_batch')}</a> : null}
      </header>
      <Tabs ctx={ctx} current="batches" />
      <div className="actions">
        <button type="button" onClick={() => setMonth((m) => shiftMonth(m, -1))}>{t(lang, 'bor_prev_month')}</button>
        <Field label={t(lang, 'bor_month')}>
          <input type="month" dir="ltr" value={month} onChange={(e) => { if (monthPeriod(e.target.value).ok) setMonth(e.target.value); }} />
        </Field>
        <button type="button" onClick={() => setMonth((m) => shiftMonth(m, 1))}>{t(lang, 'bor_next_month')}</button>
      </div>
      {period.ok ? <p className="muted">{t(lang, 'bor_period_shown', { from: period.period.from, last: lastDay(period.period) })}</p> : null}
      {byBatch !== null ? (
        <form className="filters" onSubmit={(e) => e.preventDefault()}>
          <label className="check">
            <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} />
            {t(lang, 'pr_check_flagged_only', { n: String(flaggedCount) })}
          </label>
          {tolerance !== null ? <span className="muted">{t(lang, 'pr_check_hint', { tolerance })}</span> : null}
        </form>
      ) : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {shown === null ? (failure ? null : <Loading lang={lang} />) : shown.length === 0 ? (
        <p className="muted">{t(lang, flaggedOnly ? 'pr_check_none_flagged' : 'pr_no_batches')}</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pr_produced_at')}</th><th>{t(lang, 'pr_item')}</th><th>{t(lang, 'pr_made')}</th>
              <th>{t(lang, 'pr_lines')}</th>{byBatch !== null ? <th>{t(lang, 'pr_check')}</th> : null}<th>{t(lang, 'pr_state')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((b) => {
              const cell = yieldCell(byBatch?.get(b.batch_id));
              return (
                <tr key={b.batch_id} className={b.state === 'reversed' ? 'retired' : undefined}>
                  <td><a href={`#production/batches/${b.batch_id}`}>{formatRiyadh(lang, b.produced_at)}</a></td>
                  <td><bdi dir="ltr">{b.code}</bdi> — {localName(lang, b)}</td>
                  <td><bdi dir="ltr">{formatQuantity(b.quantity)}</bdi> {unit(b.unit_key)}</td>
                  <td>{b.line_count}</td>
                  {byBatch !== null ? (
                    <td className={cell.kind !== 'none' && cell.flagged ? 'negative' : undefined}>
                      {cell.kind === 'none' ? '—' : (
                        <>
                          <bdi dir="ltr">{cell.code}</bdi>{' '}
                          {cell.kind === 'percent' ? <bdi dir="ltr">{cell.percent}</bdi> : <em>{t(lang, 'pr_check_unplanned')}</em>}
                          {cell.flagged ? <> · <strong>{t(lang, 'pr_check_flag')}</strong></> : null}
                        </>
                      )}
                    </td>
                  ) : null}
                  <td>{b.state === 'reversed' ? <em>{t(lang, 'pr_batch_reversed')}</em> : t(lang, 'pr_batch_recorded')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

const BATCH_IDS = ['decision_id', 'batch_id'] as const;

/**
 * A batch at the factory worked at (0028's erp.record_production_batch()): what was made, and
 * what was really used, which the form starts from the recipe in force (P3). Every item of the
 * recipe is stated, "0" if none was used; anything else used is added. One stock decision takes
 * what was used out and puts what was made in.
 */
/**
 * What to make for a day (0041's erp.production_plan() and its ingredients, ADR-0051 §4): the
 * products branches ordered from this factory for the day, on orders still waiting or
 * approved, less what is held; and what making them uses, by the recipe in force that day,
 * beside what is held. Riyadh's tomorrow until another day is picked. It records nothing.
 */
export function ProductionPlan({ ctx }: { ctx: Ctx }) {
  const { api, lang, data, onFailure } = ctx;
  const facilityId = factoryOf(ctx);
  const [raw, setRaw] = useState(() => planDayDefault(new Date()));
  const day = planDay(raw);
  const [plan, setPlan] = useState<ProductionPlanAnswer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    setPlan(null);
    setFailure(null);
    if (facilityId === null || day === null) return;
    let live = true;
    void api.productionPlan(facilityId, day).then((answer) => {
      if (!live) return;
      if (answer.ok) setPlan(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId, day]);
  const unit = (key: string) => unitName(lang, data.units, key);
  if (facilityId === null) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'pl_title')}</h1></header>
        <Notice tone="info" text={t(lang, 'pr_batches_at_factory')} />
      </section>
    );
  }
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'pl_title')}</h1>
        {ctx.production.recordsBatches ? <a className="button primary" href="#production/batches/new">{t(lang, 'pr_record_batch')}</a> : null}
      </header>
      <Tabs ctx={ctx} current="plan" />
      <p className="muted">{t(lang, 'pl_hint')}</p>
      <div className="filters">
        <label>{t(lang, 'pl_day')}{' '}<input type="date" dir="ltr" value={raw} onChange={(e) => setRaw(e.target.value)} /></label>
      </div>
      {day === null ? <Notice tone="info" text={t(lang, 'pl_day_bad')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {day !== null && plan === null && failure === null ? <Loading lang={lang} /> : null}
      {plan !== null && plan.products.length === 0 ? <p className="muted">{t(lang, 'pl_empty')}</p> : null}
      {plan !== null && plan.products.length > 0 ? (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'item_code')}</th>
                <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
                <th>{t(lang, 'pl_ordered')}</th>
                <th>{t(lang, 'pl_orders')}</th>
                <th>{t(lang, 'on_hand')}</th>
                <th>{t(lang, 'pl_to_make')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.products.map((r) => (
                <tr key={r.item_id}>
                  <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                  <td>{localName(lang, r)}{r.recipe_id === null ? <> · <em>{t(lang, 'pl_no_recipe')}</em></> : null}</td>
                  <td><bdi dir="ltr">{formatQuantity(r.ordered)}</bdi> {unit(r.base_unit_key)}</td>
                  <td>{r.orders}</td>
                  <td><bdi dir="ltr">{formatQuantity(r.on_hand)}</bdi> {unit(r.base_unit_key)}</td>
                  <td><strong><bdi dir="ltr">{formatQuantity(r.to_make)}</bdi> {unit(r.base_unit_key)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>{t(lang, 'pl_ingredients')}</h2>
          {plan.ingredients.length === 0 ? <p className="muted">{t(lang, 'pl_empty')}</p> : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'item_code')}</th>
                  <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
                  <th>{t(lang, 'pl_needed')}</th>
                  <th>{t(lang, 'on_hand')}</th>
                  <th>{t(lang, 'pl_short')}</th>
                </tr>
              </thead>
              <tbody>
                {plan.ingredients.map((r) => (
                  <tr key={r.item_id}>
                    <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                    <td>{localName(lang, r)}</td>
                    <td><bdi dir="ltr">{formatQuantity(r.needed)}</bdi> {unit(r.base_unit_key)}</td>
                    <td className={isNegative(r.on_hand) ? 'negative' : undefined}><bdi dir="ltr">{formatQuantity(r.on_hand)}</bdi> {unit(r.base_unit_key)}</td>
                    <td className={isPositive(r.short) ? 'negative' : undefined}><bdi dir="ltr">{formatQuantity(r.short)}</bdi> {unit(r.base_unit_key)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : null}
    </section>
  );
}

export function BatchNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const facilityId = factoryOf(ctx);
  const status = useFacilityStatus(ctx, facilityId);
  const [ids, setIds] = useState(() => formIds(BATCH_IDS));
  const [item, setItem] = useState<Item | null>(null);
  const [itemUnitId, setItemUnitId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [when, setWhen] = useState<'now' | 'stated'>('now');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  /** The recipe's lines once read, for what was asked; null until then. */
  const [recipe, setRecipe] = useState<{ readonly recipeId: string; readonly items: ReadonlySet<string> } | null>(null);
  const [lines, setLines] = useState<readonly FormLine[]>([]);
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const keySeq = useRef(0);
  // Which read of the recipe is current: one answered after what was made, or when, changed is
  // dropped, or a batch of 10 trays was sent with use filled in for 1 (found in review).
  const readSeq = useRef(0);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RecordBatchInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review).
  const out = useRef(false);
  // Anything chosen is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => item !== null || lines.length > 0);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, item, lines.length]);

  if (facilityId === null) {
    return <section><a href="#production/batches">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'pr_batches_at_factory')} /></section>;
  }
  if (status === 'closed') return <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />;
  if (!ctx.production.recordsBatches) return <Notice tone="info" text={t(lang, 'pr_read_only')} />;
  const factory = facilityId;

  /** What was made, or when, changed: the recipe's figures are read again before anything is sent. */
  function unread() {
    readSeq.current++;
    setReading(false);
    setRecipe(null);
    setLines([]);
  }

  async function readRecipe() {
    const made = productionQuantity(quantity, false);
    if (item === null || itemUnitId === '' || !made.ok) return setProblem(t(lang, 'pr_bad_made'));
    const bad = (dateRef.current?.validity.badInput ?? false) || (timeRef.current?.validity.badInput ?? false);
    const moment = stockMoment(when, date, time, bad);
    if (!moment.ok) return setProblem(t(lang, 'stock_bad_moment'));
    setProblem(null);
    const mine = ++readSeq.current;
    setReading(true);
    const answer = await api.productionRequirements({ facilityId: factory, itemUnitId, quantity: made.value, at: moment.value });
    if (mine !== readSeq.current) return;
    if (!answer.ok) {
      setReading(false);
      if (!ctx.onFailure(answer)) setFailure(answer);
      return;
    }
    const rows: readonly RequirementRow[] = answer.value;
    // Every pack each item is kept in, as for a line added by hand: what was used may not be
    // exact in the recipe's pack, as 1 kg of a 3 kg pack, and a recipe line is never removed
    // to be added again in another (found in review).
    const ingredients = [...new Set(rows.map((r) => r.item_id))];
    const read = await Promise.all(ingredients.map((id) => api.getItem(factory, id)));
    if (mine !== readSeq.current) return;
    setReading(false);
    const packsOf = new Map<string, readonly Pack[]>();
    for (const one of read) {
      if (!one.ok) {
        if (!ctx.onFailure(one)) setFailure(one);
        return;
      }
      packsOf.set(one.value.item_id, one.value.units);
    }
    setFailure(null);
    setRecipe({ recipeId: rows[0]?.recipe_id ?? '', items: new Set(rows.map((r) => r.item_id)) });
    setLines(rows.map((r) => {
      const stated: Pack = { item_unit_id: r.item_unit_id, unit_key: r.unit_key, factor: r.factor, status: 'active' };
      const all = packsOf.get(r.item_id) ?? [];
      return {
        key: `l${++keySeq.current}`, itemId: r.item_id, code: r.code, name_en: r.name_en, name_ar: r.name_ar, baseUnitKey: r.base_unit_key,
        packs: all.some((u) => u.item_unit_id === r.item_unit_id) ? all : [stated, ...all],
        itemUnitId: r.item_unit_id, quantity: expectedInPack(r.expected_base, r.factor), fromRecipe: true,
        expectedBase: r.expected_base, onHand: r.on_hand,
      };
    }));
  }

  async function send(body: RecordBatchInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.recordProductionBatch(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      ctx.navigate({ screen: 'production_batch', batchId: body.batch_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !ctx.onFailure(answer)) setFailure(answer);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const made = productionQuantity(quantity, false);
    if (item === null || itemUnitId === '' || !made.ok) return setProblem(t(lang, 'pr_bad_made'));
    if (recipe === null) return setProblem(t(lang, 'pr_read_recipe_first'));
    const bad = (dateRef.current?.validity.badInput ?? false) || (timeRef.current?.validity.badInput ?? false);
    const moment = stockMoment(when, date, time, bad);
    if (!moment.ok) return setProblem(t(lang, 'stock_bad_moment'));
    const built = batchLines(lines, item.item_id, recipe.items);
    if (!built.ok) return setProblem(lineProblemText(lang, built.problem));
    setProblem(null);
    void send(recordBatchBody(ids, {
      facilityId: factory, itemUnitId, quantity: made.value, lines: built.value, producedAt: moment.value, note,
      overrideReason: ctx.stockOverride ? override : '',
    }));
  }

  /** Is the batch there? Then the lost attempt made it. If not, nothing was recorded yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getProductionBatch(factory, ids.batch_id);
    setBusy(false);
    if (found.ok) {
      ctx.navigate({ screen: 'production_batch', batchId: ids.batch_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(BATCH_IDS));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!ctx.onFailure(found)) {
      setFailure(found);
    }
  }

  const packs = item === null ? [] : item.units.filter((u) => u.status === 'active');
  const unit = (key: string) => unitName(lang, data.units, key);
  return (
    <section>
      <a href="#production/batches">{t(lang, 'back')}</a>
      <h1>{t(lang, 'pr_record_batch')}</h1>
      <p className="muted">{t(lang, 'pr_record_batch_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {failure?.constraint === WOULD_GO_NEGATIVE
        ? <Notice tone="info" text={t(lang, ctx.stockOverride ? 'override_offer' : 'override_not_held')} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={inDoubt || busy}>
          {item === null ? (
            <ItemFinder ctx={ctx} kinds={OUTPUT_KINDS} activeOnly actionKey="pr_choose" onPick={(i) => {
              setItem(i);
              const active = i.units.filter((u) => u.status === 'active');
              setItemUnitId(active.length === 1 ? active[0]!.item_unit_id : '');
              unread();
            }} />
          ) : (
            <p>
              <bdi dir="ltr">{item.code}</bdi> — {localName(lang, item)}{' '}
              <button type="button" className="small" onClick={() => { setItem(null); setItemUnitId(''); unread(); }}>{t(lang, 'pr_change_item')}</button>
            </p>
          )}
          {item !== null ? (
            <>
              <Field label={t(lang, 'pr_made_pack')}>
                <select required value={itemUnitId} onChange={(e) => { setItemUnitId(e.target.value); unread(); }}>
                  <option value="" disabled>—</option>
                  {packs.map((u) => (
                    <option key={u.item_unit_id} value={u.item_unit_id}>
                      {unit(u.unit_key)} = {formatFactor(u.factor)} {unit(item.base_unit_key)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t(lang, 'pr_made_quantity')}>
                <input dir="ltr" inputMode="decimal" required maxLength={19} value={quantity} onChange={(e) => { setQuantity(e.target.value); unread(); }} />
              </Field>
              <MomentFields lang={lang} legend={t(lang, 'pr_produced_at')} when={when}
                setWhen={(v) => { setWhen(v); unread(); }} date={date} setDate={(v) => { setDate(v); unread(); }}
                time={time} setTime={(v) => { setTime(v); unread(); }} dateRef={dateRef} timeRef={timeRef} />
              <button type="button" disabled={reading} onClick={() => void readRecipe()}>
                {reading ? t(lang, 'loading') : t(lang, recipe === null ? 'pr_read_recipe' : 'pr_read_recipe_again')}
              </button>
            </>
          ) : null}
          {recipe !== null && item !== null ? (
            <>
              <h2>{t(lang, 'pr_used_heading')}</h2>
              <p className="muted">{t(lang, 'pr_used_hint')}</p>
              <Lines ctx={ctx} lines={lines} setLines={setLines} batch />
              <ItemFinder ctx={ctx} kinds={INPUT_KINDS} activeOnly={false} actionKey="add_line"
                onPick={(i) => setLines((ls) => [...ls, lineOfItem(`l${++keySeq.current}`, i, false)])} />
              <Field label={t(lang, 'pr_note')} hint={t(lang, 'pr_note_hint')}>
                <input type="text" maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
              {ctx.stockOverride ? (
                <Field label={t(lang, 'override_reason')} hint={t(lang, 'override_reason_hint')}>
                  <input type="text" maxLength={MAX_NOTE} value={override} onChange={(e) => setOverride(e.target.value)} />
                </Field>
              ) : null}
              <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'pr_record_batch')}</button>
            </>
          ) : null}
        </fieldset>
      </form>
    </section>
  );
}

/**
 * One batch at the factory worked at: what it made, and line by line what its recipe
 * expected beside what was used (MFG-006), with every decision about it. A batch is never
 * changed; a mistake is reversed whole, through the batch.
 */
export function BatchPage({ ctx, batchId }: { ctx: Ctx; batchId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const facilityId = factoryOf(ctx);
  const status = useFacilityStatus(ctx, facilityId);
  const [batch, setBatch] = useState<ProductionBatch | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (facilityId === null) return;
    const mine = ++seq.current;
    const answer = await api.getProductionBatch(facilityId, batchId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setBatch(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, batchId]);

  useEffect(() => {
    setBatch(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (facilityId === null) {
    return <section><a href="#production/batches">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'pr_batches_at_factory')} /></section>;
  }
  if (batch === null) {
    return (
      <section>
        <a href="#production/batches">{t(lang, 'back')}</a>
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
  const reversible = ctx.production.recordsBatches && batch.state === 'recorded' && status !== 'closed';
  return (
    <section>
      <a href="#production/batches">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>
          <bdi dir="ltr">{batch.code}</bdi> — {localName(lang, batch)} ·{' '}
          {batch.state === 'reversed' ? <em>{t(lang, 'pr_batch_reversed')}</em> : t(lang, 'pr_batch_recorded')}
        </h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'pr_made')}</dt>
        <dd>
          <bdi dir="ltr">{formatQuantity(batch.quantity)}</bdi> {unit(batch.unit_key)}{' '}
          (<bdi dir="ltr">{formatQuantity(batch.base_quantity)}</bdi> {unit(batch.base_unit_key)})
        </dd>
        <dt>{t(lang, 'pr_produced_at')}</dt><dd>{formatRiyadh(lang, batch.produced_at)}</dd>
        <dt>{t(lang, 'business_date')}</dt><dd><bdi dir="ltr">{batch.business_date}</bdi></dd>
        <dt>{t(lang, 'pr_by_version')}</dt>
        <dd><a href={`#production/recipes/${batch.item_id}`}>{formatRiyadh(lang, batch.recipe_effective_from)}</a></dd>
        <dt>{t(lang, 'decided_by')}</dt><dd><span dir="ltr" title={batch.recorded_by}>{personLabel(ctx, batch.recorded_by)}</span></dd>
      </dl>

      <h2>{t(lang, 'pr_used_heading')}</h2>
      <p className="muted">{t(lang, 'pr_variance_hint')}</p>
      <table className="table">
        <thead>
          <tr>
            <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pr_used')}</th><th>{t(lang, 'pr_used_base')}</th>
            <th>{t(lang, 'pr_expected')}</th><th>{t(lang, 'pr_variance')}</th>
          </tr>
        </thead>
        <tbody>
          {batch.lines.map((l) => (
            <tr key={l.line_no}>
              <td>{l.line_no}</td>
              <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
              <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unit(l.unit_key)}</td>
              <td><bdi dir="ltr">{formatQuantity(l.base_quantity)}</bdi> {unit(l.base_unit_key)}</td>
              <td><bdi dir="ltr">{formatQuantity(l.expected_base_quantity)}</bdi> {unit(l.base_unit_key)}</td>
              <td>
                {isNegative(l.variance_base_quantity) ? null : /^0+(\.0+)?$/.test(l.variance_base_quantity) ? null : '+'}
                <bdi dir="ltr">{formatQuantity(l.variance_base_quantity)}</bdi> {unit(l.base_unit_key)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {ctx.seesStock && labelsOffered(batch) ? <BatchLabels ctx={ctx} batch={batch} facilityId={facilityId} /> : null}

      {reversible ? <ReverseBatch ctx={ctx} batch={batch} facilityId={facilityId} onDone={onDone} /> : null}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'decision')}</th><th>{t(lang, 'pr_note')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {batch.decisions.map((d) => (
            <tr key={d.decision_id}>
              <td>{formatRiyadh(lang, d.decided_at)}</td>
              <td>
                {label(lang, `kind_${d.kind}`)}
                {ctx.seesStock ? <div><a href={`#current_stock/decisions/${d.stock_decision_id}`}>{t(lang, 'bo_stock_movement')}</a></div> : null}
              </td>
              <td><bdi>{d.note ?? '—'}</bdi></td>
              <td dir="ltr" title={d.actor_id}>{personLabel(ctx, d.actor_id)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * A batch taken back whole (0028's erp.reverse_production_batch()): what was made leaves
 * stock and what was used returns, in one stock decision; the batch stays, marked reversed.
 */
function ReverseBatch({ ctx, batch, facilityId, onDone }: { ctx: Ctx; batch: ProductionBatch; facilityId: string; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const w = useWrite(ctx, () => ctx.api.getProductionBatch(facilityId, batch.batch_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
    setOverride('');
  }, (seen) => batchHoldsDecision(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = batch.batch_id;
    const body = reverseBatchBody(ids, { facilityId, note, overrideReason: ctx.stockOverride ? override : '' });
    void w.run(() => api.reverseProductionBatch(id, body));
  }

  if (!open) return <p className="actions"><button type="button" className="danger" onClick={() => { setNote(''); setOpen(true); }}>{t(lang, 'pr_reverse')}</button></p>;
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'pr_reverse_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.failure?.constraint === WOULD_GO_NEGATIVE
        ? <Notice tone="info" text={t(lang, ctx.stockOverride ? 'override_offer' : 'override_not_held')} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pr_note')}>
          <input type="text" required maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {ctx.stockOverride ? (
          <Field label={t(lang, 'override_reason')} hint={t(lang, 'override_reason_hint')}>
            <input type="text" maxLength={MAX_NOTE} value={override} onChange={(e) => setOverride(e.target.value)} />
          </Field>
        ) : null}
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pr_reverse')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
