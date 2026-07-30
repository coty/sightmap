import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// Prefer the environment's pre-provisioned Chromium when the default
// browser resolution has nothing installed (e.g. CI images that set
// PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD and mount browsers at a fixed path).
function preinstalledChromium(): string | undefined {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!base || !existsSync(base)) return undefined;
  for (const dir of readdirSync(base)) {
    if (/^chromium-\d+$/.test(dir)) {
      const bin = join(base, dir, 'chrome-linux', 'chrome');
      if (existsSync(bin)) return bin;
    }
  }
  return undefined;
}

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  reporter: 'list',
  use: {
    launchOptions: {
      executablePath: preinstalledChromium(),
    },
  },
});
