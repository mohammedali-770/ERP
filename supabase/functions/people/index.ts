// The people function (ADR-0070): the roles each person holds, and giving or taking one, every
// route signed in. The router is people in ../_shared/people.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { people } from '../_shared/people.ts';

serve(people);
