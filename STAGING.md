# Run the LOOP_N_LOOOM staging shop

Install Node.js 24 LTS and PostgreSQL 17 on the machine running the preview. The launcher uses the PostgreSQL binaries to start a separate temporary cluster. It needs disk space for a frontend and backend build. The first setup downloads packages, and the frontend build can fetch its configured fonts.

## Windows

Extract the source ZIP. Open **Preview-Staging.cmd** in the extracted folder. If PostgreSQL 17 is installed outside its usual Windows location, set the environment variable `PG17_BIN` to its bin folder first.

## macOS and Linux

Run the following from the source folder under your regular user account. Put the PostgreSQL 17 binaries on PATH or set `PG17_BIN` to their directory.

```sh
npm run preview:staging
```

Open **http://127.0.0.1:3092**. The launcher prints a shopper login and an administrator login with fresh random passwords. Sign in as the shopper to browse a sample flower, add it to the bag, see the seeded order in **My orders**, and print its test payment receipt. Sign in as the administrator to open **/admin/orders** and work through the fulfillment stages. Provider-dependent actions require separate provider staging verification.

The storefront, API and PostgreSQL listen only on loopback ports 3092, 5092 and 59278. The launcher checks availability before setup. It creates a new synthetic database and a restricted runtime role. The regular application database and the separate staging database on port 59276 remain independent. The preview uses local console email. The amount on the sample order is a test fixture.

**Ctrl+C ends the preview and discards its database.** Keep real customer data and credentials out of this preview. It uses the extracted source folder's frontend and backend build directories. Build again for a different backend address before using those build outputs on another host.

For an unattended startup test, run `npm run preview:staging -- --smoke`. This starts both apps, checks the catalogue and the two logins through the storefront, verifies receipt ownership, then stops the temporary cluster.

## Existing staging environment

In `backend`, `npm ci`, `npm run build`, and `npm test` install dependencies, generate Prisma Client, compile the service, and run the database-independent unit tests. Use `npm run db:migrate` with the approved staging migration role. Run `npm start` with the restricted application role and the staging runtime variables. Development mode is available through `npm run dev`. The production frontend uses `npm run build` then `npm start` in `frontend`.

The backend exposes `/health/live` for process liveness and `/health/ready` for a database round trip. Readiness returns HTTP 503 when the database is unavailable. Staging provider settings, the isolated database regression suites and pending commercial decisions are recorded in the accompanying handover.

### Windows preview with staging product photos

Start-With-Staging-Photos.cmd starts the same disposable shop with the existing Cloudinary product uploader. Use only the dedicated staging account and synthetic catalogue photos. The launcher uses the three CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET settings from the process environment or requests missing values with hidden input. It forwards them only to the application backend among the services and build commands it starts. The normal Preview-Staging.cmd keeps media disabled by default.

Select a saved product under Admin → Products, then use **Product photographs → Choose product photos**. Remove uploaded test photos in this same panel before stopping the disposable preview. Stopping removes local product records while Cloudinary assets persist independently.

## Render staging verification · 7 December 2026

The initial Blueprint sync used staging/render-checkout at 58370d3. It creates an isolated free PostgreSQL 17 database and a free Node web service. Render's free database expires after 30 days and has no managed backups. Use synthetic data only. Move to durable storage and prove restore before launch.

Local evidence from the isolated deployment rehearsal includes eight migrations, Prisma generation, both builds, lint, four unit tests, and integration tests with simulated payment and messaging providers. The launcher returned HTTP 200 for /backend/health/ready, /login, /admin/login and /admin/payments. Wrong-role sign-ins issued no cookies. The customer received HTTP 403 for payment settings. The admin saw checkout disabled by default.

Use admin@example.invalid at /admin/login and shopper@example.invalid at /login. In Render, open the web service's Environment section for STAGING_ADMIN_PASSWORD and STAGING_SHOPPER_PASSWORD. The launcher uses them only on initial account creation. Use separate browser profiles to keep both signed in. Add a synthetic product and variant under Products before shopping.

### Stripe test setup

In the web service's Environment section set STRIPE_SECRET_KEY (test only) and STRIPE_WEBHOOK_SECRET for the sandbox endpoint at /backend/api/staging/stripe/webhook on the service's HTTPS origin. Subscribe to checkout.session.completed, checkout.session.expired, refund.created, refund.updated and refund.failed. Redeploy, then use Admin → Payments to verify the matching Stripe account ID and enable sandbox checkout. Keep bank details in Stripe. Only the seeded shopper can check out. Provider verification still requires actual sandbox payments, signed callbacks, retries, refunds and an eligible Apple Pay device.

### Business decisions pending

Keep delivery rates per emirate, cutoffs, weekend and holiday service, wrapping fees, VAT treatment, returns, cancellations and refund terms pending until approved. Obtain courier quotes and accountant confirmation before opening checkout to customers.

### Hosted evidence

Render applied all eight migrations. At https://loop-n-looom-staging.onrender.com/ the shop rendered, /backend/health/ready returned OK, both sign-in pages showed distinct forms, and /admin/payments required administrator sign-in in a signed-out browser. Hosted authenticated transactions remain unverified. The initial Render install flagged 12 dependency findings in each package. Updated lockfiles, Next.js 16.5.1, React 19.2.9 and an Effect 3.22.6 override for Prisma config reduced both local npm audit reports to zero. Both builds, ESLint, four unit tests and simulated provider integration checks passed again.

### 8 December 2026 · Render retest

Render deployment dep-dcbd283m8hqs73f5on7g for 2026d94e80d176f662fe7f217926e5a9652b721f succeeded and was marked Live. The build reported zero vulnerabilities in both npm installs. Render found eight migrations with none pending and started Next.js 16.5.1 and Express. After a cold start, the public readiness endpoint returned OK, the storefront rendered, /login and /admin/login showed their respective forms, and /admin/payments required administrator sign-in. The hosted check was signed out. Role-specific authenticated checks ran against isolated local PostgreSQL.

Stripe sandbox credentials were absent from Render's settings at deployment. No live payments, bank onboarding, new customer messages or real refunds were performed. The payment page verifies a Stripe merchant ID against the configured test key. Bank payout details must be managed through Stripe. Do not collect banking credentials in the shop.

### 8 December · Customer registration

Reproduced a failure after user insertion when the production-mode staging server attempted console email delivery. Without SMTP, the Render staging launcher now accepts test usernames only. They map to synthetic addresses under preview.invalid. No real inbox is verified, existing accounts are untouched and there is no email recovery for synthetic users. Use a unique test password. The preview launcher keeps username signup independent of email settings. Production registration without a mail provider returns 503 before insertion.

Local disposable PostgreSQL rehearsal passed scripts/test-preview-signup.mjs including customer registration, duplicate prevention, role injection rejection, login, profile and admin isolation. Both builds and lint passed.

### 8 December · Password-only customer sign-in

Render staging now accepts active customers with the original password, including previous email registrations whose verification mail failed. Test users can sign in with their username. New accounts sign in automatically. Email ownership is not inferred from password authentication. Admin verification remains required. Local isolated tests passed for previous unverified customer (200), unverified administrator (403), incorrect password (401), profile, session renewal and payment settings denial. Builds and ESLint passed.
