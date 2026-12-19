-- Existing balances and mandates remain intact. Only a separate reconciliation
-- role can write funding records. No browser or API role gets those privileges.
ALTER TABLE "DeveloperAccount"
  ADD COLUMN "mandateRevision" INTEGER NOT NULL DEFAULT 0 CHECK ("mandateRevision" >= 0),
  ADD COLUMN "fundingBlockedAt" TIMESTAMP(3),
  ADD COLUMN "closedAt" TIMESTAMP(3);
ALTER TABLE "WalletDeposit" ADD COLUMN "reversedMinor" INTEGER NOT NULL DEFAULT 0
  CHECK ("reversedMinor" BETWEEN 0 AND "amountMinor");
CREATE TABLE "DeveloperFundingEvent" (
  "eventRef" TEXT PRIMARY KEY,
  "operationRef" TEXT NOT NULL UNIQUE,
  "bodyHash" TEXT NOT NULL CHECK ("bodyHash" ~ '^[0-9a-f]{64}$'),
  "userId" INTEGER NOT NULL REFERENCES "DeveloperAccount"("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('deposit','chargeback','closure','refund','mandate','revocation')),
  "amountMinor" INTEGER CHECK ("amountMinor">0),
  "sourceRef" TEXT,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "DeveloperFundingEvent_userId_recordedAt_idx" ON "DeveloperFundingEvent" ("userId","recordedAt");
REVOKE ALL ON TABLE "DeveloperFundingEvent" FROM PUBLIC;
