# MaaPetit 官网开发文档

本目录记录 `MaaPetit-website`（[https://maapetit.com](https://maapetit.com)）的仓库结构、上游文档同步约定与静态构建细节。返回项目快速上手命令请看根目录 [README.md](../README.md)。

## 文档索引

- [文档同步、多页渲染与构建机制](sync-and-build.md)：说明 `MAAPETIT_SOURCE_DIR` 读取规则、`docs/nav.json` 双语多页渲染、链接与图片重写、XSS 转义、旧 `/manual/` 锚点跳转、单文件回退、Release 三级快照回退以及 `.cloudflare/output/v0/` 预构建输出。

## 仓库目录结构

```text
MaaPetit-website/
├── build.mjs             # 零运行时框架的静态站点生成器（Node.js + marked）
├── upstream.json         # 上游 MaaPetit 基准 commit 与兜底 release 标签元数据
├── package.json          # 构建与部署脚本（build / deploy）及字体、marked 依赖
├── src/
│   ├── home.html         # 中英文首页共用的 HTML 模板
│   ├── home-copy.mjs     # 首页静态文案和交互提示的中英文对照
│   ├── home-language.js  # 根路径的语言选择脚本，构建时内联
│   ├── styles.css        # 亮暗双主题、8 套强调色、首页与三栏文档站响应式样式
│   ├── app.js            # 主题/强调色圆心切换、灯箱、代码复制、目录高亮与跨页即时搜索
│   └── icons.svg         # 内联纯线条 SVG Symbol 图标集
├── tests/                # 构建后的双语首页与链接检查
├── docs/                 # 官网仓库自身架构与构建说明（不参与站点公开页面渲染）
│   ├── README.md
│   └── sync-and-build.md
├── .upstream/            # 默认上游源码放置目录（已列入 .gitignore）
├── dist/                 # 静态站点构建输出目录（供本地预览，已列入 .gitignore）
└── .cloudflare/          # Cloudflare Workers Static Assets 预构建产物（已列入 .gitignore）
```

## 工程边界

1. **单一事实源**：所有用户手册、协议规范、开发者文档与实机截图均在主仓库 `architect9331/MaaPetit` 中维护，官网仓库只负责静态编译、导航编排与视觉呈现，不在官网仓内复制维护软件说明正文。
2. **零前端框架运行时**：构建期由 `build.mjs` 调用 `marked@17.0.1` 直接产出完整语义化 HTML；浏览器端仅加载单文件 `styles.css` 与原生 `app.js`，并自托管裁剪后的 `Saira Condensed` 300/400 `woff2` 字重。
3. **构建期安全默认关闭原始 HTML**：文档 Markdown 中的原始 HTML 标签在构建阶段统一做实体转义，危险链接协议（`javascript:`、`data:`、`vbscript:`）直接剥离，防止上游或发行说明文本引入构建期 XSS。
