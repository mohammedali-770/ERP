// The teams function (ADR-0100): teams and their members, every route signed in. The router is
// teams in ../_shared/teams.ts. verify_jwt is off in ../../config.toml: the token is the ERP's
// own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { teams } from '../_shared/teams.ts';

serve(teams);
