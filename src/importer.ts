/// <reference types="@songloft/plugin-sdk" />

// 下载入库：照抄 OSU音乐 / 哔哩音乐已验证的链路。
// 插件只把音频 URL 写进曲库记录，真正落盘交给主程序 songs.download，
// 文件进 Docker 挂载的音乐库目录——不自己写死路径，避免调度死锁。

import { getSettings, templateForOrder } from './consts.js';
import type { AggSong } from './search.js';

export interface ImportResult {
  songIds: number[];
  count: number;
  failed: { title: string; error: string }[];
}

async function callHostAPI<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const host = await songloft.plugin.getHostUrl();
  const token = await songloft.plugin.getToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let payload: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const resp = await fetch(host + path, { method, headers, body: payload });
  const text = await resp.text();
  if (!resp.ok) throw new Error(`宿主接口错误 ${resp.status}: ${text.slice(0, 200)}`);
  return text ? (JSON.parse(text) as T) : (undefined as unknown as T);
}

/**
 * 把试听直链作为远程歌曲建记录并让主程序落盘。
 * @param song 聚合搜索结果
 * @param audioUrl 已解析好的真实音频直链
 */
export async function downloadOne(song: AggSong, audioUrl: string): Promise<ImportResult> {
  const settings = await getSettings();
  const failed: ImportResult['failed'] = [];
  const songIds: number[] = [];

  let createdId: number | null = null;
  try {
    const resp = await callHostAPI<{ songs?: { id: number }[] }>('POST', '/api/v1/songs/remote', [
      {
        url: audioUrl,
        title: song.title,
        artist: song.artist || song.siteName,
        album: song.album || `聚合音源 - ${song.siteName}`,
        cover_url: '',
        duration: 0,
        dedup_key: `agg:${song.siteId}:${song.id}`,
      },
    ]);
    const created = resp?.songs || [];
    if (!created.length) throw new Error('宿主未创建歌曲记录');
    createdId = created[0].id;

    const dlOpts: Parameters<typeof songloft.songs.download>[1] = {
      path_template: templateForOrder(settings.name_order, settings.download_dir),
      embed_metadata: settings.embed_metadata,
    };
    if (settings.convert_mp3) {
      dlOpts.format = 'mp3';
      dlOpts.quality = '320';
    }
    const dl = await songloft.songs.download(createdId, dlOpts);
    if (dl.error || dl.status === 'error' || dl.status === 'failed') {
      throw new Error(dl.error || dl.status || '下载失败');
    }
    // 只有下载真正成功才计入结果，并保留这条曲库记录
    songIds.push(createdId);
  } catch (e: any) {
    failed.push({ title: song.title, error: e?.message || String(e) });
    if (createdId != null) {
      // 下载失败时回滚刚建的远程歌曲记录，避免曲库里留下下不下来的歌
      try {
        await callHostAPI('DELETE', `/api/v1/songs/${createdId}`);
      } catch { /* 回滚尽力而为，失败明细已返回给前端 */ }
    }
  }

  return { songIds, count: songIds.length, failed };
}

export { callHostAPI };
