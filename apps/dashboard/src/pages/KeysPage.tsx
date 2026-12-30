import { useState } from 'react';
import { callApi, useAction, useResource } from '../api.js';
import { formatTime } from '../format.js';
import { ConfirmButton } from '../parts/ConfirmButton.js';
import { Notice } from '../parts/Notice.js';
import { useProjectPage } from '../project-page.js';

interface Key {
  id: string;
  name: string;
  kind: 'server' | 'browser';
  keyHint: string;
  createdAt: string;
  revokedAt: string | null;
}

export function KeysPage() {
  const { apiPath, environment } = useProjectPage();
  const path = `${apiPath}/environments/${environment}/keys`;
  const { data, error, reload } = useResource<{ keys: Key[] }>(path);
  const { isBusy, error: actionError, run } = useAction();
  const [created, setCreated] = useState<{ path: string; secret: string }>();
  const [isCopied, setIsCopied] = useState(false);

  return (
    <>
      <h1 className="text-4xl">SDK keys</h1>
      <p className="mt-1 max-w-prose">
        These keys work only in {environment}. A server key can read targeting rules, so keep it secret. A
        browser key is safe to publish.
      </p>
      {(error ?? actionError) && <Notice kind="error">{error?.message ?? actionError}</Notice>}

      {created?.path === path && (
        <div role="status" className="border-signal mt-6 rounded-lg border-2 bg-white p-5">
          <p className="font-bold">Copy this key now. It cannot be shown again.</p>
          <p className="mt-2 flex flex-wrap items-center gap-3">
            <code className="bg-concrete rounded px-2 py-1 wrap-anywhere">{created.secret}</code>
            <button
              type="button"
              className="button"
              onClick={() =>
                void navigator.clipboard.writeText(created.secret).then(() => {
                  setIsCopied(true);
                })
              }
            >
              {isCopied ? 'Copied' : 'Copy key'}
            </button>
          </p>
        </div>
      )}

      <ul className="mt-6 grid gap-2">
        {data?.keys.map((key) => (
          <li
            key={key.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white px-5 py-3"
          >
            <span>
              <span className="block font-bold">{key.name}</span>
              <span className="text-muted">
                {key.kind === 'server' ? 'Server' : 'Browser'} key ending in {key.keyHint}, created{' '}
                {formatTime(key.createdAt)}
              </span>
            </span>
            {key.revokedAt ? (
              <span>Revoked {formatTime(key.revokedAt)}</span>
            ) : (
              <ConfirmButton
                label="Revoke"
                question="Apps using this key stop getting updates at once."
                confirmLabel="Revoke key"
                isBusy={isBusy}
                onConfirm={() =>
                  void run(async () => {
                    await callApi('DELETE', `${path}/${key.id}`);
                    reload();
                  })
                }
              />
            )}
          </li>
        ))}
      </ul>
      {data?.keys.length === 0 && <p className="mt-6">No keys yet. Your app needs one to read flags.</p>}

      <form
        className="mt-8 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = Object.fromEntries(new FormData(form));
          void run(async () => {
            const { secret } = await callApi<{ secret: string }>('POST', path, values);
            setCreated({ path, secret });
            setIsCopied(false);
            form.reset();
            reload();
          });
        }}
      >
        <label className="grid grow gap-1">
          Key name, such as the app that will use it
          <input name="name" required maxLength={100} className="field" />
        </label>
        <label className="grid gap-1">
          Kind
          <select name="kind" className="field">
            <option value="server">Server</option>
            <option value="browser">Browser</option>
          </select>
        </label>
        <button type="submit" className="button" disabled={isBusy}>
          Create key
        </button>
      </form>
    </>
  );
}
