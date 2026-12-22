-- A pending domain is a preference, never proof of ownership. Preserve verified
-- stores first. For pending setups recover only an explicitly saved dashboard
-- domain, never a manual key, Shopify installation or developer API scope.
BEGIN;
ALTER TABLE "User" ADD COLUMN "storeDomain" TEXT;
UPDATE "User" AS u
SET "storeDomain" = COALESCE(u."verifiedStoreDomain", (
  SELECT k."domainWhitelist"
  FROM "ApiKey" AS k
  WHERE k."userId" = u.id AND k.kind = 'dashboard'
    AND k."domainWhitelist" NOT IN ('*', '')
  ORDER BY k.id DESC LIMIT 1
))
WHERE u."verifiedStoreDomain" IS NOT NULL OR u."storeVerificationToken" IS NOT NULL;
COMMIT;
