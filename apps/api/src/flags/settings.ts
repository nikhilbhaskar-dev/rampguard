import { isDeepStrictEqual } from 'node:util';
import type { Rule } from '@rampguard/evaluator';
import { recordAudit } from '../audit/record.js';
import type { FlagChange } from './change.js';

export interface FlagSettings {
  enabled: boolean;
  rolloutBps: number;
  rules: Rule[];
}

/** Saves new settings and their audit entry. Does nothing if the settings are the same. */
export async function saveSettings(
  change: FlagChange,
  target: { projectId: string; environmentId: string; flagKey: string; userId: string },
  current: FlagSettings & { version: number },
  changes: { [Key in keyof FlagSettings]?: FlagSettings[Key] | undefined },
): Promise<void> {
  const { enabled, rolloutBps, rules, version } = current;
  const oldValue: FlagSettings = { enabled, rolloutBps, rules };
  const newValue: FlagSettings = {
    enabled: changes.enabled ?? enabled,
    rolloutBps: changes.rolloutBps ?? rolloutBps,
    rules: changes.rules ?? rules,
  };
  // Saving the same settings must not look like a change or restart the error comparison.
  if (isDeepStrictEqual(oldValue, newValue)) return;

  await change.tx.query(
    `UPDATE flag_configs c
        SET enabled = $4, rollout_bps = $5, rules = $6, version = c.version + 1,
            updated_by = $7, updated_at = now()
       FROM flags f
      WHERE f.id = c.flag_id AND f.project_id = $1 AND f.key = $2 AND c.environment_id = $3`,
    [
      target.projectId,
      target.flagKey,
      target.environmentId,
      newValue.enabled,
      newValue.rolloutBps,
      JSON.stringify(newValue.rules), // pg would send a bare array as a Postgres array
      target.userId,
    ],
  );
  await change.tellSdks();
  await recordAudit(change.tx, {
    projectId: target.projectId,
    environmentId: target.environmentId,
    actorUserId: target.userId,
    action: 'flag.configure',
    targetType: 'flag',
    targetId: target.flagKey,
    oldValue: { ...oldValue, version },
    newValue: { ...newValue, version: version + 1 },
  });
}
