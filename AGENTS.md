# AGENTS.md — MMU Awards

This file is the working product, design, engineering, security, and delivery brief for every AI coding agent working in this repository. Read it before changing code. Treat the existing implementation as the source of truth for current behaviour; treat this document as the direction for improving it.

## 1. Product mission

Build a polished, trustworthy, mobile-first awards and recognition experience for **Maasai Mara University (MMU)**. This is a campus awards ceremony, not a generic voting widget, dating product, social network, SaaS dashboard, or political election platform.

The experience should make students, lecturers, staff, clubs, and campus communities feel that their contributions are being recognised in a meaningful university ceremony. It should look credible enough to be presented to university leadership and exciting enough that students want to participate.

The public experience must support the full awards journey:

1. Discover the awards and understand the categories.
2. Submit a nomination when the nomination phase is open.
3. See approved nominees when the voting phase is open.
4. Cast a ballot using a valid, single-use campus ballot code.
5. See published results only after the election phase is closed.

Staff need a protected workflow to review and approve nominations and issue ballot codes for voters whose eligibility has been checked against an authorised university roster. The protected staff workspace also provides a recent staff activity feed and responsive mobile controls.

**Product standard:** a real, production-oriented campus awards service. Do not call it a demo, toy, prototype, or sample product in user-facing copy. Do not pretend it has university SSO, official voter-roster integration, guaranteed anonymity, or institutional approval unless those capabilities and approvals are genuinely in place.

## 2. How to work in this repository

- Read this file, then inspect the exact files you intend to change. Do not assume the repository has a framework or architecture that is not present.
- The deployment repository is `isack-ochieng/mmarau-awards`; the live Render service is `https://mmarau-awards.onrender.com`.
- The deployment branch is currently `main`. Do not create, rename, switch, or merge branches unless the project owner explicitly asks or the execution environment requires a review branch. Never force-push.
- Keep changes scoped, coherent, and reviewable. Avoid unrelated refactors while implementing the awards experience.
- Do not overwrite working application files wholesale just to impose a preferred framework or coding style. Preserve working behaviour and improve it deliberately.
- Before changing a data contract, environment variable, election phase, collection shape, or deployment command, inspect all callers and tests and explain the migration required.
- Do not report a task as complete merely because files were edited. Run the relevant checks and report exactly what passed, failed, or could not be run.
- Never expose credentials in commits, screenshots, logs, issue text, test fixtures, or responses. Never request production secrets in chat.
- Do not make destructive database changes, clear production data, rotate production credentials, or change the live election phase without explicit authorisation from the project owner.

## 3. Current implementation baseline

The current repository is intentionally small and uses a single-service architecture:

- **Runtime:** Node.js (package metadata requires Node.js 20 or newer).
- **HTTP server:** Node's built-in `node:http` server in `server.js`. It is not Express.
- **Database:** MongoDB Atlas using the official `mongodb` Node driver. The current code connects directly with `MongoClient`; it does not use Mongoose.
- **Frontend:** static semantic HTML, CSS, and browser JavaScript. There is no React, Vue, Angular, Vite, Next.js, Tailwind, or frontend build step in the current package.
- **Hosting:** one Render Web Service serves both the static frontend and the JSON API from the same origin.
- **Tests:** Node's built-in test runner (`node:test`).
- **No separate frontend deployment is required.** Keep the same-origin frontend/API model unless the owner explicitly approves an architectural change.

### Important files

| Path | Responsibility |
| --- | --- |
| `server.js` | HTTP server, API routes, election-phase rules, MongoDB connection, indexes, and static-file serving |
| `public/index.html` | Page structure, content landmarks, forms, sections, navigation, and accessible labels |
| `public/styles.css` | Design tokens, layout, responsive styling, interactions, and reduced-motion rules |
| `public/app.js` | Fetching API state, rendering categories/nominees/results, phase-aware UI, and form interactions |
| `public/favicon.svg` | Current favicon artwork |
| `test/server.test.js` | API and server behaviour tests |
| `README.md` | Setup, environment variables, election operation, and privacy notes |
| `package.json` | Node version, scripts, and dependencies |

The actual repository may evolve. Re-check the tree before assuming a path still exists.

### Existing commands

```sh
npm install
npm test
npm start
```

There is currently no frontend build command. Do not add a fictitious build step to Render. The current Render commands are:

- Build: `npm install`
- Start: `npm start`

Render supplies `PORT`; the server must continue listening on that port and binding to `0.0.0.0`.

