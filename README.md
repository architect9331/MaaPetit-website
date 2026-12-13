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

- **双语首页**。每次访问 `/` 都根据浏览器首选语言显示中文或英文。顶栏语言按钮只切换当前页面的语言，不保存选择。可直接访问 [中文首页](https://maapetit.com/?lang=zh) 或 [英文首页](https://maapetit.com/en/)。
- **深浅色主题**。网站跟随浏览器配色。手动切换只对当前页面生效。刷新、打开新页面或浏览器配色变化时，网站重新跟随浏览器。
- **双语多页文档站**：检测到源目录包含 `docs/nav.json` 时，自动渲染中文 `/docs/...` 与英文 `/en/docs/...` 全套多页文档及 `sitemap.xml`。跨页搜索通过 `⌘K` 或 `Ctrl+K` 打开，按需加载带内容哈希的索引（`/assets/search-zh.<hash>.json`、`/assets/search-en.<hash>.json`）。
- **历史路由与旧源仓兼容**：在 `/manual/` 与 `/manual/en/` 生成带 `legacyManualAnchors` 哈希映射的即时跳转页；当 `MAAPETIT_SOURCE_DIR` 指向不含 `docs/nav.json` 的旧版源目录时，自动回退为 `docs/manual.md` 与 `docs/manual.en.md` 单页手册模式。
- **静态资源与 Release 快照**：页面使用系统字体栈。构建时压缩实机截图和官网素材，在 `/assets/` 输出带内容哈希的文件。构建按 `GitHub API → 本地既有 dist/release.json → upstream.json` 三级回退写入发行快照。中英文首页根据设备和该版本的安装包显示下载入口。缺包时主按钮显示「平台名 暂不支持」，菜单项标为「适配中」。无法识别设备时显示「选择下载版本」，可从菜单手动选择可用安装包。

## 仓库文档

- [官网仓库目录与文档索引](docs/README.md)
- [文档同步、多页渲染与构建机制](docs/sync-and-build.md)
