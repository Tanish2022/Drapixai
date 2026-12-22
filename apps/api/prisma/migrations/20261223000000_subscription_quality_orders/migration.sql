BEGIN;
ALTER TABLE "User" ADD COLUMN "subscriptionQuality" TEXT NOT NULL DEFAULT 'standard' CHECK ("subscriptionQuality" IN ('standard','hd'));
ALTER TABLE "BillingCheckoutAttempt" ADD COLUMN "quality" TEXT NOT NULL DEFAULT 'standard' CHECK ("quality" IN ('standard','hd'));
ALTER TABLE "UsageReservation" ADD COLUMN "quality" TEXT NOT NULL DEFAULT 'standard' CHECK ("quality" IN ('standard','hd'));
ALTER TABLE "SubscriptionCreditPack" ADD COLUMN "sequence" SERIAL NOT NULL UNIQUE;
CREATE TABLE "SubscriptionChange" (
  "id" TEXT PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "subscriptionId" TEXT NOT NULL,
  "effectiveAt" TIMESTAMP(3) NOT NULL,
  "plan" TEXT NOT NULL CHECK ("plan" IN ('starter','growth')),
  "quality" TEXT NOT NULL CHECK ("quality" IN ('standard','hd')),
  "providerPlanId" TEXT NOT NULL,
  "currency" TEXT NOT NULL CHECK ("currency" IN ('INR','USD')),
  "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" > 0),
  "requestHash" TEXT NOT NULL,
  "status" TEXT NOT NULL CHECK ("status" IN ('submitting','scheduled','applied','cancelled','reconcile','rejected')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("userId","requestHash"), UNIQUE ("subscriptionId","effectiveAt")
);
CREATE TABLE "TopUpOrder" (
  "id" TEXT PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "subscriptionId" TEXT NOT NULL,
  "requestHash" TEXT NOT NULL,
  "providerOrderId" TEXT UNIQUE,
  "settledBy" TEXT UNIQUE,
  "paymentRef" TEXT UNIQUE,
  "credits" INTEGER NOT NULL CHECK ("credits" >= 80),
  "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" > 0),
  "currency" TEXT NOT NULL CHECK ("currency" IN ('INR','USD')),
  "status" TEXT NOT NULL CHECK ("status" IN ('creating','created','reconcile','paid','refunded','forfeited')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("userId","requestHash")
);
CREATE INDEX "TopUpOrder_userId_createdAt_idx" ON "TopUpOrder"("userId","createdAt");
-- Runtime cannot insert a pack directly. Derive the grant from the original
-- order and one processed test receipt, inside the webhook transaction.
CREATE FUNCTION public.settle_test_pack() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE captured TIMESTAMP(3);
        cutoff TIMESTAMP(3);
BEGIN
  IF NEW.status <> 'paid' OR OLD.status = 'paid' THEN RETURN NEW; END IF;
  IF OLD.status NOT IN ('creating','created','reconcile') OR NEW."paymentRef" IS NULL
    OR NEW."providerOrderId" IS NULL OR OLD."paymentRef" IS NOT NULL
    OR (OLD."providerOrderId" IS NOT NULL AND OLD."providerOrderId" <> NEW."providerOrderId")
    THEN RAISE EXCEPTION 'Invalid payment transition'; END IF;
  SELECT e."providerCreatedAt" INTO STRICT captured FROM public."BillingWebhookEvent" e
    WHERE e.id = NEW."settledBy" AND e.status = 'processed' AND NOT e.livemode
      AND e.type IN ('order.paid','payment.captured') AND e."payloadDigest" IS NOT NULL;
  SELECT CASE WHEN u."subscriptionStatus" = 'non_renewing' THEN u."subscriptionCurrentPeriodEndsAt" END
    INTO STRICT cutoff FROM public."User" u WHERE u.id = OLD."userId"
      AND u."subscriptionProvider" = 'razorpay' AND u."subscriptionId" = OLD."subscriptionId"
      AND u."subscriptionStatus" IN ('active','non_renewing')
      AND u."subscriptionCurrentPeriodEndsAt" > (clock_timestamp() AT TIME ZONE 'UTC');
  INSERT INTO public."SubscriptionCreditPack" ("paymentRef","userId","subscriptionId",credits,"purchasedAt","expiresAt","voidedAt")
    VALUES (NEW."paymentRef", OLD."userId", OLD."subscriptionId", OLD.credits, captured, captured + interval '90 days', cutoff);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.settle_test_pack() FROM PUBLIC;
CREATE TRIGGER settle_test_pack AFTER UPDATE OF status ON "TopUpOrder"
  FOR EACH ROW EXECUTE FUNCTION public.settle_test_pack();
-- Freeze the paid-through cutoff even when a cancelled mandate emits no
-- further events. A later status change cannot resurrect these credits.
CREATE OR REPLACE FUNCTION retire_subscription_packs() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cutoff TIMESTAMP(3);
BEGIN
  IF OLD."subscriptionId" IS NULL THEN RETURN NEW; END IF;
  IF NEW."subscriptionId" IS DISTINCT FROM OLD."subscriptionId"
     OR NEW."subscriptionStatus" IN ('canceled','cancelled','expired') THEN
    cutoff := CURRENT_TIMESTAMP AT TIME ZONE 'UTC';
  ELSIF NEW."subscriptionStatus" = 'non_renewing' THEN
    cutoff := COALESCE(NEW."subscriptionCurrentPeriodEndsAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  ELSE RETURN NEW;
  END IF;
  UPDATE "SubscriptionCreditPack" SET "voidedAt" = cutoff
    WHERE "userId" = OLD.id AND "subscriptionId" = OLD."subscriptionId"
      AND ("voidedAt" IS NULL OR "voidedAt" > cutoff);
  UPDATE "SubscriptionChange" SET status = 'cancelled'
    WHERE "userId" = OLD.id AND "subscriptionId" = OLD."subscriptionId"
      AND status IN ('scheduled','submitting','reconcile');
  RETURN NEW;
END $$;
UPDATE "SubscriptionCreditPack" p SET "voidedAt" = COALESCE(u."subscriptionCurrentPeriodEndsAt", CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
  FROM "User" u WHERE u.id = p."userId" AND u."subscriptionId" = p."subscriptionId"
    AND u."subscriptionStatus" = 'non_renewing' AND p."voidedAt" IS NULL;
COMMIT;