## 4. Maasai Mara University identity and colour direction

The university's own publication explains the symbolism of its official emblem and colours. Use that as the primary source for the design direction:

- Official MMU Magazine (Issue 2, January 2021): https://www.mmarau.ac.ke/wp-content/uploads/2021/09/Magazine2021V5.pdf
- Official university website: https://www.mmarau.ac.ke/
- The publication describes **Golden/Beige as the University's primary colour**.
- It describes **Brick Red** as the surrounding community's preferred colour and a symbol of the University's link with its community.
- It explains the **Mara River's blue** and the **green colour** as representing the University's relationship with environmental conservation.
- The emblem also contains black, white, red, green, blue, and gold/beige details. Stars represent the aspirations and greatness of MMU graduates.

### Design priority

The visual identity must be unmistakably connected to Maasai Mara University:

1. **Golden / beige — primary brand anchor.** Use for the visual identity, ceremonial highlights, award details, borders, medallion/trophy accents, and important emphasis.
2. **Brick red — principal expressive accent.** Use with intention for strong calls to action, key highlights, stage-like panels, active states, and selected graphic fields.
3. **Conservation green — supporting institutional colour.** Use for secondary surfaces, small indicators, positive states, and restrained natural references. Do not let green dominate the entire UI.
4. **Mara River blue — supporting accent.** Use sparingly for informational details, links, and visual motifs where it makes sense.
5. **Warm ivory / parchment, charcoal, and white — neutral foundation.** These make the palette feel mature, readable, and ceremonial.

### Working CSS colour tokens

The official publication states colour names and meanings, but it does not provide a formal digital HEX specification in the cited description. The following are **proposed implementation starting points**, not claims that MMU has formally approved these exact HEX values. If an official vector/logo asset or approved digital brand guide is available in the repository or supplied by the owner, sample and align the values to it.

```css
:root {
  --mmu-gold: #C6A15B;
  --mmu-gold-deep: #987331;
  --mmu-beige: #E8D9B8;
  --mmu-ivory: #F7F1E5;
  --mmu-paper: #FFFCF6;
  --mmu-brick: #A43A32;
  --mmu-brick-deep: #792A26;
  --mmu-green: #28563F;
  --mmu-river: #367B98;
  --mmu-charcoal: #211F1B;
  --mmu-muted: #716B61;
  --mmu-line: #E3D9C8;
}
```

Use semantic CSS variables rather than scattering colour literals throughout stylesheets. If a colour is changed, update the token once and check contrast in every state.

### Emblem and brand asset rules

- Use the genuine university emblem only if a reliable, high-resolution official asset is already available or is supplied/approved by the owner.
- Do not redraw, approximate, recolour, crop, stretch, rotate, or distort the university seal.
- Do not invent a replacement seal, coat of arms, university certification mark, or official endorsement.
- If the approved logo asset is not available, use a sophisticated typographic “MMU Awards” lockup and a clearly separate event identity. Do not create a fake official crest.
- Preserve clear space around the emblem and provide meaningful alt text when it conveys information.
- Do not use a third-party logo download as if it were an approved master file without checking its provenance.

## 5. Creative direction: a real awards ceremony

The existing page has a forest-green hero, a CSS trophy illustration, category tiles, forms, a voting panel, and a staff review area. It works as an initial functional shell, but the redesign should feel like a carefully art-directed university awards ceremony.

### Target visual character

Aim for:

- Elegant, prestigious, celebratory, warm, confident, and distinctly Kenyan / Maasai Mara in its institutional connection.
- A visual language inspired by a formal awards night: a stage, spotlight, award medallions, engraved details, ceremonial typography, editorial layouts, and nominee spotlights.
- Strong art direction and composition rather than a collection of generic rounded cards.
- A deliberate balance between rich dark surfaces and warm light surfaces. Use deep charcoal or restrained brick-red for dramatic sections, with warm ivory and gold for contrast.
- A polished event identity that feels like it belongs to MMU, not a generic purchased awards template.

### Avoid

- The existing generic forest-green-led palette as the dominant identity.
- Generic SaaS dashboards, startup landing-page patterns, excessive rounded cards, overused gradients, random glassmorphism, floating blobs, or a row of identical feature cards.
- Excessive emoji, arbitrary icon combinations, meaningless counters, invented social proof, fake testimonials, or fabricated winner/nominee portraits.
- Generic AI-generated marketing copy such as “revolutionising excellence” or “where greatness meets innovation.”
- Random Maasai patterns, tribal motifs, beadwork, cultural symbols, or wildlife imagery used decoratively without context, provenance, or respect.
- Unlicensed photography, remote image URLs that may break, or invented university branding.
- Motion that delays content, distracts from forms, causes discomfort, or ignores reduced-motion settings.

