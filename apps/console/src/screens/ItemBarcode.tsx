import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, Item, ItemBarcodeDecision } from '../api.ts';
import { barcodeInForce, clearBarcodeBody, setBarcodeBody } from '../barcodes.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { t } from '../i18n.ts';
import type { Done } from '../write.ts';
import { ScanButton } from './Scan.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/**
 * An item's barcode (0300, Spicy Meal merge Phase E): what it is, and where the item page
 * offers item changes, set, change and clear it. The history is read here and both forms are
 * stated against it (barcodes.ts), as an expiry rule's are (ItemLotRule.tsx).
 */
export function ItemBarcode({ ctx, item, canChange }: { ctx: Ctx; item: Item; canChange: boolean }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const [history, setHistory] = useState<readonly ItemBarcodeDecision[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [form, setForm] = useState<{ kind: 'set' } | { kind: 'clear'; barcode: ItemBarcodeDecision } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const h = await api.itemBarcodeHistory(facilityId, item.item_id);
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
      : outcome === 'stale' ? t(lang, 'barcode_stale') : null);
    void load();
  };

  const current = history === null ? null : barcodeInForce(history);
  return (
    <>
      <h2>{t(lang, 'barcode')}</h2>
      {banner ? <Notice tone="info" text={banner} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : history === null ? <Loading lang={lang} /> : (
        <p>
          {current === null ? <span className="muted">{t(lang, 'barcode_none')}</span>
            : <>{t(lang, 'barcode')}: <bdi dir="ltr"><code>{current.barcode}</code></bdi></>}
        </p>
      )}
      {canChange && history !== null && form === null ? (
        <p className="actions">
          <button type="button" onClick={() => { setBanner(null); setForm({ kind: 'set' }); }}>
            {t(lang, current === null ? 'barcode_set' : 'barcode_change')}
          </button>
          {current !== null ? (
            <button type="button" className="danger" onClick={() => { setBanner(null); setForm({ kind: 'clear', barcode: current }); }}>{t(lang, 'barcode_clear')}</button>
          ) : null}
        </p>
      ) : null}
      {history !== null && form?.kind === 'set'
        ? <SetBarcode ctx={ctx} item={item} history={history} current={current} onDone={done} onCancel={() => setForm(null)} /> : null}
      {form?.kind === 'clear'
        ? <ClearBarcode ctx={ctx} item={item} current={form.barcode} onDone={done} onCancel={() => setForm(null)} /> : null}
    </>
  );
}

const seeBarcode = (ctx: Ctx, itemId: string) => () => ctx.api.itemBarcodeHistory(ctx.facilityId, itemId);
const holds = (id: string) => (seen: unknown) => (seen as readonly ItemBarcodeDecision[]).some((d) => d.decision_id === id);

function SetBarcode({ ctx, item, history, current, onDone, onCancel }: {
  ctx: Ctx; item: Item; history: readonly ItemBarcodeDecision[]; current: ItemBarcodeDecision | null; onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  // The history this form opened on is its stamp: a reload while it is open must not move it.
  const [opened] = useState(history);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [barcode, setBarcode] = useState(current?.barcode ?? '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, seeBarcode(ctx, item.item_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, holds(ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = setBarcodeBody(ids, { barcode, history: opened, reason });
    if (body === null) return setProblem(t(lang, 'rule_barcode'));
    setProblem(null);
    const id = item.item_id;
    void w.run(() => api.setItemBarcode(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, current === null ? 'barcode_set' : 'barcode_change')}</h3>
      <p className="muted">{t(lang, 'barcode_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'barcode')}>
          <input dir="ltr" autoComplete="off" required maxLength={60} value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />
        </Field>
        <ScanButton ctx={ctx} onCode={setBarcode} />
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'save')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

function ClearBarcode({ ctx, item, current, onDone, onCancel }: {
  ctx: Ctx; item: Item; current: ItemBarcodeDecision; onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  const [opened] = useState(current);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, seeBarcode(ctx, item.item_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, holds(ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = item.item_id;
    const body = clearBarcodeBody(ids, opened, reason);
    void w.run(() => api.clearItemBarcode(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'barcode_clear')}</h3>
      <p className="muted">{t(lang, 'barcode_clear_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'barcode_clear')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
