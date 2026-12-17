// The deliveries function (Wave 4, ADR-0090): 0080's driver route and delivery routes over HTTP,
// every one signed in. The router is deliveries in ../_shared/deliveries.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { deliveries } from '../_shared/deliveries.ts';

serve(deliveries);
