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

### 首页语言选择

`build.mjs` 将 `src/home-copy.mjs` 接入现有的 `COPY` 字典，使用同一份 `src/home.html` 生成中文首页 `/` 和英文首页 `/en/`。每页只包含当前语言的下载提示、功能介绍和截图说明。

- 每次访问 `/` 时，`src/home-language.js` 读取浏览器首选语言。中文（`zh` 或 `zh-*`）和无法获取语言时显示中文，其余语言进入英文首页。
- 直接访问 `/?lang=zh`、`/en/` 或具体文档时，以链接指定的语言为准。网站不持久化手动选择的语言。
- 首次点击首页语言按钮时，页面按需读取另一语言的静态首页。文案和链接原位更新，保留查询参数、锚点、滚动位置、功能分类和截图。加载失败时保留当前内容并提示重试。
- 验证切换时，分别点击「向下探索功能」和手动滚动进入功能区，选中工作台第 5 张截图后往返切换语言。检查画面没有返回首屏，截图仍为第 5 张，文档链接指向当前语言的工作台手册。
- 执行 `npm run build` 后，用 `node --test` 检查语言优先级、双语文案和生成的首页及文档链接。

## 2. 双语多页文档站模式（存在 `docs/nav.json`）

当 `path.join(source, "docs", "nav.json")` 存在且包含有效 `sections` 时，`build.mjs` 自动进入多页文档构建模式：

### 路由映射与页面生成

- **中文文档（`zh-cn`，前缀 `/docs`）**：
  - 语言总览页：`docs/zh-cn/README.md` -> `dist/docs/index.html`（`/docs/`）。
  - 分组子页面：按 `nav.json` 中 `manual`（使用文档）、`protocol`（协议规范）、`develop`（开发文档）及 `children` 嵌套项顺序，将每篇 `docs/zh-cn/<file>` 渲染到 `dist/docs/<slug>/index.html`（`/docs/<slug>/`）。
- **英文文档（`en-us`，前缀 `/en/docs`）**：
  - 语言总览页：`docs/en-us/README.md` -> `dist/en/docs/index.html`（`/en/docs/`）。
  - 分组子页面：严格 1:1 镜像生成 `/en/docs/<slug>/`，顶栏语言切换按钮可在中英文同路径页面之间直接互跳（例如 `/docs/develop/architecture/` <-> `/en/docs/develop/architecture/`）。

### Markdown 渲染、链接重写与安全转义

1. **原始 HTML 转义与协议过滤**：自定义 `marked` 渲染器的 `html()` 钩子对所有原始 HTML 文本调用 `escapeHtml()`，并拦截 `javascript:`、`data:`、`vbscript:` 链接，因此上游 `docs/{zh-cn,en-us}/**` 须使用纯 GFM 语法。
2. **GFM 提示框与代码块增强**：
   - 引用块在 AST 阶段识别 `[!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]`，渲染为带内联 SVG 图标的双语 `.callout` 组件。
   - 围栏代码块包裹为 `.code-block`，顶部附带语言标识与 `[data-copy-code]` 一键复制按钮（由 `src/app.js` 绑定剪贴板写入与提示反馈，无内联脚本）。
3. **相对链接自动重写**：
   - 指向 `docs/zh-cn/*.md` 或 `docs/en-us/*.md` 的相对链接按当前文档所在目录解析后，重写为站内规范路由 `/docs/.../` 或 `/en/docs/.../`，并完整保留 `#anchor` 片段。
   - `docs/README.md` -> `/docs/`；`docs/manual.md` -> `/docs/manual/`；`docs/manual.en.md` -> `/en/docs/manual/`；根目录 `README.md` 和 `README.en.md` 分别指向 `/?lang=zh` 和 `/en/`。
   - 指向主仓其他源码或许可文件的相对路径（如 `../../../LICENSE`）自动重写为 `https://github.com/architect9331/MaaPetit/blob/main/<路径>` 并补齐 `target="_blank" rel="noopener noreferrer"`。
