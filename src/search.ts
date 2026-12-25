/// <reference types="@songloft/plugin-sdk" />

// 聚合搜索：并发打给所有启用的站点，汇总去重。
// 解析逻辑翻自 Sweet音乐 WebSites.kt / JsonRuleSource.kt（全站通用正则）。

import { getSites, UA, type Site } from './sites.js';

export interface AggSong {
  id: string;
  title: string;
  artist: string;
  album: string;
  url: string;
  siteId: string;
  siteName: string;
}

const AUDIO_EXT = 'mp3|m4a|aac|flac|ape|wav';

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

async function http(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!resp.ok) return null;
    return await resp.text();
  } catch { return null; }
}

function absUrl(home: string, href: string): string | null {
  if (!href) return null;
  if (href.startsWith('http')) return href;
  if (href.startsWith('//')) return 'https:' + href;
  // 服务端 JS 环境的 URL(相对, base) 解析有坑：/dj/xxx 会被拼成 https://dj/xxx（丢域名）。
  // 这里手工拼，稳。
  const base = home.replace(/\/$/, '');
  if (href.startsWith('/')) return base + href;
  return base + '/' + href.replace(/^\.\//, '');
}

function pick(obj: any, path?: string): any {
  if (!path) return '';
  let cur = obj;
  for (const seg of path.split('.')) {
    const m = seg.match(/^([^\[]+)(?:\[(\d+)\])?$/);
    if (!m) return '';
    cur = cur?.[m[1]];
    if (m[2] != null) cur = cur?.[Number(m[2])];
    if (cur == null) return '';
  }
  return cur;
}

function webEntry(site: Site, kw: string): AggSong {
  return {
    id: `${site.id}:entry`,
    title: `在${site.name}搜「${kw}」`,
    artist: site.name + (site.note ? ' · ' + site.note : ''),
    album: '',
    url: site.search.replace('{q}', encodeURIComponent(kw)).replace('{qEnc}', encodeURIComponent(kw)),
    siteId: site.id,
    siteName: site.name,
  };
}

/** 通用 HTML 解析：搜索页直接给直链优先，其次列表正则抓详情页 */
function searchHtml(html: string, site: Site): AggSong[] {
  const out: AggSong[] = [];
  const seen = new Set<string>();

  const directRe = new RegExp(
    `(?:href|src|url)\\s*=\\s*["']([^"']+\\.(${AUDIO_EXT})(?:\\?[^"']*)?)["']`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = directRe.exec(html)) && out.length < 20) {
    const full = absUrl(site.home, m[1]);
    if (!full || seen.has(full)) continue;
    seen.add(full);
    let title = '在线歌曲';
    try {
      title = decodeURIComponent(full.split('/').pop() || title)
        .replace(new RegExp(`\\.(${AUDIO_EXT})$`, 'i'), '');
    } catch {}
    out.push({
      id: `${site.id}:${hash(full)}`, title, artist: site.name, album: '',
      url: full, siteId: site.id, siteName: site.name,
    });
  }

  if (!out.length) {
    // 导航/栏目词，抓到这些说明匹配的是菜单不是歌曲，直接丢掉
    const NAV_WORDS = /^(首页|登录|注册|搜索|下载|更多|全部|排行|榜单|最新|热门|推荐|内地|港台|日韩|欧美|车载|抖音|打包|分类|导航|关于|联系|帮助|在线听|无损|精品|专区|专题|回到|下一页|上一页|末页|首页|VIP|会员|资讯|歌词|专辑|歌手|歌单)/i;
    const listRe = /(?:href|url)\s*=\s*["']([^"']+)["'][^>]*>\s*([^<]{2,80})/gi;
    while ((m = listRe.exec(html)) && out.length < 20) {
      let title = (m[2] || '').trim();
      // 丢掉 JS 代码片段、纯英文导航、明显不是歌名的长串
      if (title.length < 2 || title.startsWith('http')) continue;
      if (NAV_WORDS.test(title)) continue;
      if (/[=<>{}();]/.test(title) || /\.(html?|php|asp)$/i.test(title)) continue;
      const full = absUrl(site.home, m[1]);
      if (!full || seen.has(full)) continue;
      seen.add(full);
      out.push({
        id: `${site.id}:p${hash(full)}`, title, artist: site.name, album: '',
        url: full, siteId: site.id, siteName: site.name,
      });
    }
  }
  return out;
}

const AUDIO_URL_RE = new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i');

/** 从 JSON 详情里找音频直链（含嵌套对象/数组），排除封面等非音频地址 */
function pickAudioUrl(value: unknown, depth = 0): string | null {
  if (depth > 6) return null;
  if (typeof value === 'string') {
    const s = value.trim();
    return s && AUDIO_URL_RE.test(s) ? s : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = pickAudioUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) {
      const found = pickAudioUrl(item, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** JSON 类站点（铜钟）：按 jsonPath 取数组，按字段映射取值 */
function searchJson(json: any, site: Site): AggSong[] {
  let arr: any = json;
  for (const seg of (site.jsonPath || '').split('.').filter(Boolean)) arr = arr?.[seg];
  if (!Array.isArray(arr)) return [];
  const f = site.jsonFields || {};
  const out: AggSong[] = [];
  for (const item of arr) {
    const title = String(pick(item, f.title) || '').trim();
    if (!title) continue;
    const artist = String(pick(item, f.artist) || '').trim();
    const id = String(pick(item, f.id) || hash(title)).trim();
    out.push({
      id: `${site.id}:${id}`, title, artist: artist || site.name, album: '',
      url: `${site.home.replace(/\/$/, '')}/api/song/${id}`,
      siteId: site.id, siteName: site.name,
    });
    if (out.length >= 20) break;
  }
  return out;
}

/** 5song 专用解析：搜索页 <li><a href="/dj/xxx.html"><h3>歌名</h3>…<div class="singer">歌手</div> */
function search5song(html: string, site: Site): AggSong[] {
  const out: AggSong[] = [];
  const re = /<a\s+href="([^"]+\.html)"[^>]*>\s*<div class="pic">[\s\S]*?<h3>([^<]+)<\/h3>[\s\S]*?<div class="singer">([^<]*)<\/div>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 30) {
    const title = m[2].trim();
    if (!title) continue;
    out.push({
      id: `${site.id}:${hash(m[1])}`, title,
      artist: m[3].trim() || site.name, album: '',
      url: absUrl(site.home, m[1]) || '', siteId: site.id, siteName: site.name,
    });
  }
  return out;
}

/** 1mp3 专用解析：<a href="/mdetail/xxx" class="song-row">…<div class="col-5">歌名</div><div class="col-3">歌手</div> */
function search1mp3(html: string, site: Site): AggSong[] {
  const out: AggSong[] = [];
  // 属性顺序不固定（href/target/title/class），且用 \r\n 换行——用宽松匹配先抓整个 <a class="song-row"> 块
  const re = /<a\s+([^>]*class="song-row"[^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 30) {
    const attrs = m[1];
    const hrefM = attrs.match(/href="([^"]*\/mdetail\/[^"]*)"/i);
    if (!hrefM) continue;
    const body = m[2];
    const cols = body.match(/<div class="col-(?:5|3)[^"]*"[^>]*>([\s\S]*?)<\/div>/gi) || [];
    const title = (cols[0] || '').replace(/<[^>]*>/g, '').trim();
    const artist = (cols[1] || '').replace(/<[^>]*>/g, '').trim();
    if (!title) continue;
    out.push({
      id: `${site.id}:${hash(hrefM[1])}`, title,
      artist: artist || site.name, album: '',
      url: absUrl(site.home, hrefM[1]) || '', siteId: site.id, siteName: site.name,
    });
  }
  return out;
}

/** 单站搜索 */
async function searchSite(site: Site, kw: string): Promise<AggSong[]> {
  if (!site.enabled || !site.search) return [];
  if (site.kind === 'web') return [webEntry(site, kw)];
  const url = site.search.replace('{q}', encodeURIComponent(kw)).replace('{qEnc}', encodeURIComponent(kw));
  const body = await http(url);
  if (!body) return [webEntry(site, kw)];
  let out: AggSong[] = [];
  if (site.kind === 'json') {
    try { out = searchJson(JSON.parse(body), site); } catch { return [webEntry(site, kw)]; }
  } else if (site.id === '5song') {
    out = search5song(body, site);
  } else if (site.id === '1mp3') {
    out = search1mp3(body, site);
  } else {
    out = searchHtml(body, site);
  }
  return out.length ? out : [webEntry(site, kw)];
}

/** 单站搜索：只搜用户下拉框选中的那个站 */
export async function searchOne(kw: string, siteId: string): Promise<{ songs: AggSong[]; sites: number; failed: string[] }> {
  const sites = await getSites();
  const site = sites.find(s => s.id === siteId && s.enabled);
  if (!site) return { songs: [], sites: 0, failed: ['站点不存在或已停用'] };
  let songs: AggSong[] = [];
  let failed: string[] = [];
  try {
    songs = await searchSite(site, kw);
  } catch {
    failed = [site.name];
  }
  songs.sort((a, b) => {
    const ai = new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i').test(a.url) ? 0 : 1;
    const bi = new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i').test(b.url) ? 0 : 1;
    return ai - bi;
  });
  return { songs, sites: 1, failed };
}

/** 聚合搜索：并发全部启用站点，去重，直链优先排前（保留备用） */
export async function searchAll(kw: string): Promise<{ songs: AggSong[]; sites: number; failed: string[] }> {
  const sites = await getSites();
  const enabled = sites.filter(s => s.enabled);
  const failed: string[] = [];
  const results = await Promise.all(enabled.map(async s => {
    try { return await searchSite(s, kw); }
    catch { failed.push(s.name); return [] as AggSong[]; }
  }));
  const seen = new Set<string>();
  const songs: AggSong[] = [];
  for (const list of results) {
    for (const song of list) {
      const key = song.title.toLowerCase() + '|' + song.artist.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      songs.push(song);
    }
  }
  songs.sort((a, b) => {
    const ai = new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i').test(a.url) ? 0 : 1;
    const bi = new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i').test(b.url) ? 0 : 1;
    return ai - bi;
  });
  return { songs, sites: enabled.length, failed };
}

/** 从详情页解析真实音频直链（试听/下载前调用）；已是直链则原样返回 */
export async function resolvePlayUrl(song: AggSong): Promise<string> {
  if (new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i').test(song.url)) return song.url;
  const site = (await getSites()).find(s => s.id === song.siteId);
  if (!site || site.kind === 'web') return song.url;
  if (site.kind === 'json') {
    // JSON 类站点：搜索给的是详情 API（如 /api/song/{id}），需再取一次详情解析真实音频地址
    const body = await http(song.url);
    if (!body) return song.url;
    let json: unknown;
    try { json = JSON.parse(body); } catch { return song.url; }
    const preferred = site.jsonFields?.url ? pick(json, site.jsonFields.url) : '';
    const found = pickAudioUrl(preferred) || pickAudioUrl(json);
    return found ? (absUrl(site.home, found) || song.url) : song.url;
  }
  const html = await http(song.url);
  if (!html) return song.url;
  const directRe = new RegExp(
    `(?:href|src|url)\\s*=\\s*["']([^"']+\\.(${AUDIO_EXT})(?:\\?[^"']*)?)["']`, 'i');
  const m = directRe.exec(html);
  return m ? (absUrl(site.home, m[1]) || song.url) : song.url;
}
