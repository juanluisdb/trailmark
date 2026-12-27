import cloudflare from '@cloudflare/oxlint-config';
import { defineConfig } from 'oxlint';

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    'dist/**',
    'src/api/generated.ts',
    'playwright-report/**',
    'test-results/**',
  ],
  options: { typeAware: true, typeCheck: false },
});
