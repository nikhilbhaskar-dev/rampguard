# Rampguard architecture

Status: approved and built (milestones 2 to 5). Deployment files are ready: see [DEPLOYMENT.md](../DEPLOYMENT.md).
Related: [DATABASE.md](DATABASE.md), [API.md](API.md)

## 1. What it does

A team puts a new feature behind a flag and releases it to a small share of users.
Rampguard compares how often users with the feature hit errors against users without it.
If the feature is clearly worse, Rampguard turns the flag off and records why.

## 2. The parts

```
  Team member's browser                 Shoppers / simulated users
          |                                       |
          v                                       v
  +----------------+                   +--------------------+
  | apps/dashboard |                   |   apps/demo-shop   |
  | React          |                   | Node server + page |
  +-------+--------+                   |  uses packages/sdk |
          |                            +----+----------^----+
          | session cookie                  |          |
          |                          events |          | live flag
          |                      (batched)  |          | updates (SSE)
          v                                 v          |
  +----------------------------------------------------+----+
  | apps/api   (one Node process)                           |
  |                                                         |
  |  Management API    SDK API        Rollback checker      |
  |  login, flags,     stream,        every 10 s, only      |
  |  members, audit    evaluate,      flags with new events |
  |                    events                               |
  |         \             |               /                 |
  |          +---- change hub (in memory) ---- pushes SSE   |
  +---------------------------+-----------------------------+
                              v
                         PostgreSQL
```

| Package | Job | May do I/O? |
|---|---|---|
| `packages/evaluator` | Given flag settings and a user, answer on or off and why | No. Same input, same answer |
| `packages/sdk` | Cache flags, listen for updates, send events | Yes |
| `apps/api` | Store data, check permissions, stream changes, roll back | Yes |
| `apps/dashboard` | What the team sees and clicks | Only through the API |
| `apps/demo-shop` | Example customer of the SDK, plus the traffic simulator | Only through the SDK |

The SDK has two entry points. `@rampguard/sdk/node` includes the evaluator.
`@rampguard/sdk/browser` does not, because browsers never evaluate rules.

Request and response shapes are Zod schemas inside `apps/api`, exported for the dashboard
to reuse. This avoids adding a fifth shared package.

## 3. How a flag is decided

The evaluator checks these in order and stops at the first match:

1. Flag missing: return the default the developer passed in.
2. Flag switched off: **off**.
3. A targeting rule matches: use that rule's on/off answer. Rules run top to bottom.
4. No user ID: **on** only if the rollout is 100%, otherwise **off**.
5. Percentage rollout:

```
bucket = murmur3_32(flagKey + ":" + salt + ":" + userId) mod 10000     -> 0 to 9999
on     = bucket < rolloutBps                                          -> 10% is 1000
```

**Why the same user always gets the same answer:** the bucket depends only on the key, salt
and user ID, and none of those change.

**Why raising the percentage never removes anyone:** only the cut-off moves. A user in bucket
742 is on at 10% (cut-off 1000), and still on at 20% (cut-off 2000).

**Why the flag key is hashed too:** otherwise the same unlucky users would be first for every
feature.

Rules are lists of conditions joined by AND. Operators are `in`, `not_in`, `contains`,
`starts_with`, `ends_with`, `greater_than` and `less_than`. If the user does not have the
attribute, the condition is false, including for `not_in`. The attribute name `id` always means the
user ID. A rule with no conditions matches nobody.

Each answer carries a reason: `FLAG_NOT_FOUND`, `FLAG_OFF`, `RULE_MATCH`, `NO_USER_ID` or
`ROLLOUT`. Section 6 needs the reason to keep the comparison fair.

## 4. Live updates

1. The SDK opens one long-lived HTTP response (Server-Sent Events) and receives a **full
   snapshot** of its environment's flags.
2. When a flag changes, the API saves it, commits, then pushes a new full snapshot.
3. If the connection drops, or nothing arrives for 60 seconds, the SDK reconnects. It waits
   1 s, 2 s, 4 s and so on up to 30 s, with some randomness so clients don't all return at once.
4. The API sends a heartbeat every 25 seconds so Nginx does not close an idle connection.

Full snapshots are larger than sending only the change, but a client can never miss a change
and drift out of date. Reconnecting and connecting for the first time are the same code path.

