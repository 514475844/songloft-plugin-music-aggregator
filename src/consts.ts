/// <reference types="@songloft/plugin-sdk" />

// 设置持久化：命名顺序、是否转码、目录模板。

export type NameOrder = 'artist-title' | 'title-artist';

export interface Settings {
  /** 下载落到音乐库下的子目录，支持 {artist}/{title}/{album} 变量 */
  download_dir: string;
  name_order: NameOrder;
  embed_metadata: boolean;
  convert_mp3: boolean;
}

const DEFAULTS: Settings = {
  download_dir: '聚合音源/{artist} - {title}',
  name_order: 'artist-title',
  embed_metadata: true,
  convert_mp3: false,
};

export async function getSettings(): Promise<Settings> {
  const stored = (await songloft.storage.get('settings')) as Partial<Settings> | null;
  return { ...DEFAULTS, ...(stored || {}) };
}

export async function saveSettings(partial: Partial<Settings>): Promise<Settings> {
  const updated = { ...(await getSettings()), ...partial };
  await songloft.storage.set('settings', updated);
  return updated;
}

/**
 * 生成落盘路径模板：用设置在的 download_dir 目录 + 命名顺序拼文件名。
 * download_dir 支持用户自填 {artist}/{title}/{album} 变量；
 * 若用户填的是固定目录（不含变量），则追加"歌手 - 歌名"文件名避免同名覆盖。
 */
export function templateForOrder(order: NameOrder, downloadDir?: string): string {
  const dir = (downloadDir || '').trim();
  const nameTpl = order === 'title-artist' ? '{title} - {artist}' : '{artist} - {title}';
  if (!dir) return `聚合音源/${nameTpl}`;
  // 目录里已经带 {title}/{artist} 变量 = 用户自己控制了完整路径，直接用
  if (/\{(title|artist|album)\}/i.test(dir)) return dir.replace(/\/+$/, '');
  return `${dir.replace(/\/+$/, '')}/${nameTpl}`;
}
