-- Make company selection, worker locking and decision reads one ordered database call.
CREATE FUNCTION read_locked_punch_state(tenant_id integer, employee_code text, punch_at timestamp, event_id text)
RETURNS TABLE(worker jsonb, events jsonb, retired boolean, closed_periods jsonb)
LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE found_id text;
BEGIN
  PERFORM set_config('app.company_id', tenant_id::text, true);
  SELECT w.id INTO found_id FROM "Worker" w
    WHERE w.company_id = tenant_id AND w."workerId" = employee_code;
  IF found_id IS NULL THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(found_id));
  PERFORM pg_advisory_xact_lock_shared(71861, tenant_id);
  RETURN QUERY
    SELECT jsonb_build_object('id', w.id, 'employeeCode', w."workerId", 'name', w.name,
      'department', w.department, 'role', w.role, 'isActive', w."isActive", 'shift', to_jsonb(s)),
      COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.timestamp) FROM "AttendanceEvent" e
        WHERE e.company_id = tenant_id AND ((e."workerId" = w.id AND e.timestamp BETWEEN punch_at - interval '48 hours' AND punch_at + interval '24 hours')
          OR (event_id IS NOT NULL AND e."clientEventId" = event_id))), '[]'::jsonb),
      EXISTS(SELECT 1 FROM "PunchHistory" h WHERE h.company_id = tenant_id AND h."clientEventId" = event_id AND h.operation = 'DELETE'),
      COALESCE((SELECT jsonb_agg(p.period) FROM "PayrollExport" p WHERE p.company_id = tenant_id AND p.status = 'finalized' AND p."finalizedAt" IS NOT NULL), '[]'::jsonb)
    FROM "Worker" w LEFT JOIN "Shift" s ON s.id = w."shiftId" AND s.company_id = tenant_id WHERE w.id = found_id AND w.company_id = tenant_id;
END $$;
