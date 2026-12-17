// The capabilities function (ADR-0130 §6): the administrator's module switches, every route signed
// in. The router is capabilities in ../_shared/capabilities.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { capabilities } from '../_shared/capabilities.ts';

serve(capabilities);
