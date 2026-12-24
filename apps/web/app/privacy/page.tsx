import type { Metadata } from 'next';
import { DISCOVERY_PAGES } from '@/app/lib/discovery-pages';
import { BUSINESS_DETAILS } from '@/app/lib/business-details';
import LegalPage from '@/app/components/LegalPage';
import GrievanceContact from '@/app/components/GrievanceContact';

export const metadata: Metadata = DISCOVERY_PAGES['/privacy'];

export default function PrivacyPage() {
  return (
    <LegalPage
      eyebrow="Privacy Policy"
      title="Privacy Policy"
      updatedLabel="Notice updated December 25, 2026 · Shopper photo consent version 2026-10-18"
      summary="This policy explains what information DrapixAI collects when merchants and shoppers use virtual try-on, how we use it, and how we protect it."
      sections={[
        {
          heading: 'Who Operates DrapixAI',
          body: [
            `DrapixAI is operated by ${BUSINESS_DETAILS.legalName}, registered in India with limited liability (LLPIN ${BUSINESS_DETAILS.llpin}).`,
            <GrievanceContact key="grievance" />,
          ],
        },
        {
          heading: 'Information We Collect',
          body: [
            'For a merchant workspace we process the account email, brand or company name, protected authentication credentials, selected plan, usage records and messages you send us. We assign a Customer ID. If you add a phone number or store domain, we use those details for your account and store setup. We store a password hash. If you enable two-factor authentication, we store an encrypted authenticator secret and recovery-code hashes. Hosted checkout providers process payment details; do not send payment-card numbers to support.',
            'For billing we keep the plan or usage period, bill or invoice reference, payment-provider references, billable units, amount and status. We use these records to calculate charges and resolve disputes. A successful pay-as-you-go try-on can count towards the merchant’s monthly API bill.',
            'For security and account terms we record events such as sign-in and key changes, agreement version and acceptance time. Some security records contain a hashed IP address. The on-page support assistant matches questions in your browser. If you email support, we receive the information you include in that email.',
            'The current preview requires an adult shopper and an adult photo. We record the adult declaration with the permission decision. Under-18 access is closed while guardian verification is pending.',
            'When shoppers use try-on features, DrapixAI transiently processes the submitted person photo and generated preview only to complete that requested try-on. We also process the selected product, the permission decision, result status, timing and any feedback you submit about the preview. Merchants supply garment images and product mappings for their catalogs.',
            'When you download or share a try-on through our storefront widget, your browser adds a visible AI disclosure and file metadata naming DrapixAI, the generation method and an export identifier. This metadata does not include your name, store account or original photo details. The recipient or sharing service may keep or change your exported copy.',
          ],
        },
        {
          heading: 'How We Use Information',
          body: [
            'We use collected information to provide the service, authenticate users, generate try-on results, monitor platform reliability, prevent abuse, and communicate about accounts, billing, and support.',
            'We may use metadata that does not contain shopper photos, such as latency, quality scores, warning codes, and aggregate feature usage, to improve reliability and infrastructure planning. Shopper photos and generated previews are never used to train DrapixAI or third-party AI models.',
          ],
        },
        {
          heading: 'Shopify Store Data',
          body: [
            'When a merchant installs the DrapixAI Shopify app, DrapixAI processes the shop domain, store name, primary storefront domain, app installation metadata, product and variant identifiers, product titles and types, and product garment images. The integration is designed to request read_products for catalog access and write_app_proxy for its storefront connection; it does not request Shopify customer, order, payment, or checkout data.',
            'Shopify product data is used only to synchronize the merchant catalog, prepare and review garment caches, map approved products to try-on assets, and operate the storefront try-on block. Storefront API keys are restricted to the merchant verified domain.',
            'Shopify adds request metadata to signed storefront-proxy requests, which can include a customer identifier for a signed-in shopper. DrapixAI validates the request signature and uses the shop and product identifiers for the widget; it does not store that Shopify customer identifier.',
            'The Shopify integration is optional and requires a merchant installation. On an uninstall notification, access is disabled. On a shop-redact request, Shopify-origin catalog records, garment caches, mappings, stored garment assets and installation data are removed. Storefront credentials are revoked and store-identifying fields are redacted; minimum key references may remain for historical billing, usage or unsettled quota accounting. This is not a promise to erase every financial or security record.',
          ],
        },
        {
          heading: 'Storage, Security, and Retention',
          body: [
            'The service is designed to restrict access, protect authenticated sessions, redact sensitive application logs and use private temporary processing space. These safeguards do not make any online service risk-free. Do not submit sensitive documents or unrelated personal information in a try-on image.',
            'The current try-on design uses memory and private temporary files instead of a persistent shopper-image library. Normal completion and failure paths clean up temporary files. Interrupted-job cleanup uses a 15-minute file-age threshold; scheduled checks, activity, restart and service availability affect when cleanup actually runs. Fifteen minutes is not a guaranteed deletion deadline, and a photo you download remains under your own control. Image bytes and base64 payloads are excluded from application logs.',
            'DrapixAI retains metadata-only consent, security, billing, quality, and audit records without shopper image content. Brand garment assets and confirmed product mappings are retained while the brand account uses DrapixAI so approved try-on caches can operate. Shopper photos and generated previews are never used for model training.',
          ],
        },
        {
          heading: 'Optional Analytics and External Media',
          body: [
            'Optional website analytics is off until you choose Accept analytics. It records a random browser identifier, public page names and a limited set of interaction labels; it does not need your account email, full referring URL, page title, form contents or photo. Private workspace and authentication pages are excluded from this website analytics path.',
            'In Customize, you may separately allow speed measurement on future homepage visits. Your browser sends only the metric name and a coarse rating for loading, interaction or layout stability. The API counts those ratings without a visitor ID, account ID or page URL. Turn the choice off at any time.',
            'Use Cookie preferences to reject or withdraw optional analytics without losing core service access. Withdrawal stops subsequent events and removes the browser identifier when storage is writable; it does not automatically erase earlier server records. Read /cookies for storage names, durations and choices.',
            'An external demo video connects to its displayed provider only after you choose Load external video. That provider receives connection data such as your IP address and browser details and may use its own storage. Loading a video is optional and separate from analytics consent.',
          ],
        },
        {
          heading: 'Subprocessor Register and Other Providers',
          body: [
            'These providers support private staging or the features described below. A region identifies a configured service location. Support, backups and onward processing may involve other countries. Some providers may act independently for their own purposes.',
            <><strong>Oracle Cloud Infrastructure</strong> — Mumbai, India. Hosts the staging website and API and handles network traffic and service logs.</>,
            <><strong>Amazon Web Services S3 and KMS</strong> — Mumbai, India (ap-south-1). Stores encrypted archives and manages encryption keys. Merchant asset storage is planned in this region.</>,
            <><strong>Neon PostgreSQL</strong> — Singapore (AWS ap-southeast-1) for staging. Stores account, store, consent, usage, billing and audit records. This involves processing outside India.</>,
            <><strong>Google OAuth</strong> — optional sign-in. Google handles authentication and returns permitted account information, including your email. Processing may occur internationally. Specific locations are under review.</>,
            <><strong>Razorpay</strong> — India. Hosted checkout and payment processing, including transaction and subscription references. Staging uses test mode.</>,
            <><strong>Shopify</strong> — optional merchant integration for the catalog and storefront data described above. Processing may occur internationally depending on the merchant’s Shopify services.</>,
            <><strong>Resend and Zoho Mail</strong> — Resend delivers transactional messages and reports delivery events. Zoho Mail handles support correspondence. Email processing locations remain under review.</>,
            'Before commercial deployment, legal counsel must confirm the final production regions, provider roles, data processing agreements (DPAs) and international transfer safeguards. Sign-off is pending. Contact us for the current arrangements before sharing production customer data.',
          ],
        },
        {
          heading: 'Your Rights and Contact',
          body: [
            'Depending on your location, you may have rights to access, correct, delete, or restrict certain personal information. You may also have the right to object, request a portable copy of your data, or complain to your local data protection authority.',
            'For access, correction, deletion, withdrawal or a privacy grievance, contact support@drapixai.com with a brief description and an account reference only if needed. We may need proportionate identity or merchant-authority checks; do not send a photo ID or shopper image by default. Financial, security or legal obligations may limit erasure and should be explained in the response.',
            'For a try-on embedded in a merchant store, contact that merchant as well: it controls its storefront and may hold separate records. Legal operator and business-contact information is published on /contact. Support requests can be sent to support@drapixai.com.',
          ],
        },
      ]}
    />
  );
}
