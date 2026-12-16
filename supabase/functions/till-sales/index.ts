// The till-sales function (module 18, step 2): 0031's three write routes and six reads over
// HTTP, every one signed in. The router is tillSales in ../_shared/till-sales.ts.
// verify_jwt is off in ../../config.toml: the token is the ERP's own, not a Supabase Auth
// JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { tillSales } from '../_shared/till-sales.ts';

serve(tillSales);
