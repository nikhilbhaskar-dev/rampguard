# Database schema

Status: all built, in `apps/api/migrations`.

```
users --< sessions
  |
  +--< project_members >-- projects --< environments --< sdk_keys
                              |              |
                              +--< flags     |
                              |      |       |
                              |      +--< flag_configs >--+   (one per flag per environment)
                              |              |
                              |              +--- rollback_policies   (one each)
                              |              +--< rollbacks
                              |              +--< events
                              +--< audit_log
```
`--<` means "has many".

IDs are UUIDs unless noted. Times are `timestamptz`. Percentages are stored as **basis points**
(whole numbers from 0 to 10000, so 10% is 1000), which avoids decimal rounding.

## People and access

**users**: `id`, `email` (unique, ignoring case), `password_hash`, `name`, `is_demo`, `created_at`

**sessions**: `id`, `user_id`, `token_hash` (unique), `created_at`, `expires_at`

**projects**: `id`, `name`, `is_demo`, `created_by`, `created_at`

**project_members**: `project_id`, `user_id`, `role` (owner, editor, viewer), `created_at`
- Primary key `(project_id, user_id)`: one role per person per project.
- Index on `user_id` to list "my projects".
- The API refuses to remove the last owner.

**environments**: `id`, `project_id`, `key` (development, production), `revision`
- Both are created with the project. Unique `(project_id, key)`.
- `revision` goes up in the same transaction as any flag change. That also locks the row, so
  changes to one environment happen one at a time.

**sdk_keys**: `id`, `environment_id`, `kind` (server, browser), `name`, `key_hash` (unique),
`key_hint` (last 4 characters), `created_by`, `created_at`, `revoked_at`

## Flags

**flags**: `id`, `project_id`, `key`, `name`, `description`, `salt`, `browser_visible`,
`created_by`, `created_at`, `archived_at`
- Unique `(project_id, key)`, archived flags included. Otherwise old code still asking for a
  retired key could suddenly switch on a different feature.
- `key` and `salt` never change, since changing either would reshuffle every user.

**flag_configs**: `flag_id`, `environment_id`, `project_id`, `enabled`, `rollout_bps`, `rules`
(JSON), `version`, `updated_by`, `updated_at`
- Primary key `(flag_id, environment_id)`.
- Check: `rollout_bps` is between 0 and 10000.
- Two foreign keys include `project_id`, so the database itself refuses to join a flag from one
  project to an environment from another.
- `version` goes up when `enabled`, `rollout_bps` or `rules` changes. It has two uses: spotting
  two people editing at once, and separating events from before and after a change.

**rollback_policies**: `flag_id`, `environment_id`, `enabled`, `window_minutes` (15),
`min_users_per_group` (100), `min_increase_bps` (500), `updated_at`. Who changed it is in the audit log.
- Separate from `flag_configs` so editing a policy does not restart the comparison.

**rollbacks**: `id`, `flag_id`, `environment_id`, `config_version`, `users_on`, `errors_on`,
`users_off`, `errors_off`, `z_score`, `policy` (JSON copy), `reason` (sentence), `created_at`
- Unique `(flag_id, environment_id, config_version)`: at most one rollback per version.
- The policy is copied so the record still makes sense after somebody edits the policy.

## Events

**events**: `environment_id`, `event_id`, `flag_id`, `config_version`, `user_hash`, `type`
(exposure, success, error), `enabled`, `reason`, `source` (server, browser), `occurred_at`,
`received_at`
- Primary key `(environment_id, event_id)`: this is what stops double counting.
- Index `(flag_id, environment_id, received_at)` for the rollback check and the chart. A tiny BRIN
  index on `received_at` helps the daily clean-up.
- `user_hash` is an HMAC of the user ID with `EVENT_USER_SECRET`. We can count people without being
  able to say who they are.
- `reason` is empty for browser events, because the API never tells browsers why.
- `source` comes from the SDK key used, never from what the client claims.
- `occurred_at` is for display only. Client clocks can be wrong, so decisions use `received_at`.
- Deleted after 7 days. SDK retries last minutes, so a late duplicate cannot slip through.

## Audit log

**audit_log**: `id` (increasing number), `project_id`, `environment_id` (optional), `actor_type`
(user, system), `actor_user_id` (empty for system), `action`, `target_type`, `target_id`,
`old_value` (JSON), `new_value` (JSON), `created_at`
- Index `(project_id, id DESC)` for paging, newest first.
- Written in the **same transaction** as the change. Either both are saved or neither is.
- A trigger blocks UPDATE and DELETE.
- Passwords, SDK keys and their hashes are never written here.

## The two queries that matter most

**Rollback check.** First reduce to one row per user per group, recording whether they had any
error. Then count users and users with errors in each group. Filters: this flag, environment and
version; server source; `ROLLOUT` reason; success or error type; received inside the window.

**Permission check.** Every project query joins `project_members` on the signed-in user, rather
than fetching the project first and checking later. A forgotten check then returns nothing
instead of leaking data.
