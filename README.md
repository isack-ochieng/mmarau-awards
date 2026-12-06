# MMU Awards

A ceremony-led, mobile-first awards and recognition platform for Maasai Mara University. One Node.js Render Web Service serves the public experience, staff workspace, and JSON API. MongoDB Atlas stores election data.

## Stack

- Node.js 20+
- Native Node HTTP server (no Express runtime)
- HTML, CSS, and browser JavaScript
- MongoDB Atlas via the official MongoDB Node driver
- Render Web Service
- Node built-in test runner

## Local setup

```sh
npm install
npm test
npm start
```

Open http://localhost:3000. Without `MONGODB_URI`, the app runs in temporary preview mode. Preview data is held in memory and is not suitable for a live election.

For local MongoDB use, set the environment variables in your shell. The app does not load a `.env` file automatically.

## Render configuration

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

Never commit credentials, `.env` files, ballot codes, or secret values. Do not upload the production `.env` as a substitute for Render environment variables.

The election's current phase is persisted in the MongoDB `elections` collection. `AWARDS_PHASE` is used only when the election record is first created. Staff may then change the phase through the authenticated staff workspace at `/admin`. Changes are written to the election record and audited in `adminEvents`.

## MongoDB collections

The server creates the required indexes and seeds the configured election/categories on startup. The same operation is available as a manual command:

```sh
npm run seed:db
```

The seed command requires `MONGODB_URI`. It creates/updates the eight category documents, creates indexes, and inserts the election record only when it does not already exist. It does not delete nominations, ballot codes, or ballots. If an election already exists, its current phase is preserved.

| Collection | Purpose |
| --- | --- |
| `elections` | Election metadata and current phase |
| `categories` | Election-scoped award categories loaded from `data/award-categories.json` |
| `nominations` | Submitted nominations and review status |
| `voterTokens` | Keyed ballot-code hashes and redemption status |
| `ballots` | Submitted category/nominee selections, stored separately from voter-code records |
| `adminEvents` | Administrative phase/review/code-issuance events |

The JSON source files in `data/` are version-controlled configuration, not exports of live participant data.

## Public routes

- `GET /` — public awards site
- `GET /admin` — protected staff workspace shell
- `GET /api/health` — database health check; returns 200 only when MongoDB is connected
- `GET /api/state` — current phase, categories, approved nominees when voting/closed, storage mode, voting readiness
- `POST /api/nominations` — create a pending nomination
- `POST /api/votes` — atomically redeem a one-time code and store the ballot
- `GET /api/results` — published only after the election is closed

Staff endpoints require `Authorization: Bearer <AWARDS_ADMIN_TOKEN>`:

- `GET /api/admin/overview`
- `GET /api/admin/events` — latest safe summary of staff actions; excludes ballot codes and ballot choices
- `GET /api/admin/nominations?status=pending|approved|rejected`
- `POST /api/admin/nominations/:id/approve`
- `POST /api/admin/nominations/:id/reject`
- `POST /api/admin/voter-tokens` with `{"count": 10}`
- `POST /api/admin/phase` with `{"phase":"nominations"}`

## Election operation

1. Confirm the authorised eligibility source, election dates, category rules, privacy notice, and approval process with the university.
2. Keep the election in `draft` while configuration and rehearsals are underway.
3. Move to `nominations` when nominations are officially authorised.
4. Review and approve nominations using the staff workspace.
5. Verify the eligible campus roster outside this application, then issue one-time codes through the staff workspace and distribute them securely.
6. Move to `voting` when nominees and voting arrangements are confirmed.
7. Move to `closed` when voting ends. Results become publicly available only then.

## Privacy and security limitations

The app does not provide university SSO or automatically verify voter eligibility. Staff must check an authorised roster before issuing codes. Codes are random and single-use; only a keyed hash is stored. Ballot choices are stored separately from token-redemption records, but this design is not a guarantee of anonymity. Timing, access to infrastructure/logs, code distribution, or a compromised secret may still enable correlation.

Never log ballot payloads, plaintext codes, admin tokens, or secret values. The university should determine lawful basis, privacy notice, retention/deletion, authorised access, backup/recovery, result review/certification, dates, tie rules, and escalation contacts before a live event. Seek review from the university's data-protection lead and assess whether a DPIA is required.

## Design identity

The frontend uses Maasai Mara University-inspired golden/beige, brick red, green, and Mara River blue. The logo asset in `public/mmarau-logo.png` is the supplied university mark; do not distort or recolour it. The palette HEX values are implementation approximations, not a university-approved digital brand specification.

## Tests

```sh
npm test
```
