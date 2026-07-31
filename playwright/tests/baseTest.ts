import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test as base } from '@playwright/test';
import { registerSightmapSelector } from '../src';

export const fixtureUrl = pathToFileURL(join(__dirname, 'fixtures', 'page.html')).href;

export const test = base.extend<{}, { sightmapRegistration: void }>({
  sightmapRegistration: [
    async ({ playwright }, use) => {
      await registerSightmapSelector(playwright.selectors, join(__dirname, 'fixtures'));
      await use();
    },
    { scope: 'worker', auto: true },
  ],
});

export { expect } from '@playwright/test';
