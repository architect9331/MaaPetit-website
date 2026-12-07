# MaaPetit 官网

官网地址：[https://maapetit.com](https://maapetit.com)，静态页面托管于 Cloudflare Workers Static Assets（`maapetit-website`），DNS 由 Cloudflare 管理。桌面端软件源码与双语文档维护在主仓库 [MaaPetit](https://github.com/architect9331/MaaPetit)。

## 本地构建与预览

默认情况下，构建脚本从仓库根目录下的 `.upstream/` 读取软件仓源码与文档资源；本地联调时可通过 `MAAPETIT_SOURCE_DIR` 指向本机检出的 `MaaPetit` 仓库目录：

```powershell
npm install
$env:MAAPETIT_SOURCE_DIR = 'D:/Work/MaaPetit'
npm run build
python -m http.server 4173 --directory dist
```

启动后在浏览器打开 `http://localhost:4173` 即可预览首页、中英文多页文档中心及站内搜索。若需要避免 GitHub Release 接口匿名限流，可在构建前设置 `$env:GH_TOKEN`。

## 部署到 Cloudflare

```powershell
$env:MAAPETIT_SOURCE_DIR = 'D:/Work/MaaPetit'
npm run deploy
```

`npm run deploy` 会先执行 `node build.mjs` 生成 `dist/`，同时按 Cloudflare Workers Static Assets 预构建规范输出 `.cloudflare/output/v0/`，再调用 `cf deploy --prebuilt` 直接上传。

## 构建产物与回退能力概览

- **双语多页文档站**：检测到源目录包含 `docs/nav.json` 时，自动渲染中文 `/docs/...` 与英文 `/en/docs/...` 全套多页文档、跨页即时搜索索引（`/docs/search-zh.json`、`/docs/search-en.json`）及完整 `sitemap.xml`。
- **历史路由与旧源仓兼容**：在 `/manual/` 与 `/manual/en/` 生成带 `legacyManualAnchors` 哈希映射的即时跳转页；当 `MAAPETIT_SOURCE_DIR` 指向不含 `docs/nav.json` 的旧版源目录时，自动回退为 `docs/manual.md` 与 `docs/manual.en.md` 单页手册模式。
- **静态资源与 Release 快照**：复制实机截图（`docs/images/` -> `/assets/`）、应用图标（`resource/icon.png`）并自托管 `Saira Condensed` 300/400 `woff2` 字体；构建期按 `GitHub API -> 本地既有 dist/release.json -> upstream.json` 三级回退写入下载链接与发行说明快照，确保无 JS 环境下也可直接下载最新版本。

## 仓库文档

- [官网仓库目录与文档索引](docs/README.md)
- [文档同步、多页渲染与构建机制](docs/sync-and-build.md)
