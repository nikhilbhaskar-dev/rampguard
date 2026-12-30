import { useState } from 'react';
import { callApi, useAction, useResource } from '../api.js';
import { formatBps, formatTime } from '../format.js';
import { Notice } from '../parts/Notice.js';
import { useProjectPage } from '../project-page.js';

type Values = Record<string, unknown> | null;

interface Entry {
  id: string;
  action: string;
  targetType: string;
  targetId: string;
  oldValue: Values;
  newValue: Values;
  createdAt: string;
  environment: string | null;
  actorName: string | null;
}

interface Page {
  entries: Entry[];
  nextBefore: string | null;
}

const actions: Record<string, string> = {
  'project.create': 'created the project',
  'member.add': 'added a member',
  'member.change_role': 'changed a member’s role',
  'member.remove': 'removed a member',
  'sdk_key.create': 'created an SDK key',
  'sdk_key.revoke': 'revoked an SDK key',
  'flag.create': 'created the flag',
  'flag.update': 'edited the flag',
  'flag.archive': 'archived the flag',
  'flag.configure': 'changed the flag',
  'flag.change_policy': 'changed the rollback policy of',
  'flag.roll_back': 'rolled back',
};

const names: Record<string, string> = {
  enabled: 'On',
  rolloutBps: 'Percentage',
  rules: 'Rules',
  browserVisible: 'Visible to browsers',
  windowMinutes: 'Minutes compared',
  minUsersPerGroup: 'Users needed per group',
  minIncreaseBps: 'Allowed rise in errors',
};

function show(key: string, value: unknown): string {
  if (value === undefined || value === null) return 'nothing';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return key.endsWith('Bps') ? formatBps(value) : String(value);
  if (typeof value === 'string') return value || 'empty';
  if (Array.isArray(value) && value.length === 0) return 'none';
  return JSON.stringify(value);
}

/** Only what is different. "version" always changes with the settings, so it adds nothing here. */
function findChanges({ oldValue, newValue }: Entry) {
  const keys = new Set([...Object.keys(oldValue ?? {}), ...Object.keys(newValue ?? {})]);
  return [...keys]
    .filter((key) => key !== 'version' && key !== 'reason')
    .map((key) => ({ key, old: oldValue?.[key], new: newValue?.[key] }))
    .filter((change) => JSON.stringify(change.old) !== JSON.stringify(change.new));
}

export function AuditPage() {
  const { apiPath } = useProjectPage();
  const { data, error } = useResource<Page>(`${apiPath}/audit-log`);
  const [older, setOlder] = useState<Page[]>([]);
  const more = useAction();
  const pages = data ? [data, ...older] : [];
  const nextBefore = pages.at(-1)?.nextBefore;

  return (
    <>
      <h1 className="text-4xl">Audit log</h1>
      <p className="mt-1">Every change in both environments, newest first. Entries cannot be edited or deleted.</p>
      {error && <Notice kind="error">{error.message}</Notice>}
      <ol className="mt-6 grid gap-2">
        {pages
          .flatMap((page) => page.entries)
          .map((entry) => (
            <li
              key={entry.id}
              className={`rounded-lg border-l-4 bg-white px-5 py-4 ${entry.action === 'flag.roll_back' ? 'border-barrier' : 'border-white'}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-6">
                <p>
                  <strong>{entry.actorName ?? 'Rampguard'}</strong> {actions[entry.action] ?? entry.action}
                  {entry.targetType === 'flag' && <strong> {entry.targetId}</strong>}
                  {entry.environment && ` in ${entry.environment}`}
                </p>
                <time dateTime={entry.createdAt} className="text-muted">
                  {formatTime(entry.createdAt)}
                </time>
              </div>
              {typeof entry.newValue?.['reason'] === 'string' && (
                <p className="mt-1 max-w-prose">{entry.newValue['reason']}</p>
              )}
              <ul className="mt-1">
                {findChanges(entry).map((change) => (
                  <li key={change.key} className="wrap-anywhere">
                    {names[change.key] ?? change.key.charAt(0).toUpperCase() + change.key.slice(1)}:{' '}
                    {entry.oldValue && (
                      <>
                        <del className="text-muted">{show(change.key, change.old)}</del>{' '}
                        <span className="sr-only">changed to</span>
                      </>
                    )}
                    <ins className="font-semibold no-underline">{show(change.key, change.new)}</ins>
                  </li>
                ))}
              </ul>
            </li>
          ))}
      </ol>
      {nextBefore && (
        <button
          type="button"
          className="button-quiet mt-4"
          disabled={more.isBusy}
          onClick={() =>
            void more.run(async () => {
              const page = await callApi<Page>('GET', `${apiPath}/audit-log?before=${nextBefore}`);
              setOlder((old) => [...old, page]);
            })
          }
        >
          Show older entries
        </button>
      )}
      {more.error && <Notice kind="error">{more.error}</Notice>}
    </>
  );
}
