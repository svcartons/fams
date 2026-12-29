-- A private link to one worker's payslip. Only a hash of the link is kept, so this table opens nothing.
CREATE TABLE "PayslipLink" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "workerId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "wrongTries" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "openedAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PayslipLink_pkey" PRIMARY KEY ("id")
);

-- A new link for the same payslip replaces the old one
CREATE UNIQUE INDEX "PayslipLink_workerId_month_key" ON "PayslipLink"("workerId", "month");
CREATE INDEX "PayslipLink_company_id_month_idx" ON "PayslipLink"("company_id", "month");

ALTER TABLE "PayslipLink" ADD CONSTRAINT "PayslipLink_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PayslipLink" ADD CONSTRAINT "PayslipLink_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PayslipLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayslipLink" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "PayslipLink" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
