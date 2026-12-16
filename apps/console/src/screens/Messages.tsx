import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Conversation, ConversationPage, ConversationRow, Failure, Message, Recipients } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formatDateTime } from '../format.ts';
import { formIds } from '../ids.ts';
import { localName, t } from '../i18n.ts';
import {
  BODY_MAX, PEOPLE_MAX, SUBJECT_MAX, compareSeq, matchPeople, messageProblem, messageRecorded, messageRights, nextBefore, oldestFirst,
  personName, replyBody, replyOffered, startBody, toMarkRead,
} from '../messaging.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/** How many conversations a page lists, and messages a conversation shows at a time (0090's bounds are 100 and 200). */
const CONVERSATIONS_PAGE = 50;

/**
 * A person's conversations, newest message first, with how many are unread (0090, ADR-0100).
 * Asked where the person works; what they read is theirs wherever they work. Read on the
 * person's doing only, never on a timer, as the bell (0014).
 */
export function MessagesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = messageRights(ctx.viewer);
  const [page, setPage] = useState<ConversationPage | null>(null);
  const [more, setMore] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async (before: string | null) => {
    const mine = ++seq.current;
    setBusy(true);
    const answer = await api.myConversations(facilityId, before);
    if (mine !== seq.current) return;
    setBusy(false);
    if (answer.ok) {
      setPage((was) => before === null || was === null ? answer.value
        : { unread: answer.value.unread, conversations: [...was.conversations, ...answer.value.conversations] });
      setMore(nextBefore(answer.value.conversations, CONVERSATIONS_PAGE));
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId]);

  useEffect(() => {
    setPage(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load]);

  const me = ctx.data.person.person_id;
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'messages')}</h1>
        {rights.writes ? <a className="button primary" href="#messages/new">{t(lang, 'message_new')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'messages_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {page === null && failure === null ? <Loading lang={lang} /> : null}
      {page !== null ? <p><strong>{t(lang, 'message_unread_total', { n: page.unread })}</strong></p> : null}
      {page !== null && page.conversations.length === 0 ? <p className="muted">{t(lang, 'message_no_conversations')}</p> : null}
      {page !== null && page.conversations.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'message_subject')}</th>
              <th>{t(lang, 'message_to')}</th>
              <th>{t(lang, 'message_last')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {page.conversations.map((c) => <ConversationLine key={c.conversation_id} ctx={ctx} row={c} me={me} />)}
          </tbody>
        </table>
      ) : null}
      {more !== null ? (
        <button type="button" disabled={busy} onClick={() => void load(more)}>{t(lang, 'message_more_conversations')}</button>
      ) : null}
    </section>
  );
}

function ConversationLine({ ctx, row, me }: { ctx: Ctx; row: ConversationRow; me: string }) {
  const { lang } = ctx;
  const to = row.kind === 'team'
    ? localName(lang, { name_en: row.team_name_en, name_ar: row.team_name_ar })
    : t(lang, 'message_with_people', { n: row.people });
  return (
    <tr>
      <td>
        <a href={`#messages/${row.conversation_id}`}>{row.unread > 0 ? <strong>{row.subject}</strong> : row.subject}</a>
      </td>
      <td>{to}</td>
      <td>
        {formatDateTime(lang, row.last_sent_at)}
        {row.last_sender_id === me ? <span className="muted"> · {t(lang, 'message_you')}</span> : null}
      </td>
      <td>{row.unread > 0 ? <strong>{t(lang, 'message_unread', { n: row.unread })}</strong> : null}</td>
    </tr>
  );
}

/**
 * A new conversation: to people chosen by name or number, or to a team, with a subject and
 * its first message. Its kind's fields alone are sent, with where it is written from and no
 * sender (ADR-0100's edge addendum). A lost answer is settled by reading the list: the
 * conversation is in it, newest first, or it is not.
 */
