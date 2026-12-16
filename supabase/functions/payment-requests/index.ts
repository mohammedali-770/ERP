// The payment-requests function (module 21, ADR-0061): 0051's payment request routes over
// HTTP, every one signed in. The router is paymentRequests in ../_shared/payment-requests.ts.
// verify_jwt is off in ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT
// (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { paymentRequests } from '../_shared/payment-requests.ts';

serve(paymentRequests);
