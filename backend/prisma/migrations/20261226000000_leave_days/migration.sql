CREATE TABLE "LeaveDay" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "workerId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "size" DOUBLE PRECISION NOT NULL,
    "paid" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveDay_pkey" PRIMARY KEY ("id"),
    -- A full or a half day, of which none, half or all is paid
    CONSTRAINT "LeaveDay_size" CHECK ("size" IN (0.5, 1)),
    CONSTRAINT "LeaveDay_paid" CHECK ("paid" IN (0, 0.5, 1) AND "paid" <= "size"),
    CONSTRAINT "LeaveDay_date" CHECK ("date" ~ '^\d{4}-\d{2}-\d{2}$')
);

-- One leave a day for each worker, even if the button is pressed on two devices together
CREATE UNIQUE INDEX "LeaveDay_workerId_date_key" ON "LeaveDay"("workerId", "date");
CREATE INDEX "LeaveDay_company_id_date_idx" ON "LeaveDay"("company_id", "date");

ALTER TABLE "LeaveDay" ADD CONSTRAINT "LeaveDay_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeaveDay" ADD CONSTRAINT "LeaveDay_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LeaveDay" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LeaveDay" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "LeaveDay" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);

-- Holidays are paid up to the day a worker left. Unknown for workers removed before this.
ALTER TABLE "Worker" ADD COLUMN "leftOn" TEXT;
