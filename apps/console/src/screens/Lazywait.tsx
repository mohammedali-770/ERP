import { Fragment, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  Failure, Item, LazywaitBranchesAnswer, LazywaitMenuSyncRow, LazywaitPullRow, LazywaitRawMaterialRow, LazywaitRawMaterialSyncRow,
  LazywaitStaffLineRow, LazywaitStaffSyncRow, LazywaitStatusRow, LazywaitSupplierLineRow, LazywaitSupplierSyncRow,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key } from '../i18n.ts';
import {
  addProblem, holdsReview, menuReasonText, RAW_MATERIAL_KINDS, rawReasonText, rawStateText, reviewBody, suggestBaseUnit, suggestItemCode,
  type RawMaterialChoice,
} from '../lazywait.ts';
import {
  brandBranches, branchBody, branchRows, holdsBranchDecision, holdsConnection, lazywaitFailureText, newPkce, outcomeText,
  reasonText, redirectUriOf, savePending, staffOutcomeText, staffReasonText, suggestBranch, supplierOutcomeText, supplierReasonText, takeSignInReturn, type BranchChoice, type BranchRow, type SignInReturn,
} from '../lazywait.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { Tabs } from './TillSales.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

// The message's key, never its text: coming back from Lazywait's sign-in, the page is first drawn
// before the person's own language arrives, and a sentence fixed then stayed in that language.
type Banner = { tone: 'ok' | 'info'; key: Key } | null;

/** A failure in the reader's language: Lazywait's own failing behind the edge, or the route's. */
function LazywaitFailure({ ctx, failure }: { ctx: Ctx; failure: Failure }) {
  const own = lazywaitFailureText(ctx.lang, failure);
  return own !== null ? <Notice tone="error" text={own} /> : <FailureNotice lang={ctx.lang} failure={failure} />;
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** The address without what Lazywait sent back, so a reload never offers the code again. */
function forgetSignInReturn(): void {
  window.history.replaceState(null, '', `${window.location.pathname}#lazywait`);
}

/**
 * What the tab came back from Lazywait with, read from the address once per page load and kept
 * here until it is finished with: the page may mount more than once while the session loads
 * (and twice under React's strict mode), and a second read would find the address already
 * cleaned and the sign-in forgotten.
 */
let signInReturn: SignInReturn | null | undefined;
function signInReturnOnce(): SignInReturn | null {
  if (signInReturn === undefined) {
    const storage = tabStorage();
    signInReturn = storage === null ? null : takeSignInReturn(window.location.search, storage);
    if (signInReturn !== null) forgetSignInReturn();
  }
  return signInReturn;
}
function doneWithSignInReturn(): void {
  signInReturn = null;
}

// --- the connection (the administrator's) --------------------------------------------

/**
 * Each brand's connection to Lazywait: who connected it and when, and to the administrator
 * the way to connect, or disconnect (ADR-0120 §3, L4). Coming back from Lazywait's sign-in,
 * the page offers to finish connecting the brand it was started for.
 */
export function LazywaitConnection({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly LazywaitStatusRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  // Read once, on arrival: what the tab came back from Lazywait with, if anything.
  const [returned] = useState<SignInReturn | null>(signInReturnOnce);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.lazywaitStatus();
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure]);

  useEffect(() => {
    setRows(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', key: 'lw_already_recorded' }
      : outcome === 'saved' ? { tone: 'ok', key: 'saved' } : { tone: 'info', key: 'lw_moved' });
    void load();
  };
  const page: PageHooks = {
    started: () => setBanner(null),
    doubt: (on) => setHeld((n) => n + (on ? 1 : -1)),
    held: held > 0,
  };
  const brandName = (id: string) => {
    const b = ctx.data.brands.find((x) => x.brand_id === id);
    return b === undefined ? shortId(id) : localName(lang, b);
  };

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'lazywait')}</h1></header>
      <p className="muted">{t(lang, 'lw_connection_hint')}</p>
      {banner ? <Notice tone={banner.tone} text={t(lang, banner.key)} /> : null}
      {returned?.kind === 'problem'
        ? <Notice tone="error" text={t(lang, returned.problem === 'state' ? 'lw_return_state' : 'lw_return_denied')} /> : null}
      {returned?.kind === 'code' && ctx.lazywait.connects
        ? <FinishConnect ctx={ctx} returned={returned} brand={brandName(returned.pending.brand_id)} page={page} onDone={onDone} /> : null}
      {failure ? <LazywaitFailure ctx={ctx} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'lw_no_brands')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'lw_brand')}</th><th>{t(lang, 'lw_status')}</th><th>{t(lang, 'lw_connected_by')}</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.brand_id}>
                <td>{localName(lang, { name_en: r.brand_name_en, name_ar: r.brand_name_ar })}</td>
                <td>{r.status === 'connected' ? <strong>{t(lang, 'lw_connected')}</strong> : <em>{t(lang, 'lw_not_connected')}</em>}</td>
                <td>
                  {r.status === 'connected' && r.connected_at !== null ? (
                    <>
                      {localName(lang, { name_en: r.connected_by_name_en ?? '', name_ar: r.connected_by_name_ar ?? '' }) || shortId(r.connected_by ?? '')}
                      <div className="muted">{formatRiyadh(lang, r.connected_at)}</div>
                    </>
                  ) : '—'}
                </td>
                <td>
                  {!ctx.lazywait.connects ? null : r.status === 'connected'
                    ? <Disconnect ctx={ctx} row={r} page={page} onDone={onDone} />
                    : <StartConnect ctx={ctx} brandId={r.brand_id} held={page.held === true} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {rows !== null && rows.some((r) => r.status === 'connected') ? (
        <>
          <h2>{t(lang, 'lw_staff')}</h2>
          <p className="muted">{t(lang, 'lw_staff_hint')}</p>
          {rows.filter((r) => r.status === 'connected').map((r) => (
            <LazywaitStaff key={r.brand_id} ctx={ctx} brandId={r.brand_id}
              brand={rows.length > 1 ? localName(lang, { name_en: r.brand_name_en, name_ar: r.brand_name_ar }) : null} />
          ))}
          <h2>{t(lang, 'lw_sup')}</h2>
          <p className="muted">{t(lang, 'lw_sup_hint')}</p>
          {rows.filter((r) => r.status === 'connected').map((r) => (
            <LazywaitSuppliers key={r.brand_id} ctx={ctx} brandId={r.brand_id}
              brand={rows.length > 1 ? localName(lang, { name_en: r.brand_name_en, name_ar: r.brand_name_ar }) : null} />
          ))}
          <h2>{t(lang, 'lw_rm')}</h2>
          <p className="muted">{t(lang, 'lw_rm_hint')}</p>
          {rows.filter((r) => r.status === 'connected').map((r) => (
            <LazywaitRawMaterials key={r.brand_id} ctx={ctx} brandId={r.brand_id}
              brand={rows.length > 1 ? localName(lang, { name_en: r.brand_name_en, name_ar: r.brand_name_ar }) : null} />
          ))}
          <h2>{t(lang, 'lw_menu')}</h2>
          <p className="muted">{t(lang, 'lw_menu_hint')}</p>
          {rows.filter((r) => r.status === 'connected').map((r) => (
            <LazywaitMenu key={r.brand_id} ctx={ctx} brandId={r.brand_id}
              brand={rows.length > 1 ? localName(lang, { name_en: r.brand_name_en, name_ar: r.brand_name_ar }) : null} />
          ))}
        </>
      ) : null}
    </section>
  );
}