### Suggested experience structure

The agent may improve the arrangement, but should consider this information architecture:

1. **Ceremony masthead:** MMU Awards identity, edition/year only when confirmed, concise university attribution, clear navigation, and phase-aware primary action.
2. **Ceremonial hero:** distinctive event title and strong editorial statement, a real visual focal point (approved university imagery, original graphic composition, trophy/medallion artwork, or a carefully designed CSS/SVG treatment), and an obvious next action.
3. **Awards overview:** the thirteen configured categories presented with visual hierarchy and category-specific descriptions.
4. **How it works:** concise explanation of nomination, review, nominee announcement, voting, and results.
5. **Nomination experience:** focused and trustworthy form, clear consent requirement, useful validation, and confirmation/error feedback.
6. **Nominee showcase:** approved nominees only; never expose pending submissions. Present nominees clearly and consistently when the election reaches the voting phase.
7. **Voting experience:** paid vote selection grouped by category, one nominee per purchase, a quantity selector (1–100), Kenyan phone field, KSh 10 × quantity total, STK Push, pending/confirmed/failed/review states, and receipt after confirmation.
8. **Results experience:** hidden until the backend reports `closed`; results should be legible and celebratory without implying more verification than has happened.
9. **Staff tools:** nomination review and code issuance remain protected. A visual redesign must not make staff-only operations public or leak secrets.
10. **Trust and privacy:** explain paid votes, M-PESA receipts, nominee selection, payment reconciliation and the fact that paid voting is not anonymous. Avoid unsupported claims about one-person-one-vote.

This is a design guide, not a requirement to display every section simultaneously. Use phase-aware content so a user sees the action relevant to the current phase.

## 6. Awards categories and content integrity

The current backend defines thirteen category IDs and labels. Keep these identifiers stable because the frontend and stored nominations depend on them:

| ID | Current display name |
| --- | --- |
| `influential` | Most Influential Student |
| `lecturer` | Best Lecturer |
| `popular` | Most Popular Student |
| `leader` | Best Student Leader |
| `club` | Best Club or Society |
| `support` | Most Supportive Staff Member |
| `sports` | Sports Personality of the Year |
| `rising-star` | Rising Star |
| `fashionista` | Fashionista of the Year |
| `content-creator` | Content Creator of the Year |
| `most-impactful-club` | Most Impactful Club |
| `student-innovator` | Student Innovator of the Year |
| `student-entrepreneur` | Student Entrepreneur of the Year |

You may improve presentation and copy, but do not silently change IDs, remove a category, or invent additional official categories. Any category change must be treated as a product/data decision and checked against existing MongoDB records and the owner’s approval.

Never invent:

- Nominees, winners, vote counts, nomination dates, voting dates, event venue, programme/schedule, sponsors, judges, or university endorsements.
- A countdown or “voting closes in…” message without a confirmed date/time source.
- An attendance figure, total votes, total nominations, or participant count that has not been returned by the system or explicitly provided by the owner.

If event details are not confirmed, omit them or mark them clearly as pending configuration. Avoid publishing placeholder text that looks like official information.

## 7. Existing backend contract — preserve it

The current API is same-origin and implemented in `server.js`. Keep these routes and response shapes working unless an intentional, tested backend change is approved.

### `GET /api/state`

Returns current election state:

- `phase`: `draft`, `nominations`, `voting`, or `closed`.
- `categories`: the configured awards categories.
- `nominees`: approved nominees only.
- `storageMode`: `mongodb` or `preview`.
- `votingReady`: indicates whether required voting secrets/configuration are present.

The UI should derive phase, nominee, and storage-mode presentation from this response. Do not hard-code “NOMINATIONS OPEN” while the backend says otherwise.

### `POST /api/nominations`

Expected JSON:

```json
{
  "category": "influential",
  "name": "Nominee full name",
  "affiliation": "Campus role or group",
  "reason": "Why the nominee deserves recognition",
  "consent": true
}
```

Rules enforced by the server:

- Nominations are accepted only in the `nominations` phase.
- Category must be one of the configured category IDs.
- Consent must be explicitly `true`.
- Name and affiliation are limited to 80 characters.
- Reason is limited to 500 characters.
- New nominations are stored as `pending` for staff review.

