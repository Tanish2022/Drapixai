-- Historical timestamps may have come from Shopify or a different domain.
-- Preserve them for review. Require fresh origin-specific proof before access.
ALTER TABLE "User" ADD COLUMN "verifiedStoreDomain" TEXT;
CREATE UNIQUE INDEX "User_verifiedStoreDomain_key" ON "User"("verifiedStoreDomain");

CREATE TABLE "StoreTrialClaim" (
  "storeHash" TEXT NOT NULL CHECK ("storeHash" ~ '^[0-9a-f]{64}$'),
  "attemptId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("storeHash", "attemptId")
);
CREATE INDEX "StoreTrialClaim_attemptId_idx" ON "StoreTrialClaim"("attemptId");
