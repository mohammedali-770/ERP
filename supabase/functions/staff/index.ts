// The staff function (ADR-0322): the staff list, a person's details and history, and the file
// import, every route signed in. The router is staff in ../_shared/staff.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { staff } from '../_shared/staff.ts';

serve(staff);