Each environment has a `revision` number that goes up on every change. The SDK ignores a
snapshot older than the one it has, so two quick changes arriving out of order are harmless.

**When the API is down**

| Situation | SDK behaviour |
|---|---|
| Never loaded any flags | Uses the default passed in code, normally `false` |
| Loaded earlier, then lost connection | Keeps using the last known flags |

Risk: a disconnected SDK does not hear about a rollback until it reconnects. The alternative,
turning every feature off whenever the network blips, would cause outages of its own.

If the API refuses the key (401), the SDK stops trying, says so once in the log, and keeps its last
flags. Revoking a key closes its open connections immediately.

The first snapshot of a new connection is always accepted, even with a lower `revision`. Otherwise,
restoring the database from a backup would leave every SDK ignoring updates.

**Browser keys** work differently. The browser sends the user's details, the API evaluates, and
only `{ flagKey: true/false }` returns. The browser's live stream says only "something changed",
and the SDK then asks again. Flags not marked `browser_visible` are never mentioned.

## 5. Events

```ts
const checkout = flags.evaluate('new-checkout', user, false); // records an exposure
if (checkout.enabled) { ... }
checkout.reportSuccess();   // or checkout.reportError()
```

The result is reported on the decision object, not by flag name. If the flag flips while a
checkout is in progress, the error still counts against the version that user really saw.

- The SDK sends a batch every 2 seconds or at 100 events, whichever comes first.
- Each event gets a UUID **when created**. Retries send the same UUID.
- `(environment_id, event_id)` is the primary key, and duplicates are ignored on insert. The
  database guarantees no double counting, even if two retries arrive together.
- IDs are per event, not per batch, so events can be regrouped between retries.
- The SDK retries network failures, 429 and 5xx. Its memory buffer has a fixed limit. When
  full, it drops the oldest events: losing metrics is better than crashing the customer's app.
- User IDs are stored as a keyed hash (HMAC), not in plain text.

## 6. Automatic rollback

Every 10 seconds the checker looks at flags that received new results since its last run.

**Who is compared.** Only users decided by the percentage rollout. Users forced on by a rule
(for example, internal testers) are left out because they are not a random sample.

**What is counted.** Users, not requests, so one user retrying 500 times cannot cause a
rollback:

```
error rate = users with at least 1 error / users who reported any result
```

**Which events.** Received within the window, using the server's clock, and produced by the
**current version** of the flag's settings. Turning a flag back on creates a new version, so
errors from before the fix cannot trigger a second rollback straight away.

**All four must be true to roll back:**

| Check | Default | Why |
|---|---|---|
| Enough users in both groups | 100 each | Three users prove nothing |
| Error rate is higher by a set amount | 5 percentage points | Ignore differences too small to matter |
| The gap is unlikely to be luck | z-score of 3 or more | See below |
| Flag is still on, at the same version | | Someone may have just changed it |

**Why the z-score is needed.** Suppose both groups truly fail 5% of the time, with 100 users
each. The gap between them naturally wobbles by about 3 points, so a 5-point gap appears by luck
in roughly 1 check out of 20. We check every 10 seconds, so false alarms would be common. The
z-score divides the gap by its expected wobble. Requiring 3 makes a lucky trigger about 1 in 700
per check. Repeated checks still raise the overall chance, which is a known limit.

**Turning it off exactly once.** One transaction does all of this:

```
1. UPDATE the flag to off, only WHERE it is on AND its version is the one we measured
2. If 0 rows changed: stop, somebody else got there first
3. INSERT the rollback record with the numbers and reason
4. INSERT the audit entry, actor = system
COMMIT, then push the update to SDKs
```

A unique constraint on `(flag, environment, version)` is a second safety net. Rampguard never
turns a flag back on by itself. A person must do that.

## 7. Security

