-- Up Migration

CREATE TABLE rollback_policies (
  flag_id             uuid NOT NULL,
  environment_id      uuid NOT NULL,
  enabled             boolean NOT NULL DEFAULT true,
  window_minutes      integer NOT NULL DEFAULT 15 CHECK (window_minutes BETWEEN 1 AND 1440),
  min_users_per_group integer NOT NULL DEFAULT 100 CHECK (min_users_per_group BETWEEN 20 AND 100000),
  min_increase_bps    integer NOT NULL DEFAULT 500 CHECK (min_increase_bps BETWEEN 100 AND 10000),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flag_id, environment_id),
  FOREIGN KEY (flag_id, environment_id) REFERENCES flag_configs (flag_id, environment_id)
);
-- Flags created before this migration get the default policy too.
INSERT INTO rollback_policies (flag_id, environment_id)
SELECT flag_id, environment_id FROM flag_configs;

CREATE TABLE rollbacks (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  flag_id        uuid NOT NULL,
  environment_id uuid NOT NULL,
  config_version integer NOT NULL, -- the version that was measured and switched off
  users_on       integer NOT NULL,
  errors_on      integer NOT NULL,
  users_off      integer NOT NULL,
  errors_off     integer NOT NULL,
  z_score        double precision NOT NULL,
  policy         jsonb NOT NULL, -- a copy, so later policy edits do not rewrite history
  reason         text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (flag_id, environment_id, config_version), -- one version can be rolled back only once
  FOREIGN KEY (flag_id, environment_id) REFERENCES flag_configs (flag_id, environment_id)
);

CREATE TABLE events (
  environment_id uuid NOT NULL,
  event_id       uuid NOT NULL, -- made by the SDK once, and repeated in every retry
  flag_id        uuid NOT NULL,
  config_version integer NOT NULL,
  user_hash      bytea NOT NULL,
  type           text NOT NULL CHECK (type IN ('exposure', 'success', 'error')),
  enabled        boolean NOT NULL,
  reason         text CHECK (reason IN ('ROLLOUT', 'RULE_MATCH', 'FLAG_OFF')), -- empty from browsers
  source         text NOT NULL CHECK (source IN ('server', 'browser')),
  occurred_at    timestamptz NOT NULL,
  received_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (environment_id, event_id), -- this is what stops double counting
  FOREIGN KEY (flag_id, environment_id) REFERENCES flag_configs (flag_id, environment_id)
);
CREATE INDEX events_by_flag ON events (flag_id, environment_id, received_at);
-- Tiny index that suits data arriving in time order. Used only to delete old events.
CREATE INDEX events_received_at ON events USING brin (received_at);

-- Down Migration

DROP TABLE events;
DROP TABLE rollbacks;
DROP TABLE rollback_policies;
