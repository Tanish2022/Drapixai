BEGIN;

-- A volatile default assigns each existing row its own ID and also covers
-- future inserts by older clients that don't supply the new column.
ALTER TABLE "User"
  ADD COLUMN "customerId" TEXT NOT NULL
    DEFAULT ('DPX-'::text || upper(substr(encode(sha256(uuid_send(gen_random_uuid())), 'hex'::text), 1, 16))),
  ADD CONSTRAINT "User_customerId_format"
    CHECK ("customerId" COLLATE "C" ~ '^DPX-[0-9A-F]{16}$');

CREATE UNIQUE INDEX "User_customerId_key" ON "User" ("customerId");

CREATE FUNCTION drapixai_reject_customer_id_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A DrapixAI customer ID cannot be changed'
    USING ERRCODE = '23514', CONSTRAINT = 'User_customerId_immutable';
END;
$$;

CREATE TRIGGER "User_customerId_immutable"
  BEFORE UPDATE OF "customerId" ON "User" FOR EACH ROW
  WHEN (OLD."customerId" IS DISTINCT FROM NEW."customerId")
  EXECUTE FUNCTION drapixai_reject_customer_id_update();

COMMIT;