| Risk | Protection |
|---|---|
| Stolen database reveals passwords | scrypt with a salt per user, built into Node |
| Stolen database reveals SDK keys | Only the SHA-256 hash is stored. The key is shown once |
| Stolen session | Random token in an HttpOnly, Secure, SameSite=Lax cookie. Stored hashed, can be revoked |
| Another site submits requests as you (CSRF) | SameSite cookie, plus an Origin check on every write that a browser sends |
| Reading another team's project | Every query is limited by project membership. Non-members get 404, so IDs reveal nothing |
| Browser user reads targeting rules | Browser keys get only on/off answers. Tests will assert this |
| Password guessing | Limit failed logins per IP + email, and per IP |
| Event flooding | Limit per SDK key, batch size and body size |
| Fake errors sent to force a rollback | Only events from **server** keys count (decision 2 below) |

SHA-256 suits SDK keys but not passwords. Keys are 32 random bytes, so guessing is hopeless and
a fast hash is fine on every request. Passwords are guessable, so they need a slow hash.

**Roles**

| Action | Viewer | Editor | Owner | Demo user |
|---|---|---|---|---|
| See flags, metrics, audit log | yes | yes | yes | yes |
| Switch flag on/off, set percentage | | yes | yes | yes |
| Create flags, edit rules and rollback policy | | yes | yes | |
| Manage members and SDK keys | | | yes | |
| Reset the demo project | | | yes | yes |

The demo user cannot type text that other visitors would see, or create projects.

## 8. Decisions and tradeoffs

Decisions 1 to 3 change what the product does.

1. **At 100% rollout, automatic rollback stops.** Nobody is left without the feature to compare
   against. The dashboard will say "Not monitored: no comparison group". Teams should hold at
   50% or 90% until confident.
2. **Browser events are shown but never trigger a rollback.** A browser key is public, so anyone
   could send fake errors and switch off your feature. Cost: features that fail only in the
   browser are not protected in version 1.
3. **Every settings change restarts the comparison.** Moving from 10% to 20% needs a fresh
   sample. Slower, but old and new data never mix.

| # | Choice | Instead of | Why, and what it costs |
|---|---|---|---|
| 4 | SSE | WebSockets | Updates only flow one way. Plain HTTP, simpler behind Nginx |
| 5 | SSE read through `fetch` | Built-in `EventSource` | `EventSource` cannot send headers, so the key would sit in the URL and in logs. We write a small parser and reconnect logic |
| 6 | Sessions in Postgres | JWT | Logging out really works. Costs one lookup per request |
| 7 | Plain SQL with `pg` | An ORM | You see and can explain every query. More typing |
| 8 | `node-pg-migrate` with `.sql` files | Our own runner | Ordering and locking already solved. One dependency |
| 9 | Raw events, counted on demand | Counters updated per event | Easy to check and deduplicate. Gets slower with volume. Events are deleted after 7 days |
| 10 | Rules as JSON on the flag | Separate rule tables | Always read and written together. Zod checks the shape |
| 11 | MurmurHash3, written by us | SHA-256 from Node | About 30 lines, runs anywhere. Not for security. Tested against published values |
| 12 | Dashboard polls every 3 s | A second SSE stream | Simple, and fast enough to watch a rollback |
| 13 | Checker runs inside the API | A separate worker | One thing to deploy. It stops if the API stops |
| 14 | Check only flags with new events | Query every 10 s always | An idle system leaves Neon asleep, saving free compute time |

## 9. Moving to several API servers

Three things live in one process's memory today:

| In memory now | Problem with 2+ servers | Change needed |
|---|---|---|
| Change hub | A change on server A never reaches SDKs on server B | Postgres `LISTEN/NOTIFY` over a direct Neon connection, or Redis pub/sub |
| Rate limit counters | Each server allows the full limit | Shared counters in Redis |
| List of flags to check | Every server runs the checker, each seeing only its own events | Store it in Postgres, and use an advisory lock so one server runs the checker |

Already safe: sessions and event deduplication live in Postgres, and the conditional update
prevents two servers rolling back the same version twice.

## 10. Other known limits

- Over HTTP/1.1, browsers allow only 6 connections per site, so a 7th open tab of the same site gets no
  live updates. HTTP/2, used by Nginx in production, removes this limit.
- Archiving a flag makes the SDK return the default written in the code, so use `false` as the default.
- A checkout that hangs and never reports a result is not seen as an error.
- With low traffic, reaching 100 users in the small group takes time. At 10% rollout that means
  about 1,000 users in total.
- If the API is down, nothing is monitored and nothing rolls back.
- A rollback turns the flag off for everybody, including users matched by a rule.
