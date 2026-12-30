# Rampguard notes

Feature flags with gradual rollout and automatic rollback. Read this first each session.

## Status
Milestones 1 to 5 done. Milestone 6 files written and tested locally. Not deployed, nothing committed:
Nikhil does both by following `DEPLOYMENT.md`.

## Done
- 2026-12-30, M1: `docs/ARCHITECTURE.md`, `docs/DATABASE.md`, `docs/API.md`. Own git repo created.
- 2026-12-30, M2: pnpm workspace, strict TypeScript, ESLint, and `packages/evaluator` with 77 tests.
  Tests were checked by breaking the code in 10 ways, and all 10 were caught.
- 2026-12-30, M3: `apps/api` with login, projects, members, SDK key management, flags and audit log.
  Tested against Docker Postgres. Of 10 deliberate bugs, 9 were caught at first. The tenth (no lock
  around flag changes) showed a weak test, which now forces the requests to overlap.
- 2026-12-30, M4: SDK API and change hub in `apps/api/src/sdk`, `packages/sdk`, `apps/demo-shop`.
  Checked in a browser: 10% lit 102 of 1,000 shoppers, 30% lit 301 and dropped none. The shop kept
  taking orders with the API stopped. 10 deliberate bugs: 8 caught at first, all 10 after better tests.
- 2026-12-30, M5: events (`sdk/events.ts`, `packages/sdk/src/events.ts`), rollback checker
  (`apps/api/src/rollback`), dashboard, "Break checkout", and the Playwright demo test. 11 deliberate
  bugs, all caught. The browser check found one real bug: the policy form refused 7.5 points.
- 2026-12-30, M6: `deploy/` (Dockerfile, compose, Nginx), GitHub Actions, `DEPLOYMENT.md`. The whole
  production setup ran locally over HTTPS with a fake Let's Encrypt, and the demo rolled back in 27 s.
  Found and fixed: with the API down, Nginx kept visitors waiting for over 10 s (now 3 s).

## Agreed with Nikhil
- Rampguard has its own git repo, separate from the outer `Practice` one.
- Roles: owner, editor, viewer. Owners add existing users by email. No invitation emails.
- Public demo user can toggle, change percentage and reset. Shared by all visitors.
- Add to resume and start applying after **milestone 5**, with a recorded demo video.
- Hosting uses free tiers only (AWS, Neon, GitHub). It is a learning project with low traffic, so do not build for scale.

## Product decisions (approved by moving on to M2, ARCHITECTURE.md section 8)
1. No automatic rollback at 100% rollout, since no comparison group exists.
2. Browser events are displayed but never trigger a rollback, since browser keys are public.
3. Each change to the switch, percentage or rules restarts the comparison.

## Key ideas to remember
- Count users, not requests. Exclude users matched by a targeting rule.
- Rollback needs sample size + 5-point gap + z-score of 3 + unchanged flag version.
- Event UUID is made once in the SDK. The database primary key removes duplicates.
- Keep the database idle when nothing happens, so Neon can sleep.

## Evaluator decisions
- Never change the `getBucket` formula: live users would switch groups. A test pins 5 results.
- TypeScript stays on 6.0: typescript-eslint 8.79 supports only versions below 6.1.
- The attribute name `id` in a rule always means the user ID. A rule with no conditions matches nobody.
- ESLint blocks imports, `Math.random`, `Date`, `fetch` and similar in the evaluator, to keep it pure.

## API decisions
- Project routes are built only with `projectRoute(permission, handler)`, which checks login,
  membership and role first. Add new project routes to the table in `test/access.test.ts`.
- Flag changes lock the environment row, then compare `expectedVersion`. A stale one gets 409.
- `recordAudit` needs a transaction, so a change and its audit entry are saved together.
- Saving identical settings changes nothing: no new version, no audit entry.
- Requests without an Origin header (curl) are allowed. Browsers always send it on cross-site writes.
- scrypt uses about 32 MB per login attempt. Remember this when choosing the EC2 size.
- Never edit a migration that has been applied. Add a new file.

## SDK and demo decisions
- Every flag change goes through `changeFlags()`: lock, change, commit, then push. Rollback must too.
- `keepStreamOpen()` owns reconnecting. The browser entry must not import evaluator code (ESLint checks).
- Demo SDK keys come from `.env`, and the seed stores their hashes, so no key is copied by hand.
- `pnpm demo:release new-checkout 10` does from the terminal what the dashboard does with a click.

## Rollback and dashboard decisions
- `decide.ts` is pure maths and `measure.ts` is the one counting query. The dashboard shows the same
  counts the checker uses, so the two can never disagree.
- The checker switches off only the exact version it measured, so it can never undo a newer change.
- `evaluate()` records an exposure. `isEnabled()` only looks and sends nothing.
- The demo policy is easier (5 minutes, 50 users) than the default (15 minutes, 100 users).
- `EVENT_USER_SECRET` hashes user IDs. It must be in `.env`, or the API will not start.
- React Router stays on 7: version 8 needs Node 22.22 or later.
- Looks: dashboard is road signs (Overpass font), shop is enamel colours (Baloo 2, Mukta).

## Deployment decisions
- GitHub builds ARM images, the server only downloads them. Nikhil deploys by hand, so no server key in GitHub.
- Nginx gets certificates with its built-in ACME module, so there is no Certbot.
- Only `/health/live` is public. `/health/ready` wakes Neon.
- No domain for now: `SITE_ADDRESS` is the server's IP, using Let's Encrypt's 6-day IP certificates. The shop is
  on port 8443. Switching to a domain later changes that one line (tested both ways).
- No DuckDNS: networks using OpenDNS block it as malware. Neon uses the direct, not pooled, connection.

## Environment
- Docker runs through OrbStack. Local Postgres is on port **5433**. Port 5432 is a separate Homebrew one.
- `pnpm db:up`, `pnpm migrate up`, `pnpm seed:demo`, `pnpm dev:api`, `pnpm dev:dashboard` (port 5173),
  `pnpm dev:shop` (port 5174). Needs `.env`, copied from `.env.example`.
- Tests erase and rebuild `rampguard_test`. `pnpm test:e2e` does the same with
  `rampguard_e2e_test`, on its own ports, in your installed Chrome. Neither touches `rampguard_dev`.
- `pnpm check` runs type check, lint, tests, build and the Playwright demo.

## Next
1. Nikhil answers the interview questions from M1 to M5.
2. Record the demo video, add Rampguard to the resume, and start applying.
3. Nikhil follows `DEPLOYMENT.md` with the IP address. Student Pack domain applied for, switch when it arrives.
4. Milestone 7: README, demo login, load test, known limits.

## Later
- Nothing outside the server watches the site. A free uptime checker on `/health/live` would.
