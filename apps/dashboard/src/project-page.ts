import type { EnvironmentKey } from '@rampguard/api/contracts';
import { useOutletContext } from 'react-router';
import type { permissionsFor, Project } from './session.js';

export const environmentKeys: readonly EnvironmentKey[] = ['development', 'production'];

export interface ProjectPage {
  project: Project;
  environment: EnvironmentKey;
  permissions: ReturnType<typeof permissionsFor>;
  apiPath: string;
}

export const useProjectPage = (): ProjectPage => useOutletContext<ProjectPage>();
