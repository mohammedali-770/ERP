// The preferences function (ADR-0043): a person's own language and favourite screens, every
// route signed in. The router is preferences in ../_shared/preferences.ts. verify_jwt is off
// in ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { preferences } from '../_shared/preferences.ts';

serve(preferences);
