/// <reference types="@songloft/plugin-sdk" />

// 聚合搜索：单站搜索 + 详情页音频直链解析。
// 默认站：5song / gequhai（歌曲海）/ fangpiw（放屁网）/ gequbao（歌曲宝），均已实测可试听+下载。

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
const AUDIO_URL_RE = new RegExp(`\\.(${AUDIO_EXT})(\\?|$)`, 'i');
const isAudioUrl = (u: string) => AUDIO_URL_RE.test(u);

const BASE_HEADERS: Record<string, string> = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

async function http(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url, { headers: BASE_HEADERS });
    if (!resp.ok) return null;
    return await resp.text();
  } catch { return null; }
}

function absUrl(base: string, href: string): string | null {
  if (!href) return null;
  if (href.startsWith('http')) return href;
  if (href.startsWith('//')) return 'https:' + href;
  // 服务端 JS 环境的 URL(相对, base) 解析有坑：/dj/xxx 会被拼成 https://dj/xxx（丢域名）。
  // 这里手工拼，稳。
  const trimmed = base.replace(/\/$/, '');
  if (href.startsWith('/')) return trimmed + href;
  return trimmed + '/' + href.replace(/^\.\//, '');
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

/* ------------------------------------------------------------------ *
 * Cookie 罐
 * 部分站点（如 5song）播放接口要求先访问首页拿到访客 Cookie，
 * 没有 Cookie 会直接 403。这里按站点缓存 Cookie，过期/被拒时重取。
 * ------------------------------------------------------------------ */
interface CookieEntry { cookies: Record<string, string>; at: number; }
const cookieJar: Record<string, CookieEntry> = {};
const COOKIE_TTL_MS = 4 * 60 * 1000; // 5song 的 secure_guest_token 只有 5 分钟

function saveSetCookies(siteId: string, resp: any): void {
  try {
    const h = resp?.headers;
    if (!h) return;
    let list: string[] = [];
    if (typeof h.getSetCookie === 'function') list = h.getSetCookie() || [];
    else if (typeof h.get === 'function') {
      const one = h.get('set-cookie');
      if (one) list = [one];
    }
    if (!list.length) return;
    const entry = cookieJar[siteId] || (cookieJar[siteId] = { cookies: {}, at: 0 });
    for (const line of list) {
      const first = String(line).split(';')[0].trim();
      const eq = first.indexOf('=');
      if (eq > 0) entry.cookies[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
    }
    entry.at = Date.now();
  } catch { /* 拿不到 Set-Cookie 不影响主流程 */ }
}

function cookieHeader(siteId: string): string {
  const entry = cookieJar[siteId];
  if (!entry) return '';
  if (Date.now() - entry.at > COOKIE_TTL_MS) return '';
  return Object.keys(entry.cookies).map(k => `${k}=${entry.cookies[k]}`).join('; ');
}

async function refreshCookies(site: Site): Promise<void> {
  delete cookieJar[site.id];
  if (!site.home) return;
  try {
    const resp = await fetch(site.home, { headers: { ...BASE_HEADERS, 'Referer': site.home + '/' } });
    saveSetCookies(site.id, resp);
  } catch { /* 取不到就按无 Cookie 继续，让后续请求暴露真实错误 */ }
}

async function ensureCookies(site: Site): Promise<void> {
  if (cookieHeader(site.id)) return;
  await refreshCookies(site);
}

/* ---------------------------- HTML 解析 ---------------------------- */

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
      id: `${site.id}:${hash(full)}`, title, artist: '', album: '',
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
        id: `${site.id}:p${hash(full)}`, title, artist: '', album: '',
        url: full, siteId: site.id, siteName: site.name,
      });
    }
  }
  return out;
}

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

/** JSON 类站点：按 jsonPath 取数组，按字段映射取值 */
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
      id: `${site.id}:${id}`, title, artist, album: '',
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
      artist: m[3].trim(), album: '',
      url: absUrl(site.home, m[1]) || '', siteId: site.id, siteName: site.name,
    });
  }
  return out;
}

