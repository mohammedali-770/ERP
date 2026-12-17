import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { BranchTransferLineRow, BranchTransferRow, Failure, Item, TransferAt, TransferBranchRow } from '../api.ts';
import {
  cancelTransferBody, receiveBody, sendTransferBody, transferEnded, transferOffers, transferSent, transfersWritable, workingBranch,
} from '../branch-stock.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t } from '../i18n.ts';
import { unitName } from '../items.ts';
import { formatQuantity, stockLines, workingFacility } from '../stock.ts';
import type { Done } from '../write.ts';
import { basePack, ItemFinder, Lines, problemText, type FormLine } from './StockEntry.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/**
 * Transfers between branches (0073, W3-C), at the branch worked at: the list of what it sent and
 * was sent, a form to send, and one transfer, received at the receiver or cancelled at the
 * sender while it is on its way. What the receiver does not confirm goes back to the sender.
 */
export function BranchTransfers({ ctx, transferId }: { ctx: Ctx; transferId: string | null }) {
  const { lang } = ctx;
  const branch = workingBranch(workingFacility(ctx.data.facilities, ctx.facilityId));
  if (branch === undefined) return <Notice tone="info" text={t(lang, 'transfers_at_a_branch')} />;
  return transferId === null
    ? <TransferList key={branch.facility_id} ctx={ctx} branchId={branch.facility_id} />
    : <TransferPage key={`${branch.facility_id}/${transferId}`} ctx={ctx} branchId={branch.facility_id} transferId={transferId} />;
}

function stateText(lang: Ctx['lang'], state: BranchTransferRow['state']): string {
  return t(lang, state === 'sent' ? 'transfer_state_sent' : state === 'received' ? 'transfer_state_received' : 'transfer_state_cancelled');
}

