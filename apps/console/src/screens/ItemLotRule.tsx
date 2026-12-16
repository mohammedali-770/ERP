import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, Item, LotRuleDecision } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { t, type Lang } from '../i18n.ts';
import { clearRuleBody, MAX_SHELF_LIFE_DAYS, MAX_WARNING_DAYS, ruleInForce, setRuleBody, SHELF_LIFE_KINDS, type RuleProblem } from '../lots.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

function problemText(lang: Lang, p: RuleProblem): string {
  return t(lang, p.kind === 'warning' ? 'rule_lot_warning_days' : 'rule_lot_shelf_life');
}

/**
 * An item's expiry rule (0029, module 14): what it is, and where the item page offers item
 * changes, set, change and clear it. The history is read here, and both forms are stated
 * against it (lots.ts), never against a list's stamp.
 */
export function ItemLotRule({ ctx, item, canChange }: { ctx: Ctx; item: Item; canChange: boolean }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const [history, setHistory] = useState<readonly LotRuleDecision[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  // The form open, and for a clear the rule it opened on. Held here, not under canChange: a
  // form whose request is out or in doubt stays until it is settled, even when another form
  // on the page retires the item (found in review).
  const [form, setForm] = useState<{ kind: 'set' } | { kind: 'clear'; rule: LotRuleDecision } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const h = await api.lotRuleHistory(facilityId, item.item_id);
    if (mine !== seq.current) return;
    if (h.ok) {
      setHistory(h.value);
      setFailure(null);
    } else if (!onFailure(h)) {
      setFailure(h);
    }
  }, [api, onFailure, facilityId, item.item_id]);

  useEffect(() => {
    setHistory(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const done: Done = (outcome) => {
    setForm(null);
    setBanner(outcome === 'saved' ? t(lang, 'saved') : outcome === 'already' ? t(lang, 'already_recorded')
      : outcome === 'stale' ? t(lang, 'rule_lot_rule_stale') : null);
    void load();
  };

  const rule = history === null ? null : ruleInForce(history);
  return (
    <>
      <h2>{t(lang, 'lot_rule')}</h2>
      {banner ? <Notice tone="info" text={banner} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : history === null ? <Loading lang={lang} /> : (
        <p>
          {rule === null ? <span className="muted">{t(lang, 'lot_rule_none')}</span> : (
            <>
              {t(lang, 'lot_rule_summary', { warning: String(rule.warning_days ?? 0) })}
              {rule.shelf_life_days !== null ? <> {t(lang, 'lot_rule_shelf_summary', { days: String(rule.shelf_life_days) })}</> : null}
            </>
          )}
        </p>
      )}
      {canChange && history !== null && form === null ? (
        <p className="actions">
          <button type="button" onClick={() => { setBanner(null); setForm({ kind: 'set' }); }}>
            {t(lang, rule === null ? 'lot_rule_set' : 'lot_rule_change')}
          </button>
          {rule !== null ? (
            <button type="button" className="danger" onClick={() => { setBanner(null); setForm({ kind: 'clear', rule }); }}>{t(lang, 'lot_rule_clear')}</button>
          ) : null}
        </p>
      ) : null}
      {history !== null && form?.kind === 'set'
        ? <SetRule ctx={ctx} item={item} history={history} rule={rule} onDone={done} onCancel={() => setForm(null)} /> : null}
      {form?.kind === 'clear'
        ? <ClearRule ctx={ctx} item={item} rule={form.rule} onDone={done} onCancel={() => setForm(null)} /> : null}
    </>
  );
}

const seeRule = (ctx: Ctx, itemId: string) => () => ctx.api.lotRuleHistory(ctx.facilityId, itemId);
const holds = (id: string) => (seen: unknown) => (seen as readonly LotRuleDecision[]).some((d) => d.decision_id === id);

function SetRule({ ctx, item, history, rule, onDone, onCancel }: {
  ctx: Ctx; item: Item; history: readonly LotRuleDecision[]; rule: LotRuleDecision | null; onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  // The history this form opened on is its stamp: a reload while it is open must not move it.
  const [opened] = useState(history);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [warning, setWarning] = useState(rule === null ? '' : String(rule.warning_days ?? ''));
  const [shelf, setShelf] = useState(rule?.shelf_life_days == null ? '' : String(rule.shelf_life_days));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, seeRule(ctx, item.item_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, holds(ids.decision_id));
  const withShelf = SHELF_LIFE_KINDS.has(item.item_kind);

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = setRuleBody(ids, { itemKind: item.item_kind, warning, shelfLife: shelf, history: opened, reason });
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const id = item.item_id;
    const body = built.value;
    void w.run(() => api.setLotRule(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, rule === null ? 'lot_rule_set' : 'lot_rule_change')}</h3>
      <p className="muted">{t(lang, 'lot_rule_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'lot_rule_warning')}>
          <input dir="ltr" inputMode="numeric" required maxLength={3} value={warning}
            onChange={(e) => setWarning(e.target.value)} placeholder={`0–${MAX_WARNING_DAYS}`} />
        </Field>
        {withShelf ? (
          <Field label={t(lang, 'lot_rule_shelf')} hint={t(lang, 'lot_rule_shelf_hint')}>
            <input dir="ltr" inputMode="numeric" maxLength={4} value={shelf} onChange={(e) => setShelf(e.target.value)}
              placeholder={`1–${MAX_SHELF_LIFE_DAYS}`} />
          </Field>
        ) : null}
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'save')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

function ClearRule({ ctx, item, rule, onDone, onCancel }: {
  ctx: Ctx; item: Item; rule: LotRuleDecision; onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  const [opened] = useState(rule);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, seeRule(ctx, item.item_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, holds(ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = item.item_id;
    const body = clearRuleBody(ids, opened, reason);
    void w.run(() => api.clearLotRule(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'lot_rule_clear')}</h3>
      <p className="muted">{t(lang, 'lot_rule_clear_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'lot_rule_clear')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