/**
 * Sends the administrator to Lazywait's sign-in. Nothing is recorded here: the edge registers a
 * client, and the tab keeps the PKCE verifier and the state until it comes back.
 */
function StartConnect({ ctx, brandId, held }: { ctx: Ctx; brandId: string; held: boolean }) {
  const { api, lang } = ctx;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  async function start() {
    const storage = tabStorage();
    if (storage === null) return;
    doneWithSignInReturn();
    setBusy(true);
    setFailure(null);
    const pkce = await newPkce();
    const redirect = redirectUriOf(window.location);
    const answer = await api.lazywaitConnectStart({ redirect_uri: redirect, state: pkce.state, code_challenge: pkce.challenge });
    if (!answer.ok) {
      setBusy(false);
      if (!ctx.onFailure(answer)) setFailure(answer);
      return;
    }
    savePending(storage, {
      state: pkce.state, verifier: pkce.verifier, client_id: answer.value.client_id, brand_id: brandId,
      decision_id: formIds(['decision_id'] as const).decision_id, redirect_uri: redirect,
    });
    if (ctx.mayLeave()) window.location.assign(answer.value.authorize_url);
    else setBusy(false);
  }

  return (
    <>
      {failure ? <LazywaitFailure ctx={ctx} failure={failure} /> : null}
      <button type="button" className="primary small" disabled={busy || held} onClick={() => void start()}>
        {busy ? t(lang, 'lw_opening_sign_in') : t(lang, 'lw_connect')}
      </button>
    </>
  );
}

/** The code Lazywait sent back, sent to the edge once, as the administrator chose to. */
function FinishConnect({ ctx, returned, brand, page, onDone }: {
  ctx: Ctx; returned: Extract<SignInReturn, { kind: 'code' }>; brand: string; page: PageHooks; onDone: Done;
}) {
  const { api, lang } = ctx;
  const [finished, setFinished] = useState(false);
  const pending = returned.pending;
  const w = useWrite(ctx, () => ctx.api.lazywaitStatus(), onDone, () => {
    doneWithSignInReturn();
    setFinished(true);
  },
    (seen) => holdsConnection(seen, pending.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const body = {
      decision_id: pending.decision_id, brand_id: pending.brand_id, client_id: pending.client_id, code: returned.code,
      code_verifier: pending.verifier, redirect_uri: pending.redirect_uri,
    };
    void w.run(() => api.lazywaitConnect(body));
  }

  if (finished) return null;
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'lw_finish_title', { brand })}</h3>
      <p className="muted">{t(lang, 'lw_finish_hint')}</p>
      {w.failure ? <LazywaitFailure ctx={ctx} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'lw_finish')}</button>
      </fieldset>
    </form>
  );
}

