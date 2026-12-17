-- 0081 · Taking back a loaded delivery — a dispatcher unloads an order, with its reason kept
--
-- Requirements: INV-014 · IAM-006 · PRG-014
-- ADR-0090 (proposed; answer W5) · invariants I-6, I-7, I-8
--
-- The owner's answer of 2026-12-17 (ADR-0090, W5): a dispatcher may take back an order a driver
-- has already loaded — a van breaks down — and give it to another driver; why is stated and kept.
-- 0080 let only an assigned order be taken back.
--
-- erp.unassign_delivery() keeps its signature, so the edge and the console call it as before:
--   * an ASSIGNED delivery is taken back as 0080 did (delivery_unassigned, a note optional);
--   * a LOADED one is unloaded (delivery_unloaded): the note is its reason and must be stated,
--     and the moment it was loaded is cleared, so the next driver's Loaded is their own;
--   * a DELIVERED one, or one whose order the branch has received, is never taken back.
-- Either way the delivery is unassigned and the board offers it again. Nothing moves stock: the
-- order stays dispatched, as it was.

alter table erp.delivery_decision drop constraint delivery_decision_kind_is_known;
alter table erp.delivery_decision add constraint delivery_decision_kind_is_known
  check (kind in ('delivery_assigned', 'delivery_unassigned', 'delivery_unloaded', 'delivery_loaded',
                  'delivery_delivered'));

alter table erp.delivery_decision drop constraint delivery_decision_shape;
alter table erp.delivery_decision add constraint delivery_decision_shape check (
  case kind
    when 'delivery_assigned' then state = 'assigned' and driver_id is not null and run_date is not null
                                  and stop_no is not null
    else driver_id is null and run_date is null and stop_no is null
         and state = case kind when 'delivery_unassigned' then 'unassigned' when 'delivery_unloaded' then 'unassigned'
                               when 'delivery_loaded' then 'loaded' else 'delivered' end
         and (kind <> 'delivery_unloaded' or note is not null)
  end);

comment on table erp.delivery_decision is
  'Append-only record of who carries each branch order (ADR-0090): assigned to a driver for a day at a stop, unassigned, unloaded with its reason (W5), loaded and delivered; who and when. The position Delivered was checked against is never kept (W1).';

-- A delivery's state now also goes back from loaded to unassigned, by an unloading (W5).
create or replace function erp.delivery_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a delivery is never deleted: it is unassigned, by a decision'
      using errcode = 'restrict_violation', constraint = 'delivery_never_deleted';
  end if;
  if (new.branch_order_id, new.supplier_id, new.branch_id) is distinct from (old.branch_order_id, old.supplier_id, old.branch_id) then
    raise exception 'a delivery stays its order''s'
      using errcode = 'restrict_violation', constraint = 'delivery_fixed';
  end if;
  if not (
       (old.state = 'assigned' and new.state in ('assigned', 'unassigned', 'loaded'))
    or (old.state = 'unassigned' and new.state = 'assigned')
    or (old.state = 'loaded' and new.state in ('delivered', 'unassigned'))
    or (new.state = old.state and new.as_of_decision_id = old.as_of_decision_id)) then
    raise exception 'a delivery does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'delivery_state_moves_forward';
  end if;
  if new.state <> 'assigned'
     and (new.driver_id, new.run_date, new.stop_no, new.assigned_decision_id)
         is distinct from (old.driver_id, old.run_date, old.stop_no, old.assigned_decision_id) then
    raise exception 'a delivery''s driver, day and stop change only by an assignment, before it is loaded'
      using errcode = 'restrict_violation', constraint = 'delivery_run_fixed';
  end if;
  return new;
end;
$$;

-- Taken back from its driver: an assigned one as 0080 did, a loaded one with its reason (W5).
create or replace function erp.unassign_delivery(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
  p_note            text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_at   uuid := erp.branch_order_acting_at(p_facility_id);
  d      erp.delivery;
  o      erp.branch_order;
  v_note text;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'write', v_at);
  perform erp.assert_delivery_decision_is_new(p_decision_id);
  select x.* into d from erp.delivery x
   where x.branch_order_id = p_branch_order_id and (v_at is null or x.supplier_id = v_at)
     for update;
  if not found then
    raise exception 'no delivery of branch order %', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'delivery_exists';
  end if;
  if d.state not in ('assigned', 'loaded') then
    raise exception 'this delivery is %: only an assigned or loaded one is taken back', d.state
      using errcode = 'restrict_violation', constraint = 'delivery_not_assigned';
  end if;
  v_note := erp.delivery_note(p_note);

  if d.state = 'assigned' then
    insert into erp.delivery_decision (decision_id, kind, branch_order_id, supplier_id, branch_id, state, note,
                                       actor_id, decided_at)
    values (p_decision_id, 'delivery_unassigned', d.branch_order_id, d.supplier_id, d.branch_id, 'unassigned',
            v_note, p_actor_id, p_decided_at);
    update erp.delivery set state = 'unassigned', as_of_decision_id = p_decision_id, updated_at = now()
     where branch_order_id = d.branch_order_id;
    return;
  end if;

  -- Loaded (W5): why is stated, and an order its branch has received is not taken back.
  if v_note is null then
    raise exception 'say why a loaded order is taken back'
      using errcode = 'check_violation', constraint = 'delivery_unload_reason_is_stated';
  end if;
  select x.* into o from erp.branch_order x where x.branch_order_id = d.branch_order_id for share;
  if o.state <> 'dispatched' then
    raise exception 'branch order % is %: only an order still on its way is taken back', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'delivery_order_not_on_its_way';
  end if;

  insert into erp.delivery_decision (decision_id, kind, branch_order_id, supplier_id, branch_id, state, note,
                                     actor_id, decided_at)
  values (p_decision_id, 'delivery_unloaded', d.branch_order_id, d.supplier_id, d.branch_id, 'unassigned',
          v_note, p_actor_id, p_decided_at);
  update erp.delivery set state = 'unassigned', loaded_at = null, as_of_decision_id = p_decision_id,
                          updated_at = now()
   where branch_order_id = d.branch_order_id;
end;
$$;
