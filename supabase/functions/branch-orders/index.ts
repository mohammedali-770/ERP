// The branch-orders function (module 10, step 2): 0026's nine write routes and three reads
// over HTTP, every one signed in. The router is branchOrders in ../_shared/branch-orders.ts.
// verify_jwt is off in ../../config.toml: the token is the ERP's own, not a Supabase Auth
// JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { branchOrders } from '../_shared/branch-orders.ts';

serve(branchOrders);
