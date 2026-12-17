-- A verified address alone must never attach a new Google account to an existing merchant.
ALTER TABLE "User" ADD COLUMN "googleSubjectHash" TEXT;
CREATE UNIQUE INDEX "User_googleSubjectHash_key" ON "User"("googleSubjectHash");
