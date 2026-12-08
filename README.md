# MMU Awards

A ceremony-led, mobile-first awards and recognition platform for Maasai Mara University. The Cloudflare Pages deployment serves the public experience and runs its API, staff workspace, nominee pages and Daraja callbacks through Pages Functions. MongoDB Atlas stores election data. The original Node.js server remains available for the existing Render deployment and local API tests.

## Stack

- Node.js 20+
- Native Node HTTP server (no Express runtime)
- HTML, CSS, and browser JavaScript
- MongoDB Atlas via the official MongoDB Node driver
- Cloudflare Pages + Pages Functions (production target)
- Node.js HTTP server retained as a Render fallback
- Node built-in test runner

## Local setup

```sh
npm install
npm test
npm start
```

Open http://localhost:3000. Without `MONGODB_URI`, the app runs in temporary preview mode. Preview data is held in memory and is not suitable for a live election.

For local MongoDB use, set the environment variables in your shell. The app does not load a `.env` file automatically.

## Cloudflare Pages + MongoDB deployment

The Cloudflare deployment uses the existing `public/` directory for static assets and `functions/` for server-side routes. The Pages Functions runtime uses the MongoDB Node.js driver with Node.js compatibility. It connects directly to Atlas for each API invocation. Cloudflare documents this direct-connection mode for low-traffic applications; a fresh connection adds roughly 300 ms of overhead. The existing Render server is retained as a fallback until the Pages deployment has passed payment and election checks.

### Cloudflare Pages project settings

Create a Pages project connected to this repository and select the `cloudflare-pages-mongodb` branch while validating this migration. Set:

- Root directory: repository root
- Build command: `npm install`
- Build output directory: `public`
- Functions directory: `functions` (detected automatically)
- Compatibility date: `2026-12-08`
- Compatibility flag: `nodejs_compat`

The repository's `wrangler.toml` contains the Pages output directory, compatibility settings and non-sensitive defaults. After the Pages project is created, set `PUBLIC_BASE_URL` to its exact HTTPS `pages.dev` URL or configured custom domain.

### Encrypted Cloudflare secrets

In Cloudflare Dashboard → Workers & Pages → your Pages project → Settings → Variables and Secrets, add the following values and choose **Encrypt** for each one:

| Secret name | Value |
| --- | --- |
| `MONGODB_URI` | MongoDB Atlas application connection string |
| `MPESA_CONSUMER_KEY` | Daraja app consumer key |
| `MPESA_CONSUMER_SECRET` | Daraja app consumer secret |
| `MPESA_PASSKEY` | Lipa na M-PESA Online passkey |
| `MPESA_CALLBACK_SECRET` | Unique random secret of at least 32 characters |
| `AWARDS_ADMIN_TOKEN` | Separate long random token for staff access |

Do **not** put Daraja credentials in MongoDB. MongoDB holds payment intents, callback details, M-PESA receipts and vote credits. Cloudflare Secrets hold the credentials that authorise requests to Safaricom. Secrets cannot be read back from the Cloudflare dashboard after they are saved.

Add these non-secret variables under the same Pages settings:

| Variable | Suggested value |
| --- | --- |
| `MONGODB_DATABASE` | `mmu_awards` |
| `AWARDS_ELECTION_ID` | `mmu-awards-2026` |
| `AWARDS_PHASE` | `draft` (used only if the election document does not exist) |
| `MPESA_ENVIRONMENT` | `sandbox` until sandbox checkout and callback tests pass |
| `MPESA_SHORTCODE` | Your Daraja PayBill shortcode or Buy Goods till |
| `MPESA_TRANSACTION_TYPE` | `CustomerPayBillOnline` or `CustomerBuyGoodsOnline`, matching your shortcode |
| `PUBLIC_BASE_URL` | Exact public HTTPS origin of this Pages deployment |

Set secrets and variables separately for Preview and Production. Keep Preview on Daraja sandbox credentials. Do not switch Production to `MPESA_ENVIRONMENT=production` until the live shortcode, passkey, callback and reconciliation workflow has been verified. The STK Push callback is generated from `PUBLIC_BASE_URL` and `MPESA_CALLBACK_SECRET`.

