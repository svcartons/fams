-- What was confirmed about a worker: consent to face scanning, 18 or older, and that an ID card was seen.
-- Never the ID number, a picture of the card, the date of birth or the address.
CREATE TABLE "WorkerCheck" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "workerId" TEXT NOT NULL,
    "agreedOn" TEXT,
    "agreedBy" TEXT,
    "agreedAt" TIMESTAMP(3),
    "adult" BOOLEAN NOT NULL DEFAULT false,
    "idType" TEXT,
    "idCheckedBy" TEXT,
    "idCheckedAt" TIMESTAMP(3),
    CONSTRAINT "WorkerCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WorkerCheck_agreedOn" CHECK ("agreedOn" IS NULL OR ("adult" AND "agreedOn" ~ '^\d{4}-\d{2}-\d{2}$')),
    CONSTRAINT "WorkerCheck_idType" CHECK ("idType" IS NULL OR "idType" IN ('aadhaar', 'voter', 'driving', 'other'))
);

CREATE UNIQUE INDEX "WorkerCheck_company_id_workerId_key" ON "WorkerCheck"("company_id", "workerId");

ALTER TABLE "WorkerCheck" ADD CONSTRAINT "WorkerCheck_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WorkerCheck" ADD CONSTRAINT "WorkerCheck_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "WorkerCheck" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "WorkerCheck" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "WorkerCheck" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
