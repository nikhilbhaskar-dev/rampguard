import type { FlagEnvironment, Metrics, RollbackRecord } from '@rampguard/api/contracts';
import { useState } from 'react';
import { useResource } from '../api.js';
import { formatCount, formatRate, formatTime } from '../format.js';
import { ErrorChart } from './ErrorChart.js';
import { Notice } from './Notice.js';

const POLL_MS = 3000;
const ranges = [
  { minutes: 5, label: '5 minutes' },
  { minutes: 15, label: '15 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 1440, label: '1 day' },
];

/** Says in one sentence what the guard is doing right now, and why. */
function describeGuard(environment: FlagEnvironment, metrics: Metrics): string {
  const { policy } = environment;
  const { usersOn, usersOff, rateOn, rateOff, hasEnoughUsers } = metrics.comparison;
  if (environment.rolledBackAt !== null) {
    return 'Stopped. Fix the problem, then release again. Old errors will not count against the new release.';
  }
  if (!environment.enabled) return 'Nothing to watch while the flag is off.';
  if (!policy.enabled) return 'Automatic rollback is switched off for this flag.';
  if (environment.rolloutBps === 0) return 'Not monitored: nobody gets the feature from the percentage.';
  if (environment.rolloutBps === 10_000) {
    return 'Not monitored: at 100% there is nobody without the feature to compare with.';
  }
  if (!hasEnoughUsers) {
    const users = Math.min(usersOn, usersOff);
    return `Collecting results: ${String(users)} of the ${String(policy.minUsersPerGroup)} users needed in the smaller group.`;
  }
  if (rateOn > rateOff) return 'Watching. Errors are higher with the feature, but not enough to roll back.';
  return 'Watching. The feature is doing no worse than before.';
}

interface Props {
  environment: FlagEnvironment;
  path: string;
}

export function GuardPanel({ environment, path }: Props) {
  const [minutes, setMinutes] = useState(
    () => ranges.find((range) => range.minutes >= environment.policy.windowMinutes)?.minutes ?? 1440,
  );
  const { data: metrics, error } = useResource<Metrics>(`${path}/metrics?minutes=${String(minutes)}`, POLL_MS);
  const history = useResource<{ rollbacks: RollbackRecord[] }>(`${path}/rollbacks`, POLL_MS);
  const rollbacks = history.data?.rollbacks ?? [];

  if (!metrics) {
    return error ? <Notice kind="error">{error.message}</Notice> : <div className="min-h-96" />;
  }
  const { reach, browser } = metrics;
  // After a rollback the new version has nothing to compare, so keep showing what caused it.
  const cause = environment.rolledBackAt === null ? undefined : rollbacks[0];
  const comparison = cause
    ? {
        ...cause,
        rateOn: cause.errorsOn / cause.usersOn,
        rateOff: cause.errorsOff / cause.usersOff,
      }
    : metrics.comparison;
  const rows = [
    { name: 'With the feature', users: comparison.usersOn, errors: comparison.errorsOn, rate: comparison.rateOn, color: 'bg-signal' },
    { name: 'Without it', users: comparison.usersOff, errors: comparison.errorsOff, rate: comparison.rateOff, color: 'bg-without' },
  ];

  return (
    <section aria-labelledby="errors-heading" className="rounded-lg bg-white p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="errors-heading" className="text-2xl">
          Users with errors
        </h2>
        <label className="flex items-center gap-2">
          Last
          <select
            className="field"
            value={minutes}
            onChange={(event) => {
              setMinutes(Number(event.target.value));
            }}
          >
            {ranges.map((range) => (
              <option key={range.minutes} value={range.minutes}>
                {range.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" className="mt-1 max-w-prose">
        {describeGuard(environment, metrics)}
      </p>
      {error && (
        <div className="mt-3">
          <Notice kind="error">These numbers are out of date. {error.message}</Notice>
        </div>
      )}

      <div className="mt-5 grid gap-x-10 gap-y-6 lg:grid-cols-[1fr_18rem]">
        <ErrorChart metrics={metrics} minutes={minutes} rollbacks={rollbacks} />
        <div>
          <h3>
            {cause
              ? 'When it was rolled back'
              : `These settings, last ${formatCount(environment.policy.windowMinutes, 'minute')}`}
          </h3>
          <dl className="mt-2">
            {rows.map((row) => (
              <div key={row.name} className="border-line border-t py-3">
                <dt className="flex items-center gap-2">
                  <span aria-hidden="true" className={`h-1 w-5 rounded ${row.color}`} />
                  {row.name}
                </dt>
                <dd>
                  <span className="text-3xl font-bold tabular-nums">
                    {row.users === 0 ? 'No results' : formatRate(row.rate)}
                  </span>
                  {row.users > 0 && (
                    <span className="text-muted block tabular-nums">
                      {row.errors} of {formatCount(row.users, 'user')}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {!cause && (
            <p className="border-line text-muted border-t pt-3">
              {reach.total === 0
                ? 'No users seen with these settings yet.'
                : `${formatCount(reach.on, 'user')} of ${reach.total.toLocaleString()} got the feature (${formatRate(reach.on / reach.total)}).`}
            </p>
          )}
          {browser.users > 0 && (
            <p className="text-muted mt-2">
              Browsers reported errors for {browser.withErrors} of {formatCount(browser.users, 'user')} with
              the feature. These never cause a rollback.
            </p>
          )}
        </div>
      </div>

      {rollbacks.length > 0 && (
        <div className="mt-8">
          <h3 className="text-xl">Automatic rollbacks</h3>
          <ul className="mt-2">
            {rollbacks.map((rollback) => (
              <li key={rollback.id} className="border-barrier mt-3 border-l-4 pl-4">
                <p className="font-bold">{formatTime(rollback.createdAt)}</p>
                <p className="max-w-prose">{rollback.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