/** 去标签 + 常见 HTML 实体解码，压缩空白 */
function stripTags(s: string): string {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 歌曲海：<a href="/play/326" class="...">晴天</a></td><td style="color:#666...">周杰伦</td> */
function searchGequhai(html: string, site: Site): AggSong[] {
  const out: AggSong[] = [];
  const seen = new Set<string>();
  const re = /<a\s+href="(\/play\/\d+)"[^>]*>\s*([^<]+?)\s*<\/a>\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 30) {
    const href = m[1];
    const title = stripTags(m[2]);
    if (!title || seen.has(href)) continue;
    seen.add(href);
    out.push({
      id: `${site.id}:${hash(href)}`, title,
      artist: stripTags(m[3]), album: '',
      url: absUrl(site.home, href) || '', siteId: site.id, siteName: site.name,
    });
  }
  return out;
}

/**
 * 放屁网 / 歌曲宝（同一套模板）：
 * <a href="/music/402856" ...><span class="text-primary ...">晴天</span>
 * ...<small class="text-jade ...">周杰伦</small></a>
 */
function searchFpTemplate(html: string, site: Site): AggSong[] {
  const out: AggSong[] = [];
  const seen = new Set<string>();
  const re = /<a\s+href="(\/music\/\d+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < 30) {
    const href = m[1];
    if (seen.has(href)) continue;
    const inner = m[2];
    const tm = /<span[^>]*class="[^"]*text-primary[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(inner);
    const am = /<small[^>]*class="[^"]*text-jade[^"]*"[^>]*>([\s\S]*?)<\/small>/i.exec(inner);
    const title = tm ? stripTags(tm[1]) : '';
    if (!title) continue; // 「播放&下载」按钮是同一地址的重复入口，跳过
    seen.add(href);
    out.push({
      id: `${site.id}:${hash(href)}`, title,
      artist: am ? stripTags(am[1]) : '', album: '',
      url: absUrl(site.home, href) || '', siteId: site.id, siteName: site.name,
    });
  }
  return out;
}

/** 单站搜索 */
async function searchSite(site: Site, kw: string): Promise<AggSong[]> {
  if (!site.enabled || !site.search) return [];
  const url = site.search.replace('{q}', encodeURIComponent(kw)).replace('{qEnc}', encodeURIComponent(kw));
  const body = await http(url);
  if (!body) throw new Error('搜索页打不开');
  if (site.kind === 'json') {
    try { return searchJson(JSON.parse(body), site); } catch { return []; }
  }
  if (site.id === '5song') return search5song(body, site);
  if (site.id === 'gequhai') return searchGequhai(body, site);
  if (site.id === 'fangpiw' || site.id === 'gequbao') return searchFpTemplate(body, site);
  return searchHtml(body, site);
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
  songs.sort((a, b) => (isAudioUrl(a.url) ? 0 : 1) - (isAudioUrl(b.url) ? 0 : 1));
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
  songs.sort((a, b) => (isAudioUrl(a.url) ? 0 : 1) - (isAudioUrl(b.url) ? 0 : 1));
  return { songs, sites: enabled.length, failed };
}

/* ------------------------- 详情页直链解析 ------------------------- */

/** 从详情页 HTML 中提取播放器配置里的候选 URL（APlayer 的 url: '...'、内联 JSON 等） */
function collectPlayerUrls(html: string, site: Site): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    if (!raw) return;
    const cleaned = raw.replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
    const full = absUrl(site.home, cleaned);
    if (!full || seen.has(full)) return;
    seen.add(full);
    out.push(full);
  };
  let m: RegExpExecArray | null;
  // APlayer: audio: { url: '/play/playmusic.php?id=123' }
  const cfgRe = /\burl\s*:\s*(['"])([^'"]+)\1/gi;
  while ((m = cfgRe.exec(html))) push(m[2]);
  // 内联 JSON："url":"..." / "play_url":"..."
  const jsonRe = /"(?:url|play_url|playUrl|music_url|audio_url)"\s*:\s*"([^"]+)"/gi;
  while ((m = jsonRe.exec(html))) push(m[1]);
  return out;
}

