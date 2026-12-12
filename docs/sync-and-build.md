# 文档同步、多页渲染与构建机制

`build.mjs` 是 `MaaPetit-website` 的唯一构建入口，负责从上游 `MaaPetit` 源码目录读取 Markdown 文档与图标截图、拉取 GitHub Release 元数据，并在 `dist/` 与 `.cloudflare/output/v0/` 下生成完整静态站点。

## 1. 上游源目录解析（`MAAPETIT_SOURCE_DIR`）

构建脚本在启动时按以下优先级确定上游软件仓路径：

```javascript
const source = path.resolve(process.env.MAAPETIT_SOURCE_DIR || path.join(root, ".upstream"));
```

- `build.mjs` **不会**在构建期间隐式执行 `git clone` 或联网拉取源码压缩包，保证离线环境与 CI 缓存构建的可复现性。
- 在本地联调主仓文档改动时，将环境变量 `MAAPETIT_SOURCE_DIR` 指向本机 `MaaPetit` 工作区即可实时编译最新内容；未设置该变量时默认读取 `.upstream/`。
- 构建所需的核心上游文件包括：
  - 应用图标：`resource/icon.png`（以及可选的 `client/public/favicon.png`，缺失时自动回退至 `resource/icon.png`）。
  - 文档截图：`docs/images/*.{png,webp,jpg,jpeg,gif,svg}`（跳过同名 `icon.png`，统一复制到 `dist/assets/`）。
  - 文档正文：多页模式读取 `docs/nav.json`、`docs/zh-cn/**/*.md` 与 `docs/en-us/**/*.md`；旧版兜底模式读取 `docs/manual.md` 与 `docs/manual.en.md`。

## 2. 双语多页文档站模式（存在 `docs/nav.json`）

当 `path.join(source, "docs", "nav.json")` 存在且包含有效 `sections` 时，`build.mjs` 自动进入多页文档构建模式：

### 路由映射与页面生成

- **中文文档（`zh-cn`，前缀 `/docs`）**：
  - 语言总览页：`docs/zh-cn/README.md` -> `dist/docs/index.html`（`/docs/`）。
  - 分组子页面：按 `nav.json` 中 `manual`（使用文档）、`protocol`（协议规范）、`develop`（开发文档）及 `children` 嵌套项顺序，将每篇 `docs/zh-cn/<file>` 渲染到 `dist/docs/<slug>/index.html`（`/docs/<slug>/`）。
- **英文文档（`en-us`，前缀 `/en/docs`）**：
  - 语言总览页：`docs/en-us/README.md` -> `dist/en/docs/index.html`（`/en/docs/`）。
  - 分组子页面：严格 1:1 镜像生成 `/en/docs/<slug>/`，左栏语言切换按钮可在中英文同路径页面之间直接互跳（例如 `/docs/develop/architecture/` <-> `/en/docs/develop/architecture/`）。

### Markdown 渲染、链接重写与安全转义

1. **原始 HTML 转义与协议过滤**：自定义 `marked` 渲染器的 `html()` 钩子对所有原始 HTML 文本调用 `escapeHtml()`，并拦截 `javascript:`、`data:`、`vbscript:` 链接，因此上游 `docs/{zh-cn,en-us}/**` 须使用纯 GFM 语法。
2. **GFM 提示框与代码块增强**：
   - 引用块在 AST 阶段识别 `[!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]`，渲染为带内联 SVG 图标的双语 `.callout` 组件。
   - 围栏代码块包裹为 `.code-block`，顶部附带语言标识与 `[data-copy-code]` 一键复制按钮（由 `src/app.js` 绑定剪贴板写入与提示反馈，无内联脚本）。
3. **相对链接自动重写**：
   - 指向 `docs/zh-cn/*.md` 或 `docs/en-us/*.md` 的相对链接按当前文档所在目录解析后，重写为站内规范路由 `/docs/.../` 或 `/en/docs/.../`，并完整保留 `#anchor` 片段。
   - `docs/README.md` -> `/docs/`；`docs/manual.md` -> `/docs/manual/`；`docs/manual.en.md` -> `/en/docs/manual/`；根目录 `README.md` / `README.en.md` -> `/`。
   - 指向主仓其他源码或许可文件的相对路径（如 `../../../LICENSE`）自动重写为 `https://github.com/architect9331/MaaPetit/blob/main/<路径>` 并补齐 `target="_blank" rel="noopener noreferrer"`。
4. **多层级图片重写与护眼柔光**：无论文档位于哪一层子目录，解析后落在 `docs/images/<文件名>` 的图片一律重写为 `/assets/<文件名>`，展开为独立 `<figure class="prose-shot">` 支持点击灯箱放大；除暗色截图 `overview-dark.png` 外均标记 `data-light-capture`，配合暗色主题下的护眼柔光开关。构建期会读取 PNG 实际像素尺寸写入 `<img>` 的 `width`/`height`，正文图片按原始比例缩放显示、不超过容器宽度也不放大超过原始像素，因此非 16:10 的示意图不会被裁切或拉伸模糊。
5. **标题锚点规则**：标题先经 `decodeHtmlEntities()` 解码实体，再按 GitHub 规则生成小写锚点 `id`（重名自动追加 `-1`、`-2`），避免英文 `&` 等字符产生死链。

