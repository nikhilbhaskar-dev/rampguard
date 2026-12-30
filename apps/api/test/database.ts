const url =
  process.env['TEST_DATABASE_URL'] ??
  'postgres://rampguard:local-only-password@localhost:5433/rampguard_test';

// Tests erase this database, so refuse anything that is not clearly a local test database.
const { hostname, pathname } = new URL(url);
if (!['localhost', '127.0.0.1'].includes(hostname) || !/^\/\w+_test$/.test(pathname)) {
  throw new Error('Tests only run on a local database whose name ends in _test');
}

export const testDatabaseUrl = url;
export const testDatabaseName = pathname.slice(1);

export const urlForDatabase = (name: string): string => {
  const other = new URL(url);
  other.pathname = `/${name}`;
  return other.href;
};
