import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { editions, renderGuide } from '../src/guides/GuidePage';
import { guideRoutes, guideUrl } from '../src/guides/routes';

// Expo serves public/ during development. In an export, write straight to
// dist/ before the service worker computes the offline cache version.
const output = process.argv[2];
if (output !== 'public' && output !== 'dist') throw new Error('Choose public or dist');
for (const route of guideRoutes) {
  for (const locale of editions) {
    const dir = join(output, guideUrl(route, locale));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), renderGuide(route, locale));
  }
}
