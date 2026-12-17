-- Existing settled usage and invoice amounts remain unchanged.
ALTER TABLE "ApiKey"
  ADD COLUMN "missedDeliveries" INTEGER NOT NULL DEFAULT 0 CHECK ("missedDeliveries" >= 0),
  ADD COLUMN "deliveryPausedAt" TIMESTAMP(3);
ALTER TABLE "UsageReservation"
  ADD COLUMN "deliveryProof" TEXT,
  ADD COLUMN "deliveryDue" TIMESTAMP(3),
  ADD CONSTRAINT "delivery_proof_shape" CHECK (
    ("deliveryProof" IS NULL AND "deliveryDue" IS NULL)
    OR ("deliveryProof" IS NOT NULL AND "deliveryProof" ~ '^[0-9a-f]{64}$'
      AND "deliveryDue" IS NOT NULL AND "tryOnResultId" IS NOT NULL AND "kind" = 'tryon')
  );
CREATE INDEX "UsageReservation_deliveryDue_status_idx" ON "UsageReservation" ("deliveryDue","status");
