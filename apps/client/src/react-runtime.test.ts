// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';

const fromClient = createRequire(import.meta.url);
const { resolveRequest } = fromClient('../metro.config.js').resolver;
const context = { resolveRequest: (_context: unknown, name: string) => name };

// A patch mismatch passes the web build but throws before the native lobby
// mounts. Read the installed renderer so a future RN update checks its own pin.
test.each(['android', 'ios', 'web'])('%s resolves React and JSX for its renderer', (platform) => {
  const resolve = (name: string): string => resolveRequest(context, name, platform);
  const react = resolve('react');
  const version = fromClient(`${react}/package.json`).version;
  for (const runtime of ['jsx-runtime', 'jsx-dev-runtime']) {
    expect(resolve(`react/${runtime}`)).toBe(`${react}/${runtime}`);
  }

  if (platform === 'web') {
    expect(version).toBe(fromClient('react-dom/package.json').version);
    return;
  }

  const rn = dirname(fromClient.resolve('react-native/package.json'));
  const renderer = readFileSync(
    join(rn, 'Libraries/Renderer/implementations/ReactNativeRenderer-prod.js'),
    'utf8',
  );
  expect(renderer.match(/reconcilerVersion:\s*["']([^"']+)/)?.[1]).toBe(version);
});
