ALTER TABLE "PayrollExport" ADD COLUMN "reportSnapshot" TEXT, ADD COLUMN "csvContent" TEXT;

-- Writers share a lock per company. Only close/reopen needs exclusive access.
CREATE FUNCTION payroll_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tenant INT; effective TEXT; old_date TEXT; entry JSONB; prior JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN entry := to_jsonb(OLD); ELSE entry := to_jsonb(NEW); END IF;
  tenant := (entry->>'company_id')::int;
  PERFORM pg_advisory_xact_lock_shared(71861, tenant);
  IF current_setting('app.restoring_company', true) = tenant::text THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME IN ('AttendanceEvent','DailyOverride','LeaveDay') THEN
    -- A punch received after finalization was never included in frozen pay.
    IF TG_TABLE_NAME = 'AttendanceEvent' AND TG_OP = 'DELETE' THEN
      IF 'month_closed' = ANY(string_to_array(COALESCE(OLD."reviewReasons", ''), ',')) AND
         EXISTS (SELECT 1 FROM "PayrollExport" p WHERE p.company_id = tenant AND p.status = 'finalized' AND
           p."finalizedAt" IS NOT NULL AND p."finalizedAt" <= OLD."receivedAt" AND
           (p.period = left(COALESCE(OLD."workDate", to_char(OLD.timestamp + interval '330 minutes','YYYY-MM-DD')), 7) OR
            (length(p.period) = 24 AND COALESCE(OLD."workDate", to_char(OLD.timestamp + interval '330 minutes','YYYY-MM-DD'))
              BETWEEN left(p.period,10) AND right(p.period,10)))) THEN RETURN OLD; END IF;
    END IF;
    IF TG_TABLE_NAME = 'AttendanceEvent' AND TG_OP = 'INSERT' THEN
      IF NEW."reviewStatus" = 'pending' AND 'month_closed' = ANY(string_to_array(COALESCE(NEW."reviewReasons", ''), ',')) THEN RETURN NEW; END IF;
    END IF;
    IF TG_OP = 'UPDATE' THEN
      prior := to_jsonb(OLD);
      IF (entry - 'reviewStatus' - 'reviewReasons') = (prior - 'reviewStatus' - 'reviewReasons') THEN RETURN NEW; END IF;
    END IF;
    effective := COALESCE(entry->>'date',entry->>'workDate',to_char((entry->>'timestamp')::timestamp + interval '330 minutes','YYYY-MM-DD'));
    old_date := COALESCE(prior->>'date',prior->>'workDate',to_char((prior->>'timestamp')::timestamp + interval '330 minutes','YYYY-MM-DD'));
    IF EXISTS (SELECT 1 FROM "PayrollExport" WHERE company_id=tenant AND status='finalized' AND "finalizedAt" IS NOT NULL AND
      (period IN (left(effective,7),left(old_date,7)) OR (length(period)=24 AND
        (effective BETWEEN left(period,10) AND right(period,10) OR old_date BETWEEN left(period,10) AND right(period,10)))))
    THEN RAISE EXCEPTION 'PAYROLL_FINALIZED'; END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE name TEXT;
BEGIN
  FOREACH name IN ARRAY ARRAY['AttendanceEvent','DailyOverride','Worker','SystemSetting','Shift','Advance','AdvanceRepayment','LeaveDay'] LOOP
    EXECUTE format('CREATE TRIGGER payroll_guard BEFORE INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION payroll_write_guard()', name);
  END LOOP;
END $$;
CREATE FUNCTION protect_frozen_payroll() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'finalized' AND current_setting('app.restoring_company', true) IS DISTINCT FROM OLD.company_id::text THEN RAISE EXCEPTION 'PAYROLL_FINALIZED'; END IF;
    RETURN OLD;
  END IF;
  IF OLD."reportSnapshot" IS NOT NULL AND
    (to_jsonb(OLD) - 'status' - 'finalizedAt' - 'finalizedBy') IS DISTINCT FROM
    (to_jsonb(NEW) - 'status' - 'finalizedAt' - 'finalizedBy') THEN
    RAISE EXCEPTION 'Frozen payroll cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_frozen BEFORE UPDATE OR DELETE ON "PayrollExport" FOR EACH ROW EXECUTE FUNCTION protect_frozen_payroll();
