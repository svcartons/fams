-- AlterTable
ALTER TABLE "AttendanceEvent" ADD COLUMN     "livenessAttempts" INTEGER,
ADD COLUMN     "reviewReasons" TEXT,
ADD COLUMN     "reviewStatus" TEXT NOT NULL DEFAULT 'none';

-- CreateTable
CREATE TABLE "PunchSnapshot" (
    "id" TEXT NOT NULL,
    "eventId" TEXT,
    "workerId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "image" TEXT NOT NULL,
    "deviceIp" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PunchSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PunchSnapshot_eventId_key" ON "PunchSnapshot"("eventId");

-- CreateIndex
CREATE INDEX "PunchSnapshot_workerId_takenAt_idx" ON "PunchSnapshot"("workerId", "takenAt");

-- CreateIndex
CREATE INDEX "PunchSnapshot_createdAt_idx" ON "PunchSnapshot"("createdAt");

-- CreateIndex
CREATE INDEX "AttendanceEvent_reviewStatus_idx" ON "AttendanceEvent"("reviewStatus");

-- AddForeignKey
ALTER TABLE "PunchSnapshot" ADD CONSTRAINT "PunchSnapshot_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "AttendanceEvent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

