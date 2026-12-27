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
  const status = (opts && opts.status) || 200;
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

test('歌曲海：搜索结果解析 + 会话 Cookie 取 play_id 再 POST /api/music 得直链', async () => {
  const data = globalThis.songloft.storage._data;
  data.set('sites', [{
    id: 'gequhai', name: '歌曲海', home: 'https://www.gequhai.com',
    search: 'https://www.gequhai.com/search?s={q}', kind: 'html', enabled: true,
  }]);
  data.set('sites_version', 3);

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async function (url, init) {
    const u = String(url);
    const initObj = init || {};
    calls.push({ url: u, method: (initObj.method || 'GET').toUpperCase(), headers: initObj.headers || {}, body: initObj.body || '' });
    if (u === 'https://www.gequhai.com' || u === 'https://www.gequhai.com/') {
      return mockResponse({
        status: 200,
        body: '<html>home</html>',
        headers: { 'set-cookie': ['server_session_x=abc123; Path=/; HttpOnly'] },
      });
    }
    if (u.indexOf('https://www.gequhai.com/search?s=') === 0) {
      return mockResponse({
        status: 200,
        body: '<table><tbody><tr><td>1</td><td>' +
          '<a href="/play/326" class="text-info font-weight-bold"> 晴天 </a></td>' +
          '<td style="color: #666;font-size: 15px;">周杰伦</td></tr>' +
          '<tr><td>2</td><td><a href="/play/1515727" class="text-info font-weight-bold">像晴天像雨天</a></td>' +
          '<td style="color: #666;font-size: 15px;">汪苏泷</td></tr></tbody></table>',
      });
    }
    if (u === 'https://www.gequhai.com/play/326') {
      return mockResponse({
        status: 200,
        body: "<script>appData = {\"mp3_id\":326};\n mp3_id = '326'\n play_id = 'pid-abc'\n mp3_type = 0</script>",
      });
    }
    if (u === 'https://www.gequhai.com/api/music') {
      return mockResponse({
        status: 200,
        body: JSON.stringify({ code: 200, data: { url: 'https://kw-er.kuwo.cn/x/M500test.mp3?bitrate$128', is_while_url: false }, msg: 'ok' }),
      });
    }
    return mockResponse({ status: 404 });
  };

  try {
    const found = await searchMod.searchOne('晴天', 'gequhai');
    assert.equal(found.songs.length, 2);
    assert.equal(found.songs[0].title, '晴天');
    assert.equal(found.songs[0].artist, '周杰伦');
    assert.equal(found.songs[0].url, 'https://www.gequhai.com/play/326');

    const resolved = await searchMod.resolvePlayUrl(found.songs[0]);
    assert.equal(resolved, 'https://kw-er.kuwo.cn/x/M500test.mp3?bitrate$128');

    const detailCall = calls.find(function (c) { return c.url === 'https://www.gequhai.com/play/326'; });
    assert.ok(detailCall, '应该请求详情页');
    assert.match(detailCall.headers.Cookie || '', /server_session_x=abc123/);

    const apiCall = calls.find(function (c) { return c.url === 'https://www.gequhai.com/api/music'; });
    assert.ok(apiCall, '应该请求 /api/music');
    assert.equal(apiCall.method, 'POST');
    assert.match(apiCall.headers['X-Requested-With'] || '', /http/i);
    assert.match(apiCall.headers['X-Custom-Header'] || '', /Key/);
    assert.match(apiCall.headers['Content-Type'] || '', /application\/x-www-form-urlencoded/);
    assert.match(apiCall.headers.Cookie || '', /server_session_x=abc123/);
    assert.equal(apiCall.body, 'id=pid-abc&type=0&uid=326');
  } finally {
    globalThis.fetch = originalFetch;
    data.delete('sites');
    data.delete('sites_version');
  }
});