The UI must explain consent, preserve browser form validation, show server errors accessibly, and never imply a nomination is approved immediately.

### `GET /api/admin/nominations?status=pending`

Requires `Authorization: Bearer <AWARDS_ADMIN_TOKEN>`. The supported status filters are `pending`, `approved` and `rejected`. The default is `pending`.

### `POST /api/admin/nominations/:id/approve`

Requires the same bearer-token authorisation. It changes a matching pending nomination to approved. Do not expose this action to unauthorised users.

### Retired one-time-code routes

- `POST /api/admin/voter-tokens` returns HTTP 410.
- `POST /api/votes` returns HTTP 410.
- Keep old `voterTokens` and `ballots` documents for historical preservation, but never accept new free-code votes or include legacy ballot records in current paid-vote results.

### Paid voting API

`GET /api/payments/config` returns the configured public unit price (KSh 10), maximum quantity per purchase (100) and whether checkout is currently available. It never exposes Daraja credentials.

`POST /api/payments/mpesa/stkpush` expects:

```json
{
  "nomineeId": "approved-nominee-object-id",
  "quantity": 10,
  "phoneNumber": "0712345678",
  "idempotencyKey": "client-generated-uuid"
}
```

Rules:

- Voting is accepted only in the `voting` phase.
- Only an approved nominee belonging to the current election may be selected.
- Quantity must be an integer from 1 to 100.
- The backend normalises Kenyan mobile numbers and calculates `amountKes = quantity * 10`. Never trust a client-supplied amount.
- The browser sends one UUID purchase idempotency key per intentional checkout. A unique MongoDB index prevents repeated requests from creating multiple STK prompts for the same purchase. A phone number with an `initiating`, `pending` or `review` payment cannot start another active STK prompt until the existing payment is confirmed, failed or manually reconciled.\n- A payment intent is stored before the external STK Push call.
- A successful Daraja request response means only that the prompt was accepted for processing. It does not add votes.
- The public payment reference is an unguessable UUID; `GET /api/payments/:paymentId` returns only its safe status, quantity, amount, nominee and M-PESA receipt.
- Payment is credited only after a successful callback matches checkout request ID, expected amount, expected payer phone and a valid unique M-PESA receipt. Daraja STK password timestamps must use `Africa/Nairobi`, not the Render host timezone.
- The payment state update, `votePurchases` insert and staff audit event are committed in one MongoDB transaction. Repeated callbacks cannot credit the same purchase twice.
- Callback mismatches enter `review`, never `paid`. Failed or review payments do not count as votes. An uncertain network result from the STK initiation call is also marked `review`, not `failed`, and must not invite the voter to submit a second purchase. Staff can resolve review cases only after checking the M-PESA business records.
- Results sum only `votePurchases.quantity`; legacy `ballots` are excluded.

The callback route is `POST /api/payments/mpesa/callback/:secret`. Its secret path component is generated from `MPESA_CALLBACK_SECRET` and must never be logged or exposed.

`GET /api/admin/payments?status=all|pending|paid|failed|review` requires staff bearer authorization and returns masked payer numbers, account references, amounts, nominee, vote quantity and M-PESA receipts for reconciliation.\n\n`POST /api/admin/payments/:paymentId/reconcile` accepts a `decision` of `paid` or `failed`, a 20–500 character verification note, and a valid M-PESA receipt when marking a payment paid. It is permitted only for a payment currently in `review`. A paid decision updates payment state, inserts the vote purchase and records an audit event in one MongoDB transaction. Manual confirmation must only follow an actual check of the M-PESA business statement/portal; it must never be used to guess or force-credit votes.

### `GET /api/results`

Results are available only when `phase === "closed"`. The UI must not request, reveal, cache, or imply access to results before the server permits it.

### Error handling

- Preserve meaningful server error messages without exposing internal stack traces.
- Show loading, empty, success, and failure states for all asynchronous operations.
- Prevent duplicate form submissions while a request is in progress.
- Do not silently swallow a failed request or render fabricated fallback data as real data.
- Escape user-submitted strings before inserting them into HTML. Prefer safe DOM APIs where practical. Do not weaken the existing `escapeHtml` protections.

## 8. MongoDB data and election integrity

The current server uses these MongoDB collections:

