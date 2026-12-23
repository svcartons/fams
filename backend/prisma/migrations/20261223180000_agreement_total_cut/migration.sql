-- What all of a worker's advances together take back, when they were shown it (more than one advance open)
ALTER TABLE "AdvanceAgreement" ADD COLUMN "cutMonthly" DOUBLE PRECISION;
ALTER TABLE "AdvanceAgreement" ADD COLUMN "cutOnce" DOUBLE PRECISION;