test('放屁网/歌曲宝模板：搜索去重解析 + 转义 play_id + antiserver 302 到 mp3', async () => {
  const data = globalThis.songloft.storage._data;
  data.set('sites', [{
    id: 'fangpiw', name: '放屁网', home: 'https://www.fangpiw.com',
    search: 'https://www.fangpiw.com/s/{q}', kind: 'html', enabled: true,
  }]);
  data.set('sites_version', 3);

  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async function (url, init) {
    const u = String(url);
    const initObj = init || {};
    calls.push({ url: u, method: (initObj.method || 'GET').toUpperCase(), headers: initObj.headers || {}, body: initObj.body || '' });
    if (u.indexOf('https://www.fangpiw.com/s/') === 0) {
      return mockResponse({
        status: 200,
        body:
          '<div class="row"><a href="/music/402856" class="hover-zoom d-block text-decoration-none" title="晴天 - 周杰伦">' +
          '<span class="text-primary font-weight-bold h6 mb-0 text-truncate"> 晴天 </span>' +
          '<small class="text-jade font-weight-bold text-truncate"> 周杰伦 </small></a>' +
          '<a href="/music/402856" target="_blank" title="晴天 - 周杰伦">播放&amp;下载</a></div>' +
          '<div class="row"><a href="/music/1190827" class="hover-zoom" title="心晴 - 歌手甲">' +
          '<span class="text-primary font-weight-bold h6 mb-0 text-truncate">心晴</span>' +
          '<small class="text-jade font-weight-bold text-truncate">歌手甲</small></a></div>',
      });
    }
    if (u === 'https://www.fangpiw.com/music/402856') {
      return mockResponse({
        status: 200,
        body: "<script>window.appData = JSON.parse('{\\u0022mp3_id\\u0022:402856,\\u0022play_id\\u0022:\\u0022eyJpZCI6MX0=\\u0022,\\u0022mp3_type\\u0022:0}');</script>",
      });
    }
    if (u === 'https://www.fangpiw.com/member/common-play-url') {
      return mockResponse({
        status: 200,
        body: JSON.stringify({
          code: 1,
          data: { url: 'https://antiserver.kuwo.cn/anti.s?useless=/resource/&format=mp3&response=res&type=convert_url&rid=6239986&random=1', is_white_url: true },
          msg: 'ok',
        }),
      });
    }
    if (u.indexOf('https://antiserver.kuwo.cn/anti.s') === 0) {
      return mockResponse({ status: 302, headers: { location: 'https://kw-er.kuwo.cn/y/M500white.mp3' } });
    }
    return mockResponse({ status: 404 });
  };

  try {
    const found = await searchMod.searchOne('晴天', 'fangpiw');
    assert.equal(found.songs.length, 2, '同地址的「播放&下载」重复入口应去重');
    assert.equal(found.songs[0].title, '晴天');
    assert.equal(found.songs[0].artist, '周杰伦');
    assert.equal(found.songs[0].url, 'https://www.fangpiw.com/music/402856');
    assert.equal(found.songs[1].artist, '歌手甲');

    const resolved = await searchMod.resolvePlayUrl(found.songs[0]);
    assert.equal(resolved, 'https://kw-er.kuwo.cn/y/M500white.mp3');

    const playCall = calls.find(function (c) { return c.url === 'https://www.fangpiw.com/member/common-play-url'; });
    assert.ok(playCall, '应该请求 common-play-url');
    assert.equal(playCall.method, 'POST');
    assert.equal(playCall.body, 'id=eyJpZCI6MX0%3D&purpose=play');
    assert.match(playCall.headers['X-Requested-With'] || '', /XMLHttpRequest/i);

    const antiCall = calls.find(function (c) { return c.url.indexOf('https://antiserver.kuwo.cn/anti.s') === 0; });
    assert.ok(antiCall, '白名单直链要跟一次 302');
    assert.equal(antiCall.headers['X-Fetch-No-Redirect'], '1');
    assert.equal(antiCall.headers.Cookie, undefined, '不能把站点 Cookie 发给酷我 CDN');
  } finally {
    globalThis.fetch = originalFetch;
    data.delete('sites');
    data.delete('sites_version');
  }
});

test('默认站点：5song / 歌曲海 / 放屁网 / 歌曲宝，不含只有歌词的 xzmp3', async () => {
  const data = globalThis.songloft.storage._data;
  data.delete('sites');
  data.delete('sites_version');
  const sites = await sitesMod.getSites();
  assert.deepEqual(sites.map(function (s) { return s.id; }), ['5song', 'gequhai', 'fangpiw', 'gequbao']);
  assert.equal(sites.every(function (s) { return s.enabled !== false && s.kind === 'html'; }), true);
});
