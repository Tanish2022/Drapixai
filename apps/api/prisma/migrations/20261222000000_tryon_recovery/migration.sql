-- Existing dispatched jobs have no reliable worker reference. Leave them for operator review.
ALTER TABLE "UsageReservation"
  ADD COLUMN "recoveryKey" TEXT,
  ADD COLUMN "requestDigest" TEXT,
  ADD COLUMN "recoveryProduct" TEXT,
  ADD COLUMN "leaseToken" TEXT,
  ADD COLUMN "transportAt" TIMESTAMP(3),
  ADD COLUMN "terminalAt" TIMESTAMP(3),
  ADD COLUMN "slotClearedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "UsageReservation_recoveryKey_key" ON "UsageReservation" ("recoveryKey");
CREATE UNIQUE INDEX "UsageReservation_leaseToken_key" ON "UsageReservation" ("leaseToken");
CREATE INDEX "UsageReservation_slotClearedAt_admittedAt_idx" ON "UsageReservation" ("slotClearedAt", "admittedAt");