Generate unique secrets locally in PowerShell; do not paste the generated values into GitHub, issues or chat:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Run that command separately for `MPESA_CALLBACK_SECRET` and `AWARDS_ADMIN_TOKEN`.

### MongoDB Atlas setup and indexes

Use a dedicated MongoDB database user with read/write access only to `mmu_awards`; do not use the Atlas account owner or project administrator credentials as the application user. Copy the Atlas connection string and save it as the encrypted Cloudflare `MONGODB_URI` secret.

The seed command creates the election record only if it does not already exist, preserves an existing phase, seeds the 13 configured categories and creates the unique payment/receipt/vote indexes:

```powershell
$env:MONGODB_URI = "paste-the-Atlas-connection-string-locally"
$env:MONGODB_DATABASE = "mmu_awards"
npm run seed:db
Remove-Item Env:MONGODB_URI
```

The app uses the same database and collections as the Render deployment. No data copy is required when both runtimes point to the existing Atlas database. The new seed indexes are additive and do not delete or rewrite election, nomination, payment or vote data.

**Atlas network access warning:** Cloudflare's shared Pages/Workers egress does not give this free deployment a single fixed source IP to allowlist. Atlas Free clusters do not support private endpoints or VPC peering. A direct connection may therefore require an Atlas IP access-list entry of `0.0.0.0/0`, which permits network access attempts from any IP. This is a security trade-off, not a preferred production posture. Only consider it with a dedicated least-privilege database user, a long unique password, TLS and no exposed connection string. Atlas explicitly warns that `0.0.0.0/0` allows access from anywhere. For a higher-assurance production deployment, use fixed egress/private networking or a paid database/network tier that supports it.

Atlas Free is appropriate for a small pilot and low-volume development; review its storage, throughput and backup limitations before processing real public-election payments at scale. Monitor MongoDB usage and Cloudflare Pages/Functions limits rather than assuming either free tier is unlimited.

### Local Pages Functions development

Create an untracked `.dev.vars` file in the repository root with the same variable names used by Cloudflare. Keep `.dev.vars` out of Git. Start the local Pages runtime with:

```sh
npm run dev:pages
```

The static site is served from `public/`; the functions under `functions/` handle the same-origin API routes. The existing `npm start` command still launches the Render/Node server for fallback and regression checks.

## Legacy Render configuration

Create one Render **Web Service** connected to this repository:

- Build command: `npm install`
- Start command: `npm start`
- Health check path: `/api/health`

Set these in Render → Environment → Environment Variables:

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Complete MongoDB Atlas URI; value must start with `mongodb+srv://` or `mongodb://` |
| `MONGODB_DATABASE` | Defaults to `mmu_awards` |
| `AWARDS_ELECTION_ID` | Defaults to `mmu-awards-2026`; use a new ID for a different election cycle |
| `AWARDS_PHASE` | Initial phase for a newly created election: `draft`, `nominations`, `voting`, or `closed` |
| `VOTER_HASH_SECRET` | Random secret of at least 32 characters; required for Mongo-backed voting |
| `AWARDS_ADMIN_TOKEN` | Separate long random bearer token for staff workspace access |
| `MPESA_ENVIRONMENT` | `production` for live Daraja or `sandbox` for test credentials |
| `MPESA_CONSUMER_KEY` | Daraja app consumer key |
| `MPESA_CONSUMER_SECRET` | Daraja app consumer secret |
| `MPESA_SHORTCODE` | PayBill shortcode or Buy Goods till configured for STK Push |
| `MPESA_PASSKEY` | Lipa na M-PESA Online passkey for that shortcode |
| `MPESA_TRANSACTION_TYPE` | `CustomerPayBillOnline` or `CustomerBuyGoodsOnline` |
| `MPESA_CALLBACK_SECRET` | Random URL-safe secret, at least 32 characters, used to protect the callback route |
| `PUBLIC_BASE_URL` | Required public HTTPS origin of the Cloudflare Pages deployment

Never commit credentials, `.env` files, ballot codes, or secret values. Do not upload the production `.env` as a substitute for Render environment variables.

