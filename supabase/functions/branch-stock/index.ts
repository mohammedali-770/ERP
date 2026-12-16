// The branch-stock function (Wave 3): 0070's closing times over HTTP, signed in. The router is
// branchStock in ../_shared/branch-stock.ts. verify_jwt is off in ../../config.toml: the token
// is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { branchStock } from '../_shared/branch-stock.ts';

serve(branchStock);
