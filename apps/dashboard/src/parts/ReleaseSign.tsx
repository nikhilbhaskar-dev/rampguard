import type { Flag, FlagEnvironment } from '@rampguard/api/contracts';
import { useState } from 'react';
import { ApiError, callApi, useAction } from '../api.js';
import { formatBps } from '../format.js';
import { Ramp } from './Ramp.js';

interface Props {
  flag: Flag;
  environment: FlagEnvironment;
  /** Address of this flag's settings in the current environment. */
  path: string;
  canRelease: boolean;
  onSaved: () => void;
}

const presets = [1, 10, 25, 50, 100];

/** The flag's road sign: blue and moving, grey and closed, or a barrier after a rollback. */
export function ReleaseSign({ flag, environment, path, canRelease, onSaved }: Props) {
  // The version is remembered from when the handle was first moved. If anything changes the flag
  // after that, including a rollback, saving is refused instead of quietly undoing it.
  const [draft, setDraft] = useState<{ percent: number; version: number }>();
  const { isBusy, error, run } = useAction();

  const isRolledBack = environment.rolledBackAt !== null;
  const livePercent = environment.rolloutBps / 100;
  const percent = draft?.percent ?? livePercent;
  const isSame = environment.enabled && percent === livePercent;

  const save = (settings: { enabled: boolean; rolloutBps?: number }): Promise<void> =>
    run(async () => {
      try {
        const expectedVersion = draft?.version ?? environment.version;
        await callApi('PATCH', path, { expectedVersion, ...settings });
      } catch (failure) {
        if (failure instanceof ApiError && failure.code === 'VERSION_CONFLICT') {
          throw new Error('This flag changed while you were editing. Check its new state, then try again.', {
            cause: failure,
          });
        }
        throw failure;
      } finally {
        setDraft(undefined);
        onSaved();
      }
    });

  const headline = isRolledBack
    ? 'Rolled back by Rampguard'
    : environment.enabled
      ? `On for ${formatBps(environment.rolloutBps)} of users`
      : 'Off for everyone';

  return (
    <section
      aria-label="Release"
      className={`rounded-2xl p-2 ${isRolledBack ? 'barrier' : environment.enabled ? 'bg-signal' : 'bg-muted'}`}
    >
      <div
        className={`rounded-xl border-2 border-white p-5 text-white sm:p-7 ${isRolledBack ? 'bg-ink' : ''}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-2">
          <div>
            <h1 className="text-3xl leading-tight sm:text-4xl">{flag.name}</h1>
            <p>{flag.key}</p>
          </div>
          <p role="status" className="text-xl font-bold sm:text-2xl">
            {headline}
          </p>
        </div>

        <div className="mt-4">
          <Ramp
            percent={percent}
            livePercent={livePercent}
            isLive={environment.enabled}
            disabled={!canRelease || isBusy}
            onChange={(next) => {
              setDraft({ percent: next, version: draft?.version ?? environment.version });
            }}
          />
        </div>

        {canRelease ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={isBusy}
                aria-pressed={percent === preset}
                onClick={() => {
                  setDraft({ percent: preset, version: draft?.version ?? environment.version });
                }}
                className="min-h-11 min-w-14 cursor-pointer rounded-md border-2 border-white/70 px-2 font-semibold hover:border-white focus-visible:outline-white aria-pressed:border-white aria-pressed:bg-white aria-pressed:text-ink"
              >
                {preset}%
              </button>
            ))}
            <span className="grow" />
            {environment.enabled && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void save({ enabled: false })}
                className="min-h-11 cursor-pointer rounded-md border-2 border-white px-4 font-bold hover:bg-white/15 focus-visible:outline-white disabled:opacity-50"
              >
                Turn off
              </button>
            )}
            <button
              type="button"
              disabled={isBusy || isSame}
              onClick={() => void save({ enabled: true, rolloutBps: Math.round(percent * 100) })}
              className="text-ink min-h-11 cursor-pointer rounded-md bg-white px-5 font-bold hover:bg-white/90 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSame ? `Released to ${String(percent)}%` : `Release to ${String(percent)}%`}
            </button>
          </div>
        ) : (
          <p className="mt-3">Your role can view this flag but not change it.</p>
        )}
        {error && (
          <p role="alert" className="text-barrier mt-4 rounded-md bg-white px-3 py-2 font-semibold">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
