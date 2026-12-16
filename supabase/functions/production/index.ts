// The production function (module 13, step 2): 0028's four write routes and five reads over
// HTTP, every one signed in. The router is production in ../_shared/production.ts.
// verify_jwt is off in ../../config.toml: the token is the ERP's own, not a Supabase Auth
// JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { production } from '../_shared/production.ts';

serve(production);
