import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { errorText } from './errors';

const SRC = path.resolve(__dirname, '..');

/** Every `error: '…'` (or its `?? '…'`) in the files whose errors reach the screen. */
function reportedErrors(): string[] {
  const out: string[] = [];
  for (const file of [
    'net/quick-match.ts',
    'replay/cloud.ts',
    'replay/exportImport.ts',
    'replay/importFile.ts',
  ]) {
    const text = fs.readFileSync(path.join(SRC, file), 'utf8');
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'error') {
        const value = ts.isBinaryExpression(node.initializer)
          ? node.initializer.right
          : node.initializer;
        if (ts.isStringLiteralLike(value)) out.push(value.text);
        if (ts.isTemplateExpression(value)) {
          out.push(value.head.text + value.templateSpans.map((s) => 503 + s.literal.text).join(''));
        }
      }
      node.forEachChild(visit);
    };
    visit(ast);
  }
  return out;
}

describe('errorText', () => {
  it('keeps the English', () => {
    expect(errorText('Network unavailable.', 'en')).toBe('Network unavailable.');
  });

  it('has Chinese for every error the network and import code reports', () => {
    const errors = reportedErrors();
    expect(errors.length).toBeGreaterThan(45);
    for (const locale of ['zh-HK', 'zh-Hans'] as const) {
      expect(errors.filter((error) => !/^\p{Script=Han}/u.test(errorText(error, locale)))).toEqual(
        // The import dialog brings its own text for these.
        ['Selected replay file is empty.', 'Replay file exceeds the 503 MB import limit.'].filter(
          (error) => errors.includes(error),
        ),
      );
    }
  });

  it('carries the number over and leaves out the technical reason', () => {
    expect(errorText('Match server returned 502.', 'zh-HK')).toBe('對局伺服器傳回錯誤（502）。');
    expect(errorText('Not valid JSON: Unexpected token < in 3', 'zh-Hans')).toBe(
      '内容不是有效的回放 JSON。',
    );
    expect(errorText('Shared replay exceeds maximum frame count (25000 > 20000).', 'zh-HK')).toBe(
      '這個回放的步數超過上限（25000 > 20000）。',
    );
    expect(errorText('Replay exceeds maximum frame count (60000 > 50000)', 'zh-Hans')).toBe(
      '回放步数超过上限（60000 > 50000）。',
    );
    expect(errorText('Shared replay frame 42 is malformed.', 'zh-HK')).toBe(
      '這個回放的第 42 步資料已損毀。',
    );
    expect(errorText('Shared replay frame 42 is malformed.', 'zh-Hans')).toBe(
      '这个回放的第 42 步数据已损坏。',
    );
  });

  it('passes on what is already translated', () => {
    expect(errorText('壓縮回放檔案已損毀。', 'zh-HK')).toBe('壓縮回放檔案已損毀。');
  });
});
