import fs from 'node:fs';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
type Chinese = 'zh-HK' | 'zh-Hans';
/** Stands for `${…}` in a template. */
const VALUE = '◆';

const SOURCES = fs
  .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => {
    const text = fs.readFileSync(path.join(SRC, file), 'utf8');
    const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    return { file, ast: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind) };
  });

/** Which language a declaration, object key or `locale === …` branch belongs to. */
function languageOf(node: ts.Node): Chinese | null {
  if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) {
    const name = node.name.getText();
    if (name === 'ZH_HK' || name === "'zh-HK'") return 'zh-HK';
    if (name === 'ZH_HANS' || name === "'zh-Hans'") return 'zh-Hans';
  }
  const { parent } = node;
  const branch =
    parent && ts.isIfStatement(parent) && parent.thenStatement === node
      ? parent.expression
      : parent && ts.isConditionalExpression(parent) && parent.whenTrue === node
        ? parent.condition
        : null;
  return (branch?.getText().match(/=== '(zh-HK|zh-Hans)'$/)?.[1] as Chinese | undefined) ?? null;
}

interface Copy {
  where: string;
  text: string;
}

function collectCopy(): Record<Chinese, Copy[]> {
  const out: Record<Chinese, Copy[]> = { 'zh-HK': [], 'zh-Hans': [] };
  for (const { file, ast } of SOURCES) {
    const visit = (node: ts.Node, inherited: Chinese | null) => {
      const language = languageOf(node) ?? inherited;
      const text = ts.isTemplateExpression(node)
        ? [node.head.text, ...node.templateSpans.map((span) => VALUE + span.literal.text)].join('')
        : ts.isStringLiteralLike(node)
          ? node.text
          : null;
      const isKey =
        ts.isPropertyAssignment(node.parent ?? node) && node.parent !== node
          ? (node.parent as ts.PropertyAssignment).name === node
          : false;
      if (language && text !== null && !isKey && /\p{Script=Han}/u.test(text)) {
        const line = ast.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        out[language].push({ where: `${file}:${line}`, text });
      }
      node.forEachChild((child) => visit(child, language));
    };
    visit(ast, null);
  }
  return out;
}

const COPY = collectCopy();
const CHINESE = ['zh-HK', 'zh-Hans'] as const;

const slips = (language: Chinese, isSlip: (text: string) => unknown) =>
  COPY[language].filter(({ text }) => isSlip(text)).map(({ where, text }) => `${where} ${text}`);

/** Every character a legacy double-byte charset holds in `rows`. */
function charset(encoding: string, rows: [number, number], cells: [number, number][]): Set<string> {
  const decoder = new TextDecoder(encoding);
  const out = new Set<string>();
  for (let row = rows[0]; row <= rows[1]; row++) {
    for (const [from, to] of cells) {
      for (let cell = from; cell <= to; cell++) out.add(decoder.decode(Uint8Array.of(row, cell)));
    }
  }
  return out;
}

/** The common characters of each script: GB 2312 for Simplified, Big5 level 1 for Traditional. */
const SCRIPT: Record<Chinese, Set<string>> = {
  'zh-HK': charset(
    'big5',
    [0xa4, 0xc6],
    [
      [0x40, 0x7e],
      [0xa1, 0xfe],
    ],
  ),
  'zh-Hans': charset('gb2312', [0xb0, 0xf7], [[0xa1, 0xfe]]),
};
/** Right in Hong Kong, although Big5 files them under rare characters or not at all. */
for (const char of '么幺裏枱着') SCRIPT['zh-HK'].add(char);

/** Words the app does not use, and what it says instead. */
const REJECTED: Record<Chinese, [RegExp, string][]> = {
  'zh-HK': [
    [/聽牌/, '叫糊'],
    [/裡/, '裏'],
    [/棄牌/, '捨牌'],
    [/紀錄/, '記錄'],
    [/[◆\d一二三四五六七八九十兩這那幾] ?張/, '隻'],
    [/嶺上/, '牌尾'],
    [/國語|粵語/, '普通話, 廣東話'],
    [/染手/, '做一色牌'],
    [/現物/, '熟張'],
    [/房間代碼/, '房號'],
    [/出銃/, '出沖'],
    [/東風局|東圈/, '東風圈'],
  ],
  'zh-Hans': [
    [/弃牌/, '舍牌'],
    [/纪录/, '记录'],
    [/教学/, '教程'],
    [/岭上/, '牌尾'],
    [/染手/, '做一色牌'],
    [/现物/, '熟张'],
    [/房间代码/, '房间号'],
    [/在线对局/, '联机对战'],
    [/东风局|东圈/, '东风圈'],
  ],
};

describe('Chinese copy', () => {
  it.each(CHINESE)('%s is found in the catalogs and in the copy beside components', (language) => {
    const files = new Set(COPY[language].map(({ where }) => where.split(':')[0]));
    for (const file of [
      'i18n/index.ts',
      'i18n/match.ts',
      'ui/learn/course.ts',
      'ui/learn/courseFinishHelpers.ts',
      'ui/tutorial/lessons/basics.ts',
    ]) {
      expect([...files]).toContain(file);
    }
    expect(COPY[language].length).toBeGreaterThan(900);
  });

  it.each(CHINESE)('%s uses full-width punctuation next to Chinese', (language) => {
    const halfWidth = /[\p{Script=Han}」”][:;,!?()]|[:;,!?()][\p{Script=Han}「“]/u;
    expect(slips(language, (text) => halfWidth.test(text))).toEqual([]);
  });

  it.each(CHINESE)('%s puts a space between a number and 番', (language) => {
    expect(slips(language, (text) => /[\d◆+]番/.test(text))).toEqual([]);
  });

  it.each(CHINESE)('%s stays in its own script', (language) => {
    const strangers = (text: string) =>
      (text.match(/\p{Script=Han}/gu) ?? []).filter((char) => !SCRIPT[language].has(char));
    // The tile guide quotes what a tile shows when that is the other script.
    const quoted = /例如万、东、发。|繁体“.”/g;
    expect(slips(language, (text) => strangers(text.replace(quoted, '')).length)).toEqual([]);
  });

  it.each(CHINESE)('%s keeps to one word for one thing', (language) => {
    for (const [word, instead] of REJECTED[language]) {
      expect(
        slips(language, (text) => word.test(text)),
        `write ${instead}`,
      ).toEqual([]);
    }
  });
});

describe('labels put together in components', () => {
  it('take their colon and brackets from the catalog', () => {
    const isCatalogText = (node: ts.Node | undefined) =>
      node !== undefined &&
      ts.isPropertyAccessExpression(node) &&
      /^(t|m|copy|text)$/.test(node.expression.getText());
    const found: string[] = [];
    for (const { file, ast } of SOURCES) {
      const visit = (node: ts.Node) => {
        const glued =
          (ts.isTemplateSpan(node) &&
            isCatalogText(node.expression) &&
            /^(:| \()/.test(node.literal.text)) ||
          (ts.isJsxText(node) &&
            /^\s*[:(]/.test(node.text) &&
            node.parent.getChildren().some((list) => {
              const siblings = list.getChildren();
              const before = siblings[siblings.indexOf(node) - 1];
              return before && ts.isJsxExpression(before) && isCatalogText(before.expression);
            }));
        if (glued) found.push(`${file}: ${node.getText()}`);
        node.forEachChild(visit);
      };
      visit(ast);
    }
    expect(found).toEqual([]);
  });
});
