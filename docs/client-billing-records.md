# Client and billing records

Owner decision, 22 October 2026: retain client IDs, plan details and merchant
company details in the application database and a private Google Sheet.

The database is authoritative. The sheet is a restricted operational reporting
copy and must never grant service access or initiate charges based on cell edits.

DrapixAI has a Razorpay Test Mode integration for configured billing sandboxes.
Public enrollment is closed. A complete provider checkout and delivery of a trial
invoice still need verification. See the [billing security runbook](billing-security-runbook.md).

## Prepared sheet

[DrapixAI Client and Subscription Register](https://docs.google.com/spreadsheets/d/1hsLTQEINsUKOC5GWsJianRDL4eQHbqfXPOE5kXyMOUc/edit)
was created as native Google Sheets in the connected owner's `ChatGPT` folder.
Drive metadata confirms `shared: false` and only one owner permission:
`tanishpatel2512@gmail.com`. No customer records were exported. Connector
readback verified all four tabs, header fields, empty record rows, instructions,
frozen headers/ID columns and imported font/header formatting. Local previews
were visually reviewed. Browser preview was unavailable because the browser
was signed into a different account; automatic approval review blocked account
switching. No sharing expansion or browser sign-in change was performed.

The sheet is a template. Automatic sync is pending. Connecting it requires
backend Google authorization scoped to this spreadsheet and the checks below.

## Find a merchant by Customer ID

Each merchant account has one database-generated `User.customerId`. It stays with
the account through profile edits, renewals and cancellations. A customer who
pays for a trial and renews twice can use the same Customer ID for all three
payments. Each issued invoice has its own reference.

1. The merchant signs in at `/auth/login` and copies **Customer ID** from
   **Dashboard → Workspace owner** or **Settings → Identity and Contact**.
   Both locations show the same ID, formatted as `DPX-` and 16 hexadecimal characters.
   Settings also shows the recorded subscription status, or **Unavailable** if
   the account has no recorded status.
2. An authorized operator signs in at `/admin-access` with their administrator
   email, password and six-digit authenticator code. Under **Customer lookup**,
   enter the full ID and choose **Find customer**. The lookup accepts either
   letter case and ignores leading and trailing spaces.
3. Check the returned business name and contact details. **Service access**
   shows whether access is active. **Subscription status** and **Valid until**
   show the recorded status and trial or billing period end when available.
   Verify the requester's identity separately before sharing account details
   or changing the account.

`apps/api/prisma/schema.prisma` also defines the internal `User.id`, `companyName`, `email`,
selected plan and verified subscription fields, unique provider customer and
subscription IDs, checkout attempts and webhook processing records. A selected
plan alone does not establish paid access. Production schema deployment and live
customer data require separate verification.

Durable invoice snapshots, a distinct billing-contact/address/tax profile,
subscription history and a Google Sheets sync outbox remain pending. Preserve
the current Prisma workflow and validate any migration on an isolated Neon
branch before production.

## Repeat the Windows account check

The local website uses `http://localhost:3000`. Its Next.js server must point
`DRAPIXAI_API_URL` at `http://127.0.0.1:8010`. Another project occupies port
8000 on this laptop. Run the API with `DRAPIXAI_API_BIND_HOST=127.0.0.1` and
`PORT=8010`. The local PostgreSQL and Redis ports are 5433 and 6379 respectively.
With a migrated local test database and inference disabled,
`(Invoke-RestMethod http://127.0.0.1:8010/ready).status` in PowerShell should
return `ready` before testing sign-in.

To start the ordinary local API again, start Docker Desktop and run these
commands from the repository root in a Windows terminal using Node 22.
The final command keeps the API running in that terminal.

```powershell
docker start drapixai-postgres drapixai-redis
npm.cmd --prefix apps/api run build
npm.cmd --prefix apps/api start
```

Administrator sign-in requires a configured authenticator in every environment,
including local development. Provision the intended `system_admin` account,
verify the email, and pair the authenticator privately. The Windows API loads
the paired secret at startup from a file restricted to the operator and SYSTEM.
Use a separate temporary authenticator secret for the disposable test operator.

When the Windows pairing dialog shows a QR code, choose **Scan a QR code** in
the phone authenticator. For manual entry, select **Enter a setup key**, use
the operator email as the account name, choose **Time based**, and type the
32 characters shown in the dialog without the grouping spaces. The key uses
uppercase letters A–Z and digits 2–7. If an unpaired key or QR code has been
shared, cancel that attempt and start again with a fresh key. The email verification code goes
in the account verification window. The rotating six-digit code from the phone
goes in the pairing window. Each new pairing window generates its own key.

1. Use a verified synthetic merchant in the local database. Open
   `http://localhost:3000/auth/login?next=/dashboard`, sign in, and complete
   any current terms prompt. Copy the ID under **Workspace owner**. Visit
   `/settings`, reload it and compare the ID under **Identity and Contact**.
2. In a separate browser session, open `http://localhost:3000/admin-access`
   and sign in with the configured local test operator and current authenticator
   code. Look up the copied ID and compare the returned email, business name
   and access state with the test merchant. Try a well-formed unused test ID
   after the match and confirm that the previous merchant's details clear.
3. Check that a signed-out browser and an ordinary merchant cannot retrieve
   the admin record. Use only synthetic identities in this check. Record the
   pass/fail outcomes without storing passwords, authenticator codes or cookies.

Start each sign-in check at the protected URL while signed out. After submitting
the form, the requested page should load its data on the first visit without a
manual refresh. Password sign-in now opens a fresh page so the dashboard uses
its own referrer policy and both entry points read the newly issued session
cookie. The production browser regression for these redirects runs with
`node scripts/verify-website-experience.mjs --account-sign-in` using a
synthetic API. Use the real local API and PostgreSQL for the ID and audit checks above.

### Windows verification on 25 November 2026

All 17 Chrome acceptance checks passed using the Windows web app, API and
disposable PostgreSQL database. A synthetic merchant and operator each began
at a protected URL while signed out and reached their page immediately after
sign-in. The isolated production build also passed its browser checks for
both entry points.

- After password sign-in, both the dashboard and profile displayed and copied
  the database-generated ID. It remained the same after a profile edit and reload.
- After signing in with a fresh authenticator code, the operator found the same
  merchant by ID and saw the expected contact, plan, access and validity.
  Looking up an unused ID cleared the previous result. The database held an
  audit entry for the successful lookup. Anonymous and merchant access to the
  admin lookup was denied.
- A separate read-only check of the normal Windows development database found
  six accounts with six distinct, correctly formatted Customer IDs and 18
  completed migrations. The API readiness check reads the customer ID column
  so a missing migration is visible before signing in.
- In the normal Windows development environment, the verified administrator
  signed in with MFA and looked up a smoke-test merchant by customer ID. The
  console showed the expected business, expired trial and inactive access.
  A new audit entry matched both the signed-in operator and the test merchant.

## Reporting contract

- Clients: database client ID, merchant company name, authorized billing email,
  store domain, country code and creation/update/sync timestamps.
- Subscriptions: provider subscription ID, client ID, verified plan/status,
  currency, price per billing interval, billing interval, period boundaries,
  cancellation-at-period-end flag and sync timestamp.
- Invoices: provider invoice ID, client ID, subscription ID where applicable,
  invoice number, issue date, currency, subtotal, tax, total, verified payment
  status, payment date and sync timestamp. Retain one row per invoice.

No invented customer rows, plan prices or tax identifiers are required to prepare
the template. Keep full billing addresses and tax identifiers in restricted
database invoice/profile records when needed, rather than copying them to the
general sheet by default. The company's own legal details are issuer data and
must not be inserted as a fictitious merchant/customer.

## Sync implementation still required

1. Map existing stable IDs without using email addresses or sheet row numbers
   as record identity. Keep staging and production records separate.
2. Create durable sync work after committed database changes and verified,
   tenant-bound payment events. Read only an explicit field allowlist.
3. Write through a backend integration restricted to the chosen spreadsheet.
   Use RAW cell values so merchant text cannot become executable formulas.
   Store Google credentials in the server secret store, never in the browser
   or spreadsheet. The interactive Drive connector does not install runtime
   credentials into the application.
4. Reconcile/upsert by record identity, tolerate retries and row sorting,
   prevent stale events from replacing newer state, and avoid duplicate rows.
   A sheet outage must not block payment processing, login or inference.
5. Track failures, retries and last successful sync. Do not log raw credentials
   or complete billing payloads. Restrict exports and sharing to authorized staff.
6. Apply correction, deletion and approved retention procedures to the sheet as
   well as the database, including protection against recreating deleted rows.
7. Verify with synthetic data: duplicate/out-of-order events, changed email,
   formula-like company names, sorted/deleted rows, API outage, revoked access,
   tenant mapping, cancellation and recovery after failed sync.

No passwords, API keys, card/bank credentials, person photos or try-on results
belong in the sheet. Google Sheets is an additional data copy, not a database
backup or substitute for access controls and recovery drills.

Invoice sender remains `DrapixAI Billing <noreplybilling@mail.drapixai.com>` with
Reply-To `support@drapixai.com`. Send only to the authorized purchasing/billing
recipient. Internal CC/BCC remains disabled until the owner identifies an
authorized finance recipient. Creating this reporting sheet does not enable
live invoice sending or alter the Standard CatVTON pipeline.
