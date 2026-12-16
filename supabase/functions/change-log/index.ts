// The change-log function (Phase 1, gap 16): 0037's change log over HTTP, signed in. The
// router is changeLog in ../_shared/change-log.ts. verify_jwt is off in ../../config.toml:
// the token is the ERP's own, not a Supabase Auth JWT (ADR-0022, ADR-0025).
import { serve } from '../_deno/serve.ts';
import { changeLog } from '../_shared/change-log.ts';

serve(changeLog);
