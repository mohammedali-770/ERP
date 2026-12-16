/**
 * The preferences function: a person's own language and favourite screens (ADR-0043).
 *
 *   GET   /preferences                         erp.my_preferences()
 *   POST  /preferences/language                erp.save_my_preference(), kind language_set
 *   POST  /preferences/favourites/{screen_id}  erp.save_my_preference(), a favourite added or removed
 *
 * THE PERSON is the one the caller's token resolves to, through withSession, and nobody
 * else: no body, query or path names a person (ADR-0025). This is what makes the route safe
 * to leave ungated (the owner's answer of 2026-12-16): it can change no one's preferences
 * but the caller's own.
 *
 * SHAPE ONLY is checked here (./fields.ts): a language is 'ar' or 'en', a screen is a menu
 * id in the path, `starred` is a JSON boolean, never text. Whether a screen is already
 * starred, or the language already set, is 0035's to say (person_preference_unchanged, 422).
 *
 * A RETRY is 409 already_recorded on person_preference_decision_pkey.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, uuid } from './fields.ts';

const SCREEN = /^[a-z][a-z0-9_]{0,63}$/;

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'preferences');
  const person = s.personId;
  if (request.method === 'GET') {
    return path.length === 0 ? ok({ preferences: await deps.db.myPreferences(person) }) : noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 1 && path[0] === 'language') {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const language = b['language'];
    if (language !== 'ar' && language !== 'en') throw new Malformed('language');
    await deps.db.saveMyPreference(person, { decisionId, kind: 'language_set', language });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && path[0] === 'favourites') {
    const screenId = path[1]!;
    if (!SCREEN.test(screenId)) throw new Malformed('screen_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const starred = b['starred'];
    if (typeof starred !== 'boolean') throw new Malformed('starred');
    await deps.db.saveMyPreference(person, {
      decisionId, kind: starred ? 'favourite_added' : 'favourite_removed', screenId,
    });
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const preferences = endpoint(['GET', 'POST'], shaped(dispatch));