- `nominations`: submitted nominations, optional consented profile image, category, election ID and review status.
- `payments`: M-PESA purchase intents, payer phone, requested quantity, server-calculated KSh amount, Daraja checkout IDs, payment status and unique receipt.
- `votePurchases`: immutable election-scoped vote credits created only after a verified successful payment callback; one document per paid purchase.
- `adminEvents`: election changes, nomination decisions and safe payment-operation summaries.
- `categories` and `elections`: configured category data and election phase.
- `voterTokens` and `ballots`: retained legacy collections; no longer used for new voting and legacy ballots are excluded from current result totals.

The server creates payment indexes for unique payment IDs, sparse unique Daraja checkout IDs and M-PESA receipts, per-election payment status, unique vote-purchase payment IDs, and nominee aggregation. It uses MongoDB transactions to change a payment to paid and credit votes exactly once.

Rules:

- Preserve election scoping across nominations, payments, vote purchases, results and administrative events.
- Never count a purchase unless its payment record reached `paid` after callback validation.
- Do not store an unverified browser success state as a vote.
- Never log full payer phone numbers, consumer secrets, passkeys, callback secrets, access tokens, M-PESA receipts or payment callback payloads. Unknown STK outcomes must be placed in `review`; do not send a second prompt automatically.
- Paid voting is not anonymous: the payment record includes payer phone/receipt and vote-purchase record includes the nominee and quantity.
- Do not claim one-person-one-vote. Users may buy multiple votes, including several transactions for the same nominee.
- Do not remove transactions, uniqueness constraints, or phase checks to make a demo pass.
- Do not reset, truncate, drop, or migrate live collections without a verified migration plan and explicit owner approval.
- Do not add fake database records to make the public site appear populated.
- If new collections or indexes are required, document their purpose, uniqueness rules, rollout order, and rollback strategy.

MongoDB Atlas is the persistent production data store. The in-memory preview store is for local preview/testing only; it is not suitable for an actual election.

## 9. Environment variables and Render deployment

The current application reads these exact variables through `process.env`:

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Complete MongoDB Atlas connection URI |
| `MONGODB_DATABASE` | Database name; defaults to `mmu_awards` |
| `AWARDS_ELECTION_ID` | Election namespace; defaults to `mmu-awards-2026` |
| `AWARDS_PHASE` | `draft`, `nominations`, `voting`, or `closed` |
| `VOTER_HASH_SECRET` | Random HMAC secret; minimum 32 characters for Mongo-backed voting |
| `AWARDS_ADMIN_TOKEN` | Secret bearer token used by staff operations |
| `PORT` | Port supplied by Render |

Operational rules:

- Put production values in Render **Environment Variables**, not Git.
- Do not commit `.env`, secret files, database credentials, generated secrets, ballot codes, or access tokens.
- Do not print `process.env`, the full MongoDB URI, or secret values to logs.
- Keep `MONGODB_URI` as a URI beginning with `mongodb://` or `mongodb+srv://`. Do not add the variable name, quotation marks, Markdown fences, or a leading space to its value.
- URL-encode special characters in the MongoDB username/password component of the URI.
- Preserve Render's existing service, repository connection, start command, and working database connection while doing frontend work.
- Do not introduce Cloudflare, another host, another database, or a separate frontend deployment unless the owner approves the change.
- Do not change the live election phase as part of styling work.
- If changing configuration is necessary, state exactly which Render variable changes and why. Never ask the owner to paste production secret values into chat.

For local development, use a local `.env` only if a dotenv loader is intentionally added and documented. The current `server.js` does not load `.env` by itself. Do not add a dependency merely to support an unnecessary local workflow.

## 10. Security, privacy, and abuse resistance

This is a campus awards process that handles personal information and ballot records. Build privacy and security into the UI and do not make stronger promises than the implementation supports.

