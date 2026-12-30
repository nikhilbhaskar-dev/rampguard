import { Link, useNavigate } from 'react-router';
import { callApi, useAction, useResource } from '../api.js';
import { Notice } from '../parts/Notice.js';
import { useSession, type Project } from '../session.js';

export function ProjectsPage() {
  const { user, signOut } = useSession();
  const navigate = useNavigate();
  const { data, error } = useResource<{ projects: Project[] }>('/projects');
  const action = useAction();

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-4xl">Projects</h1>
        <p>
          {user.name}{' '}
          <button type="button" className="link min-h-11 cursor-pointer pl-3" onClick={signOut}>
            Sign out
          </button>
        </p>
      </header>
      {error && <Notice kind="error">{error.message}</Notice>}
      <ul className="mt-6 grid gap-2">
        {data?.projects.map((project) => (
          <li key={project.id}>
            <Link
              to={`/projects/${project.id}/production/flags`}
              className="hover:outline-signal flex items-baseline justify-between gap-4 rounded-lg bg-white px-5 py-4 hover:outline-2"
            >
              <span className="text-xl font-bold">{project.name}</span>
              <span className="text-muted">{project.isDemo ? 'Demo' : `You are ${project.role}`}</span>
            </Link>
          </li>
        ))}
      </ul>
      {data?.projects.length === 0 && (
        <p className="mt-6">No projects yet. Create one for each app you want to add flags to.</p>
      )}
      {!user.isDemo && (
        <form
          className="mt-8 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const name = new FormData(event.currentTarget).get('name');
            void action.run(async () => {
              const { project } = await callApi<{ project: Project }>('POST', '/projects', { name });
              await navigate(`/projects/${project.id}/production/flags`);
            });
          }}
        >
          <label className="grid grow gap-1">
            New project name
            <input name="name" required maxLength={100} className="field" />
          </label>
          <button type="submit" className="button" disabled={action.isBusy}>
            Create project
          </button>
          {action.error && <Notice kind="error">{action.error}</Notice>}
        </form>
      )}
    </main>
  );
}