The election's current phase is persisted in the MongoDB `elections` collection. `AWARDS_PHASE` is used only when the election record is first created. Staff may then change the phase through the authenticated staff workspace at `/admin`. Changes are written to the election record and audited in `adminEvents`.

## MongoDB collections

The server creates the required indexes and seeds the configured election/categories on startup. The same operation is available as a manual command:

```sh
npm run seed:db
```

The seed command requires `MONGODB_URI`. It creates/updates the configured category documents, creates indexes, and inserts the election record only when it does not already exist. It does not delete nominations, payments, purchases, ballots, or older voter-code records. If an election already exists, its current phase is preserved.

| Collection | Purpose |
| --- | --- |
| `elections` | Election metadata and current phase |
| `categories` | Election-scoped award categories loaded from `data/award-categories.json` |
| `nominations` | Submitted nominations and review status |
| `voterTokens` | Keyed ballot-code hashes and redemption status |
| `ballots` | Submitted category/nominee selections, stored separately from voter-code records |
| `adminEvents` | Administrative phase/review/code-issuance events |

The JSON source files in `data/` are version-controlled configuration, not exports of live participant data. The category list currently contains 13 configured categories, including Fashionista of the Year, Content Creator of the Year, Most Impactful Club, Student Innovator of the Year and Student Entrepreneur of the Year.

Nominations may include an optional JPEG, PNG or WebP profile photo. The browser optimises it to a maximum of 900 KB before upload. Photo publication requires a separate consent confirmation. Approved nominees receive a shareable `/nominee/:id` page with Open Graph/Twitter metadata, nominee photo (or the university emblem fallback), and WhatsApp, Facebook, X, LinkedIn and native-device sharing options. Instagram and TikTok availability depends on the device's native share targets; neither is treated as a guaranteed web URL composer.

## Public routes

- `GET /` — public awards site
- `GET /admin` — protected staff workspace shell
- `GET /api/health` — database health check; returns 200 only when MongoDB is connected
- `GET /api/state` — current phase, categories, approved nominees when voting/closed, storage mode, voting readiness
- `POST /api/nominations` — create a pending nomination
- `GET /api/payments/config` — KSh 10 price, quantity limit and checkout availability\n- `POST /api/payments/mpesa/stkpush` — initiate a pending STK Push for one approved nominee\n- `GET /api/payments/:paymentId` — read the status of an unguessable payment reference\n- `POST /api/payments/mpesa/callback/:secret` — Daraja callback; secret path and payment details are validated
- `GET /api/results` — published only after the election is closed
- `GET /nominee/:id` — public, shareable profile for an approved nominee during voting/closed phases; serves social preview metadata
- `GET /media/nominees/:id` — serves an approved nominee's consented profile image

Staff endpoints require `Authorization: Bearer <AWARDS_ADMIN_TOKEN>`:

- `GET /api/admin/overview`
- `GET /api/admin/events` — latest safe summary of staff actions; excludes ballot codes and ballot choices
- `GET /api/admin/nominations?status=pending|approved|rejected`
- `POST /api/admin/nominations/:id/approve`
- `POST /api/admin/nominations/:id/reject`
- `GET /api/admin/payments?status=all|pending|paid|failed|review`\n- `POST /api/admin/payments/:paymentId/reconcile` — staff-only reconciliation of a payment in `review` after checking M-PESA records
- `POST /api/admin/phase` with `{"phase":"nominations"}`

## Paid voting with M-PESA Daraja

Voting is priced at **KSh 10 per vote**. A voter chooses one approved nominee in a category, chooses a quantity from 1 to 100 for a single payment, and enters the Kenyan M-PESA number that should receive the STK Push. Multiple purchases are allowed; each purchase is tied to one nominee.

The server calculates the amount as `quantity × 10`; it does not trust an amount supplied by the browser. It creates a pending payment record, obtains a Daraja OAuth token, and sends an STK Push request. The browser generates a purchase idempotency key; repeated submissions with that key return the existing payment instead of sending another STK prompt. The public UI polls the payment reference for its final state. Repeated checkout requests carry the same UUID idempotency key, and the server prevents more than one active STK request for the same payer number. A pending or review-required payment must be resolved before another payment is initiated from that number.