function hostOf(u: string): string {
  const m = /^https?:\/\/([^\/?#]+)/i.exec(String(u || ''));
  return m ? m[1].toLowerCase() : '';
}

/** 带上 Cookie 罐里的 Cookie（只有与站点同域时才附加，避免把站点登录态发给 CDN） */
function withCookie(site: Site, extra: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...BASE_HEADERS, ...extra };
  const ck = cookieHeader(site.id);
  if (ck) headers['Cookie'] = ck;
  return headers;
}

/** 发 x-www-form-urlencoded POST 并解析 JSON；失败返回 null */
async function postForm(url: string | null, form: Record<string, string>, headers: Record<string, string>): Promise<any | null> {
  if (!url) return null;
  const body = Object.keys(form).map(k => `${encodeURIComponent(k)}=${encodeURIComponent(form[k])}`).join('&');
  try {
    const resp: any = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body,
    });
    if (!resp || !resp.ok) return null;
    const text = await resp.text();
    return JSON.parse(text);
  } catch { return null; }
}

/** 跟随 3xx 跳转直到拿到音频直链（部分站点的 .php 播放接口会 302 到 CDN mp3） */
async function followToAudio(site: Site, startUrl: string, referer: string): Promise<string | null> {
  let cur = startUrl;
  let refreshed = false;
  for (let hop = 0; hop < 4; hop++) {
    if (isAudioUrl(cur)) return cur;
    const sameHost = hostOf(cur) === hostOf(site.home);
    if (sameHost) await ensureCookies(site);
    const headers: Record<string, string> = {
      ...BASE_HEADERS,
      'Referer': referer,
      // 插件运行时支持该控制头：不自动跟 302，方便拿到 Location 本身当直链
      'X-Fetch-No-Redirect': '1',
    };
    if (sameHost) {
      const ck = cookieHeader(site.id);
      if (ck) headers['Cookie'] = ck;
    }
    let resp: any;
    try {
      resp = await fetch(cur, { headers });
    } catch {
      return null;
    }
    if (sameHost) saveSetCookies(site.id, resp);

    // Cookie 失效被拒：重取一次首页 Cookie 再试
    if (sameHost && (resp.status === 401 || resp.status === 403) && !refreshed) {
      refreshed = true;
      await refreshCookies(site);
      continue;
    }

    const loc = typeof resp.headers?.get === 'function' ? resp.headers.get('location') : '';
    if (resp.status >= 300 && resp.status < 400 && loc) {
      cur = absUrl(cur, loc) || loc;
      continue;
    }

    // 没有跳转时，若响应本身就是音频流，当前地址就是直链
    const ct = typeof resp.headers?.get === 'function' ? (resp.headers.get('content-type') || '') : '';
    if (resp.status >= 200 && resp.status < 300 && /audio\/|octet-stream/i.test(ct)) return cur;
    return null;
  }
  return isAudioUrl(cur) ? cur : null;
}

/** 解析详情页 HTML：先找播放器配置里的 url，再退回页面里的音频直链 */
async function resolveHtmlPlayUrl(site: Site, song: AggSong): Promise<string> {
  let referer = site.home.replace(/\/$/, '') + '/';
  let html = '';
  try {
    await ensureCookies(site);
    const headers: Record<string, string> = { ...BASE_HEADERS, 'Referer': referer };
    const ck = cookieHeader(site.id);
    if (ck) headers['Cookie'] = ck;
    let resp: any = await fetch(song.url, { headers });
    saveSetCookies(site.id, resp);
    if (!resp.ok) {
      // 详情页可能需要 Cookie，刷新后重试一次
      await refreshCookies(site);
      headers['Cookie'] = cookieHeader(site.id);
      resp = await fetch(song.url, { headers });
      saveSetCookies(site.id, resp);
    }
    if (!resp.ok) return song.url;
    html = await resp.text();
    referer = song.url;
  } catch {
    return song.url;
  }

  // 1) 播放器配置里的候选地址（APlayer 的 url: '/play/playmusic.php?id=xxx' 等）
  for (const candidate of collectPlayerUrls(html, site)) {
    if (isAudioUrl(candidate)) return candidate;
    const resolved = await followToAudio(site, candidate, referer);
    if (resolved) return resolved;
  }

  // 2) 页面里直接出现的音频直链
  const directRe = new RegExp(
    `(?:href|src|url)\\s*=\\s*["']([^"']+\\.(${AUDIO_EXT})(?:\\?[^"']*)?)["']`, 'i');
  const m = directRe.exec(html);
  if (m) {
    const full = absUrl(site.home, m[1]);
    if (full) return full;
  }
  return song.url;
}

