// The supplier-invoices function (module 21, ADR-0060): 0050's supplier invoice routes over
// HTTP, every one signed in. The router is supplierInvoices in ../_shared/supplier-invoices.ts.
// verify_jwt is off in ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT
// (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { supplierInvoices } from '../_shared/supplier-invoices.ts';

serve(supplierInvoices);
