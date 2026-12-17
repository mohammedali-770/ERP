import { useEffect, useState, type FormEvent } from 'react';
import type {
  Failure, PettyCashBox, PettyCashBoxDecision, PettyCashBoxPage as BoxPage, PettyCashBoxTopUp, PettyCashKeeper, PettyCashReceipt,
  PettyCashSpend, PettyCashSpendList, PettyCashTopUp, PettyCashTopUpDecision,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { photoSize, photoUrl, type PreparedPhoto } from '../delivery-photos.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { MAX_REASON } from '../payment-requests.ts';
import {
  boxActions, boxCodeInput, boxHoldsDecision, boxHoldsSpend, boxHoldsTopUp, decideBoxBody, decideTopUpBody, MAX_BOX_NAME,
  MAX_DESCRIPTION, MAX_TOP_UP_REFERENCE, monthStart, pettyAmountInput, proposeBoxBody, readyReceipts, RECEIPTS_MAX, spendBody,
  spendDayIn, spendRoom, spendsFrom, spentTotal, topUpActions, TOP_UP_WAYS, voidsSpend, type BoxAction,
} from '../petty-cash.ts';
import { riyalsOf } from '../payment-requests.ts';
import { riyadhDay } from '../table.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { shrinkPhoto } from './BranchOrders.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const BOX_DECISION_KEY: Readonly<Record<PettyCashBoxDecision, Key>> = {
  approve: 'pc_approve', reject: 'pc_reject', withdraw: 'pc_withdraw', retire: 'pc_retire',
};

const TOP_UP_DECISION_KEY: Readonly<Record<PettyCashTopUpDecision, Key>> = {
  approve: 'pc_top_up_approve', reject: 'pc_top_up_reject', cancel: 'pc_top_up_cancel', 'handed-over': 'pc_top_up_handed_over',
};

const TOP_UP_STATE_KEY: Readonly<Record<PettyCashBoxTopUp['state'], Key>> = {
  requested: 'pc_top_up_requested', approved: 'pc_top_up_approved', rejected: 'pc_top_up_rejected',
  cancelled: 'pc_top_up_cancelled', handed_over: 'pc_top_up_handed',
};

function money(lang: Lang, minor: number | null): string {
  return minor === null ? '—' : formatMinor(lang, minor);
}

/** A person by name in the reader's language, or the short id where no name was read. */
function personName(lang: Lang, id: string | null, en: string | null, ar: string | null): string {
  if (id === null) return '—';
  return localName(lang, { name_en: en, name_ar: ar }) || shortId(id);
}

function keeperName(lang: Lang, b: Pick<PettyCashBox, 'keeper_id' | 'keeper_name_en' | 'keeper_name_ar'>): string {
  if (b.keeper_id === null) return '—';
  return localName(lang, { name_en: b.keeper_name_en, name_ar: b.keeper_name_ar }) || shortId(b.keeper_id);
}

/** The boxes the person reads: every box organisation-wide, or those at the facility worked at. */
function useBoxes(ctx: Ctx, reload: number) {
  const { api, onFailure, pettyCash, facilityId } = ctx;
  const [boxes, setBoxes] = useState<readonly PettyCashBox[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const scope = pettyCash.manages ? null : facilityId;
  const reads = pettyCash.manages || pettyCash.readsHere;
  useEffect(() => {
    if (!reads) return;
    let live = true;
    void api.pettyCashBoxes(scope).then((a) => {
      if (!live) return;
      if (a.ok) {
        setBoxes(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, reads, scope, reload]);
  return { boxes, failure, reads };
}

// --- a box proposed ---------------------------------------------------------------------------

/**
 * A box's keeper, float and most for one spend, proposed for the CFO (0220's
 * erp.propose_petty_cash_box()): a new box names its facility, code and name; a box that stands
 * keeps them, against the stamp read.
 */
function BoxForm({ ctx, box, onDone, onCancel }: { ctx: Ctx; box: PettyCashBox | null; onDone: Done; onCancel: () => void }) {
  const { api, lang, data } = ctx;
  const [ids, setIds] = useState(() => {
    const minted = formIds(['decision_id', 'box_id'] as const);
    return box === null ? minted : { ...minted, box_id: box.box_id };
  });
  const [facilityId, setFacilityId] = useState(box?.facility_id ?? '');
  const [code, setCode] = useState(box?.code ?? '');
  const [name, setName] = useState(box?.name ?? '');
  const [keeperId, setKeeperId] = useState(box?.keeper_id ?? '');
  const [float, setFloat] = useState(box?.float_minor != null ? riyalsOf(box.float_minor) : '');
  const [cap, setCap] = useState(box?.cap_minor != null ? riyalsOf(box.cap_minor) : '');
  const [reason, setReason] = useState('');
  const [keepers, setKeepers] = useState<readonly PettyCashKeeper[] | null>(null);
  const [problem, setProblem] = useState<Key | null>(null);
  const expected = box?.as_of_decision_id ?? null;
  const w = useWrite(ctx, () => api.pettyCashBoxes(null), onDone, () => {
    setIds((current) => ({ ...current, decision_id: formIds(['decision_id'] as const).decision_id }));
  }, (seen) => (seen as readonly PettyCashBox[]).some((b) => b.box_id === ids.box_id && boxHoldsDecision(b, ids.decision_id)));

  useEffect(() => {
    if (facilityId === '') return;
    let live = true;
    setKeepers(null);
    void api.pettyCashKeepers(facilityId).then((a) => {
      if (live) setKeepers(a.ok ? a.value : []);
    });
    return () => {
      live = false;
    };
  }, [api, facilityId]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const c = boxCodeInput(code);
    const f = pettyAmountInput(float);
    const k = pettyAmountInput(cap);
    if (facilityId === '' || keeperId === '') return setProblem('pc_bad_choice');
    if (c === null) return setProblem('pc_bad_code');
    if (name.trim() === '') return setProblem('pc_bad_name');
    if (!f.ok || !k.ok) return setProblem('pc_bad_amount');
    if (k.value > f.value) return setProblem('pc_cap_over_float');
    setProblem(null);
    const body = proposeBoxBody(ids, { facilityId, code: c, name, keeperId, floatMinor: f.value, capMinor: k.value, reason }, expected);
    void w.run(() => api.proposePettyCashBox(body));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{box === null ? t(lang, 'pc_new') : t(lang, 'pc_propose')}</h3>
      <p className="muted">{t(lang, 'pc_propose_hint')}</p>
      {problem !== null ? <Notice tone="error" text={t(lang, problem)} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pc_facility')}>
          <select required disabled={box !== null} value={facilityId} onChange={(e) => { setFacilityId(e.target.value); setKeeperId(''); }}>
            <option value="">{t(lang, 'pc_choose')}</option>
            {data.facilities.map((f) => <option key={f.facility_id} value={f.facility_id}>{f.code} — {localName(lang, f)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'pc_code')} hint={t(lang, 'pc_code_hint')}>
          <input dir="ltr" type="text" required maxLength={20} disabled={box !== null} value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pc_name')}>
          <input type="text" required maxLength={MAX_BOX_NAME} disabled={box !== null} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pc_keeper')} hint={t(lang, 'pc_keeper_hint')}>
          <select required value={keeperId} onChange={(e) => setKeeperId(e.target.value)} disabled={facilityId === '' || keepers === null}>
            <option value="">{t(lang, 'pc_choose')}</option>
            {(keepers ?? []).map((k) => (
              <option key={k.person_id} value={k.person_id}>
                {localName(lang, { name_en: k.full_name_en, name_ar: k.full_name_ar })}{k.employee_number ? ` (${k.employee_number})` : ''}
              </option>
            ))}
          </select>
        </Field>
        {keepers !== null && keepers.length === 0 ? <Notice tone="info" text={t(lang, 'pc_no_keepers')} /> : null}
        <Field label={t(lang, 'pc_float')} hint={t(lang, 'pc_float_hint')}>
          <input dir="ltr" type="text" inputMode="decimal" required value={float} onChange={(e) => setFloat(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pc_cap')} hint={t(lang, 'pc_cap_hint')}>
          <input dir="ltr" type="text" inputMode="decimal" required value={cap} onChange={(e) => setCap(e.target.value)} />
        </Field>
        <Field label={t(lang, 'reason')} hint={t(lang, 'pc_reason_hint')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pc_send')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

// --- the list ---------------------------------------------------------------------------------

/**
 * Petty cash boxes (0220): every box organisation-wide, with the top-ups waiting, for finance;
 * the boxes at the facility worked at, for their keepers. Nothing is asked on a timer.
 */
export function PettyCashList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure, pettyCash } = ctx;
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { boxes, failure, reads } = useBoxes(ctx, reload);
  const [topUps, setTopUps] = useState<readonly PettyCashTopUp[] | null>(null);

  useEffect(() => {
    if (!pettyCash.manages) return;
    let live = true;
    void api.pettyCashTopUps().then((a) => {
      if (!live) return;
      if (a.ok) setTopUps(a.value);
      else onFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, pettyCash.manages, reload]);

  if (!reads) return <Notice tone="info" text={t(lang, 'pc_choose_place')} />;

  function done(outcome: string) {
    setAdding(false);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
    setReload((n) => n + 1);
  }

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'nav_petty_cash')}</h1>
        {pettyCash.proposes && !adding ? <button type="button" onClick={() => setAdding(true)}>{t(lang, 'pc_new')}</button> : null}
      </header>
      <p className="muted">{pettyCash.manages ? t(lang, 'pc_hint_org') : t(lang, 'pc_hint_here')}</p>
      {notice !== null ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {adding ? <BoxForm ctx={ctx} box={null} onDone={done} onCancel={() => setAdding(false)} /> : null}
      {boxes === null ? (failure ? null : <Loading lang={lang} />) : boxes.length === 0 ? <p className="muted">{t(lang, 'pc_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pc_facility')}</th><th>{t(lang, 'pc_code')}</th><th>{t(lang, 'pc_name')}</th><th>{t(lang, 'pc_keeper')}</th>
              <th className="code">{t(lang, 'pc_float')}</th><th className="code">{t(lang, 'pc_cap')}</th>
              <th className="code">{t(lang, 'pc_balance')}</th><th>{t(lang, 'pc_waiting')}</th>
            </tr>
          </thead>
          <tbody>
            {boxes.map((b) => (
              <tr key={b.box_id}>
                <td><bdi dir="ltr">{b.facility_code}</bdi></td>
                <td><a href={`#petty_cash/${b.box_id}`}><bdi dir="ltr">{b.code}</bdi></a></td>
                <td>{b.name}{b.status === 'retired' ? <> · {t(lang, 'pc_retired')}</> : null}</td>
                <td>{keeperName(lang, b)}</td>
                <td className="code"><bdi dir="ltr">{money(lang, b.float_minor)}</bdi></td>
                <td className="code"><bdi dir="ltr">{money(lang, b.cap_minor)}</bdi></td>
                <td className="code"><bdi dir="ltr">{money(lang, b.balance_minor)}</bdi></td>
                <td>
                  {b.proposed_keeper_id !== null ? t(lang, 'pc_proposal_waiting') : null}
                  {b.standing_top_up_state !== null
                    ? <> {t(lang, TOP_UP_STATE_KEY[b.standing_top_up_state])}: <bdi dir="ltr">{money(lang, b.standing_top_up_minor)}</bdi></> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pettyCash.manages ? (
        <>
          <h2>{t(lang, 'pc_top_ups_waiting')}</h2>
          {topUps === null ? <Loading lang={lang} /> : topUps.length === 0 ? <p className="muted">{t(lang, 'pc_top_ups_none')}</p> : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'pc_facility')}</th><th>{t(lang, 'pc_code')}</th><th className="code">{t(lang, 'pc_amount')}</th>
                  <th>{t(lang, 'pc_state')}</th><th>{t(lang, 'pc_requested_at')}</th>
                </tr>
              </thead>
              <tbody>
                {topUps.map((u) => (
                  <tr key={u.top_up_id}>
                    <td><bdi dir="ltr">{u.facility_code}</bdi></td>
                    <td><a href={`#petty_cash/${u.box_id}`}><bdi dir="ltr">{u.box_code}</bdi></a></td>
                    <td className="code"><bdi dir="ltr">{money(lang, u.amount_minor)}</bdi></td>
                    <td>{t(lang, TOP_UP_STATE_KEY[u.state])}</td>
                    <td><bdi dir="ltr">{formatRiyadh(lang, u.requested_at)}</bdi></td>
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

// --- a box's decisions -------------------------------------------------------------------------

/** Approve, reject or withdraw the proposal waiting, or retire an empty box (0220's erp.decide_petty_cash_box()). */
function BoxDecideForm({ ctx, page, decision, see, onDone, onCancel }: {
  ctx: Ctx; page: BoxPage; decision: PettyCashBoxDecision; see: () => ReturnType<Ctx['api']['pettyCashBox']>;
  onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const needsReason = decision === 'reject' || decision === 'retire';
  const w = useWrite(ctx, see, onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => boxHoldsDecision(seen as BoxPage, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (needsReason && reason.trim() === '') return;
    const target = { boxId: page.box_id, decision };
    const body = decideBoxBody(ids, reason, page.as_of_decision_id);
    void w.run(() => api.decidePettyCashBox(target, body));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, BOX_DECISION_KEY[decision])}</h3>
      {page.proposed_keeper_id !== null ? (
        <p className="muted">
          {t(lang, 'pc_proposed')}: {t(lang, 'pc_keeper')}{' '}
          {personName(lang, page.proposed_keeper_id, page.proposed_keeper_name_en, page.proposed_keeper_name_ar)} ·{' '}
          {t(lang, 'pc_float')} <bdi dir="ltr">{money(lang, page.proposed_float_minor)}</bdi> ·{' '}
          {t(lang, 'pc_cap')} <bdi dir="ltr">{money(lang, page.proposed_cap_minor)}</bdi>
        </p>
      ) : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')} hint={needsReason ? t(lang, 'pc_reason_needed') : t(lang, 'pc_reason_hint')}>
          <input type="text" required={needsReason} maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className={decision === 'approve' ? 'primary' : decision === 'retire' ? 'danger' : undefined} disabled={w.busy}>
          {w.busy ? t(lang, 'saving') : t(lang, BOX_DECISION_KEY[decision])}
        </button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A top-up raised for the box: 0220 works out its amount, the float less what is in the box. */
function RaiseTopUpForm({ ctx, page, see, onDone, onCancel }: {
  ctx: Ctx; page: BoxPage; see: () => ReturnType<Ctx['api']['pettyCashBox']>; onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'top_up_id'] as const));
  const w = useWrite(ctx, see, onDone, () => setIds(formIds(['decision_id', 'top_up_id'] as const)),
    (seen) => boxHoldsTopUp(seen as BoxPage, ids.top_up_id, ids.decision_id));
  const owed = page.float_minor === null ? null : Number(BigInt(page.float_minor) - BigInt(page.balance_minor));

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = { decision_id: ids.decision_id, top_up_id: ids.top_up_id, box_id: page.box_id };
    void w.run(() => api.raisePettyCashTopUp(body));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'pc_top_up')}</h3>
      <p className="muted">{t(lang, 'pc_top_up_hint', { amount: money(lang, owed) })}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pc_top_up')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A top-up decided (0220's erp.decide_petty_cash_top_up()): only handing over states its day, way and reference. */
function TopUpDecideForm({ ctx, topUp, decision, see, onDone, onCancel }: {
  ctx: Ctx; topUp: PettyCashBoxTopUp; decision: PettyCashTopUpDecision; see: () => ReturnType<Ctx['api']['pettyCashBox']>;
  onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [handedOn, setHandedOn] = useState(() => riyadhDay(new Date()));
  const [way, setWay] = useState<(typeof TOP_UP_WAYS)[number]>('cash');
  const [reference, setReference] = useState('');
  const handing = decision === 'handed-over';
  const w = useWrite(ctx, see, onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => boxHoldsTopUp(seen as BoxPage, topUp.top_up_id, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (decision === 'reject' && reason.trim() === '') return;
    const target = { topUpId: topUp.top_up_id, decision };
    const body = decideTopUpBody(ids, decision, { reason, handedOn, way, reference });
    void w.run(() => api.decidePettyCashTopUp(target, body));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, TOP_UP_DECISION_KEY[decision])}: <bdi dir="ltr">{money(lang, topUp.amount_minor)}</bdi></h3>
      {handing ? <p className="muted">{t(lang, 'pc_handed_hint')}</p> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {handing ? (
          <>
            <Field label={t(lang, 'pc_handed_on')}>
              <input dir="ltr" type="date" required value={handedOn} onChange={(e) => setHandedOn(e.target.value)} />
            </Field>
            <Field label={t(lang, 'pc_way')}>
              <select value={way} onChange={(e) => setWay(e.target.value as (typeof TOP_UP_WAYS)[number])}>
                {TOP_UP_WAYS.map((x) => <option key={x} value={x}>{t(lang, x === 'cash' ? 'pc_way_cash' : 'pc_way_bank_transfer')}</option>)}
              </select>
            </Field>
            <Field label={t(lang, 'pc_reference')} hint={t(lang, 'pc_reference_hint')}>
              <input dir="ltr" type="text" maxLength={MAX_TOP_UP_REFERENCE} value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </>
        ) : null}
        <Field label={t(lang, 'reason')} hint={decision === 'reject' ? t(lang, 'pc_reason_needed') : t(lang, 'pc_reason_hint')}>
          <input type="text" required={decision === 'reject'} maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className={decision === 'approve' || handing ? 'primary' : undefined} disabled={w.busy}>
          {w.busy ? t(lang, 'saving') : t(lang, TOP_UP_DECISION_KEY[decision])}
        </button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

// --- spends ------------------------------------------------------------------------------------

/**
 * A spend from the box, by its keeper (0220's erp.record_petty_cash_spend()): its amount, day,
 * category, cost centre, what it was for, and one to three receipt photos, each shrunk and drawn
 * again before sending, as a branch's waste photos are.
 */
function SpendForm({ ctx, page, room, see, onDone, onCancel }: {
  ctx: Ctx; page: BoxPage; room: number; see: () => ReturnType<Ctx['api']['pettyCashBox']>; onDone: Done; onCancel: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['spend_id'] as const));
  const [amount, setAmount] = useState('');
  const today = riyadhDay(new Date());
  const [spentOn, setSpentOn] = useState(today);
  const [categoryId, setCategoryId] = useState('');
  const [centreId, setCentreId] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<readonly PreparedPhoto[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const [lists, setLists] = useState<readonly PettyCashSpendList[] | null>(null);
  const [problem, setProblem] = useState<Key | null>(null);
  const ready = readyReceipts(photos);
  const w = useWrite(ctx, see, onDone, () => {
    setIds(formIds(['spend_id'] as const));
    setPhotos([]);
  }, (seen) => boxHoldsSpend(seen as BoxPage, ids.spend_id));

  useEffect(() => {
    let live = true;
    void api.pettyCashSpendLists(page.box_id).then((a) => {
      if (!live) return;
      if (a.ok) setLists(a.value);
      else if (!onFailure(a)) setLists([]);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, page.box_id]);

  async function pick(files: FileList | null) {
    if (files === null || files.length === 0) return;
    setPreparing(true);
    const space = RECEIPTS_MAX - readyReceipts(photos).length;
    const made: PreparedPhoto[] = [];
    for (const file of space > 0 ? [...files].slice(0, space) : []) made.push(await shrinkPhoto(file));
    // A photo that could not be made is said until the next pick, and never sent: only ready ones are.
    setPhotos((ps) => [...readyReceipts(ps), ...made]);
    setPreparing(false);
    setFileKey((k) => k + 1);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = pettyAmountInput(amount);
    if (!a.ok) return setProblem('pc_bad_amount');
    if (a.value > room) return setProblem('pc_over_room');
    if (!spendDayIn(spentOn, today)) return setProblem('pc_bad_day');
    if (categoryId === '' || centreId === '') return setProblem('spend_bad_choice');
    if (description.trim() === '') return setProblem('pc_bad_description');
    if (ready.length === 0) return setProblem('pc_photo_required');
    setProblem(null);
    const body = spendBody(ids, {
      boxId: page.box_id, amountMinor: a.value, spentOn, expenseCategoryId: categoryId, costCentreId: centreId, description, photos: ready,
    });
    void w.run(() => api.recordPettyCashSpend(body));
  }

  const of = (list: PettyCashSpendList['list']) => (lists ?? []).filter((l) => l.list === list);

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'pc_spend')}</h3>
      <p className="muted">{t(lang, 'pc_spend_hint', { room: money(lang, room) })}</p>
      {problem !== null ? <Notice tone="error" text={t(lang, problem)} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pc_amount')} hint={t(lang, 'pc_amount_hint')}>
          <input dir="ltr" type="text" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pc_spent_on')}>
          <input dir="ltr" type="date" required max={today} value={spentOn} onChange={(e) => setSpentOn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'spend_category')}>
          <select required value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={lists === null}>
            <option value="">{t(lang, 'pc_choose')}</option>
            {of('category').map((l) => <option key={l.id} value={l.id}>{l.code} — {localName(lang, l)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'spend_cost_centre')}>
          <select required value={centreId} onChange={(e) => setCentreId(e.target.value)} disabled={lists === null}>
            <option value="">{t(lang, 'pc_choose')}</option>
            {of('cost_centre').map((l) => <option key={l.id} value={l.id}>{l.code} — {localName(lang, l)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'pc_description')}>
          <input type="text" required maxLength={MAX_DESCRIPTION} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pc_receipts')} hint={t(lang, 'pc_receipts_hint')}>
          <input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple
            disabled={preparing || ready.length >= RECEIPTS_MAX} onChange={(e) => void pick(e.target.files)} />
        </Field>
        {preparing ? <p className="muted">{t(lang, 'bo_photo_preparing')}</p> : null}
        {photos.map((p, i) => p.ok ? (
          <p key={i} className="muted">
            {t(lang, 'pc_receipt_ready', { n: String(i + 1), size: photoSize(p.bytes) })}{' '}
            <button type="button" onClick={() => setPhotos((ps) => ps.filter((_, k) => k !== i))}>{t(lang, 'remove')}</button>
          </p>
        ) : <Notice key={i} tone="info" text={t(lang, `bo_photo_${p.problem}`)} />)}
        <button type="submit" className="primary" disabled={w.busy || preparing}>{w.busy ? t(lang, 'saving') : t(lang, 'pc_spend')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A spend voided by the accountant, saying why (0220's erp.void_petty_cash_spend()). */
function VoidForm({ ctx, spend, see, onDone, onCancel }: {
  ctx: Ctx; spend: PettyCashSpend; see: () => ReturnType<Ctx['api']['pettyCashBox']>; onDone: Done; onCancel: () => void;
}) {
  const { api, lang } = ctx;
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, see, onDone, () => setReason(''), (seen) => boxHoldsSpend(seen as BoxPage, spend.spend_id, true));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim() === '') return;
    const id = spend.spend_id;
    const body = { reason: reason.trim() };
    void w.run(() => api.voidPettyCashSpend(id, body));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'pc_void')}: <bdi dir="ltr">{money(lang, spend.amount_minor)}</bdi></h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')} hint={t(lang, 'pc_reason_needed')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pc_void')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A spend's receipt photos, listed and each opened only when asked for. */
function Receipts({ ctx, spend }: { ctx: Ctx; spend: PettyCashSpend }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly PettyCashReceipt[] | null>(null);
  const [shown, setShown] = useState<Readonly<Record<number, string>>>({});
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    void api.pettyCashReceipts(spend.spend_id).then((a) => {
      if (!live) return;
      if (a.ok) setRows(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, spend.spend_id]);

  async function open(seq: number) {
    const a = await api.pettyCashReceipt(spend.spend_id, seq);
    if (a.ok) setShown((s) => ({ ...s, [seq]: photoUrl(a.value) }));
    else if (!onFailure(a)) setFailure(a);
  }

  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (rows === null) return <Loading lang={lang} />;
  return (
    <ul className="plain">
      {rows.map((r) => (
        <li key={r.seq}>
          {t(lang, 'pc_receipt_n', { n: String(r.seq), size: photoSize(r.byte_size) })}{' '}
          {shown[r.seq] === undefined
            ? <button type="button" className="small" onClick={() => void open(r.seq)}>{t(lang, 'pc_receipt_open')}</button>
            : <div><img className="delivery-photo" src={shown[r.seq]} alt={t(lang, 'pc_receipt_alt', { n: String(r.seq) })} /></div>}
        </li>
      ))}
    </ul>
  );
}

// --- one box -----------------------------------------------------------------------------------

type Open =
  | { kind: 'box'; action: Exclude<BoxAction, 'top_up'> }
  | { kind: 'top_up' }
  | { kind: 'spend' }
  | { kind: 'top_up_decision'; topUpId: string; decision: PettyCashTopUpDecision }
  | { kind: 'void'; spendId: string }
  | null;

/**
 * One box (0220): its keeper, float, cap and what is in it, a proposal waiting, its top-ups, and
 * its spends from a day, Riyadh's first of the month by default. Each step is offered only to
 * whom 0220 takes it from; one form is open at a time.
 */
export function PettyCashBoxPage({ ctx, boxId }: { ctx: Ctx; boxId: string }) {
  const { api, lang, onFailure, pettyCash, data, facilityId } = ctx;
  const [from, setFrom] = useState(() => monthStart(riyadhDay(new Date())));
  const [page, setPage] = useState<BoxPage | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [photosOf, setPhotosOf] = useState<string | null>(null);
  const { boxes } = useBoxes(ctx, reload);
  const me = data.person.person_id;

  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return;
    let live = true;
    void api.pettyCashBox(boxId, from).then((a) => {
      if (!live) return;
      if (a.ok) {
        setPage(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, boxId, from, reload]);

  const see = () => api.pettyCashBox(boxId, from);
  const row = boxes?.find((b) => b.box_id === boxId) ?? null;

  function done(outcome: string) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'checked' ? null : t(lang, 'saved'));
    setReload((n) => n + 1);
  }

  const back = <a href="#petty_cash">{t(lang, 'back')}</a>;
  if (failure) return <section>{back}<FailureNotice lang={lang} failure={failure} /></section>;
  if (page === null) return <section>{back}<Loading lang={lang} /></section>;

  const standing = page.top_ups.find((u) => u.state === 'requested' || u.state === 'approved') ?? null;
  const asBox = {
    ...page, standing_top_up_id: standing?.top_up_id ?? null,
  };
  const actions = boxActions(asBox, me, pettyCash);
  const spends = row !== null && spendsFrom(row, me, facilityId, pettyCash);
  const room = spendRoom(page);
  const cancel = () => setOpen(null);

  return (
    <section>
      {back}
      <h1><bdi dir="ltr">{page.code}</bdi> — {page.name}</h1>
      {notice !== null ? <Notice tone="ok" text={notice} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'pc_facility')}</dt><dd><bdi dir="ltr">{row?.facility_code ?? shortId(page.facility_id)}</bdi></dd>
        <dt>{t(lang, 'pc_keeper')}</dt><dd>{personName(lang, page.keeper_id, page.keeper_name_en, page.keeper_name_ar)}</dd>
        <dt>{t(lang, 'pc_float')}</dt><dd><bdi dir="ltr">{money(lang, page.float_minor)}</bdi></dd>
        <dt>{t(lang, 'pc_cap')}</dt><dd><bdi dir="ltr">{money(lang, page.cap_minor)}</bdi></dd>
        <dt>{t(lang, 'pc_balance')}</dt><dd><bdi dir="ltr">{money(lang, page.balance_minor)}</bdi></dd>
        <dt>{t(lang, 'pc_state')}</dt><dd>{page.status === 'retired' ? t(lang, 'pc_retired') : t(lang, 'pc_active')}</dd>
        {page.proposed_keeper_id !== null ? (
          <>
            <dt>{t(lang, 'pc_proposed')}</dt>
            <dd>
              {t(lang, 'pc_keeper')} {personName(lang, page.proposed_keeper_id, page.proposed_keeper_name_en, page.proposed_keeper_name_ar)}
              {page.proposed_keeper_id !== page.keeper_id ? <> ({t(lang, 'pc_new_keeper')})</> : null} ·{' '}
              {t(lang, 'pc_float')} <bdi dir="ltr">{money(lang, page.proposed_float_minor)}</bdi> · {t(lang, 'pc_cap')}{' '}
              <bdi dir="ltr">{money(lang, page.proposed_cap_minor)}</bdi>
            </dd>
          </>
        ) : null}
      </dl>

      {open === null ? (
        <div className="actions">
          {spends ? <button type="button" className="primary" onClick={() => setOpen({ kind: 'spend' })} disabled={room < 1}>{t(lang, 'pc_spend')}</button> : null}
          {actions.map((a) => a === 'top_up'
            ? <button key={a} type="button" onClick={() => setOpen({ kind: 'top_up' })}>{t(lang, 'pc_top_up')}</button>
            : <button key={a} type="button" onClick={() => setOpen({ kind: 'box', action: a })}>{a === 'propose' ? t(lang, 'pc_propose') : t(lang, BOX_DECISION_KEY[a])}</button>)}
        </div>
      ) : null}
      {open?.kind === 'box' && open.action === 'propose' && row !== null ? <BoxForm ctx={ctx} box={row} onDone={done} onCancel={cancel} /> : null}
      {open?.kind === 'box' && open.action !== 'propose'
        ? <BoxDecideForm ctx={ctx} page={page} decision={open.action} see={see} onDone={done} onCancel={cancel} /> : null}
      {open?.kind === 'top_up' ? <RaiseTopUpForm ctx={ctx} page={page} see={see} onDone={done} onCancel={cancel} /> : null}
      {open?.kind === 'spend' ? <SpendForm ctx={ctx} page={page} room={room} see={see} onDone={done} onCancel={cancel} /> : null}

      <h2>{t(lang, 'pc_top_ups')}</h2>
      {page.top_ups.length === 0 ? <p className="muted">{t(lang, 'pc_top_ups_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pc_requested_at')}</th><th className="code">{t(lang, 'pc_amount')}</th><th>{t(lang, 'pc_state')}</th>
              <th>{t(lang, 'pc_handed_on')}</th><th />
            </tr>
          </thead>
          <tbody>
            {page.top_ups.map((u) => (
              <tr key={u.top_up_id}>
                <td><bdi dir="ltr">{formatRiyadh(lang, u.requested_at)}</bdi></td>
                <td className="code"><bdi dir="ltr">{money(lang, u.amount_minor)}</bdi></td>
                <td>{t(lang, TOP_UP_STATE_KEY[u.state])}</td>
                <td>
                  {u.handed_on !== null ? <><bdi dir="ltr">{u.handed_on}</bdi> · {t(lang, u.way === 'bank_transfer' ? 'pc_way_bank_transfer' : 'pc_way_cash')}</> : '—'}
                  {u.reference !== null ? <> · <bdi dir="ltr">{u.reference}</bdi></> : null}
                </td>
                <td>
                  {open === null ? topUpActions(u, me, pettyCash).map((d) => (
                    <button key={d} type="button" className="small" onClick={() => setOpen({ kind: 'top_up_decision', topUpId: u.top_up_id, decision: d })}>
                      {t(lang, TOP_UP_DECISION_KEY[d])}
                    </button>
                  )) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open?.kind === 'top_up_decision' ? (() => {
        const u = page.top_ups.find((x) => x.top_up_id === open.topUpId);
        return u === undefined ? null
          : <TopUpDecideForm ctx={ctx} topUp={u} decision={open.decision} see={see} onDone={done} onCancel={cancel} />;
      })() : null}

      <header className="page-header">
        <h2>{t(lang, 'pc_spends')}</h2>
        <label>
          {t(lang, 'pc_spends_from')}{' '}
          <input dir="ltr" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
      </header>
      {page.spends.length === 0 ? <p className="muted">{t(lang, 'pc_spends_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pc_spent_on')}</th><th>{t(lang, 'pc_description')}</th><th className="code">{t(lang, 'pc_amount')}</th>
              <th>{t(lang, 'pc_receipts')}</th><th />
            </tr>
          </thead>
          <tbody>
            {page.spends.map((s) => (
              <tr key={s.spend_id}>
                <td><bdi dir="ltr">{s.spent_on}</bdi></td>
                <td>{s.description}{s.voided ? <> · <strong>{t(lang, 'pc_voided')}</strong>{s.void_reason ? `: ${s.void_reason}` : ''}</> : null}</td>
                <td className="code">{s.voided ? <s><bdi dir="ltr">{money(lang, s.amount_minor)}</bdi></s> : <bdi dir="ltr">{money(lang, s.amount_minor)}</bdi>}</td>
                <td>
                  {photosOf === s.spend_id ? <Receipts ctx={ctx} spend={s} /> : (
                    <button type="button" className="small" onClick={() => setPhotosOf(s.spend_id)}>
                      {t(lang, 'pc_receipts_show', { n: String(s.photos) })}
                    </button>
                  )}
                </td>
                <td>
                  {open === null && voidsSpend(s, pettyCash)
                    ? <button type="button" className="small" onClick={() => setOpen({ kind: 'void', spendId: s.spend_id })}>{t(lang, 'pc_void')}</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={2}>{t(lang, 'bor_total')}</th>
              <th className="code"><bdi dir="ltr">{money(lang, spentTotal(page.spends))}</bdi></th>
              <th colSpan={2} />
            </tr>
          </tfoot>
        </table>
      )}
      {open?.kind === 'void' ? (() => {
        const s = page.spends.find((x) => x.spend_id === open.spendId);
        return s === undefined ? null : <VoidForm ctx={ctx} spend={s} see={see} onDone={done} onCancel={cancel} />;
      })() : null}

      <h2>{t(lang, 'pc_history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'pc_when')}</th><th>{t(lang, 'pc_what')}</th><th>{t(lang, 'pc_keeper')}</th><th className="code">{t(lang, 'pc_float')}</th><th className="code">{t(lang, 'pc_cap')}</th><th>{t(lang, 'reason')}</th></tr>
        </thead>
        <tbody>
          {page.history.map((h) => (
            <tr key={h.decision_id}>
              <td><bdi dir="ltr">{formatRiyadh(lang, h.decided_at)}</bdi></td>
              <td>{t(lang, `pc_kind_${h.kind}` as Key)}</td>
              <td>{personName(lang, h.keeper_id, h.keeper_name_en, h.keeper_name_ar)}</td>
              <td className="code"><bdi dir="ltr">{money(lang, h.float_minor)}</bdi></td>
              <td className="code"><bdi dir="ltr">{money(lang, h.cap_minor)}</bdi></td>
              <td>{h.reason ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
