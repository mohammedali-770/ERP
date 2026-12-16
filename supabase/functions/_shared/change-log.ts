/**
 * The change-log function: 0036's one read over HTTP (Phase 1, gap 16; ADR-0045).
 *
 *   GET   /change-log?source=…&from=…&to=…                erp.change_log()
 *
 * As ./lots.ts where the route allows:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as
 *   its own argument (ADR-0025). No field of the query is read as an actor; "only mine" is a
 *   flag, never a person.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Which source a person may read, at which scope,
 *   is 0036's to answer, with each source's own module's gates; its refusal comes back through
 *   ./refusal.ts as that source's page would get it.
 *
 * ONE SOURCE A CALL, named, never defaulted: an unknown or missing source is a 400, never read
 * as "every source". The console asks the sources its menu shows and lays them side by side.
 *
 * A PERIOD is two calendar days, never defaulted, as the reports' (./branch-order-reports.ts).
 * A NEXT PAGE resumes after `before_at` and `before_id`, given together: `before_at` is the
 * last row's `cursor_at`, a moment with its offset to the microsecond.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { facilityOf, Malformed, moment, noSuchRoute, ok, optionalText, optionalUuid, routeOf, shaped, type Source } from './fields.ts';
import { day } from './branch-order-reports.ts';
import { CHANGE_LOG_SOURCES, type ChangeLogSource } from './change-log-db.ts';

function source(q: Source): ChangeLogSource {
  const v = q['source'];
  if (typeof v !== 'string' || !(CHANGE_LOG_SOURCES as readonly string[]).includes(v)) throw new Malformed('source');
  return v as ChangeLogSource;
}

/** `mine=true` lists the reader's own decisions; anything else said is malformed. */
function mine(q: Source): boolean {
  const v = q['mine'];
  if (v === undefined || v === 'false') return false;
  if (v === 'true') return true;
  throw new Malformed('mine');
}

/** 1 to 200, 100 by default: 0036's page. */
function limit(q: Source): number {
  const raw = q['limit'];
  if (raw === undefined) return 100;
  const n = typeof raw === 'string' && /^[0-9]{1,3}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 200) throw new Malformed('limit');
  return n;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'change-log');
  if (path.length !== 0) return noSuchRoute;
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const beforeAt = moment(q, 'before_at');
  const beforeId = optionalUuid(q, 'before_id');
  if ((beforeAt === null) !== (beforeId === null)) throw new Malformed(beforeAt === null ? 'before_at' : 'before_id');
  const search = optionalText(q, 'search', 100);
  const changes = await deps.db.changeLog(s.personId, {
    facilityId: facilityOf(request),
    source: source(q),
    from: day(q, 'from'),
    to: day(q, 'to'),
    search: search === null || search.trim() === '' ? null : search,
    mineOnly: mine(q),
    beforeAt,
    beforeId,
    limit: limit(q),
  });
  return ok({ changes });
}

/** Read only, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const changeLog = endpoint(['GET'], shaped(dispatch));
