-- Undoes 20261212000000_shared_database. Refuses when more than one company exists,
-- because the old layout cannot hold them apart. Run as the database owner, then deploy the old code.
BEGIN;

DO $$
BEGIN
  IF (SELECT count(*) FROM "companies") > 1 THEN
    RAISE EXCEPTION 'More than one company exists; restore a backup instead';
  END IF;
END $$;

-- Only company 1 exists here. Re-adding links checks the rows, and row security would hide them from this session.
SET LOCAL app.company_id = '1';

-- Salary advances back to how they were
DROP POLICY "company_only" ON "Advance";
ALTER TABLE "Advance" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "Advance" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "AdvanceRepayment";
ALTER TABLE "AdvanceRepayment" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "AdvanceRepayment" DISABLE ROW LEVEL SECURITY;
ALTER TABLE "AdvanceRepayment" DROP CONSTRAINT "AdvanceRepayment_company_id_advanceId_fkey";
ALTER TABLE "AdvanceRepayment" DROP CONSTRAINT "AdvanceRepayment_company_id_fkey";
ALTER TABLE "Advance" DROP CONSTRAINT "Advance_company_id_workerId_fkey";
ALTER TABLE "Advance" DROP CONSTRAINT "Advance_company_id_fkey";
DROP INDEX "Advance_company_id_id_key";
ALTER TABLE "AdvanceRepayment" DROP COLUMN "company_id";
ALTER TABLE "Advance" DROP COLUMN "company_id";
ALTER TABLE "Advance" ADD CONSTRAINT "Advance_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdvanceRepayment" ADD CONSTRAINT "AdvanceRepayment_advanceId_fkey" FOREIGN KEY ("advanceId") REFERENCES "Advance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP POLICY "company_only" ON "User";
ALTER TABLE "User" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "User" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "Worker";
ALTER TABLE "Worker" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "Worker" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "AttendanceEvent";
ALTER TABLE "AttendanceEvent" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "AttendanceEvent" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "PunchSnapshot";
ALTER TABLE "PunchSnapshot" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "PunchSnapshot" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "DailyOverride";
ALTER TABLE "DailyOverride" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "DailyOverride" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "ManualCorrection";
ALTER TABLE "ManualCorrection" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "ManualCorrection" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "AuditLog";
ALTER TABLE "AuditLog" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "AuditLog" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "Shift";
ALTER TABLE "Shift" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "Shift" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "SystemSetting";
ALTER TABLE "SystemSetting" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "SystemSetting" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "PayrollExport";
ALTER TABLE "PayrollExport" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "PayrollExport" DISABLE ROW LEVEL SECURITY;
DROP POLICY "company_only" ON "MobileTerminal";
ALTER TABLE "MobileTerminal" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "MobileTerminal" DISABLE ROW LEVEL SECURITY;

ALTER TABLE "User" DROP CONSTRAINT "User_company_worker_fkey";
ALTER TABLE "Worker" DROP CONSTRAINT "Worker_company_shift_fkey";
ALTER TABLE "AttendanceEvent" DROP CONSTRAINT "AttendanceEvent_company_terminal_fkey";
ALTER TABLE "PunchSnapshot" DROP CONSTRAINT "PunchSnapshot_company_event_fkey";

-- DropForeignKey
ALTER TABLE "User" DROP CONSTRAINT "User_company_id_fkey";

-- DropForeignKey
ALTER TABLE "Worker" DROP CONSTRAINT "Worker_company_id_fkey";

-- DropForeignKey
ALTER TABLE "AttendanceEvent" DROP CONSTRAINT "AttendanceEvent_company_id_fkey";

-- DropForeignKey
ALTER TABLE "AttendanceEvent" DROP CONSTRAINT "AttendanceEvent_company_id_workerId_fkey";

-- DropForeignKey
ALTER TABLE "PunchSnapshot" DROP CONSTRAINT "PunchSnapshot_company_id_fkey";

-- DropForeignKey
ALTER TABLE "DailyOverride" DROP CONSTRAINT "DailyOverride_company_id_fkey";

-- DropForeignKey
ALTER TABLE "DailyOverride" DROP CONSTRAINT "DailyOverride_company_id_workerId_fkey";

-- DropForeignKey
ALTER TABLE "ManualCorrection" DROP CONSTRAINT "ManualCorrection_company_id_fkey";

-- DropForeignKey
ALTER TABLE "ManualCorrection" DROP CONSTRAINT "ManualCorrection_company_id_workerId_fkey";

-- DropForeignKey
ALTER TABLE "AuditLog" DROP CONSTRAINT "AuditLog_company_id_fkey";

-- DropForeignKey
ALTER TABLE "Shift" DROP CONSTRAINT "Shift_company_id_fkey";

-- DropForeignKey
ALTER TABLE "SystemSetting" DROP CONSTRAINT "SystemSetting_company_id_fkey";

-- DropForeignKey
ALTER TABLE "PayrollExport" DROP CONSTRAINT "PayrollExport_company_id_fkey";

-- DropForeignKey
ALTER TABLE "MobileTerminal" DROP CONSTRAINT "MobileTerminal_company_id_fkey";

-- DropForeignKey
ALTER TABLE "logins" DROP CONSTRAINT "logins_company_id_fkey";

-- DropIndex
DROP INDEX "Worker_company_id_isActive_idx";

-- DropIndex
DROP INDEX "Worker_company_id_workerId_key";

-- DropIndex
DROP INDEX "Worker_company_id_id_key";

-- DropIndex
DROP INDEX "User_company_id_email_key";

-- DropIndex
DROP INDEX "AttendanceEvent_company_id_timestamp_idx";

-- DropIndex
DROP INDEX "AttendanceEvent_company_id_clientEventId_key";

-- DropIndex
DROP INDEX "AttendanceEvent_company_id_id_key";

-- DropIndex
DROP INDEX "ManualCorrection_company_id_status_idx";

-- DropIndex
DROP INDEX "AuditLog_company_id_createdAt_idx";

-- DropIndex
DROP INDEX "Shift_company_id_id_key";

-- DropIndex
DROP INDEX "SystemSetting_company_id_key_key";

-- DropIndex
DROP INDEX "MobileTerminal_company_id_id_key";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "Worker" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "AttendanceEvent" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "PunchSnapshot" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "DailyOverride" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "ManualCorrection" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "AuditLog" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "Shift" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "SystemSetting" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "PayrollExport" DROP COLUMN "company_id";

-- AlterTable
ALTER TABLE "MobileTerminal" DROP COLUMN "company_id";

-- DropTable
DROP TABLE "companies";

-- DropTable
DROP TABLE "logins";

-- CreateIndex
CREATE UNIQUE INDEX "Worker_workerId_key" ON "Worker"("workerId");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Worker_isActive_idx" ON "Worker"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AttendanceEvent_clientEventId_key" ON "AttendanceEvent"("clientEventId");

-- CreateIndex
CREATE INDEX "ManualCorrection_status_idx" ON "ManualCorrection"("status");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SystemSetting_key_key" ON "SystemSetting"("key");

-- AddForeignKey
ALTER TABLE "AttendanceEvent" ADD CONSTRAINT "AttendanceEvent_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyOverride" ADD CONSTRAINT "DailyOverride_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManualCorrection" ADD CONSTRAINT "ManualCorrection_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Worker"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261212000000_shared_database';

COMMIT;
