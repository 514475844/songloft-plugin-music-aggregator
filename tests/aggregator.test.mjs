import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function loadModule(entry) {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', code)(mod, mod.exports, () => {
    throw new Error('unexpected external require');
  });
  return mod.exports;
}

const searchMod = await loadModule('src/search.ts');
const importerMod = await loadModule('src/importer.ts');
const sitesMod = await loadModule('src/sites.ts');

function mockResponse({ status = 200, body = '', headers = {} } = {}) {
  const lower = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const v = lower[String(name).toLowerCase()];
        return Array.isArray(v) ? v.join(', ') : (v ?? null);
      },
      getSetCookie() {
        const v = lower['set-cookie'];
        return Array.isArray(v) ? v.slice() : (v ? [v] : []);
      },
    },
    async text() { return body; },
  };
}

const sites = [{
  id: 'jtest', name: '测试接口站', home: 'https://j.example',
  search: 'https://j.example/api/search?q={q}', kind: 'json', enabled: true,
  jsonPath: 'data.songs', jsonFields: { title: 'name', artist: 'artist', id: 'id' },
}];

globalThis.songloft = {
  storage: {
    _data: new Map([['sites', sites], ['settings', { download_dir: '聚合音源', name_order: 'artist-title' }]]),
    async get(key) { return this._data.get(key) ?? null; },
    async set(key, value) { this._data.set(key, value); },
  },
  plugin: {
    async getHostUrl() { return 'http://host.test'; },
    async getToken() { return 'tok'; },
  },
  songs: {
    async download() { return {}; },
  },
};

test('JSON 类站点搜索：详情 API 再解析出真实音频直链', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).includes('/api/search')) {
      return { ok: true, text: async () => JSON.stringify({ data: { songs: [{ id: '42', name: '测试歌', artist: '歌手' }] } }) };
    }
    if (String(url) === 'https://j.example/api/song/42') {
      return { ok: true, text: async () => JSON.stringify({ data: { audio: 'https://cdn.j.example/42.mp3?token=abc' } }) };
    }
    return { ok: false, status: 404, text: async () => '' };
  };
  try {
    const found = await searchMod.searchOne('测试', 'jtest');
    assert.equal(found.songs.length, 1);
    assert.equal(found.songs[0].url, 'https://j.example/api/song/42');
    const resolved = await searchMod.resolvePlayUrl(found.songs[0]);
    assert.equal(resolved, 'https://cdn.j.example/42.mp3?token=abc');
    assert.deepEqual(requests, [
      'https://j.example/api/search?q=%E6%B5%8B%E8%AF%95',
      'https://j.example/api/song/42',
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('JSON 详情没有音频直链时原样返回详情地址（由接口层报 422）', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true, text: async () => String(url).includes('/api/search')
      ? JSON.stringify({ data: { songs: [{ id: '43', name: '无直链', artist: '歌手' }] } })
      : JSON.stringify({ data: { cover: 'https://cdn.j.example/cover.jpg' } }),
  });
  try {
    const found = await searchMod.searchOne('无直链', 'jtest');
    const resolved = await searchMod.resolvePlayUrl(found.songs[0]);
    assert.equal(resolved, 'https://j.example/api/song/43');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('下载失败：不计入已下载、返回失败明细并回滚刚建的远程歌曲', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push([init.method, String(url)]);
    if (init.method === 'POST' && String(url).endsWith('/api/v1/songs/remote')) {
      return { ok: true, text: async () => JSON.stringify({ songs: [{ id: 77 }] }) };
    }
    if (init.method === 'DELETE' && String(url).endsWith('/api/v1/songs/77')) {
      return { ok: true, text: async () => '' };
    }
    return { ok: false, status: 500, text: async () => 'bad' };
  };
  globalThis.songloft.songs.download = async () => ({ error: '磁盘已满' });
  try {
    const song = {
      id: '42', title: '测试歌', artist: '歌手', album: '', url: 'https://cdn.j.example/42.mp3',
      siteId: 'jtest', siteName: '测试接口站',
    };
    const result = await importerMod.downloadOne(song, song.url);
    assert.equal(result.count, 0);
    assert.deepEqual(result.songIds, []);
    assert.equal(result.failed.length, 1);
    assert.match(result.failed[0].error, /磁盘已满/);
    assert.deepEqual(calls, [
      ['POST', 'http://host.test/api/v1/songs/remote'],
      ['DELETE', 'http://host.test/api/v1/songs/77'],
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('下载成功：计入已下载且不触发回滚', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push([init.method, String(url)]);
    return { ok: true, text: async () => JSON.stringify({ songs: [{ id: 88 }] }) };
  };
  globalThis.songloft.songs.download = async () => ({ status: 'done' });
  try {
    const song = {
      id: '42', title: '测试歌', artist: '歌手', album: '', url: 'https://cdn.j.example/42.mp3',
      siteId: 'jtest', siteName: '测试接口站',
    };
    const result = await importerMod.downloadOne(song, song.url);
    assert.equal(result.count, 1);
    assert.deepEqual(result.songIds, [88]);
    assert.deepEqual(result.failed, []);
    assert.equal(calls.some(([m]) => m === 'DELETE'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
