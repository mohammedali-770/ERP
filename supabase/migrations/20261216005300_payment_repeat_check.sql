-- 0053 · Possible repeated payments — an invoice like another is approved for payment only once checked
--
-- Requirements: FIN-009 · PRC-004 · CAP-P04 · PRG-014
-- ADR-0060 · ADR-0061 · ADR-0063 (proposed) · invariants I-6, I-7
--
-- Wave 5 of the feature-gap plan, its step 4, second part: gap 64. The old payments system
-- stopped "a repeated payment", and only the CFO could save it anyway, with a reason.
--
-- WHAT A POSSIBLE REPEAT IS (the owner, 2026-12-16, on a card): another invoice from the SAME
-- SUPPLIER for the SAME TOTAL, dated within 30 DAYS either side, that is not rejected or voided.
-- Two such invoices may both be real; the ERP cannot tell, so it says so and asks.
--
-- THE STOP is the approval, which the CFO alone gives (ADR-0061). A payment request whose
-- invoice has a possible repeat is approved only when the approval states the repeat was
-- checked; otherwise it is refused, naming the invoices. The approval records which invoices
-- were checked, so the log shows what the CFO saw. Its reason, which every decision states
-- already, is the "why it was saved anyway". Raising, rejecting and cancelling are not stopped:
-- the accountant sees the flag in the list of invoices to pay, and the CFO decides.
--
-- WHAT IS READ AT THE MOMENT: the invoices recorded and committed when the approval is made.
-- An invoice recorded during the approval is not seen by it; its own request's approval then
-- sees this one, so the pair is still checked once.
--
-- No new capability: the check sits on finance.payment_requests' approve (ADR-0061).

-- ---------------------------------------------------------------------------
-- The decision log: what an approval checked
-- ---------------------------------------------------------------------------

alter table erp.payment_request_decision
  add column repeats_checked uuid[];

alter table erp.payment_request_decision
  add constraint payment_request_repeats_checked_on_an_approval
  check (repeats_checked is null
         or (kind = 'request_approved' and cardinality(repeats_checked) between 1 and 500
             and array_position(repeats_checked, null) is null));

comment on column erp.payment_request_decision.repeats_checked is
  'On an approval alone: the possible repeats of the invoice — same supplier and total, dated within 30 days, not rejected or voided — that the approver stated they checked (ADR-0063).';

-- ---------------------------------------------------------------------------
-- What counts as a possible repeat
-- ---------------------------------------------------------------------------

create or replace function erp.supplier_invoice_possible_repeats(p_supplier_invoice_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'supplier_invoice_id', o.supplier_invoice_id, 'number', o.number,
           'invoice_date', o.invoice_date, 'state', o.state)
           order by o.invoice_date, o.number), '[]'::jsonb)
    from erp.supplier_invoice i
    join erp.supplier_invoice o
      on o.supplier_id = i.supplier_id
     and o.total_minor = i.total_minor
     and o.supplier_invoice_id <> i.supplier_invoice_id
     and o.invoice_date between i.invoice_date - 30 and i.invoice_date + 30
     and o.state not in ('rejected', 'voided')
   where i.supplier_invoice_id = p_supplier_invoice_id;
$$;

comment on function erp.supplier_invoice_possible_repeats(uuid) is
  'The other invoices of the same supplier, for the same total, dated within 30 days either side, not rejected or voided (the owner, 2026-12-16; ADR-0063).';

-- ---------------------------------------------------------------------------
-- The approval: stopped on a possible repeat unless checked
-- ---------------------------------------------------------------------------

drop function erp.decide_payment_request(uuid, uuid, text, text, uuid, timestamptz);

