// The costing function (module 16, step 2): 0033's stock valuation, cost card and cost route
// over HTTP, every one signed in. The router is costing in ../_shared/costing.ts. verify_jwt is
// off in ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { costing } from '../_shared/costing.ts';

serve(costing);