/** 取详情页 HTML；needCookie 时先取首页会话 Cookie，401/403 时重取一次 Cookie 再试 */
async function fetchDetailHtml(site: Site, url: string, needCookie: boolean): Promise<string> {
  if (needCookie) await ensureCookies(site);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp: any = await fetch(url, {
        headers: withCookie(site, { Referer: site.home.replace(/\/$/, '') + '/' }),
      });
      saveSetCookies(site.id, resp);
      if (resp && resp.ok) return await resp.text();
      if (resp && (resp.status === 401 || resp.status === 403) && attempt === 0) {
        await refreshCookies(site);
        continue;
      }
      return '';
    } catch {
      return '';
    }
  }
  return '';
}

/** 歌曲海：详情页（需会话 Cookie）取 play_id/mp3_id → POST /api/music 得酷我直链 */
async function resolveGequhai(site: Site, song: AggSong): Promise<string> {
  const html = await fetchDetailHtml(site, song.url, true);
  if (!html) return song.url;
  const pid = /play_id\s*=\s*'([^']+)'/.exec(html);
  const uid = /mp3_id\s*=\s*'([^']+)'/.exec(html);
  const typeM = /mp3_type\s*=\s*'?(\d+)/.exec(html);
  if (!pid || !uid) return song.url;
  const json = await postForm(absUrl(site.home, '/api/music'), {
    id: pid[1], type: typeM ? typeM[1] : '0', uid: uid[1],
  }, withCookie(site, {
    Referer: song.url,
    'X-Requested-With': 'http',
    'X-Custom-Header': 'Key',
    'Accept': 'application/json, text/javascript, */*; q=0.01',
  }));
  const raw = json && json.code === 200 && json.data && typeof json.data.url === 'string'
    ? String(json.data.url) : '';
  if (!raw) return song.url;
  const url = raw.replace(/\\\//g, '/');
  if (isAudioUrl(url)) return url;
  return (await followToAudio(site, url, song.url)) || song.url;
}

/** 放屁网 / 歌曲宝：详情页取 play_id（appData 里 \u0022 转义的 JSON）→ POST /member/common-play-url */
async function resolveFpTemplate(site: Site, song: AggSong): Promise<string> {
  const html = await fetchDetailHtml(site, song.url, false);
  if (!html) return song.url;
  let pid = '';
  let m = /"play_id"\s*:\s*"([^"]+)"/.exec(html);
  if (m) pid = m[1];
  if (!pid) {
    m = /play_id\\u0022\s*:\s*\\u0022([^"\\]+)\\u0022/.exec(html);
    if (m) pid = m[1];
  }
  if (!pid) return song.url;
  const json = await postForm(absUrl(site.home, '/member/common-play-url'), {
    id: pid, purpose: 'play',
  }, withCookie(site, {
    Referer: song.url,
    'X-Requested-With': 'XMLHttpRequest',
    'Accept': 'application/json, text/javascript, */*; q=0.01',
  }));
  const raw = json && json.code === 1 && json.data && typeof json.data.url === 'string'
    ? String(json.data.url) : '';
  if (!raw) return song.url;
  const url = raw.replace(/\\\//g, '/');
  if (isAudioUrl(url)) return url;
  // is_white_url: true 时返回 antiserver.kuwo.cn/anti.s?...，还要再 302 一次才到 mp3
  return (await followToAudio(site, url, song.url)) || song.url;
}

/** 从详情页解析真实音频直链（试听/下载前调用）；已是直链则原样返回 */
export async function resolvePlayUrl(song: AggSong): Promise<string> {
  if (isAudioUrl(song.url)) return song.url;
  const site = (await getSites()).find(s => s.id === song.siteId);
  if (!site) return song.url;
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
  if (site.id === 'gequhai') return resolveGequhai(site, song);
  if (site.id === 'fangpiw' || site.id === 'gequbao') return resolveFpTemplate(site, song);
  return resolveHtmlPlayUrl(site, song);
}
