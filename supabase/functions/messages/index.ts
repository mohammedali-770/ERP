// The messages function (ADR-0100): conversations between people and to teams, every route
// signed in. The router is messages in ../_shared/messages.ts. verify_jwt is off in
// ../../config.toml: the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { messages } from '../_shared/messages.ts';

serve(messages);
