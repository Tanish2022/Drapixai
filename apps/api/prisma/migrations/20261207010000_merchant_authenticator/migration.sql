ALTER TABLE "User" ADD COLUMN "merchantMfaEnabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "MerchantAuthenticator" (
    "userId" INTEGER PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "secretCipher" TEXT NOT NULL,
    "lastCounter" BIGINT,
    "recoveryHash" TEXT
);
