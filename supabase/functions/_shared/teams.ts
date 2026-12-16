/**
 * The teams function: 0090's teams over HTTP (ADR-0100, T1).
 *
 *   GET   /teams                         erp.teams()
 *   GET   /teams/people                  erp.team_people()
 *   GET   /teams/{team_id}               erp.get_team()
 *   POST  /teams                         erp.create_team()
 *   POST  /teams/{team_id}/rename        erp.rename_team()
 *   POST  /teams/{team_id}/add           erp.change_team_member(), member_added
 *   POST  /teams/{team_id}/remove        erp.change_team_member(), member_removed
 *   POST  /teams/{team_id}/retire        erp.retire_team()
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Names, members, a retired team and the right are
 *   0090's rules, and its refusals come back through ./refusal.ts. Teams are the organisation's:
 *   no route names a facility, and one sent is never passed on.
 *
 *   THE TEAM CHANGED IS THE PATH, and whether a member is added or removed is the path too, so
 *   no body names a kind. Only a new team's id is in its body, since it has no path yet.
 *
 *   A RETRY is 409 already_recorded on team_decision_pkey; the console confirms it by reading
 *   the team's history.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { form, Malformed, noSuchRoute, ok, routeOf, shaped, text, UUID, uuid } from './fields.ts';

function teamOf(value: string | undefined): string {
  if (value === undefined || !UUID.test(value)) throw new Malformed('team_id');
  return value;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'teams');
  const actor = s.personId;

  if (request.method === 'GET') {
    if (path.length === 0) return ok({ teams: await deps.db.teams(actor) });
    if (path.length === 1 && path[0] === 'people') return ok({ people: await deps.db.teamPeople(actor) });
    if (path.length === 1) return ok({ team: await deps.db.getTeam(actor, teamOf(path[0])) });
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 0) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.createTeam(actor, {
      decisionId, teamId: uuid(b, 'team_id'), nameEn: text(b, 'name_en', 200), nameAr: text(b, 'name_ar', 200),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && ['rename', 'add', 'remove', 'retire'].includes(path[1]!)) {
    const teamId = teamOf(path[0]);
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    if (path[1] === 'rename') {
      await deps.db.renameTeam(actor, { decisionId, teamId, nameEn: text(b, 'name_en', 200), nameAr: text(b, 'name_ar', 200) });
    } else if (path[1] === 'retire') {
      await deps.db.retireTeam(actor, { decisionId, teamId });
    } else {
      await deps.db.changeTeamMember(actor, {
        decisionId, teamId, personId: uuid(b, 'person_id'),
        kind: path[1] === 'add' ? 'member_added' : 'member_removed',
      });
    }
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const teams = endpoint(['GET', 'POST'], shaped(dispatch));