The callback URL is generated from `PUBLIC_BASE_URL` and `MPESA_CALLBACK_SECRET`:

```text
https://<your-pages-project>.pages.dev/api/payments/mpesa/callback/<MPESA_CALLBACK_SECRET>
```

No callback URL registration step is required by this application: the URL is included in each STK Push request. It must be publicly reachable over HTTPS.

**A successful STK Push initiation is not a successful payment.** The application credits votes only after a Daraja callback indicates success and the callback's checkout request ID, amount, payer phone number and M-PESA receipt match the pending payment. Payment status update, vote-purchase insertion and audit event are committed in one MongoDB transaction. Duplicate callbacks do not credit the same purchase twice. Failed or mismatched callbacks never add votes; mismatches enter `review`. If the STK Push network outcome is uncertain, the purchase is also put into `review` and the UI tells the voter not to retry, to avoid an accidental duplicate charge. Staff can reconcile a review case from the admin workspace after checking the M-PESA business statement; confirming it as paid requires the verified receipt and a written verification note.

The existing `/api/votes` and `/api/admin/voter-tokens` routes now return HTTP 410. Old token and ballot documents remain in MongoDB for historical preservation but are no longer accepted or counted in current results.

### Daraja setup

Set the variables above in Render's Environment settings. Use `MPESA_ENVIRONMENT=production` with live credentials, or `sandbox` with sandbox credentials. Do not place consumer keys, consumer secrets, passkeys or the callback secret in HTML, browser JavaScript, Git or chat. Generate a callback secret locally with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Use the same shortcode/account type for which the passkey was issued. The current integration supports PayBill STK Push (`CustomerPayBillOnline`) and Buy Goods STK Push (`CustomerBuyGoodsOnline`). The STK password timestamp is formatted in the `Africa/Nairobi` timezone. It uses Daraja's OAuth client-credentials flow, M-PESA Express STK Push endpoint and callback result. Safaricom recommends creating a sandbox app and simulating requests before moving to production. See the [Daraja Developer Portal](https://developer.safaricom.co.ke/).

Paid voting is not anonymous: the payment record contains the payer's M-PESA number and receipt, while the vote-purchase record contains the nominee and quantity. The staff dashboard masks payer phone numbers in its list view. Keep the M-PESA confirmation message and receipt for reconciliation. The university must approve the KSh 10 pay-to-vote model, eligibility rules, privacy notice, refunds, limits, dates and result-certification process before opening public voting.

## Election operation

1. Confirm the authorised eligibility source, election dates, category rules, privacy notice, and approval process with the university.
2. Keep the election in `draft` while configuration and rehearsals are underway.
3. Move to `nominations` when nominations are officially authorised.
4. Review and approve nominations using the staff workspace.
5. Configure the approved M-PESA PayBill or Buy Goods STK Push credentials, callback secret, price and reconciliation/refund process. Test with Safaricom sandbox before switching the service to live credentials.
6. Move to `voting` when nominees, payment configuration and university authorisation are confirmed. Purchasers may buy multiple votes for an approved nominee at KSh 10 each.
7. Move to `closed` when voting ends. Results become publicly available only then.

## Privacy and security limitations

The app does not provide university SSO or automatically verify voter eligibility. The paid-voting model does not establish one-vote-per-person: a purchaser may buy multiple votes, and each transaction identifies a payer phone number, amount, receipt and nominee. Do not describe paid voting as anonymous. The university must approve the pay-to-vote model and its eligibility, privacy, refund and anti-abuse rules before launch.

Never log ballot payloads, plaintext codes, admin tokens, payer phone numbers, M-PESA callback payloads, receipts or secret values. The university should determine lawful basis, privacy notice, retention/deletion, authorised access, backup/recovery, result review/certification, dates, tie rules, and escalation contacts before a live event. Seek review from the university's data-protection lead and assess whether a DPIA is required.

## Design identity

The frontend uses Maasai Mara University-inspired golden/beige, brick red, green, and Mara River blue. The logo asset in `public/mmarau-logo.png` is the supplied university mark; do not distort or recolour it. The palette HEX values are implementation approximations, not a university-approved digital brand specification.

## Tests

```sh
npm test
```
