import type { Role } from '@rampguard/api/contracts';
import { createContext, useContext } from 'react';

export interface User {
  id: string;
  email: string;
  name: string;
  isDemo: boolean;
}

export interface Project {
  id: string;
  name: string;
  isDemo: boolean;
  role: Role;
}

interface Session {
  user: User;
  signOut: () => void;
}

export const SessionContext = createContext<Session | undefined>(undefined);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a signed-in user');
  return session;
}

/**
 * What to show. This only hides buttons that would fail: the API makes the real decision, with the
 * same rules, on every request.
 */
export function permissionsFor(user: User, project: Project) {
  return {
    canRelease: user.isDemo ? project.isDemo : project.role !== 'viewer',
    canEdit: !user.isDemo && project.role !== 'viewer',
    canManage: !user.isDemo && project.role === 'owner',
  };
}