export function MessageNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = messageRights(ctx.viewer);
  const [recipients, setRecipients] = useState<Recipients | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['conversation_id', 'message_id'] as const));
  const [kind, setKind] = useState<'people' | 'team'>('people');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [teamId, setTeamId] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void api.messageRecipients(facilityId).then((answer) => {
      if (!live) return;
      if (answer.ok) setRecipients(answer.value);
      else if (!onFailure(answer)) setLoadFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId]);

  const done: Done = (outcome) => {
    if (outcome === 'checked' || outcome === 'stale') return;
    ctx.navigate({ screen: 'conversation', conversationId: ids.conversation_id },
      t(lang, outcome === 'already' ? 'message_already_sent' : 'message_sent'));
  };
  const w = useWrite(ctx, () => api.myConversations(facilityId), done,
    () => setIds(formIds(['conversation_id', 'message_id'] as const)),
    (seen) => (seen as ConversationPage).conversations.some((c) => c.conversation_id === ids.conversation_id));

  if (!rights.writes) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  if (recipients === null) {
    return <section><a href="#messages">{t(lang, 'back')}</a>{loadFailure ? <FailureNotice lang={lang} failure={loadFailure} /> : <Loading lang={lang} />}</section>;
  }

  function toggle(personId: string) {
    setChosen((was) => was.includes(personId) ? was.filter((p) => p !== personId) : [...was, personId]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const wrong = messageProblem(subject, text);
    if (wrong === 'subject') return setProblem(t(lang, 'message_bad_subject', { n: SUBJECT_MAX }));
    if (wrong === 'body') return setProblem(t(lang, 'message_bad_body', { n: BODY_MAX }));
    if (kind === 'people' && (chosen.length < 1 || chosen.length > PEOPLE_MAX)) return setProblem(t(lang, 'message_nobody_chosen'));
    if (kind === 'team' && teamId === '') return setProblem(t(lang, 'message_nobody_chosen'));
    setProblem(null);
    const body = startBody(ids, {
      facilityId, subject, body: text,
      to: kind === 'team' ? { kind: 'team', teamId } : { kind: 'people', personIds: chosen },
    });
    void w.run(() => api.startConversation(body));
  }

  const shown = matchPeople(recipients.people, search).slice(0, 50);
  return (
    <section>
      <a href="#messages">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'message_new')}</h1></header>
      <form onSubmit={submit}>
        {problem ? <Notice tone="error" text={problem} /> : null}
        {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
        {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
        <fieldset className="plain" disabled={w.locked}>
          <Field label={t(lang, 'message_to')}>
            <label><input type="radio" name="kind" checked={kind === 'people'} onChange={() => setKind('people')} /> {t(lang, 'message_to_people')}</label>
            {' '}
            <label>
              <input type="radio" name="kind" checked={kind === 'team'} disabled={recipients.teams.length === 0} onChange={() => setKind('team')} />
              {' '}{t(lang, 'message_to_team')}
            </label>
          </Field>
          {kind === 'people' ? (
            <Field label={t(lang, 'message_find_people')} hint={`${t(lang, 'message_people_hint', { n: PEOPLE_MAX })} ${t(lang, 'message_chosen', { n: chosen.length })}`}>
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
              <ul className="plain">
                {shown.map((p) => (
                  <li key={p.person_id}>
                    <label>
                      <input type="checkbox" checked={chosen.includes(p.person_id)} onChange={() => toggle(p.person_id)} />
                      {' '}{personName(lang, p)} <span className="muted"><bdi dir="ltr">{p.employee_number}</bdi></span>
                    </label>
                  </li>
                ))}
              </ul>
            </Field>
          ) : (
            <Field label={t(lang, 'message_choose_team')}>
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)} required>
                <option value="">—</option>
                {recipients.teams.map((tm) => <option key={tm.team_id} value={tm.team_id}>{localName(lang, tm)}</option>)}
              </select>
            </Field>
          )}
          <Field label={t(lang, 'message_subject')}>
            <input required maxLength={SUBJECT_MAX} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label={t(lang, 'message_body')}>
            <textarea required rows={5} maxLength={BODY_MAX} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'message_sending') : t(lang, 'message_send')}</button>
        </fieldset>
      </form>
    </section>
  );
}

/**
 * One conversation, oldest message at the top. Opening it marks read what someone else sent,
 * on the person's doing, never on a timer. A reply is a new message: none is ever edited.
 */