create function erp.decide_payment_request(
  p_decision_id        uuid,
  p_payment_request_id uuid,
  p_kind               text,
  p_repeat_checked     boolean,
  p_reason             text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r         erp.payment_request;
  v_state   text;
  v_repeats jsonb;
  v_checked uuid[];
begin
  if p_kind is null or p_kind not in ('request_approved', 'request_rejected', 'request_cancelled') then
    raise exception 'a payment request is approved, rejected or cancelled'
      using errcode = 'check_violation', constraint = 'payment_request_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests',
                               case when p_kind = 'request_cancelled' then 'write' else 'approve' end, null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_request_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a decision about a payment request states why'
      using errcode = 'check_violation', constraint = 'payment_request_reason_is_stated';
  end if;
  if p_kind = 'request_approved' and p_repeat_checked is null then
    raise exception 'an approval states whether a possible repeat was checked'
      using errcode = 'check_violation', constraint = 'payment_request_repeat_check_is_stated';
  end if;

  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;

  if p_kind in ('request_approved', 'request_rejected') then
    if r.state <> 'requested' then
      raise exception 'this payment request is %, not waiting for approval', r.state
        using errcode = 'restrict_violation', constraint = 'payment_request_not_requested';
    end if;
    if r.requested_by = p_actor_id then
      raise exception 'you raised this payment request: someone else approves or rejects it'
        using errcode = 'restrict_violation', constraint = 'payment_request_self_approval',
              hint = 'To withdraw your own request, cancel it.';
    end if;
  elsif r.state not in ('requested', 'approved') then
    raise exception 'this payment request is %, and is not cancelled', r.state
      using errcode = 'restrict_violation', constraint = 'payment_request_is_finished';
  end if;

  if p_kind = 'request_approved' then
    v_repeats := erp.supplier_invoice_possible_repeats(r.supplier_invoice_id);
    if jsonb_array_length(v_repeats) > 0 then
      if not p_repeat_checked then
        raise exception 'this invoice may repeat %: check it is not paid twice, then approve stating so',
          (select string_agg(e ->> 'number', ', ' order by e ->> 'invoice_date', e ->> 'number')
             from jsonb_array_elements(v_repeats) e)
          using errcode = 'restrict_violation', constraint = 'payment_request_possible_repeat',
                hint = 'Same supplier, same total, dated within 30 days.';
      end if;
      select array_agg((e ->> 'supplier_invoice_id')::uuid order by e ->> 'invoice_date', e ->> 'number')
        into v_checked from jsonb_array_elements(v_repeats) e;
    end if;
  end if;

  v_state := case p_kind when 'request_approved' then 'approved' when 'request_rejected' then 'rejected' else 'cancelled' end;
  insert into erp.payment_request_decision
    (decision_id, kind, payment_request_id, state, repeats_checked, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, r.payment_request_id, v_state, v_checked, btrim(p_reason), p_actor_id, p_decided_at);
  update erp.payment_request
     set state = v_state, as_of_decision_id = p_decision_id, updated_at = now()
   where payment_request_id = r.payment_request_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads: the flag beside what it is about
-- ---------------------------------------------------------------------------

drop function erp.supplier_invoices_to_pay(uuid);

create function erp.supplier_invoices_to_pay(p_actor_id uuid)
returns table (
  supplier_invoice_id uuid, number text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, invoice_date date, due_date date, currency text, total_minor bigint,
  requested_minor bigint, left_minor bigint, state text, possible_repeats jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);

  return query
  select i.supplier_invoice_id, i.number, s.supplier_id, s.code::text, s.name_en, s.name_ar, i.invoice_date,
         i.due_date, i.currency, i.total_minor, q.requested, q.payable - q.requested, i.state,
         erp.supplier_invoice_possible_repeats(i.supplier_invoice_id)
    from erp.supplier_invoice i
    join erp.supplier s on s.supplier_id = i.supplier_id
    cross join lateral (select erp.supplier_invoice_requested(i.supplier_invoice_id) as requested,
                               erp.supplier_invoice_payable(i.supplier_invoice_id) as payable) q
   where i.state in ('matched', 'approved') and q.payable > q.requested
   order by i.due_date, i.number;
end;
$$;

drop function erp.get_payment_request(uuid, uuid);

create function erp.get_payment_request(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  payment_request_id uuid, supplier_invoice_id uuid, invoice_number text, invoice_total_minor bigint,
  invoice_due_date date, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  currency text, amount_minor bigint, pay_by date, state text, requested_by uuid, requested_at timestamptz,
  as_of_decision_id uuid, possible_repeats jsonb, history jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);

  return query
  select r.payment_request_id, i.supplier_invoice_id, i.number, i.total_minor, i.due_date, s.supplier_id,
         s.code::text, s.name_en, s.name_ar, r.currency, r.amount_minor, r.pay_by, r.state, r.requested_by,
         r.requested_at, r.as_of_decision_id, erp.supplier_invoice_possible_repeats(i.supplier_invoice_id),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'paid_on', d.paid_on, 'method', d.method, 'reference', d.reference,
                   'repeats_checked', d.repeats_checked,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.payment_request_decision d where d.payment_request_id = r.payment_request_id)
    from erp.payment_request r
    join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    join erp.supplier s on s.supplier_id = r.supplier_id
   where r.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.decide_payment_request(uuid, uuid, text, boolean, text, uuid, timestamptz),
  erp.supplier_invoices_to_pay(uuid),
  erp.get_payment_request(uuid, uuid)
to erp_app;
