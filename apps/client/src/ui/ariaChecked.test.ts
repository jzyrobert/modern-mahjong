import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CLIENT_DIR = path.resolve(__dirname, '../..');
const SOURCE_DIRS = ['src', 'app'].map((dir) => path.join(CLIENT_DIR, dir));

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Extract the JSX opening tag containing `matchIndex` by scanning backwards to
 * `<` and forwards to its matching `>` while tracking `{...}` brace depth and
 * string literals so arrow functions (`=>`) inside props don't split the tag.
 */
function extractOpeningTag(source: string, matchIndex: number): string {
  // Scan backwards to the `<` that opens this JSX element.
  let start = matchIndex;
  let braceDepth = 0;
  while (start > 0) {
    const ch = source[start]!;
    if (ch === '}') braceDepth++;
    else if (ch === '{') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '<' && braceDepth === 0) {
      const next = source[start + 1] ?? '';
      if (/[A-Za-z]/.test(next)) break;
    }
    start--;
  }

  // Scan forwards from `start` to the closing `>` at brace depth 0.
  let end = start + 1;
  braceDepth = 0;
  let quote: '"' | "'" | '`' | null = null;
  while (end < source.length) {
    const ch = source[end]!;
    if (quote) {
      if (ch === '\\') {
        end += 2;
        continue;
      }
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
    } else if (ch === '{') {
      braceDepth++;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === '>' && braceDepth === 0) {
      end++;
      break;
    }
    end++;
  }

  return source.slice(start, end);
}

/**
 * React Native Web 0.21 drops `accessibilityState` and `accessibilityValue`, so
 * a control's state only reaches the page through a matching `aria-*` prop.
 */
describe('RN Web aria state guard', () => {
  it('ensures every switch, checkbox, and radio control passes direct aria-checked', () => {
    const files = SOURCE_DIRS.flatMap(collectTsxFiles);
    expect(files.length).toBeGreaterThan(0);

    const rolePattern = /accessibilityRole=(?:"(switch|checkbox|radio)"|\{([^}]+)\})/g;
    const violations: string[] = [];
    let checkedControls = 0;

    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(rolePattern)) {
        const staticRole = match[1];
        const dynamicExpr = match[2];
        // Ignore dynamic role expressions unless they reference switch/checkbox/radio or `role`.
        if (!staticRole && dynamicExpr && !/role|switch|checkbox|radio/i.test(dynamicExpr)) {
          continue;
        }
        const idx = match.index ?? 0;
        const tag = extractOpeningTag(source, idx);
        checkedControls++;
        if (!/\baria-checked\s*=/.test(tag)) {
          const line = source.slice(0, idx).split('\n').length;
          const rel = path.relative(CLIENT_DIR, file);
          violations.push(`${rel}:${line} (${match[0]}) missing aria-checked={...}`);
        }
      }
    }

    expect(checkedControls).toBeGreaterThanOrEqual(15);
    expect(violations).toEqual([]);
  });

  it('ensures expanded, selected and slider state also reaches the page', () => {
    const rules: { state: RegExp; aria: RegExp; needs: string }[] = [
      {
        state: /accessibilityState=\{\{[^}]*\bexpanded\b/g,
        aria: /\baria-expanded=/,
        needs: 'aria-expanded',
      },
      {
        state: /accessibilityState=\{\{[^}]*\bselected\b/g,
        aria: /\baria-(selected|pressed|current|checked)=/,
        needs: 'aria-selected (tabs), aria-current (steps) or aria-pressed (toggles)',
      },
      { state: /accessibilityValue=/g, aria: /\baria-valuenow=/, needs: 'aria-valuenow' },
    ];
    const violations: string[] = [];
    for (const file of SOURCE_DIRS.flatMap(collectTsxFiles)) {
      const source = fs.readFileSync(file, 'utf8');
      for (const { state, aria, needs } of rules) {
        for (const match of source.matchAll(state)) {
          if (aria.test(extractOpeningTag(source, match.index))) continue;
          const line = source.slice(0, match.index).split('\n').length;
          violations.push(`${path.relative(CLIENT_DIR, file)}:${line} needs ${needs}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
