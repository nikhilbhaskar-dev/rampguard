import type { RollbackPolicy } from '@rampguard/api/contracts';
import { useState } from 'react';
import { callApi, useAction } from '../api.js';
import { formatCount } from '../format.js';
import { Notice } from './Notice.js';

interface Props {
  policy: RollbackPolicy;
  path: string;
  canEdit: boolean;
  onSaved: () => void;
}

export function PolicyForm({ policy, path, canEdit, onSaved }: Props) {
  const [draft, setDraft] = useState<RollbackPolicy>();
  const { isBusy, error, run } = useAction();
  const values = draft ?? policy;

  const numbers = [
    { key: 'windowMinutes', label: 'Compare the last (minutes)', scale: 1, step: 1, min: 1, max: 1440 },
    { key: 'minUsersPerGroup', label: 'Users needed in each group', scale: 1, step: 1, min: 20, max: 100_000 },
    { key: 'minIncreaseBps', label: 'Roll back when errors rise by (points)', scale: 100, step: 0.1, min: 1, max: 100 },
  ] as const;

  return (
    <section aria-labelledby="policy-heading" className="rounded-lg bg-white p-5 sm:p-7">
      <h2 id="policy-heading" className="text-2xl">
        Automatic rollback
      </h2>
      {canEdit ? (
        <form
          className="mt-3 grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await callApi('PUT', `${path}/rollback-policy`, values);
              setDraft(undefined);
              onSaved();
            });
          }}
        >
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="accent-signal size-5"
              checked={values.enabled}
              onChange={(event) => {
                setDraft({ ...values, enabled: event.target.checked });
              }}
            />
            Turn the flag off automatically when errors rise
          </label>
          {numbers.map(({ key, label, scale, step, min, max }) => (
            <label key={key} className="flex flex-wrap items-center justify-between gap-2">
              {label}
              <input
                type="number"
                required
                className="field w-28 tabular-nums"
                step={step}
                min={min}
                max={max}
                value={Number.isNaN(values[key]) ? '' : values[key] / scale}
                onChange={(event) => {
                  setDraft({ ...values, [key]: Math.round(event.target.valueAsNumber * scale) });
                }}
              />
            </label>
          ))}
          <div className="flex items-center gap-3">
            <button type="submit" className="button" disabled={isBusy || !draft}>
              Save policy
            </button>
            {draft && (
              <button
                type="button"
                className="button-quiet"
                onClick={() => {
                  setDraft(undefined);
                }}
              >
                Discard
              </button>
            )}
          </div>
          {error && <Notice kind="error">{error}</Notice>}
        </form>
      ) : (
        <p className="mt-2 max-w-prose">
          {policy.enabled
            ? `Rampguard turns this flag off when errors rise by ${String(policy.minIncreaseBps / 100)} points or more, compared over the last ${formatCount(policy.windowMinutes, 'minute')}, once each group has ${formatCount(policy.minUsersPerGroup, 'user')}. The rise must also be very unlikely to be luck.`
            : 'Switched off for this flag.'}
        </p>
      )}
    </section>
  );
}
