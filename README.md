# Blood Donation Platform: Core Domain Layer

**Delivered now:** domain logic, PostgreSQL schema with row-level security, and a test suite (24 passing).
**Not yet built:** HTTP routes, OTP provider integration, Socket.IO live updates, WhatsApp and Google Maps UI, admin dashboard, analytics, public QR verify page, appointment booking, and the frontend. These are the next build steps and can plug into the modules below without changes.

Run tests: `npm test` (Node 20+, zero dependencies).

## Stack and reasons

- **Node.js 20+ (ES modules):** the core has no dependencies, so the rules run and test anywhere. The planned API layer is Express with Socket.IO.
- **PostgreSQL + PostGIS:** row-level security (RLS) enforces privacy inside the database, so an API bug cannot leak contacts. PostGIS with GIST indexes handles radius queries.
- **Redis:** OTP rate limiting and the Socket.IO adapter for live request updates.
- **OTP:** an SMS provider with DLT registration, which Indian SMS requires.
- **Maps:** Google Maps Platform. Store your own coordinates and check the caching terms before storing Google place data.
- **Hospital documents:** a private encrypted bucket (KMS), accessed only by admins through short-lived signed URLs.
- **Frontend (planned):** React with Next.js.

## Architecture

```
Client (web/mobile) ─► API (Express, OTP session) ─► Domain modules (src/) ─► PostgreSQL (RLS)
                                  │                                           │
                                  └──────────── Redis / Socket.IO ◄───────────┘
```

Domain modules are pure functions over plain objects. Persistence adapters load and save these objects. Tests exercise the rules without a database.

## How each rule is enforced

- **Privacy gating (req 2):** contacts live in `contact_details`, separate from profiles. In code, `readCounterpartContact` (`src/privacy.js`) is the only function that returns them, and it requires both acceptances. In the database, the `contact_release` RLS policy applies the same rule to any query from `app_user`, so a direct query is filtered too. Every attempt, allowed or denied, is written to the audit log. Public responses pass through `toPublicView`, which is an allow-list.
- **Eligibility cooldown (req 3):** `deferDonor` sets `deferredUntil`. `effectiveStatus` derives availability from the clock on every read, so availability returns automatically with no cron job. A deferral with no end date fails closed. A sweep job can persist status for reporting.
- **Blood compatibility (req 11):** the recipient-side table in `src/compatibility.js` lists the red-cell donor groups for each recipient group. An O+ request reaches O+ and O- donors only. This is applied as a hard filter before any scoring.
- **Matching (req 10):** hard filters run first (compatibility, eligibility, no self-matching, radius). Survivors are ranked by a weighted score: proximity 0.5, availability 0.2, donation gap 0.3. Results contain donor ids, distance and score. They never contain coordinates.
- **Communication monitoring (req 4):** `AuditLog` is hash-chained, so any edit or deletion breaks `verify()`. The database role cannot UPDATE or DELETE `audit_log`. It stores metadata only: who, with whom, when, channel, and match. Message bodies, if stored, use envelope encryption and are readable only by an investigator role with logged access.
- **Hospital posting (req 6):** `createRequest` requires an approved hospital in a permitted Tamil Nadu city. The schema also has a `CHECK (state = 'Tamil Nadu')` constraint.
- **QR verification (req 17):** `signRecordToken` makes an HMAC-SHA256 token containing only a record id and issue time. The public verify page reveals validity and date, never names.

## Decisions I made (all configurable in `src/config.js`)

- **Medical cooldown:** 90 days (`COOLDOWN_DAYS`). This is a placeholder; use the blood bank's deferral policy per reason code.
- **Donation spacing:** 90 days between donations.
- **Donor age:** 18 to 65. Confirm against the blood bank's policy.
- **Match radius:** 15 km, with weights as above.
- **Hospital cities:** a 10-city placeholder list. Load the full official list.
- **Scope of compatibility:** red-cell rules only. Platelet and plasma rules differ and are not included.

## Legal and regulatory flags (not legal advice; have counsel review)

- **DPDP Act 2023:** health data needs explicit consent and a stated purpose. Collect only what is needed (for example, birth year rather than date of birth), define retention periods, and plan breach notification to the Data Protection Board.
- **IT Act 2000 s.43A and SPDI Rules 2011:** medical records count as sensitive personal data. Check how these interact with the DPDP rules as they take effect.
- **Communication monitoring:** logging metadata with notice in the terms is a defensible base. Recording call audio or reading message bodies needs explicit consent and a lawful basis. Interception is for authorised agencies under IT Act s.69, so the platform should respond to lawful requests and should not build its own surveillance.
- **Drugs and Cosmetics Act 1940:** blood collection must be done by licensed blood banks. The platform should connect donors and recipients, not collect or hold blood.
- **Aadhaar:** the Aadhaar Act 2016 restricts who may use Aadhaar authentication. Use mobile OTP for verification unless you are a permitted entity.
- **WhatsApp Business Platform:** outbound messages need opt-in and approved templates.
- **Google Maps Platform:** follow its caching and attribution terms.

## Key workflows

1. **Request creation:** `createRequest` checks OTP verification and, for hospitals, approval and location.
2. **Matching:** `proposeMatches` runs `rankDonors` and creates pending matches with no contact data.
3. **Acceptance:** `acceptMatch` records each party's acceptance with a timestamp.
4. **Privacy release:** `releaseGate` opens only when both parties have accepted, the match is live, and it is not a self-match. `readCounterpartContact` then returns the other party's contact.
5. **Eligibility cooldown:** `deferDonor` on a medical deferral. Availability returns when the clock passes `deferredUntil`.
6. **QR verification:** `recordDonation` creates the donation and signs the token. `verifyRecordToken` checks it on the public page.

## Test plan

**Implemented (`test/core.test.js`, 24 tests):**

- **Privacy:** no contact after one acceptance; both parties receive contact after both accept; a third party is denied on a fully accepted match and the attempt is logged; a cancelled match releases nothing; public views exclude phone and address.
- **Compatibility:** the full red-cell table for O+, O-, and AB+; an A+ donor is never offered an O+ request; unknown groups are rejected.
- **Eligibility:** blocked during cooldown; restored automatically at expiry; fails closed with no end date; recent-donation spacing.
- **Matching:** only compatible, eligible, in-radius donors; requester excluded; output has no coordinates; proposed matches start unaccepted with no contact data.
- **Audit:** the hash chain verifies when untouched and detects an edited entry.
- **QR:** a genuine token verifies; a tampered token and a wrong secret are rejected.
- **Hospital rules:** approved and permitted city can post; outside Tamil Nadu is refused; unapproved is refused.

**Next, against PostgreSQL:**

- Connect as `app_user` with no `app.user_id` set and confirm zero rows from `contact_details`.
- With one accepted pair, confirm each party can read only the other's row and no other user's row.
- Run an insecure-direct-object-reference test on every contact-returning endpoint, using a third-party account.
- Load-test the radius query on a realistic donor count.
- Verify the audit table rejects UPDATE and DELETE for `app_user`.
