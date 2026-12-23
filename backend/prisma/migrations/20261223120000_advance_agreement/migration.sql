CREATE TABLE "AdvanceAgreement" (
    "id" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer,
    "advanceId" TEXT NOT NULL,
    "agreed" BOOLEAN NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "monthlyDeduction" DOUBLE PRECISION,
    "takeFrom" TEXT NOT NULL,
    "totalOwed" DOUBLE PRECISION NOT NULL,
    "language" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION,
    "liveCheck" BOOLEAN NOT NULL,
    "image" TEXT,
    "askedBy" TEXT,
    "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdvanceAgreement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdvanceAgreement_advanceId_idx" ON "AdvanceAgreement"("advanceId");
-- A worker agrees to an advance once, even if the button is pressed on two devices together
CREATE UNIQUE INDEX "AdvanceAgreement_one_yes" ON "AdvanceAgreement"("advanceId") WHERE "agreed";

ALTER TABLE "AdvanceAgreement" ADD CONSTRAINT "AdvanceAgreement_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdvanceAgreement" ADD CONSTRAINT "AdvanceAgreement_company_id_advanceId_fkey" FOREIGN KEY ("company_id", "advanceId") REFERENCES "Advance"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AdvanceAgreement" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdvanceAgreement" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "AdvanceAgreement" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
