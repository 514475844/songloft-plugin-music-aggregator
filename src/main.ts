/// <reference types="@songloft/plugin-sdk" />

import { jsonResponse, createRouter, type RouteHandler } from '@songloft/plugin-sdk';
import { searchOne, resolvePlayUrl, type AggSong } from './search.js';
import { downloadOne } from './importer.js';
import {
  getSites, saveSites, resetSites, normalizeSite,
} from './sites.js';
import {
  getSettings, saveSettings,
} from './consts.js';

const router = createRouter();
function errMsg(e: unknown): string { return e instanceof Error ? e.message : String(e); }

// 搜索：按用户在下拉框选中的站点搜；没传 siteId 时用第一个启用站兜底
router.post('/api/search', (async (req) => {
  const body = JSON.parse(String(req.body || '{}'));
  const q = String(body.q || '').trim();
  if (!q) return jsonResponse({ songs: [], sites: 0, failed: [] });
  try {
    const siteId = String(body.siteId || '');
    if (!siteId) return jsonResponse({ error: '请先选择一个站点' }, 400);
    return jsonResponse(await searchOne(q, siteId));
  } catch (e) {
    return jsonResponse({ error: errMsg(e) }, 502);
  }
}) as RouteHandler);

// 试听：只解析并返回真实直链。暂停宿主播放由前端走客户端宿主桥完成
// （后端 HTTP 没有播放器控制接口，调了也是 404）。
router.post('/api/preview', (async (req) => {
  const body = JSON.parse(String(req.body || '{}'));
  const song = body.song as AggSong | undefined;
  if (!song || !song.url) return jsonResponse({ error: '缺少歌曲信息' }, 400);
  try {
    const url = await resolvePlayUrl(song);
    // 解析不出真音频时 resolvePlayUrl 会原样返回详情页 HTML 地址。
    // 不能把它当音频交给前端播放器（点了没反应），要明确报错。
    if (!/\.(mp3|m4a|aac|flac|ape|wav)(\?|$)/i.test(url)) {
      return jsonResponse({ error: '该站点不提供可直接播放的音频地址，请点「打开网页」到网站试听', url }, 422);
    }
    return jsonResponse({ url });
  } catch (e) {
    return jsonResponse({ error: errMsg(e) }, 502);
  }
}) as RouteHandler);

// 下载：解析直链 → 建歌曲记录 → 主程序落盘
router.post('/api/download', (async (req) => {
  const body = JSON.parse(String(req.body || '{}'));
  const song = body.song as AggSong | undefined;
  if (!song || !song.url) return jsonResponse({ error: '缺少歌曲信息' }, 400);
  try {
    const audioUrl = await resolvePlayUrl(song);
    if (!/\.(mp3|m4a|aac|flac|ape|wav)(\?|$)/i.test(audioUrl)) {
      return jsonResponse({ error: '该站点不提供可直接下载的音频地址，请点「打开网页」到网站下载' }, 422);
    }
    const result = await downloadOne(song, audioUrl);
    return jsonResponse(result);
  } catch (e) {
    return jsonResponse({ error: errMsg(e) }, 500);
  }
}) as RouteHandler);

// 站点表：读 / 保存 / 恢复默认
router.get('/api/sites', async () => jsonResponse({ sites: await getSites() }));

router.post('/api/sites', (async (req) => {
  const body = JSON.parse(String(req.body || '{}'));
  if (!Array.isArray(body.sites)) return jsonResponse({ error: 'sites 必须是数组' }, 400);
  const sites = body.sites.map(normalizeSite);
  await saveSites(sites);
  return jsonResponse({ sites, ok: true });
}) as RouteHandler);

router.post('/api/sites/reset', async () => jsonResponse({ sites: await resetSites(), ok: true }));

// 设置
router.get('/api/settings', async () => jsonResponse(await getSettings()));
router.post('/api/settings', (async (req) => {
  const body = JSON.parse(String(req.body || '{}'));
  return jsonResponse(await saveSettings(body));
}) as RouteHandler);

globalThis.onHTTPRequest = (req) => router.handle(req);
