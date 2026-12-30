# API design

Status: built. JSON everywhere. Every input is checked with Zod.

Errors always look like this:

```json
{ "error": { "code": "VERSION_CONFLICT", "message": "This flag changed since you opened it.", "requestId": "..." } }
```

| Status | Meaning |
|---|---|
| 400 | Input failed validation |
| 401 | Not signed in, or bad or revoked SDK key |
| 403 | You are in the project, but your role does not allow this |
| 404 | Does not exist, **or you are not a member** |
| 409 | Conflict: someone else changed it, or the key is taken |
| 413 | Request body over 100 KB, or 300 KB for SDK routes |
| 429 | Too many requests. `Retry-After` says when to try again |

## 1. Management API (dashboard, session cookie)

Base path `/api`. "Role" is the lowest role allowed.

| Method and path | Role | Does |
|---|---|---|
| `POST /auth/register` | none | Create account. Can be disabled in production with an env setting |
| `POST /auth/login` | none | Start session. Rate limited |
| `POST /auth/logout` | signed in | End session |
| `GET /auth/me` | signed in | Current user |
| `GET /projects` | signed in | My projects and roles |
| `POST /projects` | signed in, not demo | Create project with both environments |
| `GET /projects/:projectId` | viewer | Project and environments |
| `GET /projects/:projectId/members` | viewer | List members |
| `POST /projects/:projectId/members` | owner | Add an existing user by email |
| `PATCH /projects/:projectId/members/:userId` | owner | Change role |
| `DELETE /projects/:projectId/members/:userId` | owner | Remove member |
| `GET /projects/:projectId/environments/:env/keys` | owner | List keys. Name and last 4 characters only |
| `POST /projects/:projectId/environments/:env/keys` | owner | Create key. The only time it is shown in full |
| `DELETE /projects/:projectId/environments/:env/keys/:keyId` | owner | Revoke, and close its open streams |
| `GET /projects/:projectId/flags` | viewer | List flags with both environments' settings |
| `POST /projects/:projectId/flags` | editor | Create flag, off everywhere at 0% |
| `GET /projects/:projectId/flags/:flagKey` | viewer | One flag |
| `PATCH /projects/:projectId/flags/:flagKey` | editor | Name, description, browser visibility |
| `POST /projects/:projectId/flags/:flagKey/archive` | editor | Retire the flag |
| `PATCH /projects/:projectId/flags/:flagKey/environments/:env` | editor* | Switch, percentage, rules |
| `PUT /projects/:projectId/flags/:flagKey/environments/:env/rollback-policy` | editor | Edit policy |
| `GET /projects/:projectId/flags/:flagKey/environments/:env/metrics?minutes=` | viewer | Error rates per group over time |
| `GET /projects/:projectId/flags/:flagKey/environments/:env/rollbacks` | viewer | Past rollbacks and reasons |
| `GET /projects/:projectId/audit-log?before=&limit=` | viewer | Newest first |
| `POST /projects/:projectId/demo-reset` | editor* | Restore demo flags. Demo projects only |

`*` Also open to the demo user in the demo project. For flags, that is the switch and percentage only.

**Changing a flag**

```json
PATCH /api/projects/.../flags/new-checkout/environments/production
{ "expectedVersion": 7, "enabled": true, "rolloutBps": 1000 }
```

If the flag is no longer at version 7, the answer is 409 and nothing changes. Without this, two
people editing together would silently overwrite each other. It also stops an old open tab from
undoing an automatic rollback by accident.

## 2. SDK API (SDK key)

Base path `/sdk/v1`. Header: `Authorization: Bearer <key>`. The key decides the environment, so
clients never send a project or environment ID.

| Method and path | Key | Does |
|---|---|---|
| `GET /stream` | server | SSE. Sends full `snapshot` events, including rules |
| `GET /stream` | browser | SSE. Sends only `changed`, with no flag details |
| `POST /evaluate` | browser | Send user details, receive on/off answers |
| `POST /events` | both | Send a batch |

`POST /evaluate` uses POST so user details stay out of URLs and logs.

```json
{ "user": { "id": "u_42", "attributes": { "country": "IN" } } }
```
```json
{ "revision": 18, "flags": { "new-checkout": { "enabled": true, "version": 7 } } }
```

`POST /events` accepts up to 500 events:

```json
{ "events": [ {
  "id": "0b8f...", "type": "error", "flagKey": "new-checkout", "flagVersion": 7,
  "userId": "u_42", "enabled": true, "reason": "ROLLOUT", "occurredAt": "2026-12-30T10:00:00Z"
} ] }
```
```json
{ "accepted": 1, "duplicates": 0, "rejected": [] }
```

- `reason` is sent by server SDKs only.
- An unknown flag is listed in `rejected`, and the rest of the batch is saved.
- The reply is sent only after the database commit, so success means the events are stored.

CORS: `/sdk/v1` accepts any website because browser keys are public and no cookies are used.
`/api` accepts only the dashboard's own address.

## 3. Health

| Path | Checks |
|---|---|
| `GET /health/live` | The process responds. No database query, so frequent checks let Neon sleep |
| `GET /health/ready` | The database responds. Used when deploying |

## 4. Starting rate limits

Guesses to be adjusted after the milestone 7 load test.

| Endpoint | Limit |
|---|---|
| Login | 5 failures per 15 min per IP + email, 30 failures per 15 min per IP |
| Register | 5 per hour per IP |
| `/events` | 600 requests per minute per server key, or per browser key + IP |
| `/evaluate` | 120 requests per minute per IP |
| `/stream` | 60 new connections per minute per IP |

Limits count in memory, so they restart with the API. Only **failed** logins count, and never per email alone. Otherwise one visitor could lock
everyone out of the shared demo login.
