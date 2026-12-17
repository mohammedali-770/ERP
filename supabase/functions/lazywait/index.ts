// The lazywait function (ADR-0120): connecting the ERP to Lazywait's MCP, matching its
// branches, and the night's pull into module 18's till sales import. The router is lazywait in
// ../_shared/lazywait.ts. verify_jwt is off in ../../config.toml: the console's token is the
// ERP's own (ADR-0022, ADR-0025), and the night's route is held by its own secret.
//
//   LAZYWAIT_TOKEN_KEY    32 random bytes, base64: seals Lazywait's tokens before the database
//                         keeps them. Set by the owner on a hosted project, as an approved
//                         action of its own (CLAUDE.md §4). Unset stops the function at start.
//   LAZYWAIT_PULL_SECRET  what the scheduler sends as x-lazywait-pull-secret. Unset, the night's
//                         route answers 404 and nothing can start a pull.
import { serve } from '../_deno/serve.ts';
import { connectLazywait } from '../_deno/db.ts';
import { lazywait, uuidv7 } from '../_shared/lazywait.ts';
import { sealKey } from '../_shared/lazywait-seal.ts';

const url = Deno.env.get('ERP_DATABASE_URL');
if (url === undefined || url === '') throw new Error('ERP_DATABASE_URL is not set');
const secret = Deno.env.get('LAZYWAIT_PULL_SECRET');

serve(lazywait({
  db: connectLazywait(url),
  fetch: (input, init) => fetch(input, init),
  key: await sealKey(Deno.env.get('LAZYWAIT_TOKEN_KEY')),
  pullSecret: secret === undefined || secret.length < 32 ? null : secret,
  now: () => new Date(),
  mint: () => uuidv7(),
}));
