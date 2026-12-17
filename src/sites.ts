/// <reference types="@songloft/plugin-sdk" />

// 站点规则表。默认 12 站来自 Sweet音乐的 WebSites.kt。
// 关键：这张表存在 songloft.storage 里，用户可在设置页直接改/加/停，
// 站点失效时改一行就行，不用重新打包插件——这正是"音源频繁更新"要的解法。

export type SiteKind = 'html' | 'json' | 'web';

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

const UA = 'Mozilla/5.0 (Linux; Android 4.4) SweetMusic/1.0';

/** 默认 12 站：与 Sweet音乐 WebSites.kt 一致 */
export const DEFAULT_SITES: Site[] = [
  // 2026-12-16 实测「暗香」校正：只有 5song / 1mp3 能匿名搜到真歌，其余失效站默认停用但保留，
  // 用户可在设置页自行改网址/启用。搜索路径都要带 .html，否则部分站返回首页导航垃圾。
  { id: '5song',   name: '5song无损',    home: 'https://www.5song.xyz',     search: 'https://www.5song.xyz/search.html?keyword={q}', kind: 'html', enabled: true, note: '实测可用：搜到64条真歌；播放接口403需防盗链' },
  { id: '1mp3',    name: '音乐岛',       home: 'https://www.1mp3.top',      search: 'https://www.1mp3.top/search?keyword={q}',    kind: 'html', enabled: true, note: '实测可用：搜到5条真歌' },
  { id: '23ape',   name: '23APE',        home: 'http://www.23ape.net',      search: 'http://www.23ape.net/search.html?keyword={q}', kind: 'html', enabled: false, note: '实测失效：搜索返回空壳页' },
  { id: 'hifiti',  name: 'HiFiTi无损',   home: 'https://www.hifiti.com',    search: 'https://www.hifiti.com/search.html?keyword={q}', kind: 'html', enabled: false, note: '实测失效：搜索路径404' },
  { id: 'saofm',   name: 'Sao.fm',       home: 'https://sao.fm',            search: 'https://sao.fm/search?q={q}',                kind: 'html', enabled: false, note: '电台流为主，勿作歌曲搜索' },
  { id: 'jcpoo',   name: '九册无损',     home: 'https://jcpoo.top',         search: 'https://jcpoo.top/search.html?keyword={q}',   kind: 'html', enabled: false, note: '实测失效：域名已变成软件资源站' },
  { id: 'kkws',    name: '开开无损',     home: 'https://www.kkws.cc',       search: 'https://www.kkws.cc/search.html?keyword={q}', kind: 'html', enabled: false, note: '实测失效：返回跳转提示' },
  { id: 'wusun',   name: '我爱无损',     home: 'http://www.52wusun.com',    search: 'http://www.52wusun.com/search.html?keyword={q}', kind: 'html', enabled: false, note: '实测失效：搜索路径404' },
  { id: 'jgwav',   name: '极光无损',     home: 'https://www.jgwav.cc',      search: 'https://www.jgwav.cc/search.html?keyword={q}', kind: 'html', enabled: false, note: '实测失效：搜索不含关键词' },
  { id: 'radio5',  name: '瑞丢收音机',   home: 'https://radio5.cn',         search: 'https://radio5.cn/search?q={q}',            kind: 'web',  enabled: true, note: '电台直播，浏览器打开' },
  { id: 'tonzhon', name: '铜钟',         home: 'https://tonzhon.whamon.com',search: 'https://tonzhon.whamon.com/api/search?keyword={q}', kind: 'json', enabled: false, note: '实测失效：接口502/路径待重找', jsonPath: 'data.search.songs', jsonFields: { title: 'name', artist: 'artist[0].name', id: 'id' } },
  { id: 'jywav',   name: '鲸音无损',     home: 'https://www.jywav.com',     search: 'https://www.jywav.com/search?keyword={q}',   kind: 'web',  enabled: true, note: '夸克网盘为主，浏览器打开' },
];

const KEY = 'sites';

export async function getSites(): Promise<Site[]> {
  const stored = await songloft.storage.get(KEY) as Site[] | null;
  if (!Array.isArray(stored) || !stored.length) return JSON.parse(JSON.stringify(DEFAULT_SITES));
  return stored;
}

export async function saveSites(sites: Site[]): Promise<Site[]> {
  await songloft.storage.set(KEY, sites);
  return sites;
}

export async function resetSites(): Promise<Site[]> {
  const fresh = JSON.parse(JSON.stringify(DEFAULT_SITES));
  await songloft.storage.set(KEY, fresh);
  return fresh;
}

export function normalizeSite(raw: any): Site {
  return {
    id: String(raw.id || '').trim().replace(/[^A-Za-z0-9_\-]/g, '') || ('site_' + Date.now()),
    name: String(raw.name || '新站点').trim(),
    home: String(raw.home || '').trim(),
    search: String(raw.search || '').trim(),
    kind: (['html', 'json', 'web'].includes(raw.kind) ? raw.kind : 'html') as SiteKind,
    enabled: raw.enabled !== false,
    note: String(raw.note || '').trim(),
    jsonPath: String(raw.jsonPath || '').trim() || undefined,
    jsonFields: raw.jsonFields && typeof raw.jsonFields === 'object' ? raw.jsonFields : undefined,
  };
}

export { UA };