/** Disconnects a brand: the night stops pulling it, and its tokens are forgotten (0120). */
function Disconnect({ ctx, row, page, onDone }: { ctx: Ctx; row: LazywaitStatusRow; page: PageHooks; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const w = useWrite(ctx, () => ctx.api.lazywaitStatus(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
  }, (seen) => holdsConnection(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const body = { decision_id: ids.decision_id, brand_id: row.brand_id };
    void w.run(() => api.lazywaitDisconnect(body));
  }

  if (!open) {
    return <button type="button" className="small danger" disabled={page.held} onClick={() => setOpen(true)}>{t(lang, 'lw_disconnect')}</button>;
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'lw_disconnect_hint')}</p>
      {w.failure ? <LazywaitFailure ctx={ctx} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <button type="submit" className="danger small" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'lw_disconnect')}</button>
        <button type="button" className="small" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

// --- branches and pulls (till sales' Lazywait tab) ---------------------------------------

/**
 * Lazywait's branches beside ours: each matched once, by the accountant, to a branch of the
 * brand, suggested by its name, or left out on purpose (L3); and the night's pulls below.
 */
export function LazywaitBranches({ ctx }: { ctx: Ctx }) {
  const { api, lang, data, onFailure } = ctx;
  const [brandId, setBrandId] = useState<string>(() => data.brands[0]?.brand_id ?? '');
  const [answer, setAnswer] = useState<LazywaitBranchesAnswer | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (brandId === '') return;
    const mine = ++seq.current;
    const got = await api.lazywaitBranches(brandId);
    if (mine !== seq.current) return;
    if (got.ok) {
      setAnswer(got.value);
      setFailure(null);
    } else if (!onFailure(got)) {
      setFailure(got);
    }
  }, [api, onFailure, brandId]);

  useEffect(() => {
    setAnswer(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', key: 'lw_already_recorded' }
      : outcome === 'saved' ? { tone: 'ok', key: 'saved' } : { tone: 'info', key: 'lw_moved' });
    void load();
  };
  const page: PageHooks = {
    started: () => setBanner(null),
    doubt: (on) => setHeld((n) => n + (on ? 1 : -1)),
    held: held > 0,
  };
  const rows = answer === null ? null : branchRows(answer);
  const ours = brandBranches(data.facilities, brandId);

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'till_sales')}</h1></header>
      <Tabs ctx={ctx} current="lazywait" />
      <p className="muted">{t(lang, 'lw_branches_hint')}</p>
      {data.brands.length > 1 ? (
        <div className="filters">
          <Field label={t(lang, 'lw_brand')}>
            <select value={brandId} disabled={held > 0} onChange={(e) => setBrandId(e.target.value)}>
              {data.brands.map((b) => <option key={b.brand_id} value={b.brand_id}>{localName(lang, b)}</option>)}
            </select>
          </Field>
        </div>
      ) : null}
      {banner ? <Notice tone={banner.tone} text={t(lang, banner.key)} /> : null}
      {failure ? <LazywaitFailure ctx={ctx} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {answer !== null && !answer.connected ? <Notice tone="info" text={t(lang, 'lw_brand_not_connected')} /> : null}
      {rows !== null && rows.length === 0 && answer?.connected ? <p className="muted">{t(lang, 'lw_no_branches')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'lw_lazywait_branch')}</th><th>{t(lang, 'lw_our_branch')}</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.lazywait_branch_id} className={r.live ? undefined : 'retired'}>
                <td>
                  <bdi>{r.name_en}</bdi>{r.name_ar !== null ? <div className="muted"><bdi>{r.name_ar}</bdi></div> : null}
                  {!r.live ? <div className="muted">{t(lang, 'lw_no_longer_listed')}</div> : null}
                </td>
                <td>
                  {r.decided === null ? <em>{t(lang, 'lw_undecided')}</em>
                    : r.decided.facility_id === null ? t(lang, 'lw_left_out')
                    : <><bdi dir="ltr">{r.decided.facility_code}</bdi> — {localName(lang, { name_en: r.decided.facility_name_en ?? '', name_ar: r.decided.facility_name_ar ?? '' })}</>}
                  {r.decided !== null ? <div className="muted">{formatRiyadh(lang, r.decided.decided_at)}</div> : null}
                </td>
                <td>
                  {ctx.tillSales.imports && r.live
                    ? <BranchForm key={r.decided?.as_of_decision_id ?? 'none'} ctx={ctx} brandId={brandId} row={r} ours={ours} page={page} onDone={onDone} />
                    : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {brandId !== '' ? <LazywaitPulls key={brandId} ctx={ctx} brandId={brandId} /> : null}
    </section>
  );
}

