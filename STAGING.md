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