function TransferList({ ctx, branchId }: { ctx: Ctx; branchId: string }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly BranchTransferRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sending, setSending] = useState(false);
  const seq = useRef(0);
  const writes = transfersWritable(ctx.viewer, workingBranch(workingFacility(ctx.data.facilities, branchId)));

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.branchTransfers(branchId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, branchId]);

  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'branch_transfers')}</h1>
        {writes && !sending ? <button type="button" className="primary" onClick={() => setSending(true)}>{t(lang, 'send_transfer')}</button> : null}
      </header>
      <p className="muted">{t(lang, 'branch_transfers_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {sending ? <SendTransfer ctx={ctx} branchId={branchId} onCancel={() => setSending(false)} onSent={() => setSending(false)} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'no_transfers')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'transfer_sent_on')}</th>
              <th>{t(lang, 'transfer_other_branch')}</th>
              <th>{t(lang, 'transfer_lines')}</th>
              <th>{t(lang, 'transfer_state')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.transfer_id}>
                <td><a href={`#branch_transfers/${r.transfer_id}`}><bdi dir="ltr">{r.sent_on}</bdi></a></td>
                <td>
                  {t(lang, r.direction === 'out' ? 'transfer_direction_out' : 'transfer_direction_in')}{' '}
                  <bdi dir="ltr">{r.other_code}</bdi> — {lang === 'ar' ? r.other_name_ar : r.other_name_en}
                </td>
                <td>{r.line_count}</td>
                <td>{r.state === 'sent' ? <strong>{stateText(lang, r.state)}</strong> : stateText(lang, r.state)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

/**
 * A sending: the branch it goes to, its lines as the stock forms take them, and why. Built once
 * and retried as sent (write.ts); a lost answer is settled by reading the list for its id.
 */
function SendTransfer({ ctx, branchId, onCancel, onSent }: { ctx: Ctx; branchId: string; onCancel: () => void; onSent: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [branches, setBranches] = useState<readonly TransferBranchRow[] | null>(null);
  const [to, setTo] = useState('');
  const [lines, setLines] = useState<readonly FormLine[]>([]);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const keySeq = useRef(0);
  const sentId = useRef(ids.decision_id);
  const onDone: Done = (outcome) => {
    if (outcome === 'saved' || outcome === 'already') {
      // On a wide window the list stays beside the transfer (peek.ts): close this form, so a
      // second press can never send it again.
      onSent();
      ctx.navigate({ screen: 'branch_transfer', transferId: sentId.current },
        outcome === 'already' ? t(lang, 'transfer_already_recorded') : t(lang, 'saved'));
    }
  };
  const w = useWrite(ctx, () => api.branchTransfers(branchId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => transferSent(seen as readonly BranchTransferRow[], sentId.current));

  useEffect(() => {
    let live = true;
    void api.transferBranches(branchId).then((answer) => {
      if (live && answer.ok) setBranches(answer.value);
    });
    return () => {
      live = false;
    };
  }, [api, branchId]);
  // Lines typed are work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => lines.length > 0);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, lines.length]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (to === '') return setProblem(t(lang, 'transfer_pick_branch'));
    const built = stockLines('waste', lines);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    sentId.current = ids.decision_id;
    const body = sendTransferBody(ids, to, built.value, reason);
    void w.run(() => api.sendBranchTransfer(branchId, body));
  }

  const add = (item: Item) =>
    setLines((ls) => [...ls, { key: `l${++keySeq.current}`, item, itemUnitId: basePack(item), quantity: '', direction: '' }]);

  return (
    <form className="form" onSubmit={submit}>
      <h2>{t(lang, 'send_transfer')}</h2>
      <p className="muted">{t(lang, 'send_transfer_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {branches !== null && branches.length === 0 ? <Notice tone="info" text={t(lang, 'no_transfer_branches')} /> : (
          <Field label={t(lang, 'transfer_to')}>
            <select required value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="" disabled>—</option>
              {(branches ?? []).map((b) => (
                <option key={b.facility_id} value={b.facility_id}>{b.code} — {localName(lang, b)}</option>
              ))}
            </select>
          </Field>
        )}
        <ItemFinder ctx={ctx} facilityId={branchId} onAdd={add} />
        <Lines ctx={ctx} lines={lines} setLines={setLines} withDirection={false} />
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'send_transfer_button')}</button>
        <button type="button" onClick={() => { if (ctx.mayLeave()) onCancel(); }}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** One transfer: its lines, and what the branch reading it may do while it is on its way. */
function TransferPage({ ctx, branchId, transferId }: { ctx: Ctx; branchId: string; transferId: string }) {
  const { api, lang, onFailure } = ctx;
  const [row, setRow] = useState<BranchTransferRow | null>(null);
  const [lines, setLines] = useState<readonly BranchTransferLineRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const seq = useRef(0);
  const writes = transfersWritable(ctx.viewer, workingBranch(workingFacility(ctx.data.facilities, branchId)));

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const [list, read] = await Promise.all([api.branchTransfers(branchId), api.branchTransferLines(branchId, transferId)]);
    if (mine !== seq.current) return;
    if (!list.ok) {
      if (!onFailure(list)) setFailure(list);
      return;
    }
    if (!read.ok) {
      if (!onFailure(read)) setFailure(read);
      return;
    }
    setRow(list.value.find((r) => r.transfer_id === transferId) ?? null);
    setLines(read.value);
    setFailure(null);
  }, [api, onFailure, branchId, transferId]);

  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') }
      : outcome === 'already' ? { tone: 'info', text: t(lang, 'transfer_already_recorded') } : null);
    void load();
  };

  const at: TransferAt = { branchId, transferId };
  const offers = row === null ? { receive: false, cancel: false } : transferOffers(row, writes);
  return (
    <section>
      <a href="#branch_transfers">{t(lang, 'back')}</a>
      {row !== null ? (
        <h1>{t(lang, row.direction === 'out' ? 'transfer_out_title' : 'transfer_in_title', { code: row.other_code })}
          {' · '}{stateText(lang, row.state)}</h1>
      ) : <h1>{t(lang, 'branch_transfers')}</h1>}
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {lines === null && failure === null ? <Loading lang={lang} /> : null}
      {row !== null ? <p className="muted"><bdi dir="ltr">{row.sent_on}</bdi> · {row.reason}</p> : null}
      {row !== null && row.state === 'sent' && row.direction === 'out' ? <p>{t(lang, 'transfer_waiting', { code: row.other_code })}</p> : null}
      {row !== null && row.state === 'cancelled' && row.cancel_reason !== null
        ? <p>{t(lang, 'transfer_cancelled_because', { reason: row.cancel_reason })}</p> : null}
      {lines !== null && !offers.receive ? (
        <table className="table">
          <thead>
            <tr>
              <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th>
              <th>{t(lang, 'transfer_sent')}</th><th>{t(lang, 'transfer_received')}</th><th>{t(lang, 'transfer_returned')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.line_no}>
                <td>{l.line_no}</td>
                <td><bdi dir="ltr">{l.item_code}</bdi> — {lang === 'ar' ? l.item_name_ar : l.item_name_en}</td>
                <td>{unitName(lang, ctx.data.units, l.unit_key)}</td>
                <td dir="ltr">{formatQuantity(l.sent)}</td>
                <td dir="ltr">{l.received === null ? '—' : formatQuantity(l.received)}</td>
                <td dir="ltr">{l.returned === null ? '—' : formatQuantity(l.returned)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {row !== null && lines !== null && offers.receive
        ? <ReceiveTransfer ctx={ctx} at={at} row={row} lines={lines} onDone={afterWrite} /> : null}
      {row !== null && offers.cancel ? <CancelTransfer ctx={ctx} at={at} onDone={afterWrite} /> : null}
    </section>
  );
}

/** What arrived of each line, the sent quantity to start with; 0 for nothing. What did not arrive goes back. */
function ReceiveTransfer({ ctx, at, row, lines, onDone }: {
  ctx: Ctx; at: TransferAt; row: BranchTransferRow; lines: readonly BranchTransferLineRow[]; onDone: Done;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [typed, setTyped] = useState<Readonly<Record<number, string>>>(() =>
    Object.fromEntries(lines.map((l) => [l.line_no, formatQuantity(l.sent)])));
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => api.branchTransfers(at.branchId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => transferEnded(seen as readonly BranchTransferRow[], at.transferId, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = receiveBody(ids, lines, typed);
    if (!built.ok) return setProblem(t(lang, 'transfer_line_received_bad', { line: built.line }));
    setProblem(null);
    const body = built.value;
    void w.run(() => api.receiveBranchTransfer(at, body));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h2>{t(lang, 'receive_transfer')}</h2>
      <p className="muted">{t(lang, 'receive_transfer_hint', { code: row.other_code })}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <table className="table">
          <thead>
            <tr><th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th><th>{t(lang, 'transfer_sent')}</th><th>{t(lang, 'transfer_received')}</th></tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.line_no}>
                <td>{l.line_no}</td>
                <td><bdi dir="ltr">{l.item_code}</bdi> — {lang === 'ar' ? l.item_name_ar : l.item_name_en}</td>
                <td>{unitName(lang, ctx.data.units, l.unit_key)}</td>
                <td dir="ltr">{formatQuantity(l.sent)}</td>
                <td>
                  <input aria-label={t(lang, 'transfer_received')} dir="ltr" inputMode="decimal" required maxLength={19}
                    value={typed[l.line_no] ?? ''} onChange={(e) => setTyped((x) => ({ ...x, [l.line_no]: e.target.value }))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'receive_transfer_button')}</button>
      </fieldset>
    </form>
  );
}

/** Cancel before it is received, at the sender: everything comes back. */
function CancelTransfer({ ctx, at, onDone }: { ctx: Ctx; at: TransferAt; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.branchTransfers(at.branchId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, (seen) => transferEnded(seen as readonly BranchTransferRow[], at.transferId, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = cancelTransferBody(ids, reason);
    void w.run(() => api.cancelBranchTransfer(at, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'cancel_transfer')}</h3>
      <p className="muted">{t(lang, 'cancel_transfer_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cancel_transfer_button')}</button>
      </fieldset>
    </form>
  );
}
