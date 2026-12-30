import type { Flag } from '@rampguard/api/contracts';
import { Link, useNavigate, useParams } from 'react-router';
import { callApi, useAction, useResource } from '../api.js';
import { ConfirmButton } from '../parts/ConfirmButton.js';
import { GuardPanel } from '../parts/GuardPanel.js';
import { Notice } from '../parts/Notice.js';
import { PolicyForm } from '../parts/PolicyForm.js';
import { ReleaseSign } from '../parts/ReleaseSign.js';
import { RulesEditor } from '../parts/RulesEditor.js';
import { useProjectPage } from '../project-page.js';

export function FlagPage() {
  const { flagKey = '' } = useParams();
  const { apiPath, environment, permissions } = useProjectPage();
  const flagPath = `${apiPath}/flags/${flagKey}`;
  const { data, error, reload } = useResource<{ flag: Flag }>(flagPath, 3000);
  const navigate = useNavigate();
  const archive = useAction();

  if (!data) {
    if (!error) return null;
    return (
      <>
        <Notice kind="error">
          {error.status === 404 ? `There is no flag called ${flagKey} here.` : error.message}
        </Notice>
        <Link to=".." relative="path" className="link mt-4 inline-block">
          See all flags
        </Link>
      </>
    );
  }

  const { flag } = data;
  const settings = flag.environments[environment];
  const path = `${flagPath}/environments/${environment}`;
  // The key gives each environment its own forms, so half-made edits never cross over.
  return (
    <div key={environment} className="grid gap-4">
      {error && <Notice kind="error">This page is out of date. {error.message}</Notice>}
      <ReleaseSign
        flag={flag}
        environment={settings}
        path={path}
        canRelease={permissions.canRelease}
        onSaved={reload}
      />
      <GuardPanel environment={settings} path={path} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <RulesEditor environment={settings} path={path} canEdit={permissions.canEdit} onSaved={reload} />
        <PolicyForm policy={settings.policy} path={path} canEdit={permissions.canEdit} onSaved={reload} />
      </div>
      <section aria-labelledby="about-heading" className="rounded-lg bg-white p-5 sm:p-7">
        <h2 id="about-heading" className="text-2xl">
          About this flag
        </h2>
        <p className="mt-1 max-w-prose">{flag.description || 'No description.'}</p>
        <p className="mt-1">
          {flag.browserVisible
            ? 'Browsers can see this flag’s key and its on or off answer, but never its rules.'
            : 'Only servers can see this flag. Browsers are never told it exists.'}
        </p>
        {permissions.canEdit && (
          <div className="mt-4">
            <ConfirmButton
              label="Archive flag"
              question="Archive it in both environments? Its key can never be used again."
              confirmLabel="Archive"
              isBusy={archive.isBusy}
              onConfirm={() =>
                void archive.run(async () => {
                  await callApi('POST', `${flagPath}/archive`, {});
                  await navigate('..', { relative: 'path' });
                })
              }
            />
            {archive.error && <Notice kind="error">{archive.error}</Notice>}
          </div>
        )}
      </section>
    </div>
  );
}
