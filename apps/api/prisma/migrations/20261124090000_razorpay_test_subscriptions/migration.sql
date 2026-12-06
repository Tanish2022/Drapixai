-- Preserve existing Stripe attempts. Bind new Razorpay checkouts to the
-- monthly terms the merchant accepted and to evidence of a paid trial.
ALTER TABLE "BillingCheckoutAttempt"
  ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'stripe',
  ADD COLUMN "providerPlanId" TEXT,
  ADD COLUMN "currency" TEXT,
  ADD COLUMN "monthlyAmountMinor" INTEGER,
  ADD COLUMN "billingCycles" INTEGER,
  ADD COLUMN "recurringStartAt" TIMESTAMP(3),
  ADD COLUMN "trialInvoiceId" TEXT,
  ADD COLUMN "trialPaymentId" TEXT,
  ADD COLUMN "renewalInvoiceId" TEXT,
  ADD COLUMN "renewalPaymentId" TEXT,
  ADD COLUMN "syncRevision" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "BillingCheckoutAttempt_trialInvoiceId_key" ON "BillingCheckoutAttempt"("trialInvoiceId");
CREATE UNIQUE INDEX "BillingCheckoutAttempt_trialPaymentId_key" ON "BillingCheckoutAttempt"("trialPaymentId");
-- Razorpay signs the body. A replay can supply a different event-id header.
CREATE UNIQUE INDEX "BillingWebhookEvent_razorpay_signed_body_key" ON "BillingWebhookEvent"("payloadDigest")
  WHERE "id" LIKE 'razorpay:%' AND "payloadDigest" IS NOT NULL;
