import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');

/** Components a player sees between the waiting room and the end of a match, and in the lessons. */
const MATCH_FILES = fs
  .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) =>
    /^(ui\/(match|tutorial)|three\/(core|table))\/.*\.tsx$|^ui\/[^/]+\.tsx$/.test(file),
  )
  .filter((file) => !/\.test\.tsx$/.test(file))
  // The menu's join and browse dialogs, which are open before there is a match.
  .filter((file) => !/^ui\/(BrowseLobbyModal|JoinLanModal)\.tsx$/.test(file))
  .concat('ui/menu/LanInviteCard.tsx', 'ui/menu/LessonPicker.tsx');

/** A capitalised word, two words in a row, `(you)`, `LAN`, `45s`; `◆` stands for `${…}`. */
const ENGLISH =
  /(^|[\s(])[A-Z][a-z]+([\s….]|$)|[a-z]{2,} [a-z]{2,}|\([a-z]+\)|^[A-Z]{3,}$|^[\d◆]+s$/;
const NOT_COPY = /^(testID|className|nativeID|preserveAspectRatio|aria-keyshortcuts|data-.*)$/;
const CSS = /rgba\(|gradient\(|\dpx|\dfr|\dms|serif|Mono|Courier|left center/i;

/** The `'x'` of `locale === 'en' ? 'x' : …` and of `{ en: 'x' }`. */
function isEnglishOnly(node: ts.Node): boolean {
  const { parent } = node;
  return (
    (ts.isPropertyAssignment(node) && node.name.getText() === 'en') ||
    (ts.isConditionalExpression(parent) &&
      parent.whenTrue === node &&
      parent.condition.getText() === "locale === 'en'")
  );
}

function englishIn(file: string, source: string): string[] {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isThrowStatement(node)) return;
    if (ts.isJsxAttribute(node) && NOT_COPY.test(node.name.getText())) return;
    if (isEnglishOnly(node)) return;
    // For the console, or a code rather than a text (`x === 'SOLO'`).
    if (ts.isCallExpression(node) && /^console\.|onFatal/.test(node.expression.getText())) return;
    if (ts.isBinaryExpression(node) && /^[!=]==$/.test(node.operatorToken.getText())) return;
    const text = ts.isTemplateExpression(node)
      ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('◆')
      : ts.isStringLiteralLike(node) || ts.isJsxText(node)
        ? node.text
        : '';
    if (ENGLISH.test(text.trim()) && !CSS.test(text)) {
      const line = ast.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push(`${file}:${line} ${text.trim()}`);
    }
    node.forEachChild(visit);
  };
  ts.forEachChild(ast, visit);
  return found;
}

/** Every screen outside a match: the lobby, its dialogs, replays, statistics, learning, puzzles. */
const OTHER_FILES = fs
  .readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) =>
    /^(ui\/(calculator|learn|puzzle)|three\/(menu|replay))\/.*\.tsx$|^ui\/(menu|replay|stats)\/.*\.tsx?$|^ui\/(BrowseLobbyModal|JoinLanModal)\.tsx$/.test(
      file,
    ),
  )
  .filter((file) => !/\.test\.tsx?$/.test(file))
  .concat('ui/learn/course.ts')
  .concat(
    fs
      .readdirSync(path.join(SRC, '../app'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx'))
      .map((file) => `../app/${file}`),
  );

const SAME_IN_EVERY_LANGUAGE: [file: RegExp, text: RegExp, reason: string][] = [
  [/^ui\/menu\/LobbyHeader|\+html/, /^Modern Mahjong$/, 'the name of the app'],
  [
    /^\.\.\/app\/\+html\.tsx$/,
    /^(Modern Mahjong: [Pp]lay Hong Kong [Mm]ahjong [Ff]ree [Oo]nline|Play Hong Kong mahjong free in your browser with a 3D table\. Practise against bots, learn with the tutorial, or play online with friends\. No download or account\.|Needs JavaScript to run\.|How to play|Scoring \(faan\) table|Board game|Web browser|Game|Offer|USD)$/,
    'static SSR HTML shell SEO metadata, schema.org literals, and noscript fallback',
  ],
  [/^ui\/menu\/useLanHost/, /^Modern Mahjong host$/, 'the name a phone announces on its network'],
  [/Lobby\.tsx$|JoinLanModal/, /^ABCDE$/, 'a sample match code'],
  [
    /^ui\/menu\/Lobby\.tsx$/,
    /^(Tried|\(no host\)|Make sure|pnpm .* dev|is running, or set EXPO_PUBLIC_SERVER_URL\.)$/,
    'advice for developers, which only a development build shows',
  ],
];

describe('screens outside a match', () => {
  it('take every English word from the catalogs', () => {
    expect(OTHER_FILES.length).toBeGreaterThan(50);
    const found = OTHER_FILES.flatMap((file) =>
      englishIn(file, fs.readFileSync(path.join(SRC, file), 'utf8')),
    );
    expect(
      found.filter((line) => {
        const [, file = '', text = ''] = /^(\S+):\d+ (.*)$/s.exec(line) ?? [];
        return !SAME_IN_EVERY_LANGUAGE.some(([f, t]) => f.test(file) && t.test(text));
      }),
    ).toEqual([]);
  });
});

describe('match components', () => {
  it('take every English word from the catalogs', () => {
    expect(MATCH_FILES.length).toBeGreaterThan(50);
    const found = MATCH_FILES.flatMap((file) =>
      englishIn(file, fs.readFileSync(path.join(SRC, file), 'utf8')),
    );
    expect(found).toEqual([]);
  });

  it.each([
    ['<Text>(you)</Text>'],
    ['<Text>Shuffling…</Text>'],
    ['<Text>{lan ? "LAN" : count}</Text>'],
    ['<Button ariaLabel="Show the full table" />'],
    ["[{ key: 10, label: '10s' }]"],
    ["win ? `${name} ${how} · ${n} faan` : 'Drawn — wall empty'"],
  ])('catches %s', (source) => {
    expect(englishIn('sample.tsx', `const x = ${source};`)).toHaveLength(1);
  });

  it.each([
    ["<View testID='open menu' style={{ fontFamily: 'Noto Serif TC' }} />"],
    ["code === 'SOLO'"],
  ])('leaves %s alone', (source) => {
    expect(englishIn('sample.tsx', `const x = ${source};`)).toEqual([]);
  });
});
