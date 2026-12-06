# MMU Awards

A mobile-first nominations and voting experience for Maasai Mara University. The app serves its own static frontend and Node.js API, stores nominations and ballots in MongoDB, and can run as one Render web service.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). Without `MONGODB_URI`, the app runs in preview mode: submissions are temporary and disappear when the server restarts. Add an Atlas connection string to use persistent storage:

```sh
MONGODB_URI=mongodb+srv://... npm start
```

## Configure an election

Set these as environment variables in Render (and locally when needed):

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB Atlas connection string. Leave unset only for temporary local preview. |
| `MONGODB_DATABASE` | Database name; defaults to `mmu_awards`. |
| `AWARDS_ELECTION_ID` | Unique identifier for this election; defaults to `mmu-awards-2026`. Use a new value for each election. |
| `AWARDS_PHASE` | `draft`, `nominations`, `voting`, or `closed`. MongoDB-backed deployments default to `draft`; preview mode defaults to `nominations`. Set deliberately when opening/closing each stage. |
| `VOTER_HASH_SECRET` | At least 32 characters of random secret used to hash voter-code eligibility records. Required for MongoDB-backed voting. |
| `AWARDS_ADMIN_TOKEN` | Long, secret bearer token for nomination review and voter-code issuance. |

Render setup:

1. Create a MongoDB Atlas cluster and database user with only the permissions the app needs. Restrict network access appropriately and keep the connection string in Render's environment settings, not in source control.
2. Create a Render **Web Service** from this repository. Use `npm install` as the build command and `npm start` as the start command. Render supplies `PORT`.
3. Add the environment variables above in Render. Keep `AWARDS_PHASE=draft` until the university confirms dates and the awards process.
4. Open nominations with `AWARDS_PHASE=nominations`. Staff review nominations in the **Awards team · nomination review** panel. Before voting, staff should verify the eligible roster, generate one-time codes in that panel, and securely distribute one code per eligible voter. Then set `AWARDS_PHASE=voting`; set it to `closed` before publishing results.

## Voting and privacy notes

Staff issue random, single-use ballot codes after checking an authorized university eligibility roster. MongoDB stores only a keyed code hash in `voterTokens`; ballot choices are stored separately in `ballots`, with no shared voter identifier. A transaction atomically redeems a code and records a ballot, and a unique index prevents code reuse. This is **not** an SSO integration or a guarantee of anonymity: codes can be shared, and timing, logs, database access, or a compromised secret could permit correlation. Preview mode is in-memory and is not suitable for an election.

Before a live campus election, the university should confirm an authorized student/staff eligibility source (preferably university sign-on or a controlled roster), who verifies and distributes each code, privacy notice and lawful basis, retention and deletion schedule, administrator access, backup/recovery, result review and certification, and the election dates/tie rules. Avoid logging ballot payloads or publishing issued codes. Consider a data-protection impact assessment and review by the university's data-protection lead. Results are withheld until the phase is explicitly set to `closed`.

The interface uses semantic HTML, keyboard-visible focus, responsive layouts, and reduced-motion support. It is designed with WCAG 2.2 AA in mind; test with real assistive technology and users before launch.

## Research references

The implementation follows a deliberately modest single-service design. It applies database-enforced uniqueness and transaction handling for ballot submission, separates the duplicate-prevention record from ballot choices, withholds results until close, and clearly avoids promising election-grade anonymity or verified eligibility.

- [Render: Connect to MongoDB Atlas](https://render.com/docs/connect-to-mongodb-atlas)
- [MongoDB Atlas security](https://www.mongodb.com/docs/atlas/setup-cluster-security/) and [MongoDB transactions](https://www.mongodb.com/docs/manual/core/transactions/)
- [NIST voting system security objectives](https://www.nist.gov/itl/voting/security-objectives)
- [W3C WCAG 2.2 quick reference](https://www.w3.org/WAI/WCAG22/quickref/)
- [Kenya Data Protection Act](https://kenyalaw.org/akn/ke/act/2019/24/eng) and the [ODPC guidance for electoral purposes](https://www.odpc.go.ke/wp-content/uploads/2024/02/ODPC-Guidance-Notes-for-Electoral-Purposes.pdf). The ODPC guidance is a reference for privacy considerations, not a determination that it legally applies to campus awards.

## Tests

```sh
npm test
```