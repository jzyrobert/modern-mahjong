import type { Locale } from './index';

type Chinese = Record<Exclude<Locale, 'en'>, string>;

/**
 * What the network and import code reports in English, and how to say it in
 * Chinese. A `#` stands for a number; a reason after a colon is left out.
 */
const ERRORS: [errors: string[], chinese: Chinese][] = [
  // Quick Match
  [
    ['Network unavailable on this device.', 'Network unavailable.'],
    { 'zh-HK': '這部裝置沒有網絡連線。', 'zh-Hans': '此设备没有网络连接。' },
  ],
  [
    ['Invalid match server URL.'],
    { 'zh-HK': '對局伺服器網址無效。', 'zh-Hans': '对局服务器网址无效。' },
  ],
  [
    ['Quick Match is not supported by this server yet.'],
    { 'zh-HK': '這個伺服器未支援快速配對。', 'zh-Hans': '这个服务器还不支持快速匹配。' },
  ],
  [
    ['Too many requests — try again in a moment.', 'Too many delete requests — try again shortly.'],
    { 'zh-HK': '要求太頻密，請稍後再試。', 'zh-Hans': '请求过于频繁，请稍后再试。' },
  ],
  [
    ['Match server returned #.'],
    { 'zh-HK': '對局伺服器傳回錯誤（#）。', 'zh-Hans': '对局服务器返回错误（#）。' },
  ],
  [
    ['Server returned an invalid match code.'],
    { 'zh-HK': '伺服器傳回的房號無效。', 'zh-Hans': '服务器返回的房间号无效。' },
  ],
  [
    ['Could not reach the match server. Check your connection.'],
    {
      'zh-HK': '無法連接對局伺服器，請檢查網絡連線。',
      'zh-Hans': '无法连接对局服务器，请检查网络连接。',
    },
  ],

  // Shared replays
  [
    [
      'Shared replay payload is malformed.',
      'Shared replay payload is missing record data.',
      'Shared replay header or bookmarks are malformed.',
      'Compact replay frames could not be unpacked.',
      'Compact replay payload is missing frame stream data.',
      'Compact replay stream is invalid',
      'Compact replay stream contains no frames.',
      'Compact replay frame metadata length mismatch.',
      'Shared replay payload has no frames.',
    ],
    { 'zh-HK': '這個回放的資料已損毀。', 'zh-Hans': '这个回放的数据已损坏。' },
  ],
  [
    [
      'Shared replay payload contains disallowed keys.',
      'Shared replay record contains disallowed keys.',
      'Compact replay frame metadata contains disallowed keys.',
    ],
    { 'zh-HK': '這個回放包含不允許的欄位。', 'zh-Hans': '这个回放包含不允许的字段。' },
  ],
  [
    ['Shared replay exceeds maximum frame count (# > #).'],
    {
      'zh-HK': '這個回放的步數超過上限（# > #）。',
      'zh-Hans': '这个回放的步数超过上限（# > #）。',
    },
  ],
  [
    ['Shared replay frame # is malformed.'],
    {
      'zh-HK': '這個回放的第 # 步資料已損毀。',
      'zh-Hans': '这个回放的第 # 步数据已损坏。',
    },
  ],
  [
    ['Replay exceeds the # KB cloud share limit — use JSON Export instead.'],
    {
      'zh-HK': '回放超過 # KB 的分享上限，請改用匯出 JSON。',
      'zh-Hans': '回放超过 # KB 的分享上限，请改用导出 JSON。',
    },
  ],
  [
    ['Replay is too large to share via link — use JSON Export.'],
    {
      'zh-HK': '回放太大，無法用連結分享，請改用匯出 JSON。',
      'zh-Hans': '回放太大，无法用链接分享，请改用导出 JSON。',
    },
  ],
  [
    ['Cloud replay sharing is not enabled on this server.'],
    { 'zh-HK': '這個伺服器未啟用回放分享。', 'zh-Hans': '这个服务器未启用回放分享。' },
  ],
  [
    ['Too many uploads — try again shortly.'],
    { 'zh-HK': '上載太頻密，請稍後再試。', 'zh-Hans': '上传过于频繁，请稍后再试。' },
  ],
  [
    ['Share failed (HTTP #).'],
    { 'zh-HK': '分享失敗（HTTP #）。', 'zh-Hans': '分享失败（HTTP #）。' },
  ],
  [
    ['Server returned an invalid share ID.'],
    { 'zh-HK': '伺服器傳回的分享編號無效。', 'zh-Hans': '服务器返回的分享编号无效。' },
  ],
  [
    ['Could not reach the server to upload replay.'],
    {
      'zh-HK': '無法連接伺服器，未能上載回放。',
      'zh-Hans': '无法连接服务器，未能上传回放。',
    },
  ],
  [
    ['Invalid replay share link.'],
    { 'zh-HK': '回放分享連結無效。', 'zh-Hans': '回放分享链接无效。' },
  ],
  [
    ['This shared replay link has expired or does not exist.'],
    { 'zh-HK': '這條分享連結已過期或不存在。', 'zh-Hans': '这个分享链接已过期或不存在。' },
  ],
  [
    ['Could not load shared replay (HTTP #).'],
    { 'zh-HK': '未能載入分享的回放（HTTP #）。', 'zh-Hans': '无法加载分享的回放（HTTP #）。' },
  ],
  [
    ['Could not reach the server to load this shared replay.'],
    {
      'zh-HK': '無法連接伺服器，未能載入這個分享的回放。',
      'zh-Hans': '无法连接服务器，未能加载这个分享的回放。',
    },
  ],
  [
    ['Community replays are not enabled on this server.'],
    { 'zh-HK': '這個伺服器未啟用社群回放。', 'zh-Hans': '这个服务器未启用社区回放。' },
  ],
  [
    ['Could not load community replays (HTTP #).'],
    { 'zh-HK': '未能載入社群回放（HTTP #）。', 'zh-Hans': '无法加载社区回放（HTTP #）。' },
  ],
  [
    ['Server returned an invalid replay list.'],
    { 'zh-HK': '伺服器傳回的回放列表無效。', 'zh-Hans': '服务器返回的回放列表无效。' },
  ],
  [
    ['Could not reach the server to browse community replays.'],
    {
      'zh-HK': '無法連接伺服器，未能瀏覽社群回放。',
      'zh-Hans': '无法连接服务器，未能浏览社区回放。',
    },
  ],
  [
    ['Invalid replay ID.', 'Missing delete token.', 'Not authorized to remove this replay.'],
    { 'zh-HK': '你沒有權限移除這個回放。', 'zh-Hans': '你没有权限移除这个回放。' },
  ],
  [
    ['Shared replay was already removed or expired.'],
    { 'zh-HK': '這個分享的回放已被移除或已過期。', 'zh-Hans': '这个分享的回放已被移除或已过期。' },
  ],
  [
    ['Replay deletion is not available on this server.'],
    { 'zh-HK': '這個伺服器不支援移除回放。', 'zh-Hans': '这个服务器不支持移除回放。' },
  ],
  [
    ['Could not remove replay (HTTP #).'],
    { 'zh-HK': '未能移除回放（HTTP #）。', 'zh-Hans': '无法移除回放（HTTP #）。' },
  ],
  [
    ['Server returned an unexpected delete response.'],
    {
      'zh-HK': '伺服器的回應異常，未能確認是否已移除。',
      'zh-Hans': '服务器响应异常，无法确认是否已移除。',
    },
  ],
  [
    ['Could not reach the server to remove this replay.'],
    {
      'zh-HK': '無法連接伺服器，未能移除這個回放。',
      'zh-Hans': '无法连接服务器，未能移除这个回放。',
    },
  ],

  // Importing a replay
  [
    ['Not valid JSON', 'Top level must be a JSON object'],
    { 'zh-HK': '內容不是有效的回放 JSON。', 'zh-Hans': '内容不是有效的回放 JSON。' },
  ],
  [
    ['Unsupported replay version'],
    { 'zh-HK': '不支援這個版本的回放。', 'zh-Hans': '不支持这个版本的回放。' },
  ],
  [
    ['Missing `record` field', 'Replay has no frames', 'Missing `header`', 'Missing `bookmarks`'],
    { 'zh-HK': '回放資料不完整。', 'zh-Hans': '回放数据不完整。' },
  ],
  [
    ['Replay payload contains disallowed keys'],
    { 'zh-HK': '回放資料包含不允許的欄位。', 'zh-Hans': '回放数据包含不允许的字段。' },
  ],
  [
    ['Replay exceeds maximum frame count (# > #)'],
    { 'zh-HK': '回放步數超過上限（# > #）。', 'zh-Hans': '回放步数超过上限（# > #）。' },
  ],
  [
    ['Storage full — clear old replays first'],
    { 'zh-HK': '儲存空間已滿，請先刪除舊回放。', 'zh-Hans': '存储空间已满，请先删除旧回放。' },
  ],
  [
    ['File import is only available in a web browser.'],
    { 'zh-HK': '只有在瀏覽器才可以匯入檔案。', 'zh-Hans': '只有在浏览器中才能导入文件。' },
  ],
  [
    ['Could not read the selected replay file.'],
    { 'zh-HK': '未能讀取所選的回放檔案。', 'zh-Hans': '无法读取所选的回放文件。' },
  ],
];

const BY_ENGLISH = new Map(ERRORS.flatMap(([errors, chinese]) => errors.map((e) => [e, chinese])));

/** An error of Quick Match, a shared replay or an import, in the player's language. */
export function errorText(error: string, locale: Locale): string {
  if (locale === 'en') return error;
  const base = error.replace(/: .*/s, '');
  const chinese = BY_ENGLISH.get(base.replace(/\d+/g, '#'));
  if (!chinese) return error;
  const nums = base.match(/\d+/g) ?? [];
  let i = 0;
  return chinese[locale].replace(/#/g, () => nums[i++] ?? '');
}
