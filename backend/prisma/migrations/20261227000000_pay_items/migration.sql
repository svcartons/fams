-- One-off amounts added to, or taken off, one worker's pay for one month
CREATE TABLE "PayItem" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "workerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PayItem_kind" CHECK ("kind" IN ('bonus', 'deduction')),
    CONSTRAINT "PayItem_amount" CHECK ("amount" > 0),
    CONSTRAINT "PayItem_month" CHECK ("month" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);

CREATE INDEX "PayItem_company_id_month_idx" ON "PayItem"("company_id", "month");
CREATE INDEX "PayItem_workerId_idx" ON "PayItem"("workerId");

ALTER TABLE "PayItem" ADD CONSTRAINT "PayItem_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayItem" ADD CONSTRAINT "PayItem_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PayItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayItem" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "PayItem" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);

-- The same rule as attendance: nothing changes in a finalized month, whoever asks
CREATE FUNCTION pay_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tenant INT := COALESCE(NEW.company_id, OLD.company_id);
BEGIN
  PERFORM pg_advisory_xact_lock_shared(71861, tenant);
  IF current_setting('app.restoring_company', true) IS DISTINCT FROM tenant::text AND EXISTS (
    SELECT 1 FROM "PayrollExport" WHERE company_id = tenant AND status = 'finalized' AND "finalizedAt" IS NOT NULL
      AND (period IN (NEW."month", OLD."month") OR (length(period) = 24 AND
        (NEW."month" BETWEEN left(period, 7) AND substr(period, 15, 7) OR OLD."month" BETWEEN left(period, 7) AND substr(period, 15, 7)))))
  THEN RAISE EXCEPTION 'PAYROLL_FINALIZED'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pay_item_guard BEFORE INSERT OR UPDATE OR DELETE ON "PayItem" FOR EACH ROW EXECUTE FUNCTION pay_item_guard();
