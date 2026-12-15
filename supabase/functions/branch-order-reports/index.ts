// The branch-order-reports function (module 12, step 2): 0027's two reports over HTTP, both
// signed in. The router is branchOrderReports in ../_shared/branch-order-reports.ts.
// verify_jwt is off in ../../config.toml: the token is the ERP's own, not a Supabase Auth
// JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { branchOrderReports } from '../_shared/branch-order-reports.ts';

serve(branchOrderReports);
