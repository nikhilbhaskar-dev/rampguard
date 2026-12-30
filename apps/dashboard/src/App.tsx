import { useState } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { callApi, useResource } from './api.js';
import { AuditPage } from './pages/AuditPage.js';
import { FlagPage } from './pages/FlagPage.js';
import { FlagsPage } from './pages/FlagsPage.js';
import { KeysPage } from './pages/KeysPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { MembersPage } from './pages/MembersPage.js';
import { ProjectLayout } from './pages/ProjectLayout.js';
import { ProjectsPage } from './pages/ProjectsPage.js';
import { Notice } from './parts/Notice.js';
import { SessionContext, type User } from './session.js';

export function App() {
  const me = useResource<{ user: User }>('/auth/me');
  // null after signing out. undefined means "use whatever the API said when the page opened".
  const [changedUser, setChangedUser] = useState<User | null>();
  const user = changedUser === undefined ? me.data?.user : changedUser;

  if (!user) {
    if (changedUser === undefined && !me.data && !me.error) return null;
    if (me.error && me.error.status !== 401) {
      return (
        <main className="mx-auto max-w-lg p-6">
          <Notice kind="error">{me.error.message}</Notice>
          <button type="button" className="button mt-4" onClick={me.reload}>
            Try again
          </button>
        </main>
      );
    }
    return <LoginPage onSignedIn={setChangedUser} />;
  }

  const signOut = (): void => {
    void callApi('POST', '/auth/logout', {}).finally(() => {
      setChangedUser(null);
    });
  };

  return (
    <SessionContext value={{ user, signOut }}>
      <Routes>
        <Route path="/" element={<ProjectsPage />} />
        <Route path="/projects/:projectId/:env" element={<ProjectLayout />}>
          <Route index element={<Navigate to="flags" replace />} />
          <Route path="flags" element={<FlagsPage />} />
          <Route path="flags/:flagKey" element={<FlagPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="members" element={<MembersPage />} />
          <Route path="keys" element={<KeysPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SessionContext>
  );
}
