# 聚合音源 · Songloft 插件

顶部下拉框选一个站点，搜索只走这个站（不并发多家）。站点表只保留实测能试听/下载到真音频的站：解析详情页拿到音频直链后，试听直接播、下载走主程序落盘。

站点规则存在插件设置里，随时能改网址、停用、新增——音源失效时改一行就生效，不用重新打包插件。

## 功能

- 顶部下拉框选站点，搜索只走选中的站；按歌名去重
- 试听：解析真实直链→前端播放；同时尝试暂停宿主正在播的歌
- 下载：解析直链→建歌曲记录→主程序下载落盘到音乐库，命名顺序/目录/转码可配
- 站点页：只留实测可用的站，可改网址、停用、删、新增、恢复默认
- 设置页：下载子目录（支持 `{artist}/{title}/{album}`）、命名顺序、写标签、统一转 MP3

## 安装

侧载：管理后台 → 插件 → 上传插件包 → 选 `dist/music-aggregator.jsplugin.zip` → 启用。

## 默认站点（2026-12-27 实测，4 站可用）

四家最终拿到的都是酷我 mp3 直链（多为 128kbps，另有少数 320k 视歌曲而定），直链可被主程序直接下载，无需带 Cookie。

- **5song无损**：搜索、试听、下载都可用。详情页 APlayer 指向 `/play/playmusic.php?id=...`，先取首页访客 Cookie，再请求会 302 到酷我 mp3 直链。
- **歌曲海 gequhai**：搜索、试听、下载都可用。先取首页会话 Cookie（不带 Cookie 详情页直接 403），详情页取 `play_id`/`mp3_id`/`mp3_type`，POST `/api/music` 返回酷我 mp3 直链。
- **放屁网 fangpiw**、**歌曲宝 gequbao**：同一套模板，搜索、试听、下载都可用。详情页 `appData`（`\u0022` 转义 JSON）里取 `play_id`，POST `/member/common-play-url`（`purpose=play`）返回酷我直链；部分歌曲返回 `antiserver.kuwo.cn/anti.s?...`（`is_white_url`），插件会再跟一次 302 拿到 mp3。
- **不保留 xzmp3**：站点只有歌词/专辑/歌手页，没有播放器也没有音频地址，不能试听。

### 已去掉的旧默认站

- 音乐岛 1mp3：搜索可用，但只有夸克网盘链接，拿不到音频。
- 极光无损 jgwav、开开无损 kkws：搜索可用，详情页只有夸克网盘链接。
- 我爱无损 52wusun：搜索可用，详情页只有网盘下载。
- 铜钟 tonzhon：旧域名失效；新站只有网盘搜索结果，播放接口返回空。
- 23APE：服务器访问返回 400。
- HiFiTi：已改版成论坛。
- 九册 jcpoo、鲸音 jywav：域名已变成其他站点。
- Sao.fm、瑞丢收音机 radio5：网络电台，不能按歌搜索。

## 各站解析链路

**5song**

1. 搜索页 `search.html?keyword={q}` 正则抓 `/dj/xxx.html` 详情链接。
2. 进详情页，取 APlayer 配置的 `url: '/play/playmusic.php?id=...'`。
3. 先访问首页拿 `secure_guest_token` / `visitor` Cookie（5 分钟有效，自动缓存与失效重取）。
4. 请求播放接口时带 Cookie、桌面 UA 与 `X-Fetch-No-Redirect`，读 302 的 `Location` 得到酷我 mp3 直链。

**歌曲海**

1. 搜索页 `search?s={q}` 抓 `/play/{id}` 与歌手列。
2. 先访问首页取会话 Cookie（`server_session_*` / `PHPSESSID`），带 Cookie 进详情页取 `play_id`、`mp3_id`、`mp3_type`。
3. POST `/api/music`（表单 `id`、`type`、`uid`，头 `X-Requested-With: http`、`X-Custom-Header: Key`）读 `data.url`。

**放屁网 / 歌曲宝**

1. 搜索页 `s/{q}` 抓 `/music/{id}`，歌名在 `text-primary` 元素、歌手在 `text-jade` 元素；同地址的「播放&下载」按钮会去重。
2. 进详情页解析 `appData` 中转义的 `play_id`。
3. POST `/member/common-play-url`（表单 `id`、`purpose=play`）读 `data.url`；若返回 `antiserver.kuwo.cn/anti.s` 再跟 302 拿 mp3。

直链交给前端 `<audio>` 试听，或交给主程序 `songs.download` 下载落盘。

## 站点失效了怎么办

到「站点」页改搜索地址（用 `{q}` 代表关键词）、停用、新增站点，保存后立即生效；改乱了点「恢复默认站点」。旧版保存过的站点表升级时会自动清掉上面失效站、补上新增默认站，用户自己新增的站保留。

## 权限

`storage`、`command`、`fs`、`songs.read/write`、`playlists.read`、`inter-plugin`。

## 说明

- 下载走主程序 `songs.download`，文件落进 Docker 挂载的音乐库目录。
- 试听暂停宿主播放走客户端宿主桥 `SongloftPlugin.player.pause()`。
- 搜索与解析在服务端执行，需要服务端能访问站点与酷我 CDN；站点 Cookie 只发给站点同域，不会发给酷我 CDN。

## 构建

```
node build-local.mjs
```

产物 `dist/music-aggregator.jsplugin.zip`。
