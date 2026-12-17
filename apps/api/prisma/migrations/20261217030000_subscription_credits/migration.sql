CREATE TABLE "SubscriptionCreditPack" (
  "paymentRef" TEXT PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "subscriptionId" TEXT NOT NULL CHECK (length("subscriptionId") > 0),
  "credits" INTEGER NOT NULL CHECK ("credits" >= 80),
  "purchasedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL CHECK ("expiresAt" = "purchasedAt" + INTERVAL '90 days'),
  "voidedAt" TIMESTAMP(3)
);
CREATE INDEX "SubscriptionCreditPack_userId_subscriptionId_expiresAt_idx"
  ON "SubscriptionCreditPack"("userId", "subscriptionId", "expiresAt");
CREATE TABLE "SubscriptionDraw" (
  "packRef" TEXT NOT NULL REFERENCES "SubscriptionCreditPack"("paymentRef") ON DELETE RESTRICT ON UPDATE CASCADE,
  "reservationId" TEXT NOT NULL REFERENCES "UsageReservation"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "credits" INTEGER NOT NULL CHECK ("credits" IN (1,2)),
  PRIMARY KEY ("packRef", "reservationId")
);
CREATE INDEX "SubscriptionDraw_reservationId_idx" ON "SubscriptionDraw"("reservationId");
-- Final cancellation or a change of subscription identity permanently retires
-- old credits. Scheduled cancellations retain them until paid access ends.
CREATE FUNCTION retire_subscription_packs() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."subscriptionId" IS NOT NULL AND (
    NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
    OR NEW."subscriptionStatus" IN ('canceled', 'cancelled', 'expired')
  ) THEN
    UPDATE "SubscriptionCreditPack" SET "voidedAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      WHERE "userId" = OLD.id AND "subscriptionId" = OLD."subscriptionId" AND "voidedAt" IS NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER retire_subscription_packs_on_end AFTER UPDATE OF "subscriptionId", "subscriptionStatus" ON "User"
  FOR EACH ROW EXECUTE FUNCTION retire_subscription_packs();
