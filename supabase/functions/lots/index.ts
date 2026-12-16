// The lots function (module 14, step 2): 0029's lot reads and lot rule routes over HTTP,
// every one signed in. The router is lots in ../_shared/lots.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { lots } from '../_shared/lots.ts';

serve(lots);
