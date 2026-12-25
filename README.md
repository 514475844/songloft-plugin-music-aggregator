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

## 默认站点（2026-12-26 实测后只留 1 站）

- **5song无损**：搜索、试听、下载都可用。详情页 APlayer 指向 `/play/playmusic.php?id=...`，先取首页访客 Cookie，再请求会 302 到酷我 mp3 直链（320kbps，直链无需 Cookie 即可下载）。

### 已去掉的旧默认站

- 音乐岛 1mp3：搜索可用，但只有夸克网盘链接，拿不到音频。
- 极光无损 jgwav、开开无损 kkws：搜索可用，详情页只有夸克网盘链接。
- 我爱无损 52wusun：搜索可用，详情页只有网盘下载。
- 铜钟 tonzhon：旧域名失效；新站只有网盘搜索结果，播放接口返回空。
- 23APE：服务器访问返回 400。
- HiFiTi：已改版成论坛。
- 九册 jcpoo、鲸音 jywav：域名已变成其他站点。
- Sao.fm、瑞丢收音机 radio5：网络电台，不能按歌搜索。

## 5song 解析链路

1. 搜索页 `search.html?keyword={q}` 正则抓 `/dj/xxx.html` 或分区详情页。
2. 进详情页，取 APlayer 配置的 `url: '/play/playmusic.php?id=...'`（也支持页面里的 `href/src` 音频直链）。
3. 先访问首页拿 `secure_guest_token` / `visitor` Cookie（5 分钟有效，自动缓存与失效重取）。
4. 请求播放接口时带 Cookie、桌面 UA 与 `X-Fetch-No-Redirect`，读 302 的 `Location` 得到酷我 mp3 直链。
5. 该直链交给前端 `<audio>` 试听，或交给主程序 `songs.download` 下载落盘。

## 站点失效了怎么办

到「站点」页改搜索地址（用 `{q}` 代表关键词）、停用、新增站点，保存后立即生效；改乱了点「恢复默认站点」。旧版本保存过的 12 站列表升级时会自动清掉上面那 11 个失效站，只保留 5song 和用户自己新增的站。

## 权限

`storage`、`command`、`fs`、`songs.read/write`、`playlists.read`、`inter-plugin`。

## 说明

- 下载走主程序 `songs.download`，文件落进 Docker 挂载的音乐库目录。
- 试听暂停宿主播放走客户端宿主桥 `SongloftPlugin.player.pause()`。
- 搜索与解析在服务端执行，需要服务端能访问站点与酷我 CDN。

## 构建

```
node build-local.mjs
```

产物 `dist/music-aggregator.jsplugin.zip`。
