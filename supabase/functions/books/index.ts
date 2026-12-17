// The books function (ADR-0313): the chart of accounts and, as the books grow, the ledger, every
// route signed in. The router is books in ../_shared/books.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { books } from '../_shared/books.ts';

serve(books);
