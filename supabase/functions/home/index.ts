// The home function (module 19, step 2): 0032's cards over HTTP, signed in. The router is
// home in ../_shared/home.ts. verify_jwt is off in ../../config.toml: the token is the ERP's
// own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { home } from '../_shared/home.ts';

serve(home);
