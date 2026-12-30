import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RampguardClient } from '@rampguard/sdk/node';
import { z } from 'zod';
import { createShop } from './app.js';
import { CheckoutDesk } from './checkout-desk.js';

const settings = z
  .object({
    RAMPGUARD_API_URL: z.url(),
    RAMPGUARD_PUBLIC_API_URL: z.url(),
    DEMO_SERVER_KEY: z.string().min(1),
    DEMO_BROWSER_KEY: z.string().min(1),
    DEMO_SHOP_PORT: z.coerce.number().int().default(4100),
  })
  .safeParse(process.env);
if (!settings.success) {
  const names = settings.error.issues.map((issue) => issue.path.join('.'));
  console.error(`Missing or wrong in .env: ${names.join(', ')}. See .env.example.`);
  process.exit(1);
}
const env = settings.data;

const flags = new RampguardClient({ apiUrl: env.RAMPGUARD_API_URL, sdkKey: env.DEMO_SERVER_KEY });
if (!(await flags.ready())) {
  console.warn('Rampguard is not reachable. Starting with every feature off.');
}

// After a build, the finished page sits next to this file. In development Vite serves it instead.
const builtPage = fileURLToPath(new URL('../web', import.meta.url));
const webRoot = existsSync(`${builtPage}/assets`) ? builtPage : undefined;

const checkout = new CheckoutDesk(flags);
const app = createShop(
  flags,
  checkout,
  { apiUrl: env.RAMPGUARD_PUBLIC_API_URL, browserKey: env.DEMO_BROWSER_KEY },
  webRoot,
);
const server = app.listen(env.DEMO_SHOP_PORT, (error?: Error) => {
  if (error) throw error;
  console.log(`Demo shop server listening on http://localhost:${String(env.DEMO_SHOP_PORT)}`);
});

function shutDown(): void {
  checkout.stopTraffic();
  void flags.flush().then(() => {
    flags.close();
  });
  server.close();
  server.closeIdleConnections();
}
process.once('SIGTERM', shutDown);
process.once('SIGINT', shutDown);