- Do not describe the system as anonymous or guarantee anonymity. The current paid-voting implementation is not anonymous. Payment records contain payer phone number and receipt; separate vote-purchase records contain nominee and quantity. Do not claim anonymity or one-vote-per-person.
- Do not claim verified voter eligibility or one-person-one-vote is automated. The current model lets a purchaser buy multiple votes, so the university must approve the pay-to-vote rules and anti-abuse limits.
- Do not call the current admin-token mechanism institutional SSO or role-based identity management. It is a bearer-token staff gate.
- Never place `AWARDS_ADMIN_TOKEN`, `VOTER_HASH_SECRET`, M-PESA consumer keys/secrets, passkeys or `MPESA_CALLBACK_SECRET` in client-side JavaScript, HTML, CSS, public configuration, URLs, or browser storage.
- Send the admin token only in the `Authorization` header over HTTPS. Do not echo it in the UI or logs.
- Never expose pending nominations, staff review actions, payer phone numbers, payment credentials, callback secrets or private configuration in public endpoints. The public payment status endpoint must return only the safe status and receipt data needed by the purchaser.
- Continue escaping nomination content and validating it on the server. Frontend validation improves usability but does not replace server validation.
- Do not add third-party analytics, trackers, advertising SDKs, or external script dependencies without explicit approval and a privacy review.
- Avoid sending names, nomination reasons, payer phone numbers, receipts, vote purchases, payment payloads or secret values to third-party services other than the required Daraja payment request.
- Public nominee profile pages are permitted only for approved nominees once voting opens; they may show the nominee's name, affiliation, nomination summary and a photo only when separate photo-publication consent was recorded. Never include contact details or sensitive personal information.
- Provide clear consent and privacy explanations at the point of collection.
- Before a real campus election, the owner/university must confirm eligibility rules, code distribution, a privacy notice and lawful basis, retention/deletion, access control, backup/recovery, result review/certification, election dates, and tie rules. Consider review by the university's data-protection lead and an appropriate DPIA.

If a security feature is missing, report it as a release blocker or known limitation. Do not hide the limitation behind reassuring copy.

## 11. Frontend engineering and accessibility standards

### Responsive design

Design mobile-first. The experience must work at minimum on:

- 320px narrow phones.
- 360–390px common Android phones.
- 430px large phones.
- 768px tablets.
- 1024px small laptops.
- 1280px and wider desktop screens.

Requirements:

- No horizontal overflow at any supported viewport.
- Navigation must work with touch and keyboard.
- Forms must be readable and operable without zooming.
- Buttons and touch targets should be comfortably usable on phones.
- Category grids must reflow into readable layouts rather than shrinking text to fit.
- The voting ballot must remain clear and easy to operate on small screens.
- Test long names, long category labels, validation messages, and empty states.

### Accessibility

Target WCAG 2.2 AA:

- Semantic landmarks, logical heading order, accessible names, and associated labels.
- Keyboard access for all actions; visible focus states.
- Correct `aria-live` or status messaging for async results without excessive announcements.
- Sufficient colour contrast for normal and large text and all interactive states.
- Never communicate phase/status by colour alone.
- Respect `prefers-reduced-motion`.
- Use native form semantics and meaningful validation.
- Do not remove skip links or focus styles.
- Do not use colour combinations that make text difficult to read simply because they match the brand.

### Performance and maintainability

- Keep the page lightweight and fast on ordinary mobile data and mid-range Android devices.
- Prefer CSS and local assets over large animation libraries.
- Avoid unnecessary npm dependencies, heavy icon packs, video backgrounds, and large images.
- Optimise image dimensions and formats; lazy-load below-the-fold imagery where appropriate.
- Do not introduce a complex frontend framework solely for visual styling.
- Keep CSS organised into tokens, base styles, components/sections, responsive rules, and motion/accessibility rules.
- Keep browser JavaScript understandable and modular; do not turn the single app script into an unmaintainable block.
- Avoid inline styles and duplicated magic values when reusable classes/tokens will do.

## 12. Testing requirements

Run `npm test` after any meaningful frontend or backend change. Existing tests cover nomination review, one-time-code issuance/redemption, election scoping, phase restrictions, result visibility, page delivery, and security headers.

For UI changes, also verify:

- The page loads without JavaScript console errors.
- The page obtains `/api/state` successfully.
- Phase-specific content is correct for all four phases.
- Category names and IDs remain aligned with the backend.
- Pending nominations never appear in the public nominee list.
- Nomination form validation and consent work.
- Staff review requests include the bearer token in the request header, not in a URL.
- Approval updates the public state correctly.
- Ballots enforce one choice per category and use approved nominee IDs.
- A reused or invalid ballot code is rejected.
- Results remain inaccessible until the phase is closed.
- The preview banner appears only when `storageMode === "preview"`.
- Mobile navigation, forms, ballot, and staff tools remain usable.
- Reduced-motion and keyboard navigation work.

If browser automation or a real browser is unavailable, say so and provide the exact manual checks not completed. Do not claim visual/browser QA based only on reading CSS.

Never run tests against production in a way that creates real nominations, initiates M-PESA STK pushes, creates purchases, credits votes, changes a real phase, or modifies live university data. Use isolated test settings/data and mocked provider responses.

