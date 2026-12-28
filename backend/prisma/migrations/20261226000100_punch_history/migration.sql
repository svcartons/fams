-- Separate from the active attendance projection. No photo or face descriptor is copied.
CREATE TABLE "PunchHistory" (
  "id" TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  "company_id" INTEGER NOT NULL DEFAULT NULLIF(current_setting('app.company_id', true), '')::int REFERENCES companies(id),
  "eventId" TEXT NOT NULL,
  "clientEventId" TEXT,
  "operation" TEXT NOT NULL,
  "data" JSONB NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PunchHistory_company_id_clientEventId_operation_idx" ON "PunchHistory" ("company_id","clientEventId","operation");
CREATE INDEX "PunchHistory_company_id_eventId_idx" ON "PunchHistory" ("company_id","eventId");
ALTER TABLE "PunchHistory" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PunchHistory" FORCE ROW LEVEL SECURITY;
CREATE POLICY company_only ON "PunchHistory" USING (company_id = NULLIF(current_setting('app.company_id', true), '')::int)
  WITH CHECK (company_id = NULLIF(current_setting('app.company_id', true), '')::int);

CREATE FUNCTION record_punch_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry "AttendanceEvent";
BEGIN
  IF current_setting('app.restoring_company', true) = COALESCE(NEW.company_id, OLD.company_id)::text THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN entry := OLD; ELSE entry := NEW; END IF;
  IF TG_OP = 'INSERT' AND entry."clientEventId" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "PunchHistory" WHERE company_id = entry.company_id AND "clientEventId" = entry."clientEventId" AND operation = 'DELETE'
  ) THEN RAISE EXCEPTION 'Retired punch ID'; END IF;
  INSERT INTO "PunchHistory" (company_id, "eventId", "clientEventId", operation, data)
  VALUES (entry.company_id, entry.id, entry."clientEventId", TG_OP, to_jsonb(entry));
  RETURN entry;
END $$;
CREATE FUNCTION prevent_punch_history_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Punch history is append-only'; END $$;
CREATE TRIGGER punch_history_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON "PunchHistory"
FOR EACH STATEMENT EXECUTE FUNCTION prevent_punch_history_edit();

BEGIN;
LOCK TABLE "AttendanceEvent" IN SHARE ROW EXCLUSIVE MODE;
DO $$
DECLARE tenant INT;
BEGIN
  FOR tenant IN SELECT id FROM companies LOOP
    PERFORM set_config('app.company_id', tenant::text, true);
    INSERT INTO "PunchHistory" (company_id, "eventId", "clientEventId", operation, data)
    SELECT company_id, id, "clientEventId", 'BASELINE', to_jsonb(e) FROM "AttendanceEvent" e WHERE company_id = tenant;
  END LOOP;
END $$;
CREATE TRIGGER punch_history AFTER INSERT OR UPDATE OR DELETE ON "AttendanceEvent"
FOR EACH ROW EXECUTE FUNCTION record_punch_history();
COMMIT;