/** One Lazywait branch matched, or left out on purpose, against the decision the list read. */
function BranchForm({ ctx, brandId, row, ours, page, onDone }: {
  ctx: Ctx; brandId: string; row: BranchRow; ours: ReturnType<typeof brandBranches>; page: PageHooks; onDone: Done;
}) {
  const { api, lang } = ctx;
  const lazywaitBranchId = row.lazywait_branch_id;
  const suggested = row.decided === null ? suggestBranch(row, ours) : null;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const initial = row.decided !== null ? (row.decided.facility_id ?? 'left_out') : (suggested ?? '');
  const [choice, setChoice] = useState<string>(initial);
  const w = useWrite(ctx, () => ctx.api.lazywaitBranches(brandId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
  }, (seen) => holdsBranchDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (choice === '') return;
    page.started?.();
    const picked: BranchChoice = choice === 'left_out' ? { kind: 'left_out' } : { kind: 'branch', facilityId: choice };
    const body = branchBody(ids, brandId, row, picked);
    void w.run(() => api.setLazywaitBranch(lazywaitBranchId, body));
  }

  if (!open) {
    return (
      <button type="button" className={row.decided === null ? 'primary small' : 'small'} disabled={page.held} onClick={() => setOpen(true)}>
        {t(lang, row.decided === null ? (suggested !== null ? 'lw_confirm' : 'lw_match') : 'lw_change')}
      </button>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      {suggested !== null ? <p className="muted">{t(lang, 'lw_suggested_hint')}</p> : null}
      {w.failure ? <LazywaitFailure ctx={ctx} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'lw_our_branch')}>
          <select required value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="" disabled>—</option>
            {ours.map((b) => <option key={b.facility_id} value={b.facility_id}>{b.code} — {localName(lang, b)}</option>)}
            <option value="left_out">{t(lang, 'lw_leave_out')}</option>
          </select>
        </Field>
        <button type="submit" className="primary small" disabled={w.busy || choice === ''}>{w.busy ? t(lang, 'saving') : t(lang, 'lw_save')}</button>
        <button type="button" className="small" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** The night's pulls of one brand, newest first (0120's pull log). */
function LazywaitPulls({ ctx, brandId }: { ctx: Ctx; brandId: string }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly LazywaitPullRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (before: string | null) => {
    const mine = ++seq.current;
    const answer = await api.lazywaitPulls(brandId, before);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows((r) => (before === null || r === null ? answer.value.pulls : [...r, ...answer.value.pulls]));
      setNext(answer.value.next_before);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, brandId]);

  useEffect(() => {
    setRows(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <>
      <h2>{t(lang, 'lw_pulls')}</h2>
      <p className="muted">{t(lang, 'lw_pulls_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'lw_no_pulls')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'lw_sales_day')}</th><th>{t(lang, 'lw_outcome')}</th><th>{t(lang, 'lw_branches')}</th><th>{t(lang, 'lw_pulled_at')}</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.pull_id}>
                <td><bdi dir="ltr">{p.sales_day}</bdi></td>
                <td className={p.outcome === 'failed' ? 'negative' : undefined}>
                  {outcomeText(lang, p.outcome)}
                  {p.reason !== null ? <div className="muted">{reasonText(lang, p.reason)}</div> : null}
                </td>
                <td>{p.outcome === 'failed' ? '—' : t(lang, 'lw_branch_counts', { n: p.branch_count, left: p.left_out_count })}</td>
                <td>{formatRiyadh(lang, p.recorded_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? <button type="button" onClick={() => void load(next)}>{t(lang, 'more')}</button> : null}
    </>
  );
}

/** Each night's read of one brand's staff list, newest first (0160's sync log, ADR-0121). */
function LazywaitStaff({ ctx, brandId, brand }: { ctx: Ctx; brandId: string; brand: string | null }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly LazywaitStaffSyncRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (before: string | null) => {
    const mine = ++seq.current;
    const answer = await api.lazywaitStaffSyncs(brandId, before);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows((r) => (before === null || r === null ? answer.value.syncs : [...r, ...answer.value.syncs]));
      setNext(answer.value.next_before);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, brandId]);

  useEffect(() => {
    setRows(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <>
      {brand !== null ? <h3>{brand}</h3> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'lw_no_staff_syncs')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'lw_staff_read_at')}</th><th>{t(lang, 'lw_outcome')}</th><th>{t(lang, 'lw_staff_listed')}</th>
              <th>{t(lang, 'lw_staff_added')}</th><th>{t(lang, 'lw_staff_switched_off')}</th>
              <th>{t(lang, 'lw_staff_switched_on')}</th><th>{t(lang, 'lw_staff_skipped')}</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.sync_id}>
                <tr>
                  <td>{formatRiyadh(lang, r.recorded_at)}</td>
                  <td className={r.outcome === 'failed' ? 'negative' : undefined}>
                    {staffOutcomeText(lang, r.outcome)}
                    {r.reason !== null ? <div className="muted">{staffReasonText(lang, r.reason)}</div> : null}
                  </td>
                  <td>{r.outcome === 'failed' ? '—' : r.staff_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.added_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.switched_off_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.switched_on_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.skipped_count}</td>
                  <td>
                    {r.outcome === 'synced' ? (
                      <button type="button" className="small" onClick={() => setOpened(opened === r.sync_id ? null : r.sync_id)}>
                        {t(lang, opened === r.sync_id ? 'lw_staff_hide' : 'lw_staff_details')}
                      </button>
                    ) : null}
                  </td>
                </tr>
                {opened === r.sync_id ? (
                  <tr><td colSpan={8}><LazywaitStaffLines ctx={ctx} syncId={r.sync_id} /></td></tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? <button type="button" onClick={() => void load(next)}>{t(lang, 'more')}</button> : null}
    </>
  );
}

/** What one night did to whom: added, linked, switched off or on, or skipped and why. */
function LazywaitStaffLines({ ctx, syncId }: { ctx: Ctx; syncId: string }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly LazywaitStaffLineRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    setRows(null);
    void api.lazywaitStaffLines(syncId).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setRows(answer.value);
        setFailure(null);
      } else if (!ctx.onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      live = false;
    };
  }, [api, syncId]);

  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (rows === null) return <Loading lang={lang} />;
  if (rows.length === 0) return <p className="muted">{t(lang, 'lw_staff_nothing_changed')}</p>;
  return (
    <table className="table">
      <thead>
        <tr><th>{t(lang, 'lw_staff_person')}</th><th>{t(lang, 'lw_staff_number')}</th><th>{t(lang, 'lw_outcome')}</th></tr>
      </thead>
      <tbody>
        {rows.map((l) => (
          <tr key={l.line_no}>
            <td>
              {l.person_id !== null
                ? localName(lang, { name_en: l.full_name_en ?? '', name_ar: l.full_name_ar ?? '' })
                : <bdi dir="ltr">{l.lazywait_employee_id}</bdi>}
            </td>
            <td><bdi dir="ltr">{l.employee_number ?? '—'}</bdi></td>
            <td className={l.outcome === 'skipped' ? 'negative' : undefined}>
              {staffOutcomeText(lang, l.outcome)}
              {l.reason !== null ? <div className="muted">{staffReasonText(lang, l.reason)}</div> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Each night's read of one brand's active suppliers, newest first (0200's sync log, ADR-0140). */
function LazywaitSuppliers({ ctx, brandId, brand }: { ctx: Ctx; brandId: string; brand: string | null }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly LazywaitSupplierSyncRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (before: string | null) => {
    const mine = ++seq.current;
    const answer = await api.lazywaitSupplierSyncs(brandId, before);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows((r) => (before === null || r === null ? answer.value.syncs : [...r, ...answer.value.syncs]));
      setNext(answer.value.next_before);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, brandId]);

  useEffect(() => {
    setRows(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <>
      {brand !== null ? <h3>{brand}</h3> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'lw_no_supplier_syncs')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'lw_staff_read_at')}</th><th>{t(lang, 'lw_outcome')}</th><th>{t(lang, 'lw_staff_listed')}</th>
              <th>{t(lang, 'lw_staff_added')}</th><th>{t(lang, 'lw_sup_retired')}</th>
              <th>{t(lang, 'lw_sup_reinstated')}</th><th>{t(lang, 'lw_staff_skipped')}</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.sync_id}>
                <tr>
                  <td>{formatRiyadh(lang, r.recorded_at)}</td>
                  <td className={r.outcome === 'failed' ? 'negative' : undefined}>
                    {supplierOutcomeText(lang, r.outcome)}
                    {r.reason !== null ? <div className="muted">{supplierReasonText(lang, r.reason)}</div> : null}
                  </td>
                  <td>{r.outcome === 'failed' ? '—' : r.supplier_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.added_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.retired_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.reinstated_count}</td>
                  <td>{r.outcome === 'failed' ? '—' : r.skipped_count}</td>
                  <td>
                    {r.outcome === 'synced' ? (
                      <button type="button" className="small" onClick={() => setOpened(opened === r.sync_id ? null : r.sync_id)}>
                        {t(lang, opened === r.sync_id ? 'lw_staff_hide' : 'lw_staff_details')}
                      </button>
                    ) : null}
                  </td>
                </tr>
                {opened === r.sync_id ? (
                  <tr><td colSpan={8}><LazywaitSupplierLines ctx={ctx} syncId={r.sync_id} /></td></tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? <button type="button" onClick={() => void load(next)}>{t(lang, 'more')}</button> : null}
    </>
  );
}

/** What one night did to which supplier: added, linked, retired, reinstated, or skipped and why. */
function LazywaitSupplierLines({ ctx, syncId }: { ctx: Ctx; syncId: string }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly LazywaitSupplierLineRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    setRows(null);
    void api.lazywaitSupplierLines(syncId).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setRows(answer.value);
        setFailure(null);
      } else if (!ctx.onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      live = false;
    };
  }, [api, syncId]);

  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (rows === null) return <Loading lang={lang} />;
  if (rows.length === 0) return <p className="muted">{t(lang, 'lw_staff_nothing_changed')}</p>;
  return (
    <table className="table">
      <thead>
        <tr><th>{t(lang, 'lw_sup_supplier')}</th><th>{t(lang, 'lw_sup_code')}</th><th>{t(lang, 'lw_outcome')}</th></tr>
      </thead>
      <tbody>
        {rows.map((l) => (
          <tr key={l.line_no}>
            <td>
              {l.supplier_id !== null
                ? localName(lang, { name_en: l.name_en ?? '', name_ar: l.name_ar ?? '' })
                : <bdi dir="ltr">{l.lazywait_supplier_id}</bdi>}
            </td>
            <td><bdi dir="ltr">{l.code ?? '—'}</bdi></td>
            <td className={l.outcome === 'skipped' ? 'negative' : undefined}>
              {supplierOutcomeText(lang, l.outcome)}
              {l.reason !== null ? <div className="muted">{supplierReasonText(lang, l.reason)}</div> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// --- the menu (0240, ADR-0146) -------------------------------------------------------

/**
 * What each night's read of one brand's menu did: how many items Lazywait listed, how many were
 * new or changed, and how many became till products ready to map. Read only; nothing is set here.
 */
function LazywaitMenu({ ctx, brandId, brand }: { ctx: Ctx; brandId: string; brand: string | null }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly LazywaitMenuSyncRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (before: string | null) => {
    const mine = ++seq.current;
    const answer = await api.lazywaitMenuSyncs(brandId, before);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows((r) => (before === null || r === null ? answer.value.syncs : [...r, ...answer.value.syncs]));
      setNext(answer.value.next_before);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, brandId]);

  useEffect(() => {
    setRows(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load]);

  const last = rows?.[0];
  return (
    <>
      {brand !== null ? <h3>{brand}</h3> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'lw_menu_none')}</p> : null}
      {last !== undefined && last.outcome === 'synced' && last.capped ? <Notice tone="info" text={t(lang, 'lw_menu_capped')} /> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'lw_staff_read_at')}</th><th>{t(lang, 'lw_outcome')}</th><th>{t(lang, 'lw_staff_listed')}</th>
              <th>{t(lang, 'lw_menu_new')}</th><th>{t(lang, 'lw_menu_changed')}</th><th>{t(lang, 'lw_menu_products')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sync_id}>
                <td>{formatRiyadh(lang, r.recorded_at)}</td>
                <td className={r.outcome === 'failed' ? 'negative' : undefined}>
                  {supplierOutcomeText(lang, r.outcome)}
                  {r.reason !== null ? <div className="muted">{menuReasonText(lang, r.reason)}</div> : null}
                </td>
                <td>{r.outcome === 'failed' ? '—' : r.item_count}</td>
                <td>{r.outcome === 'failed' ? '—' : r.new_count}</td>
                <td>{r.outcome === 'failed' ? '—' : r.changed_count}</td>
                <td>{r.outcome === 'failed' ? '—' : r.products_added}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? <button type="button" onClick={() => void load(next)}>{t(lang, 'more')}</button> : null}
      {rows !== null && rows.some((r) => r.products_added > 0)
        ? <p><a href="#till_sales/products">{t(lang, 'lw_menu_map')}</a></p> : null}
    </>
  );
}

// --- raw materials (0210, ADR-0141) --------------------------------------------------

/**
 * One brand's raw materials from Lazywait, waiting first: each confirmed once by whoever changes
 * items, as a new item, a link to one, or skipped, and reopened to change it (ADR-0141 R1).
 */
function LazywaitRawMaterials({ ctx, brandId, brand }: { ctx: Ctx; brandId: string; brand: string | null }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly LazywaitRawMaterialRow[] | null>(null);
  const [last, setLast] = useState<LazywaitRawMaterialSyncRow | null | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const [list, syncs] = await Promise.all([api.lazywaitRawMaterials(brandId), api.lazywaitRawMaterialSyncs(brandId)]);
    if (mine !== seq.current) return;
    if (!list.ok) {
      if (!onFailure(list)) setFailure(list);
      return;
    }
    setRows(list.value);
    setLast(syncs.ok ? (syncs.value.syncs[0] ?? null) : undefined);
    setFailure(null);
  }, [api, onFailure, brandId]);

  useEffect(() => {
    setRows(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', key: 'lw_already_recorded' }
      : outcome === 'saved' ? { tone: 'ok', key: 'saved' } : { tone: 'info', key: 'lw_moved' });
    void load();
  };
  const page: PageHooks = {
    started: () => setBanner(null),
    doubt: (on) => setHeld((n) => n + (on ? 1 : -1)),
    held: held > 0,
  };
  const waiting = rows === null ? 0 : rows.filter((r) => r.state === 'pending').length;
  const shown = rows === null ? null : showAll ? rows : rows.filter((r) => r.state === 'pending');

  return (
    <>
      {brand !== null ? <h3>{brand}</h3> : null}
      {last === null ? <p className="muted">{t(lang, 'lw_rm_never_read')}</p> : null}
      {last != null && last.outcome === 'failed'
        ? <Notice tone="error" text={t(lang, 'lw_rm_read_failed', { reason: rawReasonText(lang, last.reason) })} /> : null}
      {last != null && last.outcome === 'synced'
        ? <p className="muted">{t(lang, 'lw_rm_last_read', { when: formatRiyadh(lang, last.recorded_at) })}</p> : null}
      {banner ? <Notice tone={banner.tone} text={t(lang, banner.key)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'lw_rm_none')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <div className="filters">
          <strong>{t(lang, 'lw_rm_waiting', { n: String(waiting) })}</strong>
          <label className="check">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            {t(lang, 'lw_rm_show_all')}
          </label>
        </div>
      ) : null}
      {shown !== null && shown.length > 0 ? (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'lw_rm_material')}</th><th>{t(lang, 'lw_rm_unit')}</th><th>{t(lang, 'lw_rm_stands')}</th><th /></tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.lazywait_raw_material_id} className={r.listed ? undefined : 'retired'}>
                <td>
                  {r.name_en !== null || r.name_ar !== null
                    ? <bdi>{localName(lang, { name_en: r.name_en ?? r.name_ar ?? '', name_ar: r.name_ar ?? r.name_en ?? '' })}</bdi>
                    : <bdi dir="ltr">{r.lazywait_raw_material_id}</bdi>}
                  {!r.listed ? <div className="muted">{t(lang, 'lw_rm_gone')}</div> : null}
                </td>
                <td><bdi>{r.unit_name ?? '—'}</bdi></td>
                <td>
                  {r.state === 'pending' ? <em>{rawStateText(lang, r.state)}</em> : rawStateText(lang, r.state)}
                  {r.item_id !== null ? (
                    <div><bdi dir="ltr">{r.item_code}</bdi> — {localName(lang, { name_en: r.item_name_en ?? '', name_ar: r.item_name_ar ?? '' })}</div>
                  ) : null}
                  {r.decided_at !== null ? <div className="muted">{formatRiyadh(lang, r.decided_at)}</div> : null}
                </td>
                <td>
                  {ctx.writable
                    ? <RawMaterialForm key={r.decision_id ?? 'none'} ctx={ctx} brandId={brandId} row={r} page={page} onDone={onDone} />
                    : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

type RawMode = 'add' | 'link' | 'skip';

/**
 * One review, against the decision the list read: a waiting raw material added, linked or
 * skipped; a reviewed one reopened.
 */
function RawMaterialForm({ ctx, brandId, row, page, onDone }: {
  ctx: Ctx; brandId: string; row: LazywaitRawMaterialRow; page: PageHooks; onDone: Done;
}) {
  const { api, lang, data } = ctx;
  const lazywaitRawMaterialId = row.lazywait_raw_material_id;
  const pending = row.state === 'pending';
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'item_id'] as const));
  const [mode, setMode] = useState<RawMode>('add');
  const [code, setCode] = useState(() => suggestItemCode(row));
  const [itemKind, setItemKind] = useState<string>('raw_ingredient');
  const [baseUnit, setBaseUnit] = useState(() => suggestBaseUnit(row.unit_name, data.units));
  const [nameEn, setNameEn] = useState(row.name_en ?? row.name_ar ?? '');
  const [nameAr, setNameAr] = useState(row.name_ar ?? row.name_en ?? '');
  const [packUnit, setPackUnit] = useState('');
  const [packFactor, setPackFactor] = useState('');
  const [linkTo, setLinkTo] = useState('');
  const [items, setItems] = useState<readonly Item[] | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<Key | null>(null);
  const w = useWrite(ctx, () => api.lazywaitRawMaterials(brandId), onDone, () => {
    setIds(formIds(['decision_id', 'item_id'] as const));
    setOpen(false);
  }, (seen) => holdsReview(seen, ids.decision_id), undefined, page);

  // The brand's active items, every page of them, read once when a link is first offered: an item
  // past the first page must be linkable too, or it would be added again or skipped.
  useEffect(() => {
    if (!open || mode !== 'link' || items !== null) return undefined;
    let live = true;
    void (async () => {
      const all: Item[] = [];
      let after: string | null = null;
      do {
        const answer = await api.listItems({ facilityId: null, brandId, status: 'active', after, limit: 500 });
        if (!live) return;
        if (!answer.ok) {
          if (!ctx.onFailure(answer)) setItems([]);
          return;
        }
        all.push(...answer.value.items);
        after = answer.value.next_after;
      } while (after !== null);
      setItems(all);
    })();
    return () => {
      live = false;
    };
  }, [api, brandId, open, mode, items]);

  function choice(): RawMaterialChoice {
    if (!pending) return { kind: 'reopen' };
    if (mode === 'skip') return { kind: 'skip' };
    if (mode === 'link') return { kind: 'link', itemId: linkTo };
    return { kind: 'add', itemId: ids.item_id, code, itemKind, baseUnitKey: baseUnit, nameEn, nameAr,
             packUnitKey: packUnit, packFactor };
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const c = choice();
    const p = c.kind === 'add' ? addProblem(c) : null;
    setProblem(p);
    if (p !== null || (c.kind === 'link' && c.itemId === '')) return;
    page.started?.();
    const body = reviewBody(ids, brandId, row, c, reason);
    void w.run(() => api.reviewLazywaitRawMaterial(lazywaitRawMaterialId, body));
  }

  if (!open) {
    return (
      <button type="button" className={pending ? 'primary small' : 'small'} disabled={page.held} onClick={() => setOpen(true)}>
        {t(lang, pending ? 'lw_rm_review' : 'lw_rm_reopen')}
      </button>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      {!pending ? <p className="muted">{t(lang, 'lw_rm_reopen_hint')}</p> : null}
      {problem !== null ? <Notice tone="error" text={t(lang, problem)} /> : null}
      {w.failure ? <LazywaitFailure ctx={ctx} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {pending ? (
          <div className="field" role="radiogroup" aria-label={t(lang, 'lw_rm_choice')}>
            <span className="field-label">{t(lang, 'lw_rm_choice')}</span>
            {(['add', 'link', 'skip'] as const).map((m) => (
              <label key={m} className="check">
                <input type="radio" name={`rm-${lazywaitRawMaterialId}`} checked={mode === m} onChange={() => setMode(m)} />
                {t(lang, m === 'add' ? 'lw_rm_add' : m === 'link' ? 'lw_rm_link' : 'lw_rm_skip')}
              </label>
            ))}
          </div>
        ) : null}
        {pending && mode === 'add' ? (
          <>
            <p className="muted">{t(lang, 'lw_rm_fixed_hint')}</p>
            <Field label={t(lang, 'item_code')}>
              <input dir="ltr" required maxLength={24} value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <Field label={t(lang, 'item_kind')}>
              <select required value={itemKind} onChange={(e) => setItemKind(e.target.value)}>
                {RAW_MATERIAL_KINDS.map((k) => <option key={k} value={k}>{t(lang, `kind_${k}` as Key)}</option>)}
              </select>
            </Field>
            <Field label={t(lang, 'base_unit')}>
              <select required value={baseUnit} onChange={(e) => setBaseUnit(e.target.value)}>
                <option value="" disabled>—</option>
                {data.units.map((u) => <option key={u.unit_key} value={u.unit_key}>{lang === 'ar' ? u.name_ar : u.name_en}</option>)}
              </select>
            </Field>
            <Field label={t(lang, 'name_en')}>
              <input dir="ltr" required maxLength={120} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
            </Field>
            <Field label={t(lang, 'name_ar')}>
              <input dir="rtl" required maxLength={120} value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
            </Field>
            <Field label={t(lang, 'lw_rm_pack')}>
              <select value={packUnit} onChange={(e) => setPackUnit(e.target.value)}>
                <option value="">{t(lang, 'lw_rm_no_pack')}</option>
                {data.units.filter((u) => u.unit_key !== baseUnit).map((u) => (
                  <option key={u.unit_key} value={u.unit_key}>{lang === 'ar' ? u.name_ar : u.name_en}</option>
                ))}
              </select>
            </Field>
            {packUnit !== '' ? (
              <Field label={t(lang, 'lw_rm_pack_size')}>
                <input dir="ltr" inputMode="decimal" required maxLength={19} value={packFactor} onChange={(e) => setPackFactor(e.target.value)} />
              </Field>
            ) : null}
          </>
        ) : null}
        {pending && mode === 'link' ? (
          items === null ? <Loading lang={lang} /> : items.length === 0 ? <p className="muted">{t(lang, 'lw_rm_no_items')}</p> : (
            <Field label={t(lang, 'lw_rm_item')}>
              <select required value={linkTo} onChange={(e) => setLinkTo(e.target.value)}>
                <option value="" disabled>—</option>
                {items.map((i) => <option key={i.item_id} value={i.item_id}>{i.code} — {localName(lang, i)}</option>)}
              </select>
            </Field>
          )
        ) : null}
        <Field label={t(lang, 'reason')} hint={t(lang, 'reason_hint')}>
          <input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary small" disabled={w.busy || (pending && mode === 'link' && linkTo === '')}>
          {w.busy ? t(lang, 'saving') : t(lang, pending ? 'lw_save' : 'lw_rm_reopen')}
        </button>
        <button type="button" className="small" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