## 13. Scrum delivery approach

Work in small, demonstrable increments. The product owner expects focused progress and a working result, not a large unexplained rewrite.

### Work sequence

**Sprint 0 — Baseline and safety**

- Inspect the current branch and working tree.
- Run the existing test suite.
- Confirm Render still serves the app and MongoDB remains connected.
- Capture the current route/API and UI behaviour before redesign.
- List known gaps and blockers without changing live election state.

**Sprint 1 — Ceremony visual system**

- Establish the university palette as CSS tokens.
- Establish typography, spacing, layout, buttons, fields, focus states, and reusable visual patterns.
- Replace generic green-first styling with the MMU gold/beige and brick-red-led identity, with green and Mara blue as supporting colours.
- Create a distinctive ceremony hero and polished public masthead.
- Verify contrast and responsive behaviour before expanding the redesign.

**Sprint 2 — End-to-end public journey**

- Refine award-category discovery.
- Improve phase-aware nomination form and feedback.
- Improve nominee presentation and voting ballot.
- Improve final confirmation, successful submission, and closed-results presentation.
- Preserve the existing API and backend rules.

**Sprint 3 — Staff operations and release hardening**

- Refine the staff review and ballot-code issuance experience.
- Verify protected staff operations.
- Re-run tests and manual end-to-end checks.
- Review privacy language, keyboard use, contrast, responsive behaviour, and production configuration.
- Present a concise release checklist and any remaining blockers.

The owner may reorder or combine work based on time. Do not skip baseline checks or security-critical verification just to claim the sprint is complete.

### Definition of done for each increment

A work item is complete only when:

1. The requested behaviour/design is implemented in the actual repository.
2. Existing backend contracts and election controls are preserved or intentionally migrated with tests.
3. `npm test` passes, or a specific failure is reported with its cause.
4. Relevant viewports and interaction states have been checked.
5. No credentials, generated ballot codes, or private voter data were introduced into source control.
6. The change is committed to the intended branch using a descriptive message, subject to the owner's repository workflow.
7. The report explains what changed, what was tested, what remains, and whether Render auto-deployed the commit.

## 14. Production-readiness gates

A successful Render deployment proves the service started; it does not by itself prove the whole election workflow is safe or production-ready.

Before opening a real nomination or voting period, verify at least:

- Render logs show the server started in **MongoDB mode**, not preview mode.
- `GET /api/state` reports `storageMode: "mongodb"`.
- MongoDB Atlas network access and database user permissions are appropriately restricted.
- Production secrets are present, strong, independent, and absent from Git.
- Staff can access review operations without exposing the bearer token.
- Nomination creation, pending review, approval, and public nominee visibility work end to end.
- Ballot codes can be generated by authorised staff, distributed safely, redeemed once, and rejected on reuse.
- Vote submission is transactionally persisted and survives a server restart.
- Results are withheld until the phase is closed.
- Database backups/recovery, retention/deletion, incident contacts, and data-protection arrangements are understood.
- Election dates, eligibility rules, tie rules, and result certification have been confirmed by the responsible university stakeholders.

If any gate is not verified, state it plainly. Do not say “production-ready” just because the page renders or a deployment is green.

## 15. How to report work

At the end of each task, report in this order:

1. **Changed:** the real files and behaviours changed.
2. **Verified:** exact commands/tests run and their result.
3. **Deployment:** whether a commit was pushed and whether Render deployed it; do not assume auto-deploy succeeded.
4. **Outstanding:** concrete defects, missing decisions, or release blockers.

Be direct. Do not bury failures, overstate verification, invent progress, or claim that an external service was configured unless it was actually inspected and changed.


## 16. Current implementation update — December 2026

The current implementation has moved beyond the initial single-page shell. Re-read the current source before making further changes.

### Current design and assets
- The supplied Maasai Mara University logo is stored at `public/mmarau-logo.png`. Use it in the public masthead and footer without recolouring or distorting it.
- The public experience is implemented in `public/index.html`, `public/styles.css`, and `public/app.js`.
- The independent staff workspace is served at `/admin` from `public/admin.html`, styled by `public/admin.css`, and powered by `public/admin.js`.
- The design system uses golden/beige and brick red as the principal identity, with green and Mara River blue as supporting colours. HEX values remain considered implementation approximations, not formal university digital brand values.
- The public footer credits Isack Ochieng and links to the supplied portfolio and this project repository. Preserve the credit links unless the owner asks to change them.

