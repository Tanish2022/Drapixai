CREATE TABLE "ApiUsageBill" (
    "id" TEXT PRIMARY KEY,
    "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "units" INTEGER NOT NULL CHECK ("units" > 0),
    "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" > 0),
    "issuedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paymentId" TEXT UNIQUE,
    "refundedMinor" INTEGER NOT NULL DEFAULT 0 CHECK ("refundedMinor" BETWEEN 0 AND "amountMinor"),
    CHECK ("periodEnd" > "periodStart"),
    CHECK (("paidAt" IS NULL) = ("paymentId" IS NULL)),
    UNIQUE ("userId", "periodStart")
);
CREATE INDEX "ApiUsageBill_issuedAt_periodEnd_idx" ON "ApiUsageBill" ("issuedAt", "periodEnd");
ALTER TABLE "UsageReservation"
    ADD COLUMN "meteredUnitMinor" INTEGER,
    ADD COLUMN "billId" TEXT REFERENCES "ApiUsageBill"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    ALTER COLUMN "quota" DROP NOT NULL,
    ADD CHECK (("meteredUnitMinor" IS NULL AND "quota" IS NOT NULL AND "billId" IS NULL)
        OR ("meteredUnitMinor" IS NOT NULL AND "meteredUnitMinor" > 0 AND "quota" IS NULL AND "kind" = 'tryon'
            AND (("status" = 'committed') = ("billId" IS NOT NULL))));
