import type { Role } from '@rampguard/api/contracts';
import { callApi, useAction, useResource } from '../api.js';
import { ConfirmButton } from '../parts/ConfirmButton.js';
import { Notice } from '../parts/Notice.js';
import { useProjectPage } from '../project-page.js';

interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
}

const roleNames: Record<Role, string> = {
  viewer: 'Viewer: can look',
  editor: 'Editor: can change flags',
  owner: 'Owner: can also manage members and keys',
};
const roleOptions = Object.entries(roleNames).map(([value, name]) => (
  <option key={value} value={value}>
    {name}
  </option>
));

export function MembersPage() {
  const { apiPath, permissions } = useProjectPage();
  const path = `${apiPath}/members`;
  const { data, error, reload } = useResource<{ members: Member[] }>(path);
  const { isBusy, error: actionError, run } = useAction();

  return (
    <>
      <h1 className="text-4xl">Members</h1>
      {(error ?? actionError) && <Notice kind="error">{error?.message ?? actionError}</Notice>}
      <ul className="mt-6 grid gap-2">
        {data?.members.map((member) => (
          <li
            key={member.userId}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white px-5 py-3"
          >
            <span>
              <span className="block font-bold">{member.name}</span>
              <span className="text-muted wrap-anywhere">{member.email}</span>
            </span>
            {permissions.canManage ? (
              <span className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Role of ${member.name}`}
                  className="field max-w-full"
                  disabled={isBusy}
                  value={member.role}
                  onChange={(event) => {
                    const role = event.target.value;
                    void run(async () => {
                      await callApi('PATCH', `${path}/${member.userId}`, { role });
                      reload();
                    });
                  }}
                >
                  {roleOptions}
                </select>
                <ConfirmButton
                  label="Remove"
                  question={`Remove ${member.name}?`}
                  confirmLabel="Remove"
                  isBusy={isBusy}
                  onConfirm={() =>
                    void run(async () => {
                      await callApi('DELETE', `${path}/${member.userId}`);
                      reload();
                    })
                  }
                />
              </span>
            ) : (
              <span className="capitalize">{member.role}</span>
            )}
          </li>
        ))}
      </ul>
      {permissions.canManage && (
        <form
          className="mt-8 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = Object.fromEntries(new FormData(form));
            void run(async () => {
              await callApi('POST', path, values);
              form.reset();
              reload();
            });
          }}
        >
          <label className="grid grow gap-1">
            Email of someone who already has an account
            <input name="email" type="email" required className="field" />
          </label>
          <label className="grid gap-1">
            Role
            <select name="role" className="field" defaultValue="viewer">
              {roleOptions}
            </select>
          </label>
          <button type="submit" className="button" disabled={isBusy}>
            Add member
          </button>
        </form>
      )}
    </>
  );
}
