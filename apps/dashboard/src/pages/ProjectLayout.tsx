import { environmentKeys, type ProjectPage } from '../project-page.js';
import { Link, Navigate, NavLink, Outlet, useLocation, useParams } from 'react-router';
import { useResource } from '../api.js';
import { Notice } from '../parts/Notice.js';
import { permissionsFor, useSession, type Project } from '../session.js';

/** The frame around every project page: navigation, environment switch, and access. */
export function ProjectLayout() {
  const { projectId = '', env } = useParams();
  const { user, signOut } = useSession();
  const location = useLocation();
  const { data, error } = useResource<{ project: Project }>(`/projects/${projectId}`);
  const environment = environmentKeys.find((key) => key === env);

  if (!environment) return <Navigate to={`/projects/${projectId}/production/flags`} replace />;
  if (!data) {
    if (!error) return null;
    return (
      <main className="mx-auto max-w-3xl p-6">
        <Notice kind="error">
          {error.status === 404 ? 'This project does not exist, or you are not a member.' : error.message}
        </Notice>
        <Link to="/" className="link mt-4 inline-block">
          See my projects
        </Link>
      </main>
    );
  }

  const { project } = data;
  const permissions = permissionsFor(user, project);
  const base = `/projects/${projectId}/${environment}`;
  const pages = [
    { path: 'flags', name: 'Flags' },
    { path: 'audit', name: 'Audit log' },
    { path: 'members', name: 'Members' },
    ...(permissions.canManage ? [{ path: 'keys', name: 'SDK keys' }] : []),
  ];
  const context: ProjectPage = { project, environment, permissions, apiPath: `/projects/${projectId}` };

  return (
    <>
      <header className="bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2">
          <Link to="/" className="text-signal text-xl font-extrabold">
            Rampguard
          </Link>
          <span className="text-lg font-bold">{project.name}</span>
          <nav aria-label="Project" className="flex flex-wrap gap-x-1">
            {pages.map((page) => (
              <NavLink
                key={page.path}
                to={`${base}/${page.path}`}
                className="hover:bg-concrete aria-[current=page]:bg-concrete inline-flex min-h-11 items-center rounded-md px-3 aria-[current=page]:font-bold"
              >
                {page.name}
              </NavLink>
            ))}
          </nav>
          <nav aria-label="Environment" className="border-line flex rounded-md border sm:ml-auto">
            {environmentKeys.map((key) => (
              <Link
                key={key}
                to={location.pathname.replace(`/${environment}/`, `/${key}/`)}
                aria-current={key === environment ? 'true' : undefined}
                className="aria-[current=true]:bg-ink inline-flex min-h-11 items-center rounded-md px-3 capitalize aria-[current=true]:font-bold aria-[current=true]:text-white"
              >
                {key}
              </Link>
            ))}
          </nav>
          <button type="button" className="link min-h-11 cursor-pointer" onClick={signOut}>
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
        <Outlet context={context} />
      </main>
    </>
  );
}
