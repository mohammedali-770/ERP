// The maintenance function (Wave 8, ADR-0110): 0100's maintenance job routes over HTTP, every
// one signed in. The router is maintenance in ../_shared/maintenance.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { maintenance } from '../_shared/maintenance.ts';

serve(maintenance);
