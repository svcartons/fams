CREATE TABLE "FestivalPlan" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "name" TEXT NOT NULL,
    "askFrom" TEXT NOT NULL,
    "closedFrom" TEXT NOT NULL,
    "closedTo" TEXT NOT NULL,
    "needed" INTEGER NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    CONSTRAINT "FestivalPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FestivalAnswer" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "planId" TEXT NOT NULL,
    "workerId" TEXT NOT NULL,
    "going" BOOLEAN NOT NULL,
    "lastDay" TEXT,
    "backDay" TEXT,
    "updatedBy" TEXT,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FestivalAnswer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FestivalPlan_company_id_id_key" ON "FestivalPlan"("company_id", "id");
CREATE UNIQUE INDEX "FestivalAnswer_planId_workerId_key" ON "FestivalAnswer"("planId", "workerId");
CREATE INDEX "FestivalAnswer_workerId_idx" ON "FestivalAnswer"("workerId");
-- One running plan per company, even if two people press Start together
CREATE UNIQUE INDEX "FestivalPlan_one_running" ON "FestivalPlan"("company_id") WHERE "endedAt" IS NULL;

ALTER TABLE "FestivalPlan" ADD CONSTRAINT "FestivalPlan_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FestivalAnswer" ADD CONSTRAINT "FestivalAnswer_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FestivalAnswer" ADD CONSTRAINT "FestivalAnswer_company_id_planId_fkey" FOREIGN KEY ("company_id", "planId") REFERENCES "FestivalPlan"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FestivalAnswer" ADD CONSTRAINT "FestivalAnswer_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FestivalPlan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FestivalPlan" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "FestivalPlan" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "FestivalAnswer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FestivalAnswer" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "FestivalAnswer" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
