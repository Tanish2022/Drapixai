-- Isolated Oracle staging only. Use a verified direct owner connection and
-- psql -X -v ON_ERROR_STOP=1. No role creation, credentials or cross-DB ACLs.
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
DO $$
BEGIN
  IF current_database() <> 'drapixai_oci_93f05573' THEN
    RAISE EXCEPTION 'Isolated database required';
  END IF;
  IF current_user <> 'neondb_owner' OR session_user <> 'neondb_owner' THEN
    RAISE EXCEPTION 'Direct isolated migration owner required';
  END IF;
  IF current_setting('neon.branch_id', true) IS DISTINCT FROM 'br-wispy-night-a10st2um' THEN
    RAISE EXCEPTION 'Isolated branch required';
  END IF;
  IF to_regrole('drapixai_oci_93f05573_api') IS NULL THEN
    RAISE EXCEPTION 'Isolated runtime role required';
  END IF;
  -- Fingerprint all 31 LF migration files, ordered as name:Prisma checksum
  -- separated by one LF. A new migration requires review of this allowlist.
  LOCK TABLE public._prisma_migrations IN SHARE MODE;
  IF NOT (SELECT count(*) = 31 AND bool_and(finished_at IS NOT NULL AND rolled_back_at IS NULL)
    AND encode(sha256(convert_to(string_agg(migration_name || ':' || checksum, E'\n'
      ORDER BY migration_name COLLATE "C"), 'UTF8')), 'hex') IS NOT DISTINCT FROM
      '91116d75930cdd0b97921177e0ba15af62c233c77277a578fa30566e484625b1'
    FROM public._prisma_migrations) THEN
    RAISE EXCEPTION 'Expected the 31 verified RC1 migrations';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='drapixai_oci_93f05573_api'
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
    OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member='drapixai_oci_93f05573_api'::regrole)
    OR EXISTS (SELECT 1 FROM pg_class WHERE relowner='drapixai_oci_93f05573_api'::regrole)
    OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspowner='drapixai_oci_93f05573_api'::regrole)
    OR EXISTS (SELECT 1 FROM pg_database WHERE datdba='drapixai_oci_93f05573_api'::regrole)
    OR EXISTS (SELECT 1 FROM pg_proc WHERE proowner='drapixai_oci_93f05573_api'::regrole) THEN
    RAISE EXCEPTION 'Unexpected runtime administration, membership or ownership';
  END IF;
END $$;
REVOKE ALL ON DATABASE drapixai_oci_93f05573 FROM PUBLIC;
REVOKE ALL ON DATABASE drapixai_oci_93f05573 FROM drapixai_oci_93f05573_api;
GRANT CONNECT ON DATABASE drapixai_oci_93f05573 TO drapixai_oci_93f05573_api;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM drapixai_oci_93f05573_api;
GRANT USAGE ON SCHEMA public TO drapixai_oci_93f05573_api;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, drapixai_oci_93f05573_api;
-- Explicit release allowlist: a new/unreviewed table must not receive CRUD
-- merely because this provisioning policy is rerun after a migration.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public."User", public."ApiKey", public."ApiIdempotencyRecord",
  public."Usage", public."UsageDaily", public."BillingUsagePeriod",
  public."EmailLog", public."Render", public."TryOnResult", public."TryOnFeedback",
  public."Garment", public."CatalogProduct", public."ShopifyInstallation",
  public."ShopifyTokenLease", public."ShopifySyncRun", public."ShopifyWebhookEvent",
  public."BillingCheckoutAttempt", public."BillingWebhookEvent",
  public."WebhookEndpoint", public."WebhookDelivery", public."CatalogPreparationLease",
  public."ShopifyPreparationJob", public."GarmentMatch", public."WebsiteEvent", public."VerificationCode"
TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT, DELETE ON TABLE public."EmailDeliveryEvent" TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT, UPDATE ON TABLE public."ApiUsageBill", public."UsageReservation" TO drapixai_oci_93f05573_api;
GRANT SELECT ON TABLE public."DeveloperAccount", public."SubscriptionCreditPack", public."WalletDeposit" TO drapixai_oci_93f05573_api;
GRANT INSERT ("userId","currency","unitMinor") ON TABLE public."DeveloperAccount" TO drapixai_oci_93f05573_api;
GRANT SELECT ON public."FounderInvitation" TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT ON public."FounderAward", public."FounderStore" TO drapixai_oci_93f05573_api;
GRANT UPDATE ("subscriptionId","startsAt","endsAt","dueAt","forfeitedAt") ON public."FounderAward" TO drapixai_oci_93f05573_api;
GRANT UPDATE ("voidedAt") ON TABLE public."SubscriptionCreditPack" TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT ON TABLE public."SubscriptionChange" TO drapixai_oci_93f05573_api;
GRANT UPDATE ("status") ON TABLE public."SubscriptionChange" TO drapixai_oci_93f05573_api;
GRANT SELECT ON TABLE public."TopUpOrder" TO drapixai_oci_93f05573_api;
GRANT INSERT ("id","userId","subscriptionId","requestHash","credits","amountMinor","currency","status")
  ON TABLE public."TopUpOrder" TO drapixai_oci_93f05573_api;
