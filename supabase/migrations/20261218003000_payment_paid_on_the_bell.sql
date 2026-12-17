-- 0230 · A payment marked paid on the bell — its raiser is told, when someone else marked it
--
-- Requirements: FIN-009 · SUP-007 · PRG-014
-- ADR-0103 (proposed), its A2 addendum · ADR-0061 · ADR-0030 · ADR-0102
--
-- The owner's answer A2 (2026-12-17, decision card): when a payment request is marked paid
-- (0051's erp.mark_payment_request_paid), whoever raised it is told on the bell, as an approval
-- or a rejection already tells them (0094), and never when they marked it paid themselves: the
-- bell never tells anyone what they just did.
--
--   payment_request_paid   the raiser, organisation-wide, when someone else marks it paid
--
-- REFERENCES ONLY (ADR-0030, SUP-007): the row holds the paid decision and the request's id, and
-- names no facility, as every finance line (0094). No amount, way of paying or reference reaches
-- the bell; the page's `approval` column (0094, kept by 0150 and 0190) already names any
-- payment_request_% line's request and number, and notification_names_its_source, the topic
-- (approvals) and notification_is_shown_to read payment_request_% by pattern, so neither the page
-- nor the gate is replaced.
--
-- This migration sorts after 0190 (20261217009000), which last rebuilt notification_kind_is_known,
-- and keeps every kind it named, delivery_loaded included.
--
-- A LATER MIGRATION REPLACING THE KIND CHECK KEEPS payment_request_paid.
--
-- The seed's producers are held off around its inserts, so it tells nobody.

alter table erp.notification drop constraint notification_kind_is_known;
alter table erp.notification add constraint notification_kind_is_known
  check (kind in ('stock_below_zero', 'stock_low', 'lot_due', 'lot_expired',
                  'branch_order_placed', 'branch_order_changed', 'branch_order_approved',
                  'branch_order_rejected', 'branch_order_cancelled', 'branch_order_dispatched',
                  'branch_order_dispatch_reversed', 'branch_order_received', 'branch_order_receipt_reversed',
                  'message_received',
                  'request_given', 'request_handed_on', 'request_due_changed', 'request_done',
                  'request_reopened', 'request_cancelled',
                  'purchase_order_waiting', 'purchase_order_approved', 'purchase_order_rejected',
                  'supplier_invoice_waiting', 'supplier_invoice_approved', 'supplier_invoice_rejected',
                  'payment_request_waiting', 'payment_request_approved', 'payment_request_rejected',
                  'payment_request_paid',
                  'payment_change_waiting', 'payment_change_approved', 'payment_change_rejected',
                  'calendar_invited', 'calendar_changed', 'calendar_cancelled', 'calendar_answered',
                  'delivery_loaded'));

-- ---------------------------------------------------------------------------
-- The producer — 0094's, with the paid branch; granted to nobody
-- ---------------------------------------------------------------------------

create or replace function erp.notify_payment_request_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_raiser uuid;
begin
  if new.kind = 'request_raised' then
    insert into erp.notification (kind, recipient_id, facility_id, payment_request_decision_id, data)
    select 'payment_request_waiting', x, null, new.decision_id,
           jsonb_build_object('payment_request_id', new.payment_request_id)
      from erp.people_permitted('finance.payment_requests', 'approve', null) x
     where x <> new.actor_id;
  elsif new.kind in ('request_approved', 'request_rejected', 'request_paid') then
    select d.actor_id into v_raiser from erp.payment_request_decision d
     where d.payment_request_id = new.payment_request_id and d.kind = 'request_raised';
    if v_raiser is not null and v_raiser <> new.actor_id then
      insert into erp.notification (kind, recipient_id, facility_id, payment_request_decision_id, data)
      values (case new.kind when 'request_approved' then 'payment_request_approved'
                            when 'request_rejected' then 'payment_request_rejected'
                            else 'payment_request_paid' end,
              v_raiser, null, new.decision_id,
              jsonb_build_object('payment_request_id', new.payment_request_id));
    end if;
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;
