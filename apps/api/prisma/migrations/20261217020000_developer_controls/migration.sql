-- INR minor units only. Account controls are set by trusted payment reconciliation.
CREATE TABLE "DeveloperAccount" (
  "userId" INTEGER PRIMARY KEY REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "mandateValidUntil" TIMESTAMP(3),
  "approvedLimitMinor" INTEGER NOT NULL DEFAULT 0 CHECK ("approvedLimitMinor" >= 0)
);
CREATE TABLE "WalletDeposit" (
  "paymentRef" TEXT PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES "DeveloperAccount"("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" >= 100000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WalletDeposit_userId_idx" ON "WalletDeposit" ("userId");
ALTER TABLE "ApiKey"
  ADD COLUMN "fundingMode" TEXT, ADD COLUMN "monthlyLimitMinor" INTEGER, ADD COLUMN "serviceQuality" TEXT,
  ADD CONSTRAINT "developer_key_terms" CHECK (
    ("fundingMode" IS NULL AND "monthlyLimitMinor" IS NULL AND "serviceQuality" IS NULL)
    OR ("kind" = 'manual' AND "fundingMode" IS NOT NULL AND "fundingMode" IN ('prepaid','postpaid')
      AND "serviceQuality" IS NOT NULL AND "serviceQuality" IN ('standard','hd')
      AND "monthlyLimitMinor" IS NOT NULL AND "monthlyLimitMinor" >= 0)
  );
-- Resolve PostgreSQL's generated name for the previous two-source constraint.
DO $$
DECLARE previous_check TEXT;
BEGIN
  SELECT conname INTO STRICT previous_check FROM pg_constraint
    WHERE conrelid = '"UsageReservation"'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%meteredUnitMinor%' AND pg_get_constraintdef(oid) LIKE '%billId%';
  EXECUTE format('ALTER TABLE "UsageReservation" DROP CONSTRAINT %I', previous_check);
  ALTER TABLE "UsageReservation" ADD COLUMN "prepaidUnitMinor" INTEGER,
    ADD CONSTRAINT "one_funding_source" CHECK (
      ("meteredUnitMinor" IS NULL AND "prepaidUnitMinor" IS NULL AND "quota" IS NOT NULL AND "billId" IS NULL)
      OR ("kind"='tryon' AND "quota" IS NULL AND (
        ("prepaidUnitMinor" IS NOT NULL AND "prepaidUnitMinor">0 AND "meteredUnitMinor" IS NULL AND "billId" IS NULL)
        OR ("prepaidUnitMinor" IS NULL AND "meteredUnitMinor" IS NOT NULL AND "meteredUnitMinor">0
          AND (("status"='committed') = ("billId" IS NOT NULL))))));
END $$;
CREATE INDEX "UsageReservation_apiKeyId_status_settledAt_idx" ON "UsageReservation" ("apiKeyId","status","settledAt");