### 三栏布局、搜索索引与 `sitemap.xml`

- **三栏响应式骨架（`.doc-layout`）**：左栏提供语言切换、`/` 快捷键搜索框与可折叠导航树（折叠状态持久化至 `localStorage`，当前页所在分组自动展开）；中栏包含面包屑、正文、`在 GitHub 上编辑此页` 外链与按 `nav.json` 阅读顺序排列的上一页/下一页卡片；右栏在 `>= 1280px` 展示本页 `h2`/`h3` 目录与滚动高亮，窄屏下转为正文顶部折叠目录 `.inline-toc` 及移动端底部抽屉 + `.manual-fab`。
- **跨文档搜索索引**：生成 `dist/docs/search-zh.json` 与 `dist/docs/search-en.json`，收录每页 `url`、`title`、`section`、`headings` 与纯文本摘要，自动裁剪单文件体积不超过 `118 KB`。`src/app.js` 在用户首次聚焦搜索框或按下 `/` 时按当前语言懒加载对应 JSON，支持多词匹配、键盘上下选择与回车直达。
- **站点地图**：`dist/sitemap.xml` 自动收录 `/` 以及构建产出的全部中英文文档路由。

## 3. 历史 `/manual/` 锚点零断链跳转

为兼容社区帖子、客户端旧版帮助链接与搜索引擎已收录的单页手册地址，多页模式下仍会生成 `dist/manual/index.html`（`/manual/`）与 `dist/manual/en/index.html`（`/manual/en/`）：

- 页面内嵌 `docs/nav.json` 中的 `legacyManualAnchors` 哈希映射表。
- 访问 `/manual/#自动钓鱼` 或 `/manual/en/#auto-fishing` 时，内联脚本解码 `location.hash` 并通过 `location.replace()` 即时跳转到对应新路由（如 `/docs/manual/features/fishing/`）；未带哈希时直接跳转到 `/docs/manual/` 或 `/en/docs/manual/`。
- 同时输出 `<meta http-equiv="refresh">`、`<link rel="canonical">` 与 `<noscript>` 可点击链接，兼顾禁用 JS 的爬虫与阅读器。

## 4. 旧版单页手册兜底模式（无 `docs/nav.json`）

当 `MAAPETIT_SOURCE_DIR` 指向尚未引入 `docs/nav.json` 的历史版本源码时，`build.mjs` 自动切换回单页兜底模式：

- 读取 `docs/manual.md` 渲染至 `dist/manual/index.html`（`/manual/`），读取 `docs/manual.en.md` 渲染至 `dist/manual/en/index.html`（`/manual/en/`）。
- 自动将 `src/home.html` 中指向 `/docs/...` 与 `/en/docs/` 的入口链接回退替换为 `/manual/...`、`/manual/en/`，并将 `/docs/develop/` 回退指向固定 Release 标签（读取 `upstream.json` 的 `release` 字段，如 `v0.1.18`）下的 GitHub `BUILDING.md` 链接，避免主仓默认分支移除 `BUILDING.md` 后出现 404。

## 5. GitHub Release 三级快照回退

构建脚本在清空 `dist/` 前会先预读本地已有的 `dist/release.json` 与根目录 `upstream.json`，随后按三级顺序获取最新发行版信息：

1. **实时 GitHub API**：请求 `https://api.github.com/repos/architect9331/MaaPetit/releases?per_page=10`（15 秒超时，若环境中存在 `GH_TOKEN` 则自动附带 `Bearer` 鉴权头），选取最新一个非草稿且包含 `MaaPetit-v*-win-x86_64.zip` 附件的 Release，提取 `tag_name`、`published_at`、`html_url`、`body` 与安装包大小和直链。
2. **本地缓存 `dist/release.json`**：当离线开发或遇到 API 限流失败时，若上次构建留存的 `dist/release.json` 含有效下载附件，则直接复用上次快照与发行说明正文。
3. **`upstream.json` 元数据兜底**：若首次离线构建且无本地缓存，则回退读取仓库内 `upstream.json` 的 `release` 版本号构造 GitHub Release 标签页链接。

最终快照写入 `dist/release.json`，同时把版本号、包体积、上海时区发布日期与经过 HTML 转义和 Emoji 徽标转换（`transformReleaseHeadings`）的更新日志静态注入 `dist/index.html`，使首页首屏下载按钮无需等待客户端请求即可工作。

## 6. Cloudflare Workers Static Assets 输出规范

构建末尾，`build.mjs` 会清空并重建 `.cloudflare/output/v0/`：

- `.cloudflare/output/v0/config.json`：写入 `{"buildContext": {"isPreview": false}}`。
- `.cloudflare/output/v0/workers/default/worker.config.json`：声明 Worker 名称 `maapetit-website`、绑定域名 `["maapetit.com", "www.maapetit.com"]`、`htmlHandling: "auto-trailing-slash"` 与 `notFoundHandling: "404-page"`。
- `.cloudflare/output/v0/workers/default/assets/`：完整复制 `dist/` 全部静态产物，供 `cf deploy --prebuilt`（`npm run deploy`）一键部署上线。
