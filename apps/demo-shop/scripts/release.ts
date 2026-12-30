/**
 * Sets a demo flag's percentage through the real API, as the demo user.
 * The dashboard does the same with a click. Usage: pnpm demo:release new-checkout 10
 */
const [flagKey, percentText] = process.argv.slice(2);
const percent = Number(percentText);
if (!flagKey || !percentText || !(percent >= 0 && percent <= 100)) {
  console.error('Usage: pnpm demo:release <flag> <percent from 0 to 100>');
  process.exit(1);
}

const apiUrl = process.env['RAMPGUARD_API_URL'] ?? '';
let cookie = '';

async function call<Body>(method: string, path: string, body?: unknown): Promise<Body> {
  const response = await fetch(`${apiUrl}/api${path}`, {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie;
  if (!response.ok) throw new Error(`${method} ${path}: ${String(response.status)} ${await response.text()}`);
  return (response.status === 204 ? undefined : await response.json()) as Body;
}

await call('POST', '/auth/login', {
  email: 'demo@rampguard.example',
  password: process.env['DEMO_PASSWORD'],
});
const { projects } = await call<{ projects: { id: string; isDemo: boolean }[] }>('GET', '/projects');
const project = projects.find((candidate) => candidate.isDemo);
if (!project) throw new Error('No demo project. Run: pnpm seed:demo');

const path = `/projects/${project.id}/flags/${flagKey}`;
const { flag } = await call<{ flag: { environments: { production: { version: number } } } }>('GET', path);
await call('PATCH', `${path}/environments/production`, {
  expectedVersion: flag.environments.production.version,
  enabled: percent > 0,
  rolloutBps: Math.round(percent * 100),
});
await call('POST', '/auth/logout', {});
console.log(percent > 0 ? `${flagKey} is on for ${String(percent)}% of users` : `${flagKey} is off`);
