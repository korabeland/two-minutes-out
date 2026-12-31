import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // Stryker keeps copies of the project, tests included, in this folder, and an interrupted run leaves them there.
  test: { exclude: [...configDefaults.exclude, '**/.stryker-tmp/**'] },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: { bindings: { WMATA_API_KEY: 'test-metro-key', SETUP_CODE: 'TEST-CODE' } },
    }),
  ],
});
