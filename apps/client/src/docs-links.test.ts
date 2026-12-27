import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * Automated documentation link & path integrity check.
 *
 * Verifies that relative markdown links (`[text](./path)`) and concrete
 * repo-relative inline code paths (`packages/...`, `apps/...`, `docs/...`,
 * `.github/...`, and top-level docs) in `README.md` and `ARCHITECTURE.md`
 * (plus `TODO.md`, `docs/DEPLOY.md`, and `CLAUDE.md` markdown links) resolve
 * to real files or directories on disk, catching doc drift at PR time.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..');

/** Generated build outputs that may not exist before `export-web` runs in CI. */
const GENERATED_PATHS = new Set(['apps/client/dist', 'apps/client/dist/']);

function stripFencedCodeBlocks(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, '');
}

function extractRelativeMarkdownLinks(markdown: string): string[] {
  const cleaned = stripFencedCodeBlocks(markdown);
  const targets: string[] = [];
  for (const match of cleaned.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const raw = match[1]?.trim();
    if (!raw || /^(https?:|mailto:|#)/i.test(raw)) continue;
    const pathOnly = raw.split(/[?#]/)[0]?.trim();
    if (pathOnly) targets.push(pathOnly);
  }
  return targets;
}

function extractConcreteInlinePaths(markdown: string): string[] {
  const cleaned = stripFencedCodeBlocks(markdown);
  const paths = new Set<string>();
  for (const match of cleaned.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1]?.trim();
    if (!token) continue;
    if (
      !/^(packages\/|apps\/|docs\/|\.github\/|(README|ARCHITECTURE|TODO|CLAUDE)\.md$)/.test(token)
    ) {
      continue;
    }
    // Skip globs, template placeholders, ranges, multi-token commands, or ellipses.
    if (/[*<>{}\s…]|\.\.\./.test(token)) continue;
    if (GENERATED_PATHS.has(token)) continue;
    paths.add(token);
  }
  return [...paths];
}

describe('Documentation link and path integrity', () => {
  const markdownLinkDocs = [
    'README.md',
    'ARCHITECTURE.md',
    'TODO.md',
    'docs/DEPLOY.md',
    'CLAUDE.md',
  ];

  for (const relDoc of markdownLinkDocs) {
    test(`${relDoc}: every relative markdown link resolves on disk`, () => {
      const absDoc = resolve(REPO_ROOT, relDoc);
      const baseDir = dirname(absDoc);
      const content = readFileSync(absDoc, 'utf8');
      const missing: string[] = [];

      for (const target of extractRelativeMarkdownLinks(content)) {
        const resolved = resolve(baseDir, target);
        if (!existsSync(resolved)) {
          missing.push(`${relDoc} -> ${target}`);
        }
      }

      expect(missing).toEqual([]);
    });
  }

  for (const relDoc of ['README.md', 'ARCHITECTURE.md']) {
    test(`${relDoc}: every concrete inline repo path exists on disk`, () => {
      const absDoc = resolve(REPO_ROOT, relDoc);
      const content = readFileSync(absDoc, 'utf8');
      const missing: string[] = [];

      for (const relPath of extractConcreteInlinePaths(content)) {
        if (!existsSync(resolve(REPO_ROOT, relPath))) {
          missing.push(`${relDoc} -> \`${relPath}\``);
        }
      }

      expect(missing).toEqual([]);
    });
  }
});
