import type { Flag } from '@rampguard/api/contracts';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { callApi, useAction, useResource } from '../api.js';
import { describeState } from '../format.js';
import { ConfirmButton } from '../parts/ConfirmButton.js';
import { Notice } from '../parts/Notice.js';
import { useProjectPage } from '../project-page.js';

function NewFlagForm({ apiPath, onCancel }: { apiPath: string; onCancel: () => void }) {
  const navigate = useNavigate();
  const { isBusy, error, run } = useAction();
  return (
    <form
      className="mt-6 grid max-w-xl gap-4 rounded-lg bg-white p-5 sm:p-7"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void run(async () => {
          const { flag } = await callApi<{ flag: Flag }>('POST', `${apiPath}/flags`, {
            name: form.get('name'),
            key: form.get('key'),
            description: form.get('description'),
            browserVisible: form.get('browserVisible') === 'on',
          });
          await navigate(flag.key);
        });
      }}
    >
      <h2 className="text-2xl">New flag</h2>
      <label className="grid gap-1">
        Name
        <input name="name" required maxLength={100} className="field" />
      </label>
      <label className="grid gap-1">
        Key
        <input name="key" required pattern="[a-z0-9][a-z0-9\-]{0,62}" className="field" />
        <span className="text-muted">
          Used in your code, such as new-checkout. Lowercase letters, numbers and dashes. It can never be
          changed or reused.
        </span>
      </label>
      <label className="grid gap-1">
        Description
        <input name="description" maxLength={1000} className="field" />
      </label>
      <label className="flex min-h-11 items-center gap-3">
        <input name="browserVisible" type="checkbox" className="accent-signal size-5" />
        Browsers may see this flag&rsquo;s key and answer
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-3">
        <button type="submit" className="button" disabled={isBusy}>
          Create flag
        </button>
        <button type="button" className="button-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function FlagsPage() {
  const { apiPath, environment, permissions, project } = useProjectPage();
  const { data, error, reload } = useResource<{ flags: Flag[] }>(`${apiPath}/flags`, 3000);
  const [isAdding, setIsAdding] = useState(false);
  const reset = useAction();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-4xl">Flags</h1>
        <div className="flex flex-wrap gap-3">
          {project.isDemo && permissions.canRelease && (
            <ConfirmButton
              label="Reset demo"
              question="Turn every demo flag off?"
              confirmLabel="Reset"
              isBusy={reset.isBusy}
              onConfirm={() =>
                void reset.run(async () => {
                  await callApi('POST', `${apiPath}/demo-reset`, {});
                  reload();
                })
              }
            />
          )}
          {permissions.canEdit && !isAdding && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setIsAdding(true);
              }}
            >
              New flag
            </button>
          )}
        </div>
      </div>
      {(error ?? reset.error) && (
        <div className="mt-4">
          <Notice kind="error">{error?.message ?? reset.error}</Notice>
        </div>
      )}
      {isAdding && (
        <NewFlagForm
          apiPath={apiPath}
          onCancel={() => {
            setIsAdding(false);
          }}
        />
      )}
      <ul className="mt-6 grid gap-2">
        {data?.flags.map((flag) => {
          const settings = flag.environments[environment];
          const isRolledBack = settings.rolledBackAt !== null;
          const share = settings.enabled ? settings.rolloutBps / 100 : 0;
          return (
            <li key={flag.key}>
              <Link
                to={flag.key}
                className="hover:outline-signal grid items-center gap-x-6 gap-y-2 rounded-lg bg-white px-5 py-4 hover:outline-2 sm:grid-cols-[1fr_10rem_11rem]"
              >
                <span>
                  <span className="block text-xl leading-tight font-bold">{flag.name}</span>
                  <span className="text-muted">{flag.key}</span>
                </span>
                {/* A small version of the ramp on the flag's own page */}
                <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-8 w-full" aria-hidden="true">
                  <path d="M0 24 V22 L100 2 V24 Z" className="fill-concrete" />
                  {share > 0 && (
                    <path
                      d={`M0 24 V22 L${String(share)} ${String(22 - share * 0.2)} V24 Z`}
                      className="fill-signal"
                    />
                  )}
                </svg>
                <span className="flex items-center gap-2 font-semibold sm:justify-end">
                  {isRolledBack && <span aria-hidden="true" className="barrier barrier-small h-4 w-10 rounded-sm" />}
                  {describeState(settings)}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {data?.flags.length === 0 && !isAdding && (
        <p className="mt-6 max-w-prose">
          No flags yet. A flag starts switched off everywhere, so creating one changes nothing for your
          users.
        </p>
      )}
    </>
  );
}