4. **多层级图片重写与等比显示**：文档中的 `docs/images/` 相对路径重写为 `/assets/` 下带内容哈希的地址。图片由 `<figure class="docs-figure">` 包裹，支持点击灯箱放大。概览截图随昼夜主题切换。构建时读取本地 PNG 的实际尺寸并输出 `width` 和 `height`。未知尺寸的图片及尺寸不一致的昼夜图对由浏览器按实际图像尺寸排版。正文插图保持原比例，宽度受容器和原始像素限制。
5. **标题锚点规则**：标题先经 `decodeHtmlEntities()` 解码实体，再按 GitHub 规则生成小写锚点 `id`（重名自动追加 `-1`、`-2`），避免英文 `&` 等字符产生死链。

### 三栏布局、搜索索引与 `sitemap.xml`

- **桌面阅读**。文档容器（`.docs-shell`）最大宽度为 1488px。左栏默认展开，点击分隔线上的按钮可收起或展开，按 `/` 会展开并聚焦筛选框。收起后，表格、代码和插图最多可用 1040px，普通段落仍限宽 780px。视口宽度不超过 1180px 时，右侧本页目录改为正文顶部的折叠目录。
- **目录切页**。普通点击同语言的左侧目录链接时，浏览器读取目标静态页，保留顶栏、侧栏和当前主题，原位更新正文、本页目录和页面信息。已访问的文章只在当前页面内存中复用，支持浏览器前进和后退。快速连点以最后一次选择为准。请求失败或页面版本不一致时走原链接。新标签页和旧版手册锚点仍由浏览器处理。
- **切换语言**。多页文档的语言开关原位切到同一篇译文，保留主题、侧栏展开状态和目录滚动位置。两种语言的二、三级标题层级序列一致时，按当前章节内的阅读比例定位。序列不同时改用全页滚动比例，页首和页尾保持对齐。搜索随语言切换索引。
- **目录位置**。分组折叠状态保存在 `localStorage`，当前页所在分组自动展开。同一标签页中，中英文目录分别用 `sessionStorage` 记录滚动位置。切页后优先保留原位置，当前项在可视范围外时仅滚动左栏使其可见。浏览器禁用存储时仍可导航。
- **移动阅读**。视口宽度不超过 920px 时，点击右下角的目录图标打开抽屉。向下滚动超过 240px 后，回顶按钮出现在目录按钮上方。旧版单页手册共用这两个入口。翻页卡片在右侧预留悬浮按钮和 12px 间距，标题允许换行。宽度不超过 680px 时卡片上下排列。
- **回顶与阅读进度**。正文滚动超过 240px 后，桌面端在视口右下角显示 46px 圆形回顶按钮，移动端复用同一个按钮并放在目录按钮上方。边框从正上方开始顺时针显示页面已滚动距离占可滚动总距离的比例。缩放窗口、切换文档或语言后重新计算，单独滚动目录不影响进度。
- **跨文档搜索索引**：生成 `dist/docs/search-zh.json` 与 `dist/docs/search-en.json`，收录每页 `url`、`title`、`section`、`headings` 与纯文本摘要，自动裁剪单文件体积不超过 `118 KB`。`src/app.js` 在用户首次聚焦搜索框或按下 `/` 时按当前语言懒加载对应 JSON，支持多词匹配、键盘上下选择与回车直达。
- **站点地图**：`dist/sitemap.xml` 自动收录 `/`、`/en/` 以及构建产出的全部中英文文档路由。

## 3. 历史 `/manual/` 锚点零断链跳转

为兼容社区帖子、客户端旧版帮助链接与搜索引擎已收录的单页手册地址，多页模式下仍会生成 `dist/manual/index.html`（`/manual/`）与 `dist/manual/en/index.html`（`/manual/en/`）：

