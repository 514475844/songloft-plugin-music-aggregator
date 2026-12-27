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

function mockResponse(opts) {
  const status = opts && opts.status != null ? opts.status : 200;
  const body = (opts && opts.body) || '';
  const headers = (opts && opts.headers) || {};
  const lower = {};
  Object.keys(headers).forEach(function (k) { lower[k.toLowerCase()] = headers[k]; });
  return {
    ok: status >= 200 && status < 300,
    status: status,
    headers: {
      get: function (name) {
        const v = lower[String(name).toLowerCase()];
        if (v == null) return null;
        return Array.isArray(v) ? v.join(', ') : v;
      },
      getSetCookie: function () {
        const v = lower['set-cookie'];
        if (!v) return [];
        return Array.isArray(v) ? v.slice() : [v];
      },
    },
    text: async function () { return body; },
  };
}

const searchMod = await loadModule('src/search.ts');
const sitesMod = await loadModule('src/sites.ts');

globalThis.songloft = {
  storage: {
    _data: new Map(),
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

function resetStorage(data, sites, version) {
  data.delete('sites');
  data.delete('sites_version');
  if (sites) data.set('sites', sites);
  if (version != null) data.set('sites_version', version);
}

test('5song：首页取 Cookie，详情页 APlayer 地址 302 拿音频直链', async () => {
  const originalFetch = globalThis.fetch;
  const data = globalThis.songloft.storage._data;
  const prevSites = data.get('sites');
  const prevVer = data.get('sites_version');
  resetStorage(data, [{
    id: '5song', name: '5song无损', home: 'https://www.5song.xyz',
    search: 'https://www.5song.xyz/search.html?keyword={q}', kind: 'html', enabled: true,
  }], 2);
  const calls = [];
  globalThis.fetch = async function (url, init) {
    const u = String(url);
    const headers = (init && init.headers) || {};
    calls.push({ url: u, headers: headers });
    if (u === 'https://www.5song.xyz' || u === 'https://www.5song.xyz/') {
      return mockResponse({
        status: 200,
        body: '<html>home</html>',
        headers: {
          'set-cookie': [
            'secure_guest_token=abc%3A123; Path=/; HttpOnly; Max-Age=300',
            'visitor=5S-test-1; Path=/; Max-Age=31536000',
          ],
        },
      });
    }
    if (u === 'https://www.5song.xyz/dj/165392.html') {
      return mockResponse({
        status: 200,
        body: "<script>const ap = new APlayer({audio:{url:'/play/playmusic.php?id=165392'}});</script>",
      });
    }
    if (u === 'https://www.5song.xyz/play/playmusic.php?id=165392') {
      return mockResponse({ status: 302, headers: { location: 'https://car-er.kuwo.cn/x/M800.mp3' } });
    }
    return mockResponse({ status: 404 });
  };
  try {
    const song = {
      id: '5song:1', title: '晴天(DJ版)', artist: '歌手', album: '',
      url: 'https://www.5song.xyz/dj/165392.html', siteId: '5song', siteName: '5song无损',
    };
    const resolved = await searchMod.resolvePlayUrl(song);
    assert.equal(resolved, 'https://car-er.kuwo.cn/x/M800.mp3');
    const playCall = calls.find(function (c) { return c.url.indexOf('playmusic.php') >= 0; });
    assert.ok(playCall, '应该请求播放接口');
    assert.match(playCall.headers.Cookie || '', /secure_guest_token=abc%3A123/);
    assert.match(playCall.headers.Cookie || '', /visitor=5S-test-1/);
    assert.equal(playCall.headers['X-Fetch-No-Redirect'], '1');
  } finally {
    globalThis.fetch = originalFetch;
    data.delete('sites');
    data.delete('sites_version');
    if (prevSites !== undefined) data.set('sites', prevSites);
    if (prevVer !== undefined) data.set('sites_version', prevVer);
  }
});

test('旧版默认站点表迁移：去掉不能试听/下载的站，补回新增默认站并保留用户自建站', async () => {
  const data = globalThis.songloft.storage._data;
  const prevSites = data.get('sites');
  const prevVer = data.get('sites_version');
  const legacy = [
    { id: '5song', name: '5song无损', home: 'https://www.5song.xyz', search: 'https://www.5song.xyz/search.html?keyword={q}', kind: 'html', enabled: true },
    { id: 'gequhai', name: '歌曲海', home: 'https://www.gequhai.com', search: 'https://www.gequhai.com/search?s={q}', kind: 'html', enabled: true },
    { id: '1mp3', name: '音乐岛', home: 'https://www.1mp3.top', search: 'https://www.1mp3.top/search?keyword={q}', kind: 'html', enabled: true },
    { id: '23ape', name: '23APE', home: 'http://www.23ape.net', search: 'http://www.23ape.net/search.html?keyword={q}', kind: 'html', enabled: false },
    { id: 'radio5', name: '瑞丢收音机', home: 'https://radio5.cn', search: 'https://radio5.cn/search?q={q}', kind: 'web', enabled: true },
    { id: 'mycustom', name: '自建站', home: 'https://my.example', search: 'https://my.example/s?q={q}', kind: 'html', enabled: true },
  ];
  resetStorage(data, legacy, null);
  try {
    const sites = await sitesMod.getSites();
    // 已有 gequhai 不重复补；缺失的 fangpiw / gequbao 自动补上；旧失效站与 web 站被移除
    assert.deepEqual(sites.map(function (s) { return s.id; }), ['5song', 'gequhai', 'mycustom', 'fangpiw', 'gequbao']);
    assert.equal(data.get('sites_version'), 3);
    const again = await sitesMod.getSites();
    assert.equal(again.length, 5);
    // 默认站里不再出现 xzmp3（只有歌词，不能试听）
    assert.equal(sites.some(function (s) { return s.id === 'xzmp3'; }), false);
  } finally {
    data.delete('sites');
    data.delete('sites_version');
    if (prevSites !== undefined) data.set('sites', prevSites);
    if (prevVer !== undefined) data.set('sites_version', prevVer);
  }
});
