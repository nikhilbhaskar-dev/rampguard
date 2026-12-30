-- Up Migration

CREATE TABLE flags (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES projects (id),
  key             text NOT NULL,
  name            text NOT NULL,
  description     text NOT NULL DEFAULT '',
  salt            text NOT NULL,
  browser_visible boolean NOT NULL DEFAULT false,
  created_by      uuid NOT NULL REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  archived_at     timestamptz,
  UNIQUE (project_id, key), -- includes archived flags, so a retired key is never reused
  UNIQUE (project_id, id)
);

CREATE TABLE flag_configs (
  flag_id        uuid NOT NULL,
  environment_id uuid NOT NULL,
  project_id     uuid NOT NULL,
  enabled        boolean NOT NULL DEFAULT false,
  rollout_bps    integer NOT NULL DEFAULT 0 CHECK (rollout_bps BETWEEN 0 AND 10000),
  rules          jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(rules) = 'array'),
  version        integer NOT NULL DEFAULT 1,
  updated_by     uuid REFERENCES users (id), -- empty when Rampguard itself made the change
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flag_id, environment_id),
  -- Sharing project_id between both keys makes it impossible to join two projects' data.
  FOREIGN KEY (project_id, flag_id) REFERENCES flags (project_id, id),
  FOREIGN KEY (project_id, environment_id) REFERENCES environments (project_id, id)
);
CREATE INDEX flag_configs_environment_id ON flag_configs (environment_id);

CREATE TABLE audit_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id     uuid NOT NULL REFERENCES projects (id),
  environment_id uuid REFERENCES environments (id),
  actor_type     text NOT NULL CHECK (actor_type IN ('user', 'system')),
  actor_user_id  uuid REFERENCES users (id),
  action         text NOT NULL,
  target_type    text NOT NULL,
  target_id      text NOT NULL,
  old_value      jsonb,
  new_value      jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((actor_type = 'user') = (actor_user_id IS NOT NULL))
);
CREATE INDEX audit_log_project_newest ON audit_log (project_id, id DESC);

CREATE FUNCTION refuse_audit_log_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log entries cannot be changed or deleted';
END;
$$;
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_audit_log_change();

-- Down Migration

DROP TABLE audit_log;
DROP FUNCTION refuse_audit_log_change();
DROP TABLE flag_configs;
DROP TABLE flags;