- 页面内嵌 `docs/nav.json` 中的 `legacyManualAnchors` 哈希映射表。
- 访问 `/manual/#自动钓鱼` 或 `/manual/en/#auto-fishing` 时，内联脚本解码 `location.hash` 并通过 `location.replace()` 即时跳转到对应新路由（如 `/docs/manual/features/fishing/`）；未带哈希时直接跳转到 `/docs/manual/` 或 `/en/docs/manual/`。
- 同时输出 `<meta http-equiv="refresh">`、`<link rel="canonical">` 与 `<noscript>` 可点击链接，兼顾禁用 JS 的爬虫与阅读器。

## 4. 旧版单页手册兜底模式（无 `docs/nav.json`）

当 `MAAPETIT_SOURCE_DIR` 指向尚未引入 `docs/nav.json` 的历史版本源码时，`build.mjs` 自动切换回单页兜底模式：

- 读取 `docs/manual.md` 渲染至 `dist/manual/index.html`（`/manual/`），读取 `docs/manual.en.md` 渲染至 `dist/manual/en/index.html`（`/manual/en/`）。
- 中英文首页的文档入口和功能链接分别指向 `/manual/` 和 `/manual/en/`，功能链接带上对应语言的旧版章节锚点。

## 5. GitHub Release 三级快照回退

构建脚本在清空 `dist/` 前会先预读本地已有的 `dist/release.json` 与根目录 `upstream.json`，随后按三级顺序获取最新发行版信息：

1. **实时 GitHub API**：请求 `https://api.github.com/repos/architect9331/MaaPetit/releases?per_page=10`（15 秒超时，若环境中存在 `GH_TOKEN` 则自动附带 `Bearer` 鉴权头），选取最新一个非草稿且含可识别安装包的 Release，提取 `tag_name`、`published_at`、`html_url`、`body` 与安装包大小和直链。
2. **本地缓存 `dist/release.json`**：当离线开发或遇到 API 限流失败时，若上次构建留存的 `dist/release.json` 含有效下载附件，则直接复用上次快照与发行说明正文。
3. **`upstream.json` 元数据兜底**：若首次离线构建且无本地缓存，则回退读取仓库内 `upstream.json` 的 `release` 版本号构造 GitHub Release 标签页链接。

构建脚本和浏览器共用 [下载包匹配规则](../src/downloads.js)。Windows x64 和 ARM64 优先使用 ZIP，缺少 ZIP 时使用对应安装程序。Linux x64 和 ARM64 使用 `.tar.gz`。只匹配同一版本的完整安装包，跳过补丁、校验文件和源码。

构建结果写入 `dist/release.json`，版本号和下载链接同步写入中英文首页。切换语言时，主按钮、设备标签和菜单文案随页面更新，保留当前设备的置顶顺序和最新下载链接。浏览器识别设备后，从菜单中的 Windows、Linux、macOS 和 Android 选项匹配当前平台。没有对应下载时，主入口显示「平台名 暂不支持」，菜单项显示「适配中」并禁用。苹果移动设备和未识别的设备显示「选择下载版本」，可手动选择可用安装包。浏览器在空闲时刷新发行信息，缓存 30 分钟。换版时同步移除新版本缺少的下载链接。

## 6. Cloudflare Workers Static Assets 输出规范

构建末尾，`build.mjs` 会清空并重建 `.cloudflare/output/v0/`：

- `.cloudflare/output/v0/config.json`：写入 `{"buildContext": {"isPreview": false}}`。
- `.cloudflare/output/v0/workers/default/worker.config.json`：声明 Worker 名称 `maapetit-website`、绑定域名 `["maapetit.com", "www.maapetit.com"]`、`htmlHandling: "auto-trailing-slash"` 与 `notFoundHandling: "404-page"`。
- `.cloudflare/output/v0/workers/default/assets/`：完整复制 `dist/` 全部静态产物，供 `cf deploy --prebuilt`（`npm run deploy`）一键部署上线。
