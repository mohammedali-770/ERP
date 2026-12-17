-- 0150 · Recurring payments on the bell — a request with no invoice is named by its recurring
-- payment's title
--
-- Requirements: FIN-009 · SUP-007 · PRG-014
-- ADR-0065 (proposed) · ADR-0103 · invariants I-6, I-7
--
-- 0055 lets a payment request stand on an occurrence of a recurring payment instead of an
-- invoice, and a payment taken back (0052) name such a request. 0094 (approvals on the bell),
-- kept by 0096 (calendar on the bell), names a payment request's and a payment change's
-- approval line by joining its invoice, an inner join, so a recurring payment's request was told with no approval at all and the console
-- could neither name nor open it (found in review of 0055).
--
-- This migration sorts after 0094 and 0096 on purpose: 0055 sorts before them, so a widening there
-- was overwritten on every build. It recreates 0096's page (0094's with the
-- calendar column), the same in all but those two lines, which now join the invoice and the recurring payment outside and name the line by
-- coalesce(invoice number, recurring payment title).
--
-- A LATER MIGRATION REPLACING erp.list_notifications() KEEPS THESE OUTER JOINS.

drop function erp.list_notifications(uuid, uuid, bigint, integer);

create function erp.list_notifications(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_before_seq  bigint  default null,
  p_limit       integer default 30
)
returns table (
  notification_id uuid, seq bigint, kind text, facility_id uuid, facility_code text, stock_decision_id uuid,
  created_at timestamptz, read_at timestamptz, items jsonb, branch_order jsonb, conversation jsonb, request jsonb,
  approval jsonb, calendar jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'a page holds 1 to 100 notifications'
      using errcode = 'invalid_parameter_value', constraint = 'notification_page_size';
  end if;
  perform erp.sweep_lot_alerts();

  return query
  select n.notification_id, n.seq, n.kind, n.facility_id, f.code::text, n.stock_decision_id, n.created_at, n.read_at,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'item_id', i.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                    'base_unit_key', i.base_unit_key, 'on_hand', x.value ->> 'on_hand')
                    || case when x.value ? 'minimum' then jsonb_build_object('minimum', x.value ->> 'minimum')
                            else '{}'::jsonb end
                    || case when x.value ? 'lot_id' then jsonb_build_object(
                              'lot_id', x.value ->> 'lot_id',
                              'lot_code', (select l.code from erp.stock_lot l where l.lot_id = (x.value ->> 'lot_id')::uuid),
                              'expires_on', x.value ->> 'expires_on')
                            else '{}'::jsonb end
                  order by x.ordinality)
             from jsonb_array_elements(n.data -> 'items') with ordinality as x(value, ordinality)
             join erp.item i on i.item_id = (x.value ->> 'item_id')::uuid), '[]'::jsonb),
         (select jsonb_build_object(
                   'branch_order_id', o.branch_order_id, 'number', o.number,
                   'branch_id', o.branch_id, 'branch_code', b.code,
                   'supplier_id', o.supplier_id, 'supplier_code', s.code)
            from erp.branch_order o
            join erp.facility b on b.facility_id = o.branch_id
            join erp.facility s on s.facility_id = o.supplier_id
           where n.branch_order_decision_id is not null
             and o.branch_order_id = (n.data ->> 'branch_order_id')::uuid),
         (select jsonb_build_object('conversation_id', c.conversation_id, 'subject', c.subject)
            from erp.conversation c
           where c.conversation_id = n.conversation_id),
         (select jsonb_build_object('request_id', r.request_id, 'title', r.title)
            from erp.request_decision d
            join erp.request r on r.request_id = d.request_id
           where d.decision_id = n.request_decision_id),
         coalesce(
           (select jsonb_build_object('record', 'purchase_order', 'id', o.purchase_order_id, 'number', o.number)
              from erp.purchase_order_decision d
              join erp.purchase_order o on o.purchase_order_id = d.purchase_order_id
             where d.decision_id = n.purchase_order_decision_id),
           (select jsonb_build_object('record', 'supplier_invoice', 'id', i.supplier_invoice_id, 'number', i.number)
              from erp.supplier_invoice_decision d
              join erp.supplier_invoice i on i.supplier_invoice_id = d.supplier_invoice_id
             where d.decision_id = n.supplier_invoice_decision_id),
           (select jsonb_build_object('record', 'payment_request', 'id', r.payment_request_id,
                                      'number', coalesce(i.number, rp.title))
              from erp.payment_request_decision d
              join erp.payment_request r on r.payment_request_id = d.payment_request_id
              left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
              left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
             where d.decision_id = n.payment_request_decision_id),
           (select jsonb_build_object('record', 'payment_change', 'id', c.payment_change_id,
                                      'number', coalesce(i.number, rp.title))
              from erp.payment_change_decision d
              join erp.payment_change c on c.payment_change_id = d.payment_change_id
              left join erp.payment_request r on r.payment_request_id = c.payment_request_id
              left join erp.supplier_invoice i on i.supplier_invoice_id = coalesce(c.supplier_invoice_id, r.supplier_invoice_id)
              left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
             where d.decision_id = n.payment_change_decision_id)),
         (select jsonb_build_object('entry_id', e.entry_id, 'title', e.title, 'all_day', e.all_day,
                                    'starts_at', e.starts_at, 'first_day', e.first_day, 'answer', d.answer)
            from erp.calendar_decision d
            join erp.calendar_entry e on e.entry_id = d.entry_id
           where d.decision_id = n.calendar_decision_id)
    from erp.notification n
    left join erp.facility f on f.facility_id = n.facility_id
   where n.recipient_id = p_actor_id
     and n.created_at > now() - interval '90 days'
     and (p_before_seq is null or n.seq < p_before_seq)
     and erp.notification_is_shown_to(p_actor_id, p_facility_id, n)
   order by n.seq desc
   limit p_limit;
end;
$$;

revoke execute on function erp.list_notifications(uuid, uuid, bigint, integer) from public;
grant execute on function erp.list_notifications(uuid, uuid, bigint, integer) to erp_app;