export function ConversationScreen({ ctx, conversationId }: { ctx: Ctx; conversationId: string }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = messageRights(ctx.viewer);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [older, setOlder] = useState<readonly Message[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const me = ctx.data.person.person_id;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getConversation(facilityId, conversationId);
    if (mine !== seq.current) return;
    if (!answer.ok) {
      if (!onFailure(answer)) setFailure(answer);
      return;
    }
    setConversation(answer.value);
    setFailure(null);
    const mark = toMarkRead(answer.value, me);
    // Marking read is the person's own record of where they are; its failure changes nothing shown.
    if (mark !== null) void api.markConversationRead(conversationId, { facility_id: facilityId, message_id: mark });
  }, [api, onFailure, facilityId, conversationId, me]);

  useEffect(() => {
    setConversation(null);
    setOlder([]);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  async function loadOlder() {
    if (conversation === null) return;
    const all = [...older, ...conversation.messages];
    if (all.length === 0) return;
    const oldest = all.reduce((o, m) => (compareSeq(m.seq, o.seq) < 0 ? m : o));
    setBusy(true);
    const answer = await api.getConversation(facilityId, conversationId, oldest.seq);
    setBusy(false);
    if (answer.ok) setOlder((was) => [...answer.value.messages, ...was]);
    else if (!onFailure(answer)) setFailure(answer);
  }

  if (conversation === null) {
    return <section><a href="#messages">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }

  const messages = oldestFirst([...older, ...conversation.messages.filter((m) => !older.some((o) => o.message_id === m.message_id))]);
  const to = conversation.team !== null
    ? localName(lang, conversation.team)
    : conversation.people.map((p) => (p.person_id === me ? t(lang, 'message_you') : personName(lang, p))).join(', ');
  const starter = conversation.people.find((p) => p.person_id === conversation.started_by);
  return (
    <section>
      <a href="#messages">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{conversation.subject}</h1></header>
      <p>{t(lang, 'message_to')}: {to}</p>
      <p className="muted">
        {t(lang, 'message_started', {
          name: conversation.started_by === me ? t(lang, 'message_you') : starter === undefined ? '—' : personName(lang, starter),
          when: formatDateTime(lang, conversation.started_at),
        })}
      </p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <button type="button" disabled={busy} onClick={() => void loadOlder()}>{t(lang, 'message_load_older')}</button>
      <ol className="plain messages">
        {messages.map((m) => (
          <li key={m.message_id}>
            <p>
              <strong>{m.sender_id === me ? t(lang, 'message_you') : personName(lang, { full_name_en: m.sender_name_en, full_name_ar: m.sender_name_ar })}</strong>
              {' '}<span className="muted">{formatDateTime(lang, m.sent_at)}</span>
            </p>
            <p className="message-body">{m.body}</p>
          </li>
        ))}
      </ol>
      {replyOffered(rights, conversation)
        ? <Reply key={conversation.conversation_id} ctx={ctx} conversationId={conversationId} onDone={() => void load()} />
        : conversation.team !== null && conversation.team.status === 'retired' ? <Notice tone="info" text={t(lang, 'message_team_retired')} /> : null}
    </section>
  );
}

function Reply({ ctx, conversationId, onDone }: { ctx: Ctx; conversationId: string; onDone: () => void }) {
  const { api, lang, facilityId } = ctx;
  const [ids, setIds] = useState(() => formIds(['message_id'] as const));
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(false);
  const w = useWrite(ctx, () => api.getConversation(facilityId, conversationId), () => onDone(), () => {
    setIds(formIds(['message_id'] as const));
    setText('');
  }, (seen) => messageRecorded(seen as Conversation, ids.message_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (messageProblem(null, text) !== null) return setProblem(true);
    setProblem(false);
    const body = replyBody(ids, facilityId, text);
    void w.run(() => api.replyToConversation(conversationId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      {problem ? <Notice tone="error" text={t(lang, 'message_bad_body', { n: BODY_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'message_reply')}>
          <textarea required rows={3} maxLength={BODY_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'message_sending') : t(lang, 'message_send')}</button>
      </fieldset>
    </form>
  );
}
