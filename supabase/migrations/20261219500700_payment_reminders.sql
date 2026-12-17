-- 0307 · Payment reminders, 7, 3 and 1 days before, on the day and when overdue
--
-- Requirements: FIN-009 · PRC-004
-- ADR-0307 (proposed) · ADR-0061 · ADR-0305 · ADR-0306 · the Spicy Meal merge plan, Phase E
--
-- The Spicy Meal ERP reminds inside the system 7, 3 and 1 day before a payment falls due, on the
-- day and when overdue. Nothing is sent by e-mail, SMS or WhatsApp, and no background job runs:
-- what is due is worked out whenever a screen asks, so a reminder can never be missed by a
-- stopped timer. Each person marks their own reminders read.
--
--   erp.payment_reminders()           what is due within 7 days or overdue — a payment request
--                                     not yet paid (what is left after its parts, 0305), or an
--                                     invoice with something still to request — at its nearest
--                                     stage, and whether the reader has seen that stage.
--   erp.mark_payment_reminders_read() the reader's own marks, one per thing and stage; marking
--                                     one already marked does nothing. A thing reaching its next
--                                     stage reminds again.
--
-- The marks are a log (erp.payment_reminder_log), written once, never changed or deleted.

create table erp.payment_reminder_log (
  person_id   uuid        not null constraint payment_reminder_log_person_exists
                            references erp.person (person_id) on delete no action,
  -- A payment request's id, or a supplier invoice's.
  subject_id  uuid        not null,
  subject     text        not null constraint payment_reminder_log_subject_is_known
                            check (subject in ('request', 'invoice')),
  stage       text        not null constraint payment_reminder_log_stage_is_known
                            check (stage in ('d7', 'd3', 'd1', 'd0', 'overdue')),
  seen_at     timestamptz not null,
  constraint payment_reminder_log_pkey primary key (person_id, subject_id, stage)
);

comment on table erp.payment_reminder_log is
  'A person''s payment reminders marked read (ADR-0307): one row per thing and stage, written once.';

create or replace function erp.payment_reminder_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'A reminder read stays read; its next stage reminds again.';
end;
$$;

create trigger payment_reminder_log_append_only
  before update or delete or truncate on erp.payment_reminder_log
  for each statement
  execute function erp.payment_reminder_log_is_append_only();

-- The stage a day to pay by is at, on a day: the nearest of 7, 3 and 1 days before, the day
-- itself, and overdue after; null further off than 7 days.
create or replace function erp.payment_reminder_stage(p_due date, p_today date)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
           when p_due < p_today then 'overdue'
           when p_due = p_today then 'd0'
           when p_due - p_today <= 1 then 'd1'
           when p_due - p_today <= 3 then 'd3'
           when p_due - p_today <= 7 then 'd7'
         end;
$$;

create or replace function erp.payment_reminders(p_actor_id uuid)
returns table (
  subject text, subject_id uuid, stage text, due_on date, days integer, amount_minor bigint, supplier_id uuid,
  supplier_code text, supplier_name_en text, supplier_name_ar text, invoice_number text, recurring_title text,
  request_state text, seen boolean
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_today date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();
  v_today := erp.payables_today();

  return query
  with due as (
    select 'request'::text as subject, r.payment_request_id as subject_id, r.pay_by as due_on, r.supplier_id,
           r.amount_minor - erp.payment_request_paid(r.payment_request_id, null) as amount_minor,
           i.number as invoice_number, rp.title as recurring_title, r.state as request_state
      from erp.payment_request r
      left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
      left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
     where r.state in ('requested', 'approved') and r.pay_by <= v_today + 7
    union all
    select 'invoice', i.supplier_invoice_id, i.due_date, i.supplier_id,
           erp.supplier_invoice_payable(i.supplier_invoice_id) - erp.supplier_invoice_requested(i.supplier_invoice_id),
           i.number, null, null
      from erp.supplier_invoice i
     where i.state in ('matched', 'approved') and i.due_date <= v_today + 7
       and erp.supplier_invoice_payable(i.supplier_invoice_id) > erp.supplier_invoice_requested(i.supplier_invoice_id)
  )
  select d.subject, d.subject_id, erp.payment_reminder_stage(d.due_on, v_today), d.due_on, (d.due_on - v_today)::integer,
         d.amount_minor, d.supplier_id, s.code::text, s.name_en, s.name_ar, d.invoice_number, d.recurring_title,
         d.request_state,
         exists (select 1 from erp.payment_reminder_log l
                  where l.person_id = p_actor_id and l.subject_id = d.subject_id
                    and l.stage = erp.payment_reminder_stage(d.due_on, v_today))
    from due d
    join erp.supplier s on s.supplier_id = d.supplier_id
   where d.amount_minor > 0
   order by d.due_on, s.code, d.invoice_number, d.subject_id
   limit 400;
end;
$$;

comment on function erp.payment_reminders(uuid) is
  'What is due within 7 days or overdue, at its nearest reminder stage, and whether the reader has seen it (ADR-0307).';

-- The reader's marks: a list of {subject_id, stage}, each one the reader is shown now.
create or replace function erp.mark_payment_reminders_read(p_actor_id uuid, p_items jsonb, p_at timestamptz)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_marked integer;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 400 then
    raise exception 'reminders are marked 1 to 400 at a time'
      using errcode = 'invalid_parameter_value', constraint = 'payment_reminders_marked';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) x
     where jsonb_typeof(x) <> 'object' or jsonb_typeof(x -> 'subject_id') <> 'string' or jsonb_typeof(x -> 'stage') <> 'string'
        or (x ->> 'subject_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ) then
    raise exception 'a reminder is marked by its subject_id and stage'
      using errcode = 'invalid_parameter_value', constraint = 'payment_reminders_marked';
  end if;

  -- Only a reminder the reader is shown now is marked: never a stage not yet reached.
  insert into erp.payment_reminder_log (person_id, subject_id, subject, stage, seen_at)
  select p_actor_id, r.subject_id, r.subject, r.stage, p_at
    from erp.payment_reminders(p_actor_id) r
    join (select distinct (x ->> 'subject_id')::uuid as subject_id, x ->> 'stage' as stage
            from jsonb_array_elements(p_items) x) m
      on m.subject_id = r.subject_id and m.stage = r.stage
  on conflict on constraint payment_reminder_log_pkey do nothing;
  get diagnostics v_marked = row_count;
  return v_marked;
end;
$$;

comment on function erp.mark_payment_reminders_read(uuid, jsonb, timestamptz) is
  'Marks the reader''s own payment reminders read, only those shown now; one already marked does nothing (ADR-0307).';

revoke execute on all functions in schema erp from public;
revoke all on erp.payment_reminder_log from public;

grant execute on function
  erp.payment_reminders(uuid),
  erp.mark_payment_reminders_read(uuid, jsonb, timestamptz)
to erp_app;

alter table erp.payment_reminder_log enable row level security;
alter table erp.payment_reminder_log force row level security;
create policy erp_read_all on erp.payment_reminder_log for select to erp_read using (true);
