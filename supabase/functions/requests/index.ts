// The requests function (ADR-0101): work asked of one person with a due day, every route
// signed in. The router is requests in ../_shared/requests.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { requests } from '../_shared/requests.ts';

serve(requests);
