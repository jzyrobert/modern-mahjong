import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Only workerd provides this module; the stub lets tests run the real partyserver.
    alias: {
      'cloudflare:workers': fileURLToPath(new URL('./test/cloudflare-workers.ts', import.meta.url)),
    },
  },
  test: { server: { deps: { inline: ['partyserver'] } } },
});
