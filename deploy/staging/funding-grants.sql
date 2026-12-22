-- Apply as database owner to a NEW, dedicated, non-owner login with no
-- memberships. Keep the worker URL separate from the web process.
BEGIN;
DO $guard$
BEGIN
  IF current_database() NOT IN ('drapixai_staging','drapixai_billing_test')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='drapixai_staging_funding'
       AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
     OR EXISTS (SELECT FROM pg_auth_members WHERE member='drapixai_staging_funding'::regrole)
     OR EXISTS (SELECT FROM pg_class WHERE relowner='drapixai_staging_funding'::regrole)
     OR EXISTS (SELECT FROM pg_database WHERE datdba='drapixai_staging_funding'::regrole)
     OR EXISTS (SELECT FROM pg_namespace WHERE nspowner='drapixai_staging_funding'::regrole)
  THEN RAISE EXCEPTION 'Dedicated staging funding login required'; END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO drapixai_staging_funding',current_database());
END
$guard$;
GRANT USAGE ON SCHEMA public TO drapixai_staging_funding;
GRANT SELECT ("id","customerId","planType") ON public."User" TO drapixai_staging_funding;
GRANT SELECT, INSERT ("userId"), UPDATE ("mandateRevision","mandateValidUntil","fundingBlockedAt","closedAt")
  ON public."DeveloperAccount" TO drapixai_staging_funding;
GRANT SELECT, INSERT ("paymentRef","userId","amountMinor","currency"), UPDATE ("reversedMinor")
  ON public."WalletDeposit" TO drapixai_staging_funding;
GRANT SELECT, INSERT ON public."DeveloperFundingEvent" TO drapixai_staging_funding;
GRANT SELECT ("id","userId","prepaidUnitMinor","status") ON public."UsageReservation" TO drapixai_staging_funding;
GRANT SELECT ("id","userId","paidAt") ON public."ApiUsageBill" TO drapixai_staging_funding;
COMMIT;
