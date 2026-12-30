import { expect, test } from '@playwright/test';
import { dashboardUrl, shopUrl } from './playwright.config.js';

/** The whole promise of the product, in real browsers, with nothing faked. */
test('a broken release is rolled back by itself', async ({ page: dashboard, context }) => {
  const shop = await context.newPage();
  await shop.goto(shopUrl);
  const crowd = shop.getByRole('img', { name: /of 1,?000 shoppers have the new checkout/ });
  await expect(crowd).toHaveAccessibleName(/^0 of/);

  await dashboard.goto(dashboardUrl);
  await dashboard.getByLabel('Email').fill('demo@rampguard.example');
  await dashboard.getByLabel('Password').fill('local-only-demo-password');
  await dashboard.getByRole('button', { name: 'Sign in' }).click();
  await dashboard.getByRole('link', { name: /Dabba shop/ }).click();
  await dashboard.getByRole('link', { name: /New checkout/ }).click();

  await dashboard.getByRole('button', { name: '10%', exact: true }).click();
  await dashboard.getByRole('button', { name: 'Release to 10%' }).click();
  await expect(dashboard.getByText('On for 10% of users')).toBeVisible();
  // Live, with no reload: roughly 100 of the 1,000 simulated shoppers.
  await expect(crowd).toHaveAccessibleName(/^(8|9|10|11|12)\d of/);

  await shop.getByRole('button', { name: 'Send in shoppers' }).click();
  await shop.getByRole('button', { name: 'Break checkout' }).click();

  await expect(dashboard.getByText('Rolled back by Rampguard')).toBeVisible({ timeout: 90_000 });
  await expect(dashboard.getByText(/% of users with the feature had errors/)).toBeVisible();
  await expect(crowd).toHaveAccessibleName(/^0 of/);

  await dashboard.getByRole('link', { name: 'Audit log' }).click();
  const newest = dashboard.getByRole('main').getByRole('listitem').first();
  await expect(newest).toContainText('Rampguard rolled back new-checkout in production');
});
