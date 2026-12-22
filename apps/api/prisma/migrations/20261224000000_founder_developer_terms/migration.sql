BEGIN;
-- Only trusted eligibility imports can create invitations. No waitlist row reserves inventory.
CREATE TABLE "FounderInvitation" (
  "userId" INTEGER PRIMARY KEY REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "rank" INTEGER UNIQUE NOT NULL CHECK ("rank" > 0),
  "storeHash" TEXT NOT NULL CHECK ("storeHash" ~ '^[a-f0-9]{64}$'),
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "FounderAward" (
  "slot" INTEGER PRIMARY KEY CHECK ("slot" BETWEEN 1 AND 20),
  "userId" INTEGER UNIQUE NOT NULL REFERENCES "FounderInvitation"("userId") ON DELETE RESTRICT ON UPDATE CASCADE,
  "tier" TEXT NOT NULL CHECK ("tier" IN ('starter','growth','enterprise')),
  "cohort" TEXT NOT NULL CHECK ("cohort" IN ('original','revised')),
  "registeredAt" TIMESTAMP(3) NOT NULL,
  "subscriptionId" TEXT UNIQUE,
  "startsAt" TIMESTAMP(3), "endsAt" TIMESTAMP(3), "dueAt" TIMESTAMP(3), "forfeitedAt" TIMESTAMP(3),
  CHECK (("subscriptionId" IS NULL AND "startsAt" IS NULL AND "endsAt" IS NULL AND "dueAt" IS NULL)
      OR ("subscriptionId" IS NOT NULL AND "startsAt" IS NOT NULL AND "endsAt" IS NOT NULL
          AND "dueAt" IS NOT NULL AND "endsAt" = "startsAt" + interval '12 months'))
);
CREATE TABLE "FounderStore" (
  "storeHash" TEXT PRIMARY KEY CHECK ("storeHash" ~ '^[a-f0-9]{64}$'),
  "slot" INTEGER NOT NULL REFERENCES "FounderAward"("slot") ON DELETE RESTRICT ON UPDATE CASCADE
);
ALTER TABLE "DeveloperAccount"
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" IN ('INR','USD')),
  ADD COLUMN "unitMinor" INTEGER NOT NULL DEFAULT 800 CHECK ("unitMinor" > 0),
  ADD UNIQUE ("userId", "currency");
ALTER TABLE "WalletDeposit" DROP CONSTRAINT "WalletDeposit_amountMinor_check",
  DROP CONSTRAINT "WalletDeposit_userId_fkey",
  ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR',
  ADD FOREIGN KEY ("userId","currency") REFERENCES "DeveloperAccount"("userId","currency") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "wallet_minimum" CHECK (("currency"='INR' AND "amountMinor">=100000)
    OR ("currency"='USD' AND "amountMinor">=1000));
ALTER TABLE "DeveloperFundingEvent" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" IN ('INR','USD'));
ALTER TABLE "ApiUsageBill" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'INR' CHECK ("currency" IN ('INR','USD'));

CREATE FUNCTION reject_term_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Immutable billing terms'; END $$;
CREATE TRIGGER fixed_funding BEFORE UPDATE ON "ApiKey" FOR EACH ROW
  WHEN (OLD."fundingMode" IS DISTINCT FROM NEW."fundingMode") EXECUTE FUNCTION reject_term_change();
CREATE TRIGGER fixed_developer_terms BEFORE UPDATE ON "DeveloperAccount" FOR EACH ROW
  WHEN (OLD."currency" <> NEW."currency" OR OLD."unitMinor" <> NEW."unitMinor") EXECUTE FUNCTION reject_term_change();
CREATE TRIGGER fixed_founder_award BEFORE UPDATE ON "FounderAward" FOR EACH ROW
  WHEN (OLD."forfeitedAt" IS NOT NULL OR OLD."slot" <> NEW."slot" OR OLD."tier" <> NEW."tier"
    OR OLD."userId" <> NEW."userId" OR OLD."cohort" <> NEW."cohort" OR OLD."registeredAt" <> NEW."registeredAt"
    OR (OLD."subscriptionId" IS NOT NULL AND (OLD."subscriptionId" IS DISTINCT FROM NEW."subscriptionId"
       OR OLD."startsAt" IS DISTINCT FROM NEW."startsAt" OR OLD."dueAt" > NEW."dueAt")))
  EXECUTE FUNCTION reject_term_change();
COMMIT;
