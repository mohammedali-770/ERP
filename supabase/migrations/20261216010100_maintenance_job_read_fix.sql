-- 0101 · Maintenance jobs: a job given to nobody is shown to no technician
--
-- Requirements: IAM-006 · AST-004
-- ADR-0110 (proposed), its addendum of 2026-12-16 (step 1 fix)
--
-- Found in review of 0100 (Codex, on PR #148). erp.get_maintenance_job() let a technician who
-- holds no maintenance.jobs read open a job given to them. For a job given to NOBODY — reported
-- and waiting, or cancelled before it was given out — `j.technician_id = p_actor_id` is NULL,
-- not false, and `if not v_seen` does not run for NULL: the definer function answered the job
-- whole, history included, to any technician. 0100 is applied history and is never edited; this
-- replaces the function with the same signature, answering such a job as missing.

create or replace function erp.get_maintenance_job(p_actor_id uuid, p_maintenance_job_id uuid)
returns table (
  maintenance_job_id uuid, job_no bigint, facility_id uuid, facility_code text, facility_name_en text,
  facility_name_ar text, title text, description text, category text, priority text, state text,
  technician_id uuid, technician_name_en text, technician_name_ar text, due_on date, overdue boolean,
  done_by uuid, resolution text, reported_by uuid, reported_by_name_en text, reported_by_name_ar text,
  reported_at timestamptz, as_of_decision_id uuid, history jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j      erp.maintenance_job;
  v_seen boolean;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id;
  v_seen := found;
  if v_seen and not erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id) then
    -- Not a reader there: the technician it is given to, or nobody.
    perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'read', null);
    -- A job given to nobody is nobody's: NULL = actor is NULL, and `if not NULL` never refused.
    v_seen := coalesce(j.technician_id = p_actor_id, false);
  elsif v_seen then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id);
  end if;
  if not v_seen then
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;

  return query
  select j.maintenance_job_id, d.seq, f.facility_id, f.code, f.name_en, f.name_ar, j.title, j.description,
         j.category, j.priority, j.state, j.technician_id, t.full_name_en, t.full_name_ar, j.due_on,
         j.state in ('assigned', 'in_progress') and j.due_on < erp.maintenance_today(), j.done_by, j.resolution,
         j.reported_by, r.full_name_en, r.full_name_ar, j.reported_at, j.as_of_decision_id,
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', h.decision_id, 'kind', h.kind, 'state', h.state, 'priority', h.priority,
                   'technician_id', h.technician_id, 'due_on', h.due_on, 'resolution', h.resolution,
                   'reason', h.reason, 'actor_id', h.actor_id, 'decided_at', h.decided_at)
                 order by h.seq)
            from erp.maintenance_job_decision h where h.maintenance_job_id = j.maintenance_job_id)
    from erp.maintenance_job_decision d
    join erp.facility f on f.facility_id = j.facility_id
    left join erp.person t on t.person_id = j.technician_id
    join erp.person r on r.person_id = j.reported_by
   where d.decision_id = j.reported_decision_id;
end;
$$;

revoke execute on function erp.get_maintenance_job(uuid, uuid) from public;
grant execute on function erp.get_maintenance_job(uuid, uuid) to erp_app;
