import type pg from 'pg';
import { recordAudit } from '../audit/record.js';
import type { EnvironmentKey } from '../contracts.js';
import { changeFlags } from '../flags/change.js';
import type { ChangeHub } from '../sdk/hub.js';
import { compareGroups, explainRollback, type RollbackPolicy } from './decide.js';
import { measureGroups } from './measure.js';

const CHECK_EVERY_MS = 10_000;

interface FlagRef {
  flagId: string;
  environmentId: string;
}

interface WatchedFlag extends RollbackPolicy {
  projectId: string;
  flagKey: string;
  environment: EnvironmentKey;
  version: number;
}

/**
 * Checks error rates every 10 seconds and switches off features that are clearly worse.
 *
 * It looks only at flags with new results since the last check. An idle system therefore makes no
 * queries, which lets a serverless database such as Neon go to sleep.
 */
export class RollbackChecker {
  private waiting = new Map<string, FlagRef>();
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> = Promise.resolve();
  private isStopped = false;

  constructor(
    private readonly pool: pg.Pool,
    private readonly hub: ChangeHub,
  ) {}

  /** Remembers that a flag has something new to look at. */
  noteResults(flag: FlagRef): void {
    this.waiting.set(`${flag.flagId}:${flag.environmentId}`, flag);
  }

  /** Begins checking, starting with every live flag in case results arrived before a restart. */
  async start(): Promise<void> {
    this.schedule(); // first, so a database that is briefly down cannot prevent checking
    const live = await this.pool.query<FlagRef>(
      `SELECT flag_id AS "flagId", environment_id AS "environmentId" FROM flag_configs WHERE enabled`,
    );
    for (const flag of live.rows) this.noteResults(flag);
  }

  /** Stops, after letting a check already in progress finish. */
  async stop(): Promise<void> {
    this.isStopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private schedule(): void {
    if (this.isStopped) return;
    // A new timer after each check, not setInterval, so slow checks never overlap.
    this.timer = setTimeout(() => {
      this.running = this.checkNow().finally(() => {
        this.schedule();
      });
    }, CHECK_EVERY_MS);
  }

  async checkNow(): Promise<void> {
    const flags = [...this.waiting.values()];
    this.waiting = new Map();
    for (const flag of flags) {
      try {
        await this.check(flag);
      } catch (error) {
        console.error('Rollback check failed, will try again:', error);
        this.noteResults(flag);
      }
    }
  }

  private async check(ref: FlagRef): Promise<void> {
    const found = await this.pool.query<WatchedFlag>(
      `SELECT f.project_id AS "projectId", f.key AS "flagKey", e.key AS environment, c.version,
              p.enabled, p.window_minutes AS "windowMinutes",
              p.min_users_per_group AS "minUsersPerGroup", p.min_increase_bps AS "minIncreaseBps"
         FROM flag_configs c
         JOIN flags f ON f.id = c.flag_id
         JOIN environments e ON e.id = c.environment_id
         JOIN rollback_policies p ON p.flag_id = c.flag_id AND p.environment_id = c.environment_id
        WHERE c.flag_id = $1 AND c.environment_id = $2
          AND c.enabled AND p.enabled AND f.archived_at IS NULL`,
      [ref.flagId, ref.environmentId],
    );
    const flag = found.rows[0];
    if (!flag) return;

    const { projectId, flagKey, environment, version, ...policy } = flag;
    const counts = await measureGroups(this.pool, { ...ref, version }, policy.windowMinutes);
    const comparison = compareGroups(counts, policy);
    if (!comparison.shouldRollBack) return;
    const reason = explainRollback(counts, comparison, policy);

    const rolledBack = await changeFlags(
      this.pool,
      this.hub,
      projectId,
      environment,
      async ({ tx, tellSdks }) => {
        // Only if it is still on, at the very version we measured. Otherwise a person, or another
        // check, was faster, and these numbers say nothing about the new settings.
        const switchedOff = await tx.query<{ rolloutBps: number; rules: unknown }>(
          `UPDATE flag_configs
              SET enabled = false, version = version + 1, updated_by = NULL, updated_at = now()
            WHERE flag_id = $1 AND environment_id = $2 AND enabled AND version = $3
           RETURNING rollout_bps AS "rolloutBps", rules`,
          [ref.flagId, ref.environmentId, version],
        );
        const settings = switchedOff.rows[0];
        if (!settings) return false;

        await tx.query(
          `INSERT INTO rollbacks (flag_id, environment_id, config_version, users_on, errors_on,
                                  users_off, errors_off, z_score, policy, reason)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            ref.flagId,
            ref.environmentId,
            version,
            counts.usersOn,
            counts.errorsOn,
            counts.usersOff,
            counts.errorsOff,
            comparison.zScore,
            policy,
            reason,
          ],
        );
        await recordAudit(tx, {
          projectId,
          environmentId: ref.environmentId,
          actorUserId: null,
          action: 'flag.roll_back',
          targetType: 'flag',
          targetId: flagKey,
          oldValue: { ...settings, enabled: true, version },
          newValue: { ...settings, enabled: false, version: version + 1, reason },
        });
        await tellSdks();
        return true;
      },
    );
    if (rolledBack) console.log(`Rolled back ${flagKey} in ${environment}. ${reason}`);
  }
}
