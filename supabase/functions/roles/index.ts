// The roles function (ADR-0070): role administration, every route signed in. The router is
// roles in ../_shared/roles.ts. verify_jwt is off in ../../config.toml: the token is the ERP's
// own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { roles } from '../_shared/roles.ts';

serve(roles);
