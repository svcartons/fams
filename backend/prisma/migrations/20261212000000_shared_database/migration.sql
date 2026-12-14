-- One shared database for every company (see docs/superpowers/specs/2026-12-11-shared-database-design.md).
-- Everything already here belongs to company 1. Undo: scripts/undo-shared-database.sql

-- Existing rows take company 1 from the column default below
SELECT set_config('app.company_id', '1', false);

-- CreateTable
CREATE TABLE "companies" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "is_first" BOOLEAN NOT NULL DEFAULT false,
    "contact_name" TEXT,
    "mobile" TEXT,
    "answers" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "logins" (
    "username" TEXT NOT NULL,
    "company_id" INTEGER NOT NULL,

    CONSTRAINT "logins_pkey" PRIMARY KEY ("username")
);

-- The company already using FAMS
INSERT INTO "companies" ("id", "name", "status", "is_first") VALUES (1, 'Company 1', 'active', true);
SELECT setval(pg_get_serial_sequence('"companies"', 'id'), 1);

-- DropForeignKey
ALTER TABLE "AttendanceEvent" DROP CONSTRAINT "AttendanceEvent_workerId_fkey";

-- DropForeignKey
ALTER TABLE "DailyOverride" DROP CONSTRAINT "DailyOverride_workerId_fkey";

-- DropForeignKey
ALTER TABLE "ManualCorrection" DROP CONSTRAINT "ManualCorrection_workerId_fkey";

-- DropIndex
DROP INDEX "AttendanceEvent_clientEventId_key";

-- DropIndex
DROP INDEX "AuditLog_createdAt_idx";

-- DropIndex
DROP INDEX "ManualCorrection_status_idx";

-- DropIndex
DROP INDEX "SystemSetting_key_key";

-- DropIndex
DROP INDEX "Worker_isActive_idx";

-- DropIndex
DROP INDEX "Worker_workerId_key";

-- DropIndex
DROP INDEX "User_email_key";

-- AlterTable
ALTER TABLE "AttendanceEvent" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "DailyOverride" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "ManualCorrection" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "MobileTerminal" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "PayrollExport" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "PunchSnapshot" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "Shift" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "SystemSetting" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "Worker" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- CreateIndex
CREATE INDEX "AttendanceEvent_company_id_timestamp_idx" ON "AttendanceEvent"("company_id", "timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceEvent_company_id_clientEventId_key" ON "AttendanceEvent"("company_id", "clientEventId");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceEvent_company_id_id_key" ON "AttendanceEvent"("company_id", "id");

-- CreateIndex
CREATE INDEX "AuditLog_company_id_createdAt_idx" ON "AuditLog"("company_id", "createdAt");

-- CreateIndex
CREATE INDEX "ManualCorrection_company_id_status_idx" ON "ManualCorrection"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MobileTerminal_company_id_id_key" ON "MobileTerminal"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Shift_company_id_id_key" ON "Shift"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SystemSetting_company_id_key_key" ON "SystemSetting"("company_id", "key");

-- CreateIndex
CREATE INDEX "Worker_company_id_isActive_idx" ON "Worker"("company_id", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Worker_company_id_workerId_key" ON "Worker"("company_id", "workerId");

-- CreateIndex
CREATE UNIQUE INDEX "Worker_company_id_id_key" ON "Worker"("company_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "User_company_id_email_key" ON "User"("company_id", "email");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Worker" ADD CONSTRAINT "Worker_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PunchSnapshot" ADD CONSTRAINT "PunchSnapshot_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyOverride" ADD CONSTRAINT "DailyOverride_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyOverride" ADD CONSTRAINT "DailyOverride_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManualCorrection" ADD CONSTRAINT "ManualCorrection_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManualCorrection" ADD CONSTRAINT "ManualCorrection_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemSetting" ADD CONSTRAINT "SystemSetting_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayrollExport" ADD CONSTRAINT "PayrollExport_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileTerminal" ADD CONSTRAINT "MobileTerminal_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logins" ADD CONSTRAINT "logins_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Every existing username signs in to company 1. Fails if two differ only in capitals: fix those first.
INSERT INTO "logins" ("username", "company_id") SELECT lower("username"), 1 FROM "User";

-- Same-company links for optional relations. Prisma cannot express these, so they live here only.
ALTER TABLE "User" ADD CONSTRAINT "User_company_worker_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "Worker" ADD CONSTRAINT "Worker_company_shift_fkey" FOREIGN KEY ("company_id", "shiftId") REFERENCES "Shift"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_company_terminal_fkey" FOREIGN KEY ("company_id", "terminalId") REFERENCES "MobileTerminal"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "PunchSnapshot" ADD CONSTRAINT "PunchSnapshot_company_event_fkey" FOREIGN KEY ("company_id", "eventId") REFERENCES "AttendanceEvent"("company_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Row security: a company sees and writes only its own rows. FORCE applies it to the table owner too.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "User" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "Worker" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Worker" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "Worker" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "AttendanceEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AttendanceEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "AttendanceEvent" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "PunchSnapshot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PunchSnapshot" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "PunchSnapshot" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "DailyOverride" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DailyOverride" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "DailyOverride" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "ManualCorrection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ManualCorrection" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "ManualCorrection" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "AuditLog" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "AuditLog" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "Shift" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Shift" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "Shift" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "SystemSetting" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SystemSetting" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "SystemSetting" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "PayrollExport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PayrollExport" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "PayrollExport" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "MobileTerminal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MobileTerminal" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "MobileTerminal" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);

-- Salary advances: the same company column, same-company links and row security
-- DropForeignKey
ALTER TABLE "Advance" DROP CONSTRAINT "Advance_workerId_fkey";

-- DropForeignKey
ALTER TABLE "AdvanceRepayment" DROP CONSTRAINT "AdvanceRepayment_advanceId_fkey";

-- AlterTable
ALTER TABLE "Advance" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- AlterTable
ALTER TABLE "AdvanceRepayment" ADD COLUMN     "company_id" INTEGER NOT NULL DEFAULT (NULLIF(current_setting('app.company_id'::text, true), ''::text))::integer;

-- CreateIndex
CREATE UNIQUE INDEX "Advance_company_id_id_key" ON "Advance"("company_id", "id");

-- AddForeignKey
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_company_id_workerId_fkey" FOREIGN KEY ("company_id", "workerId") REFERENCES "Worker"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_company_id_advanceId_fkey" FOREIGN KEY ("company_id", "advanceId") REFERENCES "Advance"("company_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Advance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Advance" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "Advance" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);
ALTER TABLE "AdvanceRepayment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AdvanceRepayment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "company_only" ON "AdvanceRepayment" USING ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int) WITH CHECK ("company_id" = NULLIF(current_setting('app.company_id', true), '')::int);

RESET app.company_id;