### MongoDB bootstrap and source JSON
- `data/award-categories.json` is the version-controlled source for the thirteen configured award categories.
- `data/election.json` contains safe initial election metadata and the default initial phase. It contains no participant data or secrets.
- MongoDB stores election documents in `elections`, categories in `categories`, nominations in `nominations`, Daraja payment intents in `payments`, confirmed vote credits in `votePurchases`, and administrative events in `adminEvents`. `voterTokens` and `ballots` remain legacy collections and do not participate in current voting.
- On startup, `connectToMongo` creates the required indexes and inserts the election/category bootstrap records when missing. It does not wipe existing nominations, codes, or ballots.
- `npm run seed:db` runs `scripts/seed-mongo.js`. It requires a valid MONGODB_URI and preserves an existing election's phase; it updates the configured category labels/descriptions/order and creates the expected indexes.
- The current election phase is persisted in MongoDB after bootstrap. AWARDS_PHASE only supplies the initial phase when the election record is first created. Subsequent authorised phase changes are made through the staff API and survive service restarts.

### Current staff API
- `GET /api/admin/overview` returns phase and operational counts.
- `GET /api/admin/nominations?status=pending|approved|rejected` returns the selected review queue.
- `POST /api/admin/nominations/:id/approve` approves a pending nomination.
- `POST /api/admin/nominations/:id/reject` rejects a pending nomination.
- `GET /api/admin/payments?status=all|pending|paid|failed|review` returns protected, masked M-PESA transaction records for staff reconciliation.
- `POST /api/admin/phase` changes the persisted election phase and records an administrative event.
- Every route under /api/admin/ requires the AWARDS_ADMIN_TOKEN bearer credential.
- The browser staff token is held only in page memory and is not saved to localStorage, sessionStorage, cookies, or a URL.\n- Approved nominees have public share pages at `/nominee/:id`; pages are unavailable before voting opens.\n- Optional nominee photos are stored as image binary data in the nomination document in MongoDB; publishing a submitted photo requires separate consent.\n- The social profile page returns server-rendered Open Graph and Twitter Card metadata and an image endpoint, so social crawlers receive actual nominee details and a preview image.\n- The public nominee list provides direct share links for WhatsApp, Facebook, X, LinkedIn and a native device share-sheet option. Instagram/TikTok support depends on OS share targets and is not guaranteed by a direct URL.

### Operations and CI
- Configure Render's health check path as `/api/health` when using Render's health-check setting. The endpoint returns HTTP 200 only when the process has a connected MongoDB database; preview storage is reported as degraded.
- Render continues to use `npm install` and `npm start`. No frontend build is required.
- `.github/workflows/ci.yml` runs `npm ci` and `npm test` for pushes and pull requests targeting main.
- Tests now cover the public and staff pages, phase controls, review/rejection, election isolation, code use, and results visibility. Do not claim they pass until CI or a local run confirms it.


## 17. Paid voting with M-PESA Daraja (current implementation)

The product owner has proposed a price of KSh 10 per vote. Do not enable paid voting based only on a payment-initiation response or browser state.

- Safaricom M-PESA Daraja STK Push is the selected payment provider.
- The old one-time-code endpoints return HTTP 410. Existing token and ballot collections are retained for historical preservation only.
- The current flow creates a payment intent first, initiates STK Push server-side, and creates vote credits only after a successful callback matches the checkout ID, exact amount, payer phone and M-PESA receipt.
- Use idempotent callback processing, unique M-PESA receipt numbers, election-scoped purchases/votes and an administrative payment event trail.
- Store payment provider credentials only as Render environment variables; never put consumer keys, consumer secrets, passkeys, callback secrets, phone numbers, or receipts in Git or frontend code.
- The public UI displays KSh 10 per vote, accepts a quantity from 1 to 100, validates Kenyan mobile numbers, shows pending/failed/paid/review states and displays the M-PESA receipt after confirmation.
- One purchase targets one approved nominee and category. Multiple votes may be purchased in one payment; multiple separate purchases are allowed. The university must approve any future per-person or per-number limits, settlement reconciliation and refunds before launch.
- Paid votes are not anonymous. Explain that payment records and nominee-directed votes may be operationally correlated; do not claim anonymity.
- Never issue votes from the STK Push request acknowledgement. Only provider-confirmed success creates votes. Callback mismatch records are placed in `review` and add no votes.
- Do not migrate or delete existing ballot/token collections until an explicit migration and reconciliation plan is approved.
