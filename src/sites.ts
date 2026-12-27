/// <reference types="@songloft/plugin-sdk" />

// 站点规则表。
// 2026-12-26 / 12-27 实测后只保留「能试听/下载到真音频」的站点：
//   5song：搜索正常，详情页 APlayer 指向 /play/playmusic.php，带站点 Cookie 会 302 到酷我 mp3 直链。
//   歌曲海 gequhai：详情页带会话 Cookie，POST /api/music 返回酷我 mp3 直链（128k）。
//   放屁网 fangpiw / 歌曲宝 gequbao：同一套模板，POST /member/common-play-url 返回酷我直链（部分 client 再 302 一次）。
// 其余不保留：
//   1mp3 / jgwav / kkws / wusun：搜索虽通，但下载只有夸克/网盘链接，拿不到音频；
//   23ape / hifiti / jcpoo / jywav / tonzhon(旧域名)：已失效、改版或变成别的站；
//   saofm / radio5：网络电台，不能按歌搜索；
//   xzmp3：只有歌词/专辑/歌手页，没有播放器也没有音频地址，不能试听。
// 站点表仍存在 songloft.storage 里，用户可在设置页自行改/加/停。

export type SiteKind = 'html' | 'json';

export interface Site {
  id: string;
  name: string;
  home: string;
  /** 搜索地址模板，{q}=编码后的关键词 */
  search: string;
  kind: SiteKind;
  enabled: boolean;
  note?: string;
  /** JSON 类：从返回 JSON 里取歌曲数组的路径，如 data.search.songs */
  jsonPath?: string;
  /** JSON 类：字段映射 */
  jsonFields?: { title?: string; artist?: string; url?: string; id?: string };
}

/** 统一用桌面浏览器 UA：部分站点会把非常规 UA 的播放请求判成盗链 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** 默认站点：只留实测能试听/下载的站 */
export const DEFAULT_SITES: Site[] = [
  { id: '5song', name: '5song无损', home: 'https://www.5song.xyz', search: 'https://www.5song.xyz/search.html?keyword={q}', kind: 'html', enabled: true, note: '实测可用：搜索+试听+下载' },
  { id: 'gequhai', name: '歌曲海', home: 'https://www.gequhai.com', search: 'https://www.gequhai.com/search?s={q}', kind: 'html', enabled: true, note: '实测可用：搜索+试听+下载（128k）' },
  { id: 'fangpiw', name: '放屁网', home: 'https://www.fangpiw.com', search: 'https://www.fangpiw.com/s/{q}', kind: 'html', enabled: true, note: '实测可用：搜索+试听+下载（128k）' },
  { id: 'gequbao', name: '歌曲宝', home: 'https://www.gequbao.com', search: 'https://www.gequbao.com/s/{q}', kind: 'html', enabled: true, note: '实测可用：搜索+试听+下载（128k）' },
];

/** 旧版默认列表里已经确认不可用/拿不到音频的站，升级时从已保存的站点表里移除 */
const REMOVED_SITE_IDS = new Set([
  '1mp3', '23ape', 'hifiti', 'saofm', 'jcpoo', 'kkws', 'wusun', 'jgwav', 'radio5', 'tonzhon', 'jywav',
]);

const KEY = 'sites';
const VERSION_KEY = 'sites_version';
const SITES_VERSION = 3;

export async function getSites(): Promise<Site[]> {
  const stored = await songloft.storage.get(KEY) as Site[] | null;
  const version = Number(await songloft.storage.get(VERSION_KEY) || 0);
  if (!Array.isArray(stored) || !stored.length) return JSON.parse(JSON.stringify(DEFAULT_SITES));
  if (version >= SITES_VERSION) return stored;

  // 旧版迁移：先去掉确认不能试听/下载的旧默认站（用户自建的其他站保留），
  // 再把默认列表里新增的站（gequhai/fangpiw/gequbao 等）补进用户站点表。
  const migrated = stored
    .filter((s): s is Site => !!s && !!s.id && !REMOVED_SITE_IDS.has(s.id) && (s as any).kind !== 'web')
    .map(normalizeSite);
  for (const def of DEFAULT_SITES) {
    if (!migrated.some(s => s.id === def.id)) migrated.push(JSON.parse(JSON.stringify(def)));
  }
  const result = migrated.length ? migrated : JSON.parse(JSON.stringify(DEFAULT_SITES));
  await songloft.storage.set(KEY, result);
  await songloft.storage.set(VERSION_KEY, SITES_VERSION);
  return result;
}

export async function saveSites(sites: Site[]): Promise<Site[]> {
  await songloft.storage.set(KEY, sites);
  await songloft.storage.set(VERSION_KEY, SITES_VERSION);
  return sites;
}

export async function resetSites(): Promise<Site[]> {
  const fresh = JSON.parse(JSON.stringify(DEFAULT_SITES));
  await songloft.storage.set(KEY, fresh);
  await songloft.storage.set(VERSION_KEY, SITES_VERSION);
  return fresh;
}

export function normalizeSite(raw: any): Site {
  return {
    id: String(raw.id || '').trim().replace(/[^A-Za-z0-9_\-]/g, '') || ('site_' + Date.now()),
    name: String(raw.name || '新站点').trim(),
    home: String(raw.home || '').trim(),
    search: String(raw.search || '').trim(),
    kind: (raw.kind === 'json' ? 'json' : 'html') as SiteKind,
    enabled: raw.enabled !== false,
    note: String(raw.note || '').trim(),
    jsonPath: String(raw.jsonPath || '').trim() || undefined,
    jsonFields: raw.jsonFields && typeof raw.jsonFields === 'object' ? raw.jsonFields : undefined,
  };
}

export { UA };
