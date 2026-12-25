/* 聚合音源 前端逻辑 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  // 用宿主提供的标准桥：自动从 localStorage 读 token、加 Authorization 头。
  // 直接拼 access_token 查询参数在部分端会 401，别再自己造。
  var SP = window.SongloftPlugin || {};
  var state = { songs: [], sites: [], resume: null };
  var player = $('player');

  function api(path, options) {
    options = options || {};
    var method = (options.method || 'GET').toUpperCase();
    var call = method === 'GET' ? SP.apiGet : SP.apiPost;
    if (!call) return Promise.reject(new Error('宿主桥未就绪，请稍后重试'));
    return call(path, options.body).then(function (j) {
      if (j && j.error) throw new Error(j.error);
      return j;
    });
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg; el.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.display = 'none'; }, 2800);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // tabs
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (x) { x.classList.remove('active'); });
      t.classList.add('active');
      document.querySelectorAll('.tabpage').forEach(function (p) { p.style.display = 'none'; });
      $('tab-' + t.dataset.tab).style.display = 'block';
      if (t.dataset.tab === 'sites') loadSites();
      if (t.dataset.tab === 'settings') loadSettings();
    });
  });

  // search
  function doSearch() {
    var q = $('q').value.trim();
    var siteId = $('site-select').value;
    if (!q) { toast('先输入歌名'); return; }
    if (!siteId) { toast('先选一个站点'); return; }
    $('meta').textContent = '搜索中…';
    $('list').innerHTML = '';
    api('/api/search', { method: 'POST', body: { q: q, siteId: siteId }, long: true }).then(function (r) {
      state.songs = r.songs || [];
      var siteName = $('site-select').selectedOptions[0].text;
      var meta = siteName + '：找到 ' + state.songs.length + ' 首';
      if (r.failed && r.failed.length) meta += ' · 失败：' + r.failed.join('、');
      $('meta').textContent = meta;
      renderSongs();
    }).catch(function (e) { $('meta').textContent = '搜索失败：' + e.message; });
  }
  $('btn-search').addEventListener('click', doSearch);
  $('q').addEventListener('keydown', function (e) { if (e.key === 'Enter') doSearch(); });

  function renderSongs() {
    if (!state.songs.length) { $('list').innerHTML = '<div class="empty">没找到，换个歌名试试</div>'; return; }
    $('list').innerHTML = state.songs.map(function (s, i) {
      // 只有真音频地址才给试听/下载；详情页/网页入口改成「打开网页」，
      // 因为这类站要登录或网盘，插件拿不到直链，给按钮也是点了没反应。
      var isAudio = /\.(mp3|m4a|aac|flac|ape|wav)(\?|$)/i.test(s.url);
      var acts = isAudio
        ? '<button class="preview">试听</button><button class="download">下载</button>'
        : '<button class="openweb ghost">打开网页</button>';
      return '<div class="row" data-i="' + i + '">' +
        '<div class="info"><div class="title">' + esc(s.title) + '</div>' +
        '<div class="sub">' + esc(s.artist) + ' · ' + esc(s.siteName) + (isAudio ? '' : ' · 需到网站获取') + '</div></div>' +
        '<div class="acts">' + acts + '</div></div>';
    }).join('');
    document.querySelectorAll('#list .row').forEach(function (row) {
      var i = Number(row.dataset.i);
      var pv = row.querySelector('.preview'), dl = row.querySelector('.download'), ow = row.querySelector('.openweb');
      if (pv) pv.addEventListener('click', function () { preview(state.songs[i]); });
      if (dl) dl.addEventListener('click', function () { download(state.songs[i], this); });
      if (ow) ow.addEventListener('click', function () { openWeb(state.songs[i]); });
    });
  }

  function openWeb(song) {
    var url = song.url || '';
    if (!/^https?:\/\//i.test(url)) { toast('没有可用网页地址'); return; }
    if (SP.host && SP.host.openExternalUrl) {
      SP.host.openExternalUrl(url).catch(function () { window.open(url, '_blank'); });
    } else if (SP.plugin && SP.plugin.openUrl) {
      SP.plugin.openUrl(url).catch(function () { window.open(url, '_blank'); });
    } else {
      window.open(url, '_blank');
    }
  }

  function preview(song) {
    toast('解析试听地址…');
    // 记下当前播放现场，试听完恢复
    if (!state.resume && SP.player && SP.player.getState) {
      SP.player.getState().then(function (st) {
        if (st && st.is_playing) state.resume = { id: st.song && st.song.id, pos: st.position_ms || st.position || 0 };
      }).catch(function () {});
    }
    api('/api/preview', { method: 'POST', body: { song: song } }).then(function (r) {
      if (!r.url) throw new Error('没有可用地址');
      // 暂停宿主正在播的歌（走客户端宿主桥，后端 HTTP 接口是 404）
      if (SP.player && SP.player.pause) SP.player.pause().catch(function () {});
      player.src = r.url;
      player.onended = restorePlayback;
      player.play().catch(function () { toast('点播放键继续试听'); });
      toast('已暂停原播放，开始试听');
    }).catch(function (e) { toast('试听失败：' + e.message); });
  }

  function restorePlayback() {
    var r = state.resume;
    state.resume = null;
    if (!r || !r.id || !SP.player) return;
    SP.player.setQueue([r.id]).then(function () {
      if (r.pos > 0 && SP.player.seek) SP.player.seek(r.pos / 1000);
      if (SP.player.play) SP.player.play();
    }).catch(function () {});
  }

  function download(song, btn) {
    btn.disabled = true; var old = btn.textContent; btn.textContent = '下载中…';
    api('/api/download', { method: 'POST', body: { song: song }, long: true }).then(function (r) {
      var done = r.count || 0;
      var failed = Array.isArray(r.failed) ? r.failed : [];
      if (failed.length) {
        var reason = failed[0] && failed[0].error ? String(failed[0].error).slice(0, 80) : '未知错误';
        toast(done > 0
          ? ('已下载 ' + done + ' 首，失败 ' + failed.length + ' 首：' + reason)
          : ('下载失败：' + reason));
      } else if (done > 0) {
        toast('已加入曲库并下载 ' + done + ' 首');
      } else {
        toast('下载完成，可能已存在');
      }
    }).catch(function (e) { toast('下载失败：' + e.message); })
      .then(function () { btn.disabled = false; btn.textContent = old; });
  }

  // sites
  function fillSiteSelect() {
    var sel = $('site-select');
    var prev = sel.value;
    sel.innerHTML = state.sites.filter(function (s) { return s.enabled; }).map(function (s) {
      return '<option value="' + esc(s.id) + '">' + esc(s.name) + '</option>';
    }).join('');
    if (prev && state.sites.some(function (s) { return s.id === prev && s.enabled; })) sel.value = prev;
  }

  function loadSites() {
    api('/api/sites').then(function (r) {
      state.sites = r.sites || [];
      renderSites();
      fillSiteSelect();
    }).catch(function (e) { toast('读取站点失败：' + e.message); });
  }
  function renderSites() {
    $('site-list').innerHTML = state.sites.map(function (s, i) {
      return '<div class="site" data-i="' + i + '">' +
        '<input class="on" type="checkbox" ' + (s.enabled ? 'checked' : '') + ' title="启用">' +
        '<input class="n" value="' + esc(s.name) + '" placeholder="名称">' +
        '<input class="u" value="' + esc(s.search) + '" placeholder="搜索地址，用 {q} 占位">' +
        '<select class="k"><option value="html"' + (s.kind === 'html' ? ' selected' : '') + '>网页</option>' +
        '<option value="json"' + (s.kind === 'json' ? ' selected' : '') + '>接口</option>' +
        '<option value="web"' + (s.kind === 'web' ? ' selected' : '') + '>仅浏览器</option></select>' +
        '<input class="h" value="' + esc(s.home) + '" placeholder="站点首页">' +
        '<button class="del ghost">删</button></div>';
    }).join('');
    document.querySelectorAll('#site-list .site').forEach(function (el) {
      var i = Number(el.dataset.i);
      el.querySelector('.on').addEventListener('change', function () { state.sites[i].enabled = this.checked; });
      el.querySelector('.n').addEventListener('input', function () { state.sites[i].name = this.value; });
      el.querySelector('.u').addEventListener('input', function () { state.sites[i].search = this.value; });
      el.querySelector('.h').addEventListener('input', function () { state.sites[i].home = this.value; });
      el.querySelector('.k').addEventListener('change', function () { state.sites[i].kind = this.value; });
      el.querySelector('.del').addEventListener('click', function () { state.sites.splice(i, 1); renderSites(); });
    });
  }
  $('btn-addsite').addEventListener('click', function () {
    state.sites.push({ id: 'site_' + Date.now(), name: '新站点', home: '', search: '', kind: 'html', enabled: true });
    renderSites();
  });
  $('btn-savesites').addEventListener('click', function () {
    api('/api/sites', { method: 'POST', body: { sites: state.sites } }).then(function () {
      fillSiteSelect();
      toast('站点已保存，立即生效');
    }).catch(function (e) { toast('保存失败：' + e.message); });
  });
  $('btn-resetsites').addEventListener('click', function () {
    if (!confirm('恢复成默认 12 站？当前改过的站点会被覆盖。')) return;
    api('/api/sites/reset', { method: 'POST' }).then(function (r) {
      state.sites = r.sites; renderSites(); fillSiteSelect(); toast('已恢复默认');
    }).catch(function (e) { toast('恢复失败：' + e.message); });
  });

  // settings
  function loadSettings() {
    api('/api/settings').then(function (s) {
      $('set-dir').value = s.download_dir || '';
      $('set-order').value = s.name_order || 'artist-title';
      $('set-meta').checked = !!s.embed_metadata;
      $('set-mp3').checked = !!s.convert_mp3;
    }).catch(function (e) { toast('读取设置失败：' + e.message); });
  }
  $('btn-savesettings').addEventListener('click', function () {
    api('/api/settings', { method: 'POST', body: {
      download_dir: $('set-dir').value.trim(),
      name_order: $('set-order').value,
      embed_metadata: $('set-meta').checked,
      convert_mp3: $('set-mp3').checked,
    } }).then(function () { toast('设置已保存'); }).catch(function (e) { toast('保存失败：' + e.message); });
  });

  // 宿主桥由 common.js 在页面加载时注入，直接初始化即可
  loadSites();
})();
