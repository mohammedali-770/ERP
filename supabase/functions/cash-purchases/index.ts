// The cash-purchases function (module 15, step 2): 0034's cash purchase routes and the day's
// stock over HTTP, every one signed in. The router is cashPurchases in
// ../_shared/cash-purchases.ts. verify_jwt is off in ../../config.toml: the token is the ERP's
// own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { cashPurchases } from '../_shared/cash-purchases.ts';

serve(cashPurchases);