GRANT UPDATE ("status","providerOrderId","paymentRef","settledBy") ON TABLE public."TopUpOrder" TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT ON TABLE public."StoreTrialClaim", public."SubscriptionDraw" TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."MerchantAuthenticator" TO drapixai_oci_93f05573_api;
GRANT SELECT, INSERT, UPDATE ON TABLE public."EmailRecipientSuppression" TO drapixai_oci_93f05573_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, drapixai_oci_93f05573_api;
GRANT USAGE, SELECT ON SEQUENCE
  public."User_id_seq", public."AccountTermsAcceptance_id_seq", public."ApiKey_id_seq",
  public."Usage_id_seq", public."UsageDaily_id_seq", public."EmailLog_id_seq",
  public."Render_id_seq", public."TryOnResult_id_seq", public."TryOnFeedback_id_seq",
  public."Garment_id_seq", public."CatalogProduct_id_seq", public."ShopifyInstallation_id_seq",
  public."ShopifySyncRun_id_seq", public."ShopifyWebhookEvent_id_seq", public."GarmentMatch_id_seq",
  public."WebsiteEvent_id_seq", public."SecurityAuditLog_id_seq", public."VerificationCode_id_seq"
TO drapixai_oci_93f05573_api;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, drapixai_oci_93f05573_api;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
-- New tables require a deliberate grant after migration. Future audit/evidence
-- tables must not accidentally inherit broad UPDATE/DELETE access.
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public REVOKE ALL ON TABLES FROM drapixai_oci_93f05573_api;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public REVOKE ALL ON SEQUENCES FROM drapixai_oci_93f05573_api;
-- PostgreSQL's default PUBLIC EXECUTE grant is global within this database;
-- a per-schema REVOKE cannot remove it. This does not affect other databases.
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
REVOKE ALL ON TABLE public."SecurityAuditLog", public."TermsDocument", public."AccountTermsAcceptance" FROM drapixai_oci_93f05573_api;
GRANT SELECT, INSERT ON TABLE public."SecurityAuditLog", public."TermsDocument", public."AccountTermsAcceptance" TO drapixai_oci_93f05573_api;
REVOKE ALL ON TABLE public._prisma_migrations FROM drapixai_oci_93f05573_api;

-- Check effective privileges too, including any pre-existing column grants.
DO $$
DECLARE
  runtime CONSTANT name := 'drapixai_oci_93f05573_api';
  evidence regclass;
BEGIN
  IF has_database_privilege(runtime, current_database(), 'CREATE,TEMP')
    OR has_schema_privilege(runtime, 'public', 'CREATE')
    OR has_any_column_privilege(runtime, 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,REFERENCES')
    OR has_table_privilege(runtime, 'public._prisma_migrations', 'DELETE,TRUNCATE,TRIGGER')
    OR has_any_column_privilege(runtime, 'public."SubscriptionCreditPack"', 'INSERT')
    OR has_column_privilege(runtime, 'public."SubscriptionCreditPack"', 'credits', 'UPDATE')
    OR has_column_privilege(runtime, 'public."DeveloperAccount"', 'approvedLimitMinor', 'UPDATE')
    OR has_column_privilege(runtime, 'public."TopUpOrder"', 'amountMinor', 'UPDATE')
    OR has_any_column_privilege(runtime, 'public."FounderInvitation"', 'INSERT,UPDATE')
    OR has_function_privilege(runtime, 'public.settle_test_pack()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected effective isolated runtime privilege';
  END IF;
  FOREACH evidence IN ARRAY ARRAY['public."SecurityAuditLog"'::regclass,
      'public."TermsDocument"'::regclass, 'public."AccountTermsAcceptance"'::regclass] LOOP
    IF NOT has_table_privilege(runtime, evidence, 'SELECT')
      OR NOT has_table_privilege(runtime, evidence, 'INSERT')
      OR has_any_column_privilege(runtime, evidence, 'UPDATE')
      OR has_table_privilege(runtime, evidence, 'DELETE,TRUNCATE,TRIGGER') THEN
      RAISE EXCEPTION 'Evidence must remain append-only';
    END IF;
  END LOOP;
END $$;
COMMIT;
