// The calendar function (ADR-0104): private and shared entries and invitations, every route
// signed in. The router is calendar in ../_shared/calendar.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { calendar } from '../_shared/calendar.ts';

serve(calendar);
