import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { transform as esbuildTransform } from "esbuild";
import { Marked } from "marked";

const execFileAsync = promisify(execFile);
const hashBuf = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 8);

const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.env.MAAPETIT_SOURCE_DIR || path.join(root, ".upstream"));
const output = path.join(root, "dist");
const siteOrigin = "https://maapetit.com";
const repo = "https://github.com/architect9331/MaaPetit";
const releasesUrl = `${repo}/releases`;
const mirrorUrl = "https://mirrorchyan.com/zh/projects?rid=MaaPetit&amp;source=maapetit_website";
const assetPattern = /^MaaPetit-v.+-win-x86_64\.zip$/;
const SEARCH_INDEX_MAX_BYTES = 118 * 1024;

const escapeHtml = (value) =>
  String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// 先解码 HTML 实体再按 GitHub 锚点规则生成 slug，避免 `&amp;` 残留在英文标题锚点中导致页内死链
const decodeHtmlEntities = (value) =>
  String(value)
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp);/g,
      (match, key) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[key] || match,
    );

const decodeUriSafe = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

// 仅允许安全 URL 协议与单斜杠站内路径，拦截 javascript:/data:/vbscript: 及协议相对 URL //
const isDangerousHref = (href) => /^(?:javascript|data|vbscript):/i.test(String(href || "").trim());
const isSafeHref = (href) => /^(?:https?:|mailto:|tel:|#|\/(?!\/))/i.test(String(href || "").trim());
const jsonForScript = (data) => JSON.stringify(data).replace(/</g, "\\u003c");

const readJsonSafe = async (filePath) => {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
};

const ALERT_LABELS = {
  "zh-CN": { note: "注意", tip: "提示", important: "重要", warning: "警告", caution: "警示" },
  en: { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" },
};

// 在 Marked 的 blockquote AST 渲染阶段解析 GFM Callout，确保嵌套引用闭合平衡且支持 h[1-6]/hr
function renderBlockquote(bodyHtml, lang = "zh-CN") {
  const match = bodyHtml.match(
    /^\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:<\/p>\s*|(?:<br\s*\/?>|\r?\n|[ \t]+))([\s\S]*)$/i,
  );
  if (!match) return `<blockquote>\n${bodyHtml}</blockquote>\n`;
  const type = match[1].toLowerCase();
  const labels = ALERT_LABELS[lang === "en" ? "en" : "zh-CN"];
  const label = labels[type] || match[1];
  const trimmed = match[2].trim();
  const body = trimmed
    ? /^<(?:p|ul|ol|div|pre|table|blockquote|h[1-6]|hr)\b/i.test(trimmed)
      ? trimmed
      : `<p>${trimmed}`
    : "";
  return `<div class="callout callout--${type}" role="note"><p class="callout__title"><svg aria-hidden="true"><use href="#i-callout-${type}"></use></svg><span>${escapeHtml(label)}</span></p><div class="callout__body">${body}</div></div>\n`;
}

function renderCodeBlock(text, rawLang, copyText, copyLabel) {
  const langTag = String(rawLang || "")
    .trim()
    .split(/\s+/)[0]
    .replace(/[^\w.+-]/g, "");
  const langAttr = langTag ? ` data-lang="${escapeHtml(langTag)}"` : "";
  const codeClass = langTag ? ` class="language-${escapeHtml(langTag)}"` : "";
  return `<div class="code-block"${langAttr}><div class="code-block__bar"><span class="code-block__lang mono">${escapeHtml(langTag || "text")}</span><button class="code-block__copy" type="button" data-copy-code aria-label="${escapeHtml(copyLabel)}"><svg aria-hidden="true"><use href="#i-copy"></use></svg><span data-copy-label>${escapeHtml(copyText)}</span></button></div><pre><code${codeClass}>${escapeHtml(text)}</code></pre></div>\n`;
}

const RELEASE_TAGS = [
  ["🚀", "improved"],
  ["✨", "added"],
  ["🐛", "fixed"],
  ["🔧", "changed"],
  ["⚡", "perf"],
  ["📦", "build"],
  ["📝", "docs"],
  ["🎨", "design"],
  ["🔒", "security"],
  ["⚠", "notice"],
];

// 将 Release Notes 标题开头的系统 Emoji 替换为等宽小写分类徽标，无 Emoji 标题保持兼容
function transformReleaseHeadings(html) {
  return html.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (full, level, inner) => {
    const trimmed = inner.trim();
    for (const [emoji, tag] of RELEASE_TAGS) {
      if (!trimmed.startsWith(emoji)) continue;
      const text = trimmed.slice(emoji.length).replace(/^\uFE0F?\s*/, "");
      return `<h${level} class="rn-heading"><span class="rn-tag">${tag}</span><span>${text}</span></h${level}>`;
    }
    return full;
  });
}

// 转义 Release Notes 原始 HTML 防构建期 XSS，外链补齐 noopener/noreferrer
function renderReleaseNotes(markdown) {
  const cleaned = String(markdown || "").replace(/\s+@[\w-]+(?=\s|$)/gm, "").trim();
  if (!cleaned) return "";
  const parser = new Marked({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      blockquote({ tokens }) {
        return renderBlockquote(this.parser.parse(tokens), "zh-CN");
      },
      link({ href, title: linkTitle, tokens }) {
        const label = this.parser.parseInline(tokens);
        if (!isSafeHref(href)) return label;
        const extAttr = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : "";
        return `<a href="${escapeHtml(href)}"${linkTitle ? ` title="${escapeHtml(linkTitle)}"` : ""}${extAttr}>${label}</a>`;
      },
    },
  });
  return transformReleaseHeadings(parser.parse(cleaned));
}

function splitHref(rawHref) {
  const str = String(rawHref || "").trim();
  const hashIdx = str.indexOf("#");
  const hashPart = hashIdx === -1 ? "" : str.slice(hashIdx);
  const beforeHash = hashIdx === -1 ? str : str.slice(0, hashIdx);
  const queryIdx = beforeHash.indexOf("?");
  const queryPart = queryIdx === -1 ? "" : beforeHash.slice(queryIdx);
  const pathPart = queryIdx === -1 ? beforeHash : beforeHash.slice(0, queryIdx);
  return { pathPart, queryPart, hashPart };
}

function resolveRepoRel(currentRepoRel, rawPath) {
  const dir = path.posix.dirname(currentRepoRel);
  const joined = path.posix.normalize(path.posix.join(dir, decodeUriSafe(rawPath)));
  if (joined === "..") return null;
  if (joined.startsWith("../")) return null;
  return joined === "." ? "" : joined;
}

function slugToUrl(prefix, slug) {
  const cleanPrefix = prefix.replace(/\/+$/, "");
  const cleanSlug = String(slug || "").replace(/^\/+|\/+$/g, "");
  return cleanSlug ? `${cleanPrefix}/${cleanSlug}/` : `${cleanPrefix}/`;
}

function urlToOutPath(url) {
  const segments = url.split("/").filter(Boolean);
  return path.join(output, ...segments, "index.html");
}

function extractPlainExcerpt(html, maxLen = 480) {
  const stripped = html
    .replace(/<div class="code-block__bar">[\s\S]*?<\/div>/g, " ")
    .replace(/<pre>[\s\S]*?<\/pre>/g, " ")
    .replace(/<figure class="prose-shot">[\s\S]*?<\/figure>/g, " ")
    .replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi, " ")
    .replace(/<a class="heading-anchor"[^>]*>[\s\S]*?<\/a>/g, " ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim();
  return text.length > maxLen ? `${text.slice(0, maxLen).trim()}...` : text;
}

function serializeSearchIndex(entries, maxBytes = SEARCH_INDEX_MAX_BYTES) {
  let limit = 480;
  let payload = JSON.stringify(entries);
  while (Buffer.byteLength(payload, "utf8") > maxBytes && limit > 80) {
    limit = Math.max(80, Math.floor(limit * 0.72));
    const trimmed = entries.map((entry) => ({
      ...entry,
      excerpt: entry.excerpt.length > limit ? `${entry.excerpt.slice(0, limit).trim()}...` : entry.excerpt,
    }));
    payload = JSON.stringify(trimmed);
  }
  return `${payload}\n`;
}

let sharpMod = undefined;
async function getSharp() {
  if (sharpMod !== undefined) return sharpMod;
  try {
    sharpMod = (await import("sharp")).default;
  } catch {
    sharpMod = null;
  }
  return sharpMod;
}

let pillowPython = undefined;
async function encodeWebpBuffer(srcPath, rawBuf) {
  const sharp = await getSharp();
  if (sharp) {
    return sharp(rawBuf).webp({ quality: 88, effort: 5 }).toBuffer();
  }
  const pyArgs = [
    "-c",
    "import io,sys; from PIL import Image; im=Image.open(sys.argv[1]); b=io.BytesIO(); im.save(b,'WEBP',quality=88,method=5); sys.stdout.buffer.write(b.getvalue())",
    srcPath,
  ];
  const candidates = pillowPython !== undefined
    ? (pillowPython ? [pillowPython] : [])
    : (process.platform === "win32" ? ["python", "python3"] : ["python3", "python"]);
  for (const cmd of candidates) {
    try {
      const { stdout } = await execFileAsync(cmd, pyArgs, { encoding: "buffer", maxBuffer: 20 * 1024 * 1024 });
      if (stdout && stdout.length > 0) {
        pillowPython = cmd;
        return stdout;
      }
    } catch {}
  }
  pillowPython = null;
  return null;
}

async function processImageAssets(srcDir, dstDir, imageUrlMap, relPrefix = "") {
  for (const entry of await readdir(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const relOrig = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await mkdir(path.join(dstDir, entry.name), { recursive: true });
      await processImageAssets(srcPath, path.join(dstDir, entry.name), imageUrlMap, relOrig);
      continue;
    }
    if (entry.name.toLowerCase() === "icon.png") continue;
    if (!/\.(png|webp|jpg|jpeg|gif|svg)$/i.test(entry.name)) continue;

    const rawBuf = await readFile(srcPath);
    const parsed = path.posix.parse(entry.name);
    let outBuf = rawBuf;
    let outExt = parsed.ext.toLowerCase();
    if (/\.(png|jpg|jpeg)$/i.test(outExt)) {
      const webpBuf = await encodeWebpBuffer(srcPath, rawBuf);
      if (webpBuf && webpBuf.length < rawBuf.length) {
        outBuf = webpBuf;
        outExt = ".webp";
      }
    }
    const hashedName = `${parsed.name}.${hashBuf(outBuf)}${outExt}`;
    await writeFile(path.join(dstDir, hashedName), outBuf);
    const relHashed = relPrefix ? `${relPrefix}/${hashedName}` : hashedName;
    imageUrlMap.set(`/assets/${relOrig}`, `/assets/${relHashed}`);
  }
}

async function writeRedirectPage({ outPath, canonicalUrl, fallbackUrl, lang, title, anchorMap = null }) {
  const isEn = lang === "en";
  const heading = isEn ? "Redirecting to documentation" : "正在跳转到新版文档";
  const linkText = isEn ? "Open documentation" : "立即前往新版文档";
  const script = anchorMap
    ? `(function(){var f=${jsonForScript(fallbackUrl)},m=${jsonForScript(anchorMap)},h=location.hash||"";if(h.length>1){var r=h.slice(1);try{r=decodeURIComponent(r)}catch(e){}var k=r.trim().toLowerCase(),k2=k.replace(/-+/g,"-"),t=Object.hasOwn(m,k)?m[k]:Object.hasOwn(m,k2)?m[k2]:"";if(typeof t==="string"&&t){location.replace(t);return}}location.replace(f+h)})();`
    : `location.replace(${jsonForScript(fallbackUrl)}+(location.hash||""));`;
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<link rel="canonical" href="${escapeHtml(canonicalUrl)}">
<script>${script}</script>
<meta http-equiv="refresh" content="0;url=${escapeHtml(fallbackUrl)}">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.6 system-ui,-apple-system,sans-serif;background:#0b0c10;color:#e5e9f2}a{color:#6ec0ff;text-decoration:none;border-bottom:1px solid currentColor}@media(prefers-color-scheme:light){body{background:#f4f5f8;color:#0f172a}a{color:#15669c}}</style>
</head>
<body>
<main style="text-align:center;padding:24px"><p>${escapeHtml(heading)}</p><p><a href="${escapeHtml(fallbackUrl)}">${escapeHtml(linkText)}</a></p><noscript><p><a href="${escapeHtml(fallbackUrl)}">${escapeHtml(canonicalUrl)}</a></p></noscript></main>
</body>
</html>
`;
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, html);
}

// 清理输出前预读既有 release.json，避免离线或 GitHub API 限流时丢失上次快照与更新正文
const cachedSnapshot = await readJsonSafe(path.join(output, "release.json"));
const upstreamMeta = await readJsonSafe(path.join(root, "upstream.json"));
const navData = await readJsonSafe(path.join(source, "docs", "nav.json"));
const isMultiPage = Boolean(navData && Array.isArray(navData.sections) && navData.locales?.["zh-cn"] && navData.locales?.["en-us"]);

await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, "assets"), { recursive: true });

// ---- Self-hosted ultra-light Saira Condensed (only latin-300 & latin-400 woff2, inlined CSS)
let hasWordmarkFont = false;
let inlineFontCss = "";
try {
  const sairaDir = path.join(root, "node_modules", "@fontsource", "saira-condensed");
  let fontCss = "";
  await mkdir(path.join(output, "fonts"), { recursive: true });
  for (const sheet of ["latin-300.css", "latin-400.css"]) {
    const css = await readFile(path.join(sairaDir, sheet), "utf8");
    for (const [, file] of css.matchAll(/url\(\.\/files\/([^)]+\.woff2)\)/g)) {
      await cp(path.join(sairaDir, "files", file), path.join(output, "fonts", file));
    }
    fontCss += css
      .replace(/,\s*url\(\.\/files\/[^)]+\.woff\)\s*format\('woff'\)/g, "")
      .replace(/url\(\.\/files\//g, "url(/fonts/");
  }
  await cp(path.join(sairaDir, "LICENSE"), path.join(output, "fonts", "LICENSE-saira-condensed.txt"));
  inlineFontCss = (await esbuildTransform(fontCss, { loader: "css", minify: true })).code.trim();
  hasWordmarkFont = true;
} catch {
  await rm(path.join(output, "fonts"), { recursive: true, force: true });
}

// ---- Process & content-hash static assets (CSS, JS, WebP screenshots, favicon/icon)
const imageUrlMap = new Map();
await processImageAssets(path.join(source, "docs", "images"), path.join(output, "assets"), imageUrlMap);

const rawStyles = await readFile(path.join(root, "src", "styles.css"), "utf8");
const minStyles = (await esbuildTransform(rawStyles, { loader: "css", minify: true })).code;
const stylesFile = `styles.${hashBuf(minStyles)}.css`;
await writeFile(path.join(output, "assets", stylesFile), minStyles);
const stylesUrl = `/assets/${stylesFile}`;

const rawApp = await readFile(path.join(root, "src", "app.js"), "utf8");
const minApp = (await esbuildTransform(rawApp, { loader: "js", minify: true, target: ["es2020"] })).code;
const appFile = `app.${hashBuf(minApp)}.js`;
await writeFile(path.join(output, "assets", appFile), minApp);
const appUrl = `/assets/${appFile}`;

const iconBuf = await readFile(path.join(source, "resource", "icon.png"));
const ogIconFile = `icon.${hashBuf(iconBuf)}.png`;
await writeFile(path.join(output, "assets", ogIconFile), iconBuf);
const ogIconUrl = `/assets/${ogIconFile}`;

const faviconBuf = await readFile(path.join(source, "client", "public", "favicon.png")).catch(() => iconBuf);
const faviconFile = `favicon.${hashBuf(faviconBuf)}.png`;
await writeFile(path.join(output, "assets", faviconFile), faviconBuf);
const faviconUrl = `/assets/${faviconFile}`;

// ---- Release & repo snapshot (live GitHub API -> cached release.json -> upstream.json)
let snapshot = null;
let notesHtml = "";
let stargazersCount = Number(cachedSnapshot?.stargazers_count) || 0;
{
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "MaaPetit-website" };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const apiBase = repo.replace("github.com", "api.github.com/repos");
  const [relSettled, repoSettled] = await Promise.allSettled([
    fetch(`${apiBase}/releases?per_page=10`, { headers, signal: AbortSignal.timeout(15000) }).then((r) => {
      if (!r.ok) throw new Error(`GitHub releases returned ${r.status}`);
      return r.json();
    }),
    fetch(apiBase, { headers, signal: AbortSignal.timeout(15000) }).then((r) => {
      if (!r.ok) throw new Error(`GitHub repo returned ${r.status}`);
      return r.json();
    }),
  ]);
  if (repoSettled.status === "fulfilled" && Number(repoSettled.value?.stargazers_count) > 0) {
    stargazersCount = Number(repoSettled.value.stargazers_count);
  } else if (repoSettled.status === "rejected") {
    console.warn(`Star count unavailable; keeping fallback: ${repoSettled.reason?.message || repoSettled.reason}`);
  }
  if (relSettled.status === "fulfilled") {
    const release = relSettled.value.find(
      (item) => !item.draft && item.assets.some((asset) => assetPattern.test(asset.name)),
    );
    if (release) {
      const asset = release.assets.find((item) => assetPattern.test(item.name));
      snapshot = {
        tag_name: release.tag_name,
        published_at: release.published_at,
        html_url: release.html_url,
        body: release.body || "",
        stargazers_count: stargazersCount,
        assets: [{ name: asset.name, size: asset.size, browser_download_url: asset.browser_download_url }],
      };
      notesHtml = renderReleaseNotes(snapshot.body);
    }
  } else {
    console.warn(`Release snapshot unavailable; trying local fallback: ${relSettled.reason?.message || relSettled.reason}`);
    if (cachedSnapshot?.tag_name && cachedSnapshot?.assets?.[0]?.browser_download_url) {
      snapshot = { ...cachedSnapshot, stargazers_count: stargazersCount };
      notesHtml = renderReleaseNotes(cachedSnapshot.body || "");
    } else if (upstreamMeta?.release) {
      snapshot = {
        tag_name: upstreamMeta.release,
        published_at: "",
        html_url: `${releasesUrl}/tag/${encodeURIComponent(upstreamMeta.release)}`,
        body: "",
        stargazers_count: stargazersCount,
        assets: [],
      };
    }
  }
}
await writeFile(path.join(output, "release.json"), `${JSON.stringify(snapshot || {}, null, 2)}\n`);

// ---- Shared bilingual chrome
const COPY = {
  "zh-CN": {
    skip: "跳到正文",
    home: "首页",
    homeLabel: "MaaPetit 首页",
    navLabel: "主导航",
    drawerLabel: "移动端导航菜单",
    langLabel: "文档语言",
    fishing: "钓鱼",
    workbenches: "工作台",
    assist: "辅助",
    start: "上手",
    news: "更新",
    docs: "文档",
    manual: "使用文档",
    protocol: "协议规范",
    develop: "开发文档",
    manualShort: "手册",
    community: "社区",
    githubLabel: "GitHub 仓库",
    themeLabel: "切换浅色模式",
    themeRow: "外观主题",
    themeDefault: "深色",
    menuOpen: "打开导航菜单",
    menuClose: "关闭导航菜单",
    download: "下载",
    downloadFull: "下载 Windows 版",
    tagline: "基于 MaaFramework 的《星布谷地》开源纯视觉 PC 端小助手。",
    projectTitle: "项目",
    source: "源码",
    releases: "发行版",
    issues: "问题反馈",
    zhManual: "使用手册",
    enDocs: "English Docs",
    zhDocs: "中文文档",
    linksTitle: "友情链接",
    mirror: "Mirror酱",
    footerNote: "开源社区项目 · AGPL-3.0-only · 《星布谷地》（Petit Planet）相关游戏内容与商标归其权利方所有。",
    backTop: "返回顶部",
    tocLabel: "文档目录",
    tocFab: "文档目录",
    legacyTocFab: "目录",
    tocClose: "关闭目录",
    onThisPage: "本页目录",
    docsRoot: "文档",
    docsOverview: "文档总览",
    breadcrumbLabel: "面包屑导航",
    searchPlaceholder: "搜索文档",
    emptySearch: "没有找到相关内容。",
    clearSearch: "清空搜索",
    copyAnchor: "复制章节链接",
    copy: "复制",
    copyCode: "复制代码",
    editOnGithub: "在 GitHub 上编辑此页",
    prevPage: "上一页",
    nextPage: "下一页",
    toggleGroup: "展开或折叠分组",
    lbTitle: "实机截图",
    lbPrev: "上一张",
    lbNext: "下一张",
    lbClose: "关闭预览",
  },
  en: {
    skip: "Skip to content",
    home: "Home",
    homeLabel: "MaaPetit Home",
    navLabel: "Main navigation",
    drawerLabel: "Mobile navigation",
    langLabel: "Documentation language",
    fishing: "Fishing",
    workbenches: "Workbenches",
    assist: "Assist",
    start: "Start",
    news: "Changelog",
    docs: "Docs",
    manual: "Manual",
    protocol: "Protocols",
    develop: "Develop",
    manualShort: "Manual",
    community: "Community",
    githubLabel: "GitHub Repository",
    themeLabel: "Switch to light mode",
    themeRow: "Appearance",
    themeDefault: "Dark",
    menuOpen: "Open navigation menu",
    menuClose: "Close navigation menu",
    download: "Download",
    downloadFull: "Download for Windows",
    tagline: "Open-source vision-based PC assistant for Petit Planet, powered by MaaFramework.",
    projectTitle: "Project",
    source: "Source Code",
    releases: "Releases",
    issues: "Report Issue",
    zhManual: "Chinese Manual",
    enDocs: "English Docs",
    zhDocs: "中文文档",
    linksTitle: "Links",
    mirror: "MirrorChyan",
    footerNote: "Open-source community project · AGPL-3.0-only · Petit Planet assets and trademarks belong to their respective owners.",
    backTop: "Back to top",
    tocLabel: "Navigation",
    tocFab: "Docs menu",
    legacyTocFab: "Contents",
    tocClose: "Close navigation",
    onThisPage: "On this page",
    docsRoot: "Docs",
    docsOverview: "Overview",
    breadcrumbLabel: "Breadcrumb",
    searchPlaceholder: "Search docs",
    emptySearch: "No matching docs found.",
    clearSearch: "Clear search",
    copyAnchor: "Copy section link",
    copy: "Copy",
    copyCode: "Copy code",
    editOnGithub: "Edit on GitHub",
    prevPage: "Previous",
    nextPage: "Next",
    toggleGroup: "Toggle section",
    lbTitle: "Screenshot",
    lbPrev: "Previous image",
    lbNext: "Next image",
    lbClose: "Close preview",
  },
};

const getCopy = (lang) => COPY[lang === "en" ? "en" : "zh-CN"];
const icons = await readFile(path.join(root, "src", "icons.svg"), "utf8");

const zhPrefix = isMultiPage ? navData.locales["zh-cn"].urlPrefix.replace(/\/+$/, "") : "/manual";
const enPrefix = isMultiPage ? navData.locales["en-us"].urlPrefix.replace(/\/+$/, "") : "/manual/en";

const ambientLayer = (isHome) => `<div class="ambient-bg${isHome ? "" : " ambient-bg--doc"}" aria-hidden="true">
  <span class="orb orb--1"></span><span class="orb orb--2"></span><span class="orb orb--3"></span><span class="orb orb--4"></span>
</div>${isHome ? '<canvas class="starfield" data-starfield aria-hidden="true"></canvas>' : ""}`;

const header = (activePage = "", lang = "zh-CN", opts = {}) => {
  const c = getCopy(lang);
  const isHome = activePage === "home";
  const isDoc = activePage === "manual";
  const docSection = opts.docSection || "manual";
  const prefix = lang === "en" ? enPrefix : zhPrefix;
  const altZhHref = opts.altZhUrl || (isMultiPage ? `${zhPrefix}/` : "/manual/");
  const altEnHref = opts.altEnUrl || (isMultiPage ? `${enPrefix}/` : "/manual/en/");

  const homeFloatLinks = `<a href="/#fishing" data-nav-anchor="fishing">${c.fishing}</a>
      <a href="/#workbenches" data-nav-anchor="workbenches">${c.workbenches}</a>
      <a href="/#assist" data-nav-anchor="assist">${c.assist}</a>
      <a href="/#start" data-nav-anchor="start">${c.start}</a>
      <a href="/#news" data-nav-anchor="news">${c.news}</a>
      <a href="${isMultiPage ? `${zhPrefix}/manual/` : "/manual/"}">${isMultiPage ? c.docs : c.manualShort}</a>
      <a href="/#community" data-nav-anchor="community">${c.community}</a>`;

  const docNavLinks = isMultiPage
    ? `<a class="doc-nav__compact-home" href="/">${c.home}</a>
      <a class="doc-nav__home" href="/#fishing">${c.fishing}</a>
      <a class="doc-nav__home" href="/#workbenches">${c.workbenches}</a>
      <a class="doc-nav__home" href="/#assist">${c.assist}</a>
      <a class="doc-nav__home" href="/#start">${c.start}</a>
      <a class="doc-nav__home" href="/#news">${c.news}</a>
      <a href="${prefix}/manual/"${isDoc && (docSection === "manual" || docSection === "overview") ? ' aria-current="page"' : ""}>${c.manual}</a>
      <a href="${prefix}/protocol/"${isDoc && docSection === "protocol" ? ' aria-current="page"' : ""}>${c.protocol}</a>
      <a href="${prefix}/develop/"${isDoc && docSection === "develop" ? ' aria-current="page"' : ""}>${c.develop}</a>
      <a href="/#community">${c.community}</a>`
    : `<a href="/#fishing">${c.fishing}</a>
      <a href="/#workbenches">${c.workbenches}</a>
      <a href="/#assist">${c.assist}</a>
      <a href="/#start">${c.start}</a>
      <a href="/#news">${c.news}</a>
      <a href="${prefix}/"${isDoc ? ' aria-current="page"' : ""}>${c.manualShort}</a>
      <a href="/#community">${c.community}</a>`;

  const topChrome = isHome
    ? `<header class="site-header site-header--home" data-site-header>
  <div class="site-header__inner">
    <a class="brand" href="/" aria-label="${c.homeLabel}"><img src="${faviconUrl}" alt="" width="28" height="28"><span>MaaPetit</span></a>
    <nav class="float-nav" aria-label="${c.navLabel}" data-float-nav>
      ${homeFloatLinks}
      <a class="float-nav__dl" href="/#download">${c.download}</a>
    </nav>
    <div class="site-header__actions">
      <div class="lang-pill" aria-label="${c.langLabel}">
        <a href="${isMultiPage ? `${zhPrefix}/` : "/manual/"}">中文</a><span aria-hidden="true"></span><a href="${isMultiPage ? `${enPrefix}/` : "/manual/en/"}">EN</a>
      </div>
      <button class="glass-circle" type="button" data-theme-toggle aria-label="${c.themeLabel}" aria-pressed="true"><svg aria-hidden="true"><use href="#i-sun"></use></svg></button>
      <a class="mobile-dl" href="/#download">${c.download}</a>
      <button class="glass-circle nav-burger" type="button" data-drawer-open aria-label="${c.menuOpen}" aria-expanded="false" aria-controls="mobile-drawer"><span class="burger-lines" aria-hidden="true"><i></i><i></i></span></button>
    </div>
  </div>
</header>`
    : `<header class="site-header site-header--doc${isMultiPage ? " site-header--wide" : ""}" data-site-header>
  <div class="site-header__inner">
    <a class="brand" href="/" aria-label="${c.homeLabel}"><img src="${faviconUrl}" alt="" width="26" height="26"><span>MaaPetit</span></a>
    <nav class="doc-nav" aria-label="${c.navLabel}">${docNavLinks}</nav>
    <div class="site-header__actions">
      <a class="glass-circle doc-nav__gh" href="${repo}" target="_blank" rel="noopener noreferrer" aria-label="${c.githubLabel}"><svg aria-hidden="true"><use href="#i-github"></use></svg></a>
      <button class="glass-circle" type="button" data-theme-toggle aria-label="${c.themeLabel}" aria-pressed="true"><svg aria-hidden="true"><use href="#i-sun"></use></svg></button>
      <a class="doc-dl" href="/#download">${c.download}</a>
      <button class="glass-circle nav-burger" type="button" data-drawer-open aria-label="${c.menuOpen}" aria-expanded="false" aria-controls="mobile-drawer"><span class="burger-lines" aria-hidden="true"><i></i><i></i></span></button>
    </div>
  </div>
</header>`;

  const drawerDocLinks = isMultiPage
    ? `<a href="${prefix}/manual/" data-drawer-link>${c.manual}</a>
    <a href="${prefix}/protocol/" data-drawer-link>${c.protocol}</a>
    <a href="${prefix}/develop/" data-drawer-link>${c.develop}</a>`
    : "";

  return `<a class="skip-link" href="#main">${c.skip}</a>
${topChrome}
<div class="overlay-backdrop" data-drawer-backdrop hidden></div>
<aside class="drawer" id="mobile-drawer" role="dialog" aria-modal="true" aria-label="${c.drawerLabel}" data-drawer hidden>
  <div class="drawer__head">
    <a class="brand" href="/"><img src="${faviconUrl}" alt="" width="24" height="24"><span>MaaPetit</span></a>
    <button class="glass-circle" type="button" data-drawer-close aria-label="${c.menuClose}"><svg aria-hidden="true"><use href="#i-close"></use></svg></button>
  </div>
  <nav class="drawer__nav" aria-label="${c.drawerLabel}">
    <a href="/#fishing" data-drawer-link>${c.fishing}</a>
    <a href="/#workbenches" data-drawer-link>${c.workbenches}</a>
    <a href="/#assist" data-drawer-link>${c.assist}</a>
    <a href="/#start" data-drawer-link>${c.start}</a>
    <a href="/#news" data-drawer-link>${c.news}</a>
    ${drawerDocLinks}
    <a href="/#community" data-drawer-link>${c.community}</a>
  </nav>
  <div class="drawer__foot">
    <div class="drawer__seg">
      <a href="${escapeHtml(altZhHref)}"${lang === "zh-CN" && isDoc ? ' aria-current="page"' : ""}>${c.zhDocs}</a>
      <a href="${escapeHtml(altEnHref)}"${lang === "en" && isDoc ? ' aria-current="page"' : ""}>${c.enDocs}</a>
    </div>
    <button class="drawer__row" type="button" data-theme-toggle aria-pressed="true">
      <span>${c.themeRow}</span>
      <span class="drawer__row-val"><svg aria-hidden="true"><use href="#i-sun"></use></svg><span data-theme-text>${c.themeDefault}</span></span>
    </button>
    <div class="drawer__duo">
      <a href="/#community" data-drawer-link><svg aria-hidden="true"><use href="#i-qq"></use></svg><span>QQ</span></a>
      <a href="${repo}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-github"></use></svg><span>GitHub</span></a>
    </div>
    <a class="btn-solid drawer__cta" href="/#download" data-drawer-link><svg aria-hidden="true"><use href="#i-download"></use></svg><span>${c.downloadFull}</span></a>
  </div>
</aside>`;
};

const footer = (lang = "zh-CN") => {
  const c = getCopy(lang);
  const isEn = lang === "en";
  const prefix = isEn ? enPrefix : zhPrefix;
  const projectDocLinks = isMultiPage
    ? isEn
      ? `<a href="${prefix}/manual/">${c.manual}</a><a href="${prefix}/develop/">${c.develop}</a><a href="${prefix}/protocol/">${c.protocol}</a><a href="${zhPrefix}/">${c.zhDocs}</a>`
      : `<a href="${prefix}/manual/">${c.zhManual}</a><a href="${prefix}/develop/">${c.develop}</a><a href="${prefix}/protocol/">${c.protocol}</a><a href="${enPrefix}/">${c.enDocs}</a>`
    : `<a href="/manual/">${c.zhManual}</a><a href="/manual/en/">${c.enDocs}</a>`;
  return `<footer class="site-footer">
  <div class="wrap site-footer__grid">
    <div class="site-footer__brand">
      <a class="brand" href="/"><img src="${faviconUrl}" alt="" width="24" height="24"><span>MaaPetit</span></a>
      <p>${c.tagline}</p>
    </div>
    <nav aria-label="${c.projectTitle}"><h2>${c.projectTitle}</h2><a href="${repo}" target="_blank" rel="noopener noreferrer">${c.source}</a><a href="${releasesUrl}" target="_blank" rel="noopener noreferrer">${c.releases}</a><a href="${repo}/issues" target="_blank" rel="noopener noreferrer">${c.issues}</a>${projectDocLinks}</nav>
    <nav aria-label="${c.linksTitle}"><h2>${c.linksTitle}</h2><a href="https://github.com/MaaXYZ/MaaFramework" target="_blank" rel="noopener noreferrer">MaaFramework</a><a href="https://github.com/MistEO/MXU" target="_blank" rel="noopener noreferrer">MXU</a><a href="https://maanikki.cn/" target="_blank" rel="noopener noreferrer">MaaNikki</a><a href="https://maaend.com/" target="_blank" rel="noopener noreferrer">MaaEnd</a><a href="${mirrorUrl}" target="_blank" rel="noopener noreferrer">${c.mirror}</a></nav>
  </div>
  <div class="wrap site-footer__bottom"><p>${c.footerNote}</p></div>
</footer>`;
};

const overlays = (lang = "zh-CN", includeBackTop = false) => {
  const c = getCopy(lang);
  // 半径 20.1 留出 0.275px 抗锯齿余量，避免圆形描边在 42×42 viewBox 边缘被裁切（2π×20.1 ≈ 126.29）
  const backTop = includeBackTop
    ? `<button class="back-top" type="button" data-back-top aria-label="${c.backTop}" title="${c.backTop}" hidden><svg class="back-top__progress" viewBox="0 0 42 42" aria-hidden="true"><circle class="back-top__track" cx="21" cy="21" r="20.1"></circle><circle class="back-top__ring" cx="21" cy="21" r="20.1" stroke-dasharray="126.29" stroke-dashoffset="126.29" data-back-top-ring></circle></svg><svg class="back-top__icon" aria-hidden="true"><use href="#i-to-top"></use></svg></button>`
    : "";
  return `${backTop}
<div class="toast" role="status" aria-live="polite" aria-atomic="true" data-toast></div>
<div class="lightbox" role="dialog" aria-modal="true" aria-labelledby="lb-title" data-lightbox hidden>
  <div class="lightbox__bar">
    <div class="lightbox__meta">
      <strong id="lb-title" data-lb-title>${c.lbTitle}</strong>
      <span class="lightbox__count mono" data-lb-count></span>
    </div>
    <div class="lightbox__actions">
      <button class="lb-btn" type="button" data-lb-close aria-label="${c.lbClose}"><svg aria-hidden="true"><use href="#i-close"></use></svg></button>
    </div>
  </div>
  <div class="lightbox__stage" data-lb-stage>
    <button class="lb-btn lightbox__nav lightbox__nav--prev" type="button" data-lb-prev aria-label="${c.lbPrev}"><svg aria-hidden="true"><use href="#i-chev-left"></use></svg></button>
    <figure class="lightbox__figure">
      <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="" data-lb-img>
      <figcaption class="lightbox__caption" data-lb-caption></figcaption>
    </figure>
    <button class="lb-btn lightbox__nav lightbox__nav--next" type="button" data-lb-next aria-label="${c.lbNext}"><svg aria-hidden="true"><use href="#i-chev-right"></use></svg></button>
  </div>
</div>`;
};

// 默认深色主题（仅当用户显式保存 light/dark 时覆盖），严格白名单校验防脏数据污染
const antiFlash = `(function(){try{var d=document.documentElement,t=localStorage.getItem('maapetit-theme');if(t==='light'||t==='dark')d.dataset.theme=t}catch(e){}document.documentElement.classList.add('js')})()`;

const fontLinks = hasWordmarkFont
  ? `<link rel="preload" href="/fonts/saira-condensed-latin-300-normal.woff2" as="font" type="font/woff2" crossorigin><style>${inlineFontCss}</style>`
  : "";
const heroLcpUrl = imageUrlMap.get("/assets/overview-dark.png") || "/assets/overview-dark.png";

const shell = (title, description, url, body, activePage = "", lang = "zh-CN", opts = {}) => `<!doctype html>
<html lang="${lang}" data-theme="dark">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}">
<meta name="theme-color" content="#0b0c10">
<meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${siteOrigin}${ogIconUrl}"><meta property="og:url" content="${siteOrigin}${url}">
<link rel="canonical" href="${siteOrigin}${url}"><link rel="icon" href="${faviconUrl}" type="image/png"><link rel="apple-touch-icon" href="${ogIconUrl}">
<script>${antiFlash}</script>
${activePage === "home" ? `<link rel="preload" as="image" href="${heroLcpUrl}" fetchpriority="high">` : ""}${fontLinks}<link rel="stylesheet" href="${stylesUrl}"><script src="${appUrl}" defer></script>
</head>
<body class="${activePage === "home" ? "page-home" : "page-doc"}">${icons}${ambientLayer(activePage === "home")}${header(activePage, lang, opts)}${body}${footer(lang)}${overlays(lang, activePage === "home" || activePage === "manual")}</body>
</html>`;

// ---- Markdown document parser factory (shared by multi-page and legacy fallback)
function renderMarkdownDoc(raw, { lang, currentRepoRel, fileToUrl }) {
  const c = getCopy(lang);
  const toc = [];
  const usedIds = new Map();
  const parser = new Marked({
    renderer: {
      html({ text }) {
        return escapeHtml(text);
      },
      blockquote({ tokens }) {
        return renderBlockquote(this.parser.parse(tokens), lang);
      },
      code({ text, lang: codeLang }) {
        return renderCodeBlock(text, codeLang, c.copy, c.copyCode);
      },
      heading({ tokens, depth }) {
        const content = this.parser.parseInline(tokens);
        const plain = decodeHtmlEntities(content.replace(/<[^>]*>/g, "")).trim();
        const base =
          plain
            .toLowerCase()
            .replace(/[^\p{L}\p{N}_\-\s]/gu, "")
            .trim()
            .replace(/\s/g, "-") || "section";
        const count = usedIds.get(base) || 0;
        usedIds.set(base, count + 1);
        const id = count ? `${base}-${count}` : base;
        if (depth === 2 || depth === 3) {
          toc.push({ id, content, plain, depth });
          return `<h${depth} id="${escapeHtml(id)}"><span>${content}</span><a class="heading-anchor" href="#${escapeHtml(id)}" aria-label="${escapeHtml(c.copyAnchor)}" data-copy-anchor="#${escapeHtml(id)}">#</a></h${depth}>\n`;
        }
        return `<h${depth} id="${escapeHtml(id)}">${content}</h${depth}>\n`;
      },
      link({ href, title: linkTitle, tokens }) {
        const label = this.parser.parseInline(tokens);
        const trimmed = String(href || "").trim();
        if (!trimmed) return `<a href="">${label}</a>`;
        if (isDangerousHref(trimmed) || trimmed.startsWith("//")) return label;

        let target = trimmed;
        if (!/^(?:https?:|mailto:|tel:|#|\/(?!\/))/i.test(trimmed)) {
          const { pathPart, queryPart, hashPart } = splitHref(trimmed);
          const resolved = resolveRepoRel(currentRepoRel, pathPart);
          if (resolved === null) return label;
          const noSlash = resolved.replace(/\/+$/, "");
          const mapped = fileToUrl.get(resolved) || fileToUrl.get(`${noSlash}/README.md`);
          if (mapped) {
            target = `${mapped}${hashPart}`;
          } else if (resolved === "README.md" || resolved === "README.en.md") {
            target = `/${hashPart}`;
          } else if (isMultiPage && (noSlash === "docs" || resolved === "docs/README.md")) {
            target = `${zhPrefix}/${hashPart}`;
          } else if (resolved === "docs/manual.md") {
            target = isMultiPage ? `${zhPrefix}/manual/${hashPart}` : `/manual/${hashPart}`;
          } else if (resolved === "docs/manual.en.md") {
            target = isMultiPage ? `${enPrefix}/manual/${hashPart}` : `/manual/en/${hashPart}`;
          } else if (isMultiPage && /^docs\/(zh-cn|en-us)\/(.+)\.md$/i.test(resolved)) {
            const [, loc, sub] = resolved.match(/^docs\/(zh-cn|en-us)\/(.+)\.md$/i);
            const locPrefix = loc.toLowerCase() === "en-us" ? enPrefix : zhPrefix;
            const cleanSub = sub.replace(/(?:^|\/)README$/i, "");
            target = `${slugToUrl(locPrefix, cleanSub)}${hashPart}`;
          } else {
            target = `${repo}/blob/main/${resolved}${queryPart}${hashPart}`;
          }
        }
        const extAttr = /^https?:\/\//i.test(target) ? ' target="_blank" rel="noopener noreferrer"' : "";
        return `<a href="${escapeHtml(target)}"${linkTitle ? ` title="${escapeHtml(linkTitle)}"` : ""}${extAttr}>${label}</a>`;
      },
      image({ href, title: imgTitle, text }) {
        const trimmed = String(href || "").trim();
        if (isDangerousHref(trimmed) || trimmed.startsWith("//")) return escapeHtml(text || "");
        let imgHref = trimmed;
        if (trimmed && !/^(?:https?:|\/(?!\/))/i.test(trimmed)) {
          const { pathPart, queryPart } = splitHref(trimmed);
          const resolved = resolveRepoRel(currentRepoRel, pathPart);
          if (resolved === null) return escapeHtml(text || "");
          const imgMatch = resolved.match(/^docs\/images\/(.+)$/i);
          if (imgMatch) {
            const origAsset = `/assets/${imgMatch[1]}`;
            imgHref = `${imageUrlMap.get(origAsset) || origAsset}${queryPart}`;
          } else if (resolved) {
            imgHref = `${repo}/raw/main/${resolved}${queryPart}`;
          }
        }
        const isDarkShot = /(?:^|\/)overview-dark(?:\.[0-9a-f]{8})?\.(?:png|webp)(?:[?#].*)?$/i.test(imgHref);
        const lightAttr = isDarkShot ? "" : " data-light-capture";
        const safeHref = escapeHtml(imgHref);
        const safeText = escapeHtml(text || "");
        return `<figure class="prose-shot"><img src="${safeHref}" alt="${safeText}" width="1440" height="900" loading="lazy" decoding="async" data-zoomable data-zoom-title="${safeText}" data-zoom-group="manual"${lightAttr}${imgTitle ? ` title="${escapeHtml(imgTitle)}"` : ""}>${safeText ? `<figcaption>${safeText}</figcaption>` : ""}</figure>`;
      },
      table(token) {
        return `<div class="table-scroll">${parser.Renderer.prototype.table.call(this, token)}</div>`;
      },
    },
  });

  const html = parser
    .parse(raw)
    // Marked 会把独占一行的图片包裹在 <p> 中，展开为独立 <figure> 以避免非法 HTML 嵌套
    .replace(/<p>\s*(<figure class="prose-shot">[\s\S]*?<\/figure>)\s*<\/p>/g, "$1");
  return { html, toc };
}

// ---- Homepage
const primaryAsset = snapshot?.assets?.[0] || null;
const sizeText = primaryAsset?.size ? `${Math.round(primaryAsset.size / 1024 / 1024)} MB` : "";
const dateText = snapshot?.published_at
  ? new Date(snapshot.published_at).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })
  : "";
const dlSub = [snapshot?.tag_name || "最新版本", sizeText].filter(Boolean).join(" · ");

let homeBody = (await readFile(path.join(root, "src", "home.html"), "utf8"))
  .replaceAll("{{DOWNLOAD_URL}}", escapeHtml(primaryAsset?.browser_download_url || releasesUrl))
  .replaceAll("{{VERSION}}", escapeHtml(snapshot?.tag_name || "最新版本"))
  .replaceAll("{{RELEASE_SIZE}}", escapeHtml(sizeText))
  .replaceAll("{{RELEASE_DATE}}", escapeHtml(dateText))
  .replaceAll("{{DL_SUB}}", escapeHtml(dlSub))
  .replaceAll("{{RELEASE_URL}}", escapeHtml(snapshot?.html_url || releasesUrl))
  .replaceAll("{{STARS_DOCK}}", stargazersCount > 0 ? ` ★ ${stargazersCount}` : "")
  .replaceAll("{{STARS_CARD}}", stargazersCount > 0 ? ` · ★ ${stargazersCount}` : "")
  .replaceAll(
    "{{RELEASE_NOTES}}",
    notesHtml || `<p>查看 <a href="${releasesUrl}" target="_blank" rel="noopener noreferrer">GitHub 发行版</a> 了解最新改动。</p>`,
  );
for (const [origUrl, hashedUrl] of imageUrlMap.entries()) {
  homeBody = homeBody.replaceAll(origUrl, hashedUrl);
}

if (!isMultiPage) {
  // 旧版本 .upstream 无 nav.json 时自动把首页新文档路由回退到单页手册，避免 404
  const legacyHomeLinks = [
    ['href="/docs/manual/features/fishing/"', 'href="/manual/#自动钓鱼"'],
    ['href="/docs/manual/features/workbenches/"', 'href="/manual/#内置规划工作台"'],
    ['href="/docs/manual/features/resident-assist/"', 'href="/manual/#常驻辅助"'],
    ['href="/docs/manual/"', 'href="/manual/"'],
    ['href="/docs/develop/"', `href="${repo}/blob/${encodeURIComponent(upstreamMeta?.release || "v0.1.18")}/BUILDING.md" target="_blank" rel="noopener noreferrer"`],
    ['href="/docs/protocol/"', 'href="/manual/"'],
    ['href="/docs/"', 'href="/manual/"'],
    ['href="/en/docs/"', 'href="/manual/en/"'],
  ];
  for (const [from, to] of legacyHomeLinks) homeBody = homeBody.replaceAll(from, to);
}

await writeFile(
  path.join(output, "index.html"),
  shell(
    "MaaPetit - 《星布谷地》小助手",
    "《星布谷地》开源纯视觉 PC 端小助手：自动日常、三场景钓鱼、11 项常驻探索，内置农作物、花朵杂交与 165 道料理离线规划工作台。",
    "/",
    homeBody,
    "home",
    "zh-CN",
  ),
);

// ---- Build documentation (multi-page via docs/nav.json OR legacy single-page fallback)
const sitemapUrls = ["/"];
let summaryLog = "";

function renderSidebarTree(locale, currentSlug) {
  const locMeta = navData.locales[locale];
  const lang = locMeta.htmlLang || (locale === "en-us" ? "en" : "zh-CN");
  const c = getCopy(lang);
  const prefix = locMeta.urlPrefix.replace(/\/+$/, "");

  const hasActive = (item) =>
    item.slug === currentSlug || (item.children || []).some((child) => hasActive(child));

  const renderItem = (item) => {
    const href = slugToUrl(prefix, item.slug);
    const title = item.title?.[locale] || item.slug;
    const isCurrent = item.slug === currentSlug;
    const curAttr = isCurrent ? ' aria-current="page"' : "";
    if (!item.children?.length) {
      return `<li><a class="doc-tree__link" href="${escapeHtml(href)}"${curAttr}>${escapeHtml(title)}</a></li>`;
    }
    const branchKey = `branch:${item.slug}`;
    const branchId = `doc-branch-${item.slug.replace(/[^a-z0-9_-]/gi, "-")}`;
    const activeBranch = hasActive(item);
    const childHtml = item.children.map(renderItem).join("");
    return `<li class="doc-branch${activeBranch ? " is-active-branch" : ""}" data-doc-branch="${escapeHtml(branchKey)}"${activeBranch ? ' data-branch-active="true"' : ""}>
      <div class="doc-branch__row">
        <a class="doc-tree__link" href="${escapeHtml(href)}"${curAttr}>${escapeHtml(title)}</a>
        <button class="doc-branch__toggle" type="button" data-group-toggle="${escapeHtml(branchKey)}" aria-expanded="true" aria-controls="${escapeHtml(branchId)}" aria-label="${escapeHtml(c.toggleGroup)}"><svg aria-hidden="true"><use href="#i-chev-down"></use></svg></button>
      </div>
      <ul class="doc-branch__list" id="${escapeHtml(branchId)}">${childHtml}</ul>
    </li>`;
  };

  const overviewCur = currentSlug === "" ? ' aria-current="page"' : "";
  const groupsHtml = navData.sections
    .map((group) => {
      const groupTitle = group.title?.[locale] || group.id;
      const groupId = `doc-group-${group.id}`;
      const activeGroup = (group.items || []).some((item) => hasActive(item));
      const itemsHtml = (group.items || []).map(renderItem).join("");
      return `<section class="doc-group" data-doc-group="${escapeHtml(group.id)}"${activeGroup ? ' data-group-active="true"' : ""}>
        <button class="doc-group__toggle" type="button" data-group-toggle="${escapeHtml(group.id)}" aria-expanded="true" aria-controls="${escapeHtml(groupId)}">
          <span>${escapeHtml(groupTitle)}</span>
          <svg aria-hidden="true"><use href="#i-chev-down"></use></svg>
        </button>
        <ul class="doc-group__list" id="${escapeHtml(groupId)}">${itemsHtml}</ul>
      </section>`;
    })
    .join("");

  return `<nav class="doc-tree" aria-label="${escapeHtml(c.tocLabel)}" data-doc-tree>
    <a class="doc-tree__overview" href="${escapeHtml(slugToUrl(prefix, ""))}"${overviewCur}>${escapeHtml(c.docsOverview)}</a>
    ${groupsHtml}
  </nav>`;
}

if (isMultiPage) {
  const locales = ["zh-cn", "en-us"];
  const fileToUrl = new Map();
  for (const locale of locales) {
    const prefix = navData.locales[locale].urlPrefix.replace(/\/+$/, "");
    fileToUrl.set(`docs/${locale}/README.md`, slugToUrl(prefix, ""));
    const walk = (items) => {
      for (const item of items || []) {
        fileToUrl.set(`docs/${locale}/${item.file}`, slugToUrl(prefix, item.slug));
        walk(item.children);
      }
    };
    for (const group of navData.sections) walk(group.items);
  }

  const pageCounts = {};
  const indexSizes = {};
  await mkdir(path.join(output, "docs"), { recursive: true });

  for (const locale of locales) {
    const locMeta = navData.locales[locale];
    const lang = locMeta.htmlLang || (locale === "en-us" ? "en" : "zh-CN");
    const c = getCopy(lang);
    const prefix = locMeta.urlPrefix.replace(/\/+$/, "");
    const searchPlaceholder = `__SEARCH_INDEX_URL_${locale}__`;
    const searchUrl = searchPlaceholder;

    // 按 nav.json 顺序展平阅读序列（含语言总览页）
    const orderedPages = [
      {
        slug: "",
        file: "README.md",
        title: locMeta.indexTitle || c.docsOverview,
        description: locMeta.indexDescription || c.tagline,
        sectionId: "overview",
        sectionTitle: c.docsRoot,
        parent: null,
      },
    ];
    for (const group of navData.sections) {
      const groupTitle = group.title?.[locale] || group.id;
      const walk = (items, parent = null) => {
        for (const item of items || []) {
          const entry = {
            slug: item.slug,
            file: item.file,
            title: item.title?.[locale] || item.slug,
            description: item.description?.[locale] || locMeta.indexDescription || c.tagline,
            sectionId: group.id,
            sectionTitle: groupTitle,
            parent,
          };
          orderedPages.push(entry);
          if (item.children?.length) walk(item.children, entry);
        }
      };
      walk(group.items);
    }

    const searchEntries = [];
    for (let idx = 0; idx < orderedPages.length; idx += 1) {
      const page = orderedPages[idx];
      const url = slugToUrl(prefix, page.slug);
      const altZhUrl = slugToUrl(zhPrefix, page.slug);
      const altEnUrl = slugToUrl(enPrefix, page.slug);
      const currentRepoRel = `docs/${locale}/${page.file}`;
      const raw = (await readFile(path.join(source, "docs", locale, page.file), "utf8")).replace(/^\uFEFF/, "");
      const { html, toc } = renderMarkdownDoc(raw, { lang, currentRepoRel, fileToUrl });

      const tocHtml = toc
        .map(
          (item, i) =>
            `<a class="toc-${item.depth}${i === 0 ? " is-current" : ""}" href="#${escapeHtml(item.id)}">${item.content}</a>`,
        )
        .join("");

      const inlineToc =
        toc.length >= 2
          ? `<details class="inline-toc"><summary><span>${escapeHtml(c.onThisPage)}</span><svg aria-hidden="true"><use href="#i-chev-down"></use></svg></summary><nav aria-label="${escapeHtml(c.onThisPage)}">${tocHtml}</nav></details>`
          : "";

      const sep = `<svg class="doc-breadcrumb__sep" aria-hidden="true"><use href="#i-chev-right"></use></svg>`;
      const crumbs = [];
      if (page.slug === "") {
        crumbs.push(`<span aria-current="page">${escapeHtml(c.docsRoot)}</span>`);
      } else {
        crumbs.push(`<a href="${escapeHtml(slugToUrl(prefix, ""))}">${escapeHtml(c.docsRoot)}</a>`);
        const groupUrl = slugToUrl(prefix, page.sectionId);
        if (page.slug === page.sectionId) {
          crumbs.push(`<span aria-current="page">${escapeHtml(page.sectionTitle)}</span>`);
        } else {
          crumbs.push(`<a href="${escapeHtml(groupUrl)}">${escapeHtml(page.sectionTitle)}</a>`);
          if (page.parent && page.parent.slug !== page.sectionId) {
            crumbs.push(
              `<a href="${escapeHtml(slugToUrl(prefix, page.parent.slug))}">${escapeHtml(page.parent.title)}</a>`,
            );
          }
          crumbs.push(`<span aria-current="page">${escapeHtml(page.title)}</span>`);
        }
      }
      const breadcrumbHtml = `<nav class="doc-breadcrumb" aria-label="${escapeHtml(c.breadcrumbLabel)}">${crumbs.join(sep)}</nav>`;

      const prev = idx > 0 ? orderedPages[idx - 1] : null;
      const next = idx + 1 < orderedPages.length ? orderedPages[idx + 1] : null;
      const pagerCard = (target, kind) => {
        if (!target) return `<span class="doc-pager__spacer" aria-hidden="true"></span>`;
        const isPrev = kind === "prev";
        const dirLabel = isPrev ? c.prevPage : c.nextPage;
        const iconId = isPrev ? "#i-chev-left" : "#i-chev-right";
        return `<a class="doc-pager__card doc-pager__card--${kind}" href="${escapeHtml(slugToUrl(prefix, target.slug))}">
          <span class="doc-pager__label">${isPrev ? `<svg aria-hidden="true"><use href="${iconId}"></use></svg>` : ""}<span>${escapeHtml(dirLabel)}</span>${!isPrev ? `<svg aria-hidden="true"><use href="${iconId}"></use></svg>` : ""}</span>
          <strong class="doc-pager__title">${escapeHtml(target.title)}</strong>
          <span class="doc-pager__group">${escapeHtml(target.sectionTitle)}</span>
        </a>`;
      };
      const pagerHtml =
        prev || next
          ? `<nav class="doc-pager" aria-label="${escapeHtml(c.tocLabel)}">${pagerCard(prev, "prev")}${pagerCard(next, "next")}</nav>`
          : "";

      const editUrl = `${repo}/blob/main/${currentRepoRel}`;
      const metaHtml = `<div class="doc-meta"><a class="doc-meta__edit" href="${escapeHtml(editUrl)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-edit"></use></svg><span>${escapeHtml(c.editOnGithub)}</span></a></div>`;

      const langSwitch = `<div class="manual__lang" aria-label="${escapeHtml(c.langLabel)}">
        <a href="${escapeHtml(altZhUrl)}"${locale === "zh-cn" ? ' aria-current="page"' : ""}>简体中文</a>
        <a href="${escapeHtml(altEnUrl)}"${locale === "en-us" ? ' aria-current="page"' : ""}>English</a>
      </div>`;

      const rightToc = `<aside class="doc-toc" aria-label="${escapeHtml(c.onThisPage)}">${
        toc.length
          ? `<div class="doc-toc__inner"><p class="doc-toc__title">${escapeHtml(c.onThisPage)}</p><nav class="doc-toc__nav" data-page-toc>${tocHtml}</nav></div>`
          : ""
      }</aside>`;

      const body = `<div class="overlay-backdrop" data-toc-backdrop hidden></div>
      <main id="main" class="doc-layout wrap">
        <aside class="manual__side" id="manual-toc-sheet" data-toc-sheet aria-label="${escapeHtml(c.tocLabel)}">
          <div class="manual__side-inner">
            <div class="manual__sheet-head">
              <strong>${escapeHtml(c.tocLabel)}</strong>
              <button class="glass-circle" type="button" data-toc-close aria-label="${escapeHtml(c.tocClose)}"><svg aria-hidden="true"><use href="#i-close"></use></svg></button>
            </div>
            ${langSwitch}
            <label class="manual__search">
              <svg aria-hidden="true"><use href="#i-search"></use></svg>
              <input type="search" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(c.searchPlaceholder)}" aria-label="${escapeHtml(c.searchPlaceholder)}" data-manual-search data-search-index="${escapeHtml(searchUrl)}">
              <kbd class="manual__kbd" aria-hidden="true" data-manual-kbd>/</kbd>
              <button class="manual__clear" type="button" data-manual-clear aria-label="${escapeHtml(c.clearSearch)}" hidden><svg aria-hidden="true"><use href="#i-close"></use></svg></button>
            </label>
            <div class="doc-search-results" role="listbox" aria-label="${escapeHtml(c.searchPlaceholder)}" data-search-results hidden></div>
            <p class="manual__empty" data-manual-empty hidden>${escapeHtml(c.emptySearch)}</p>
            ${renderSidebarTree(locale, page.slug)}
          </div>
        </aside>
        <div class="doc-main">
          ${breadcrumbHtml}
          ${inlineToc}
          <article class="prose doc-prose">${html}</article>
          ${metaHtml}
          ${pagerHtml}
        </div>
        ${rightToc}
      </main>
      <button class="manual-fab" type="button" data-toc-open aria-expanded="false" aria-controls="manual-toc-sheet"><svg aria-hidden="true"><use href="#i-toc"></use></svg><span>${escapeHtml(c.tocFab)}</span></button>`;

      const pageTitle = `${page.title} · MaaPetit`;
      const outPath = urlToOutPath(url);
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(
        outPath,
        shell(pageTitle, page.description, url, body, "manual", lang, {
          docSection: page.sectionId,
          altZhUrl,
          altEnUrl,
        }),
      );
      sitemapUrls.push(url);

      searchEntries.push({
        url,
        title: page.title,
        section: page.sectionTitle,
        headings: toc.map((h) => ({ id: h.id, text: h.plain })),
        excerpt: extractPlainExcerpt(html),
      });
    }

    const indexJson = serializeSearchIndex(searchEntries);
    const indexName = `search-${locale === "en-us" ? "en" : "zh"}.json`;
    const hashedIndexFile = `search-${locale === "en-us" ? "en" : "zh"}.${hashBuf(indexJson)}.json`;
    await writeFile(path.join(output, "assets", hashedIndexFile), indexJson);
    const finalSearchUrl = `/assets/${hashedIndexFile}`;
    for (const page of orderedPages) {
      const outPath = urlToOutPath(slugToUrl(prefix, page.slug));
      const htmlText = await readFile(outPath, "utf8");
      await writeFile(outPath, htmlText.replaceAll(searchPlaceholder, finalSearchUrl));
    }
    pageCounts[locale] = orderedPages.length;
    indexSizes[indexName] = Buffer.byteLength(indexJson, "utf8");
  }

  // 旧版单页手册路径 /manual/ 与 /manual/en/ 兼容跳转页（保留历史锚点映射）
  const mapAnchors = (prefix, rawMap) =>
    Object.fromEntries(
      Object.entries(rawMap || {}).map(([anchor, targetSlug]) => [
        anchor.trim().toLowerCase(),
        slugToUrl(prefix, targetSlug),
      ]),
    );
  const zhFallback = `${zhPrefix}/manual/`;
  const enFallback = `${enPrefix}/manual/`;
  await writeRedirectPage({
    outPath: path.join(output, "manual", "index.html"),
    canonicalUrl: `${siteOrigin}${zhFallback}`,
    fallbackUrl: zhFallback,
    lang: "zh-CN",
    title: "MaaPetit 使用文档",
    anchorMap: mapAnchors(zhPrefix, navData.legacyManualAnchors?.["zh-cn"]),
  });
  await writeRedirectPage({
    outPath: path.join(output, "manual", "en", "index.html"),
    canonicalUrl: `${siteOrigin}${enFallback}`,
    fallbackUrl: enFallback,
    lang: "en",
    title: "MaaPetit User Manual",
    anchorMap: mapAnchors(enPrefix, navData.legacyManualAnchors?.["en-us"]),
  });

  summaryLog = `multi-page docs (zh=${pageCounts["zh-cn"]}, en=${pageCounts["en-us"]}, search-zh=${(indexSizes["search-zh.json"] / 1024).toFixed(1)}KB, search-en=${(indexSizes["search-en.json"] / 1024).toFixed(1)}KB)`;
} else {
  // 单页兜底模式：docs/nav.json 不存在时沿用 docs/manual.md 与 docs/manual.en.md
  await mkdir(path.join(output, "manual", "en"), { recursive: true });
  const emptyMap = new Map();
  async function buildLegacyManual({ file, outPath, url, title, description, lang, searchPlaceholder, emptyText }) {
    const c = getCopy(lang);
    const raw = (await readFile(path.join(source, "docs", file), "utf8"))
      .replace(/^\uFEFF/, "")
      .replace(/^\[(?:返回首页|Back to Home)\].*\r?\n/m, "")
      .replace(/^## (?:目录|Contents|Table of Contents)\r?\n[\s\S]*?(?=^## )/m, "");
    const { html, toc } = renderMarkdownDoc(raw, {
      lang,
      currentRepoRel: `docs/${file}`,
      fileToUrl: emptyMap,
    });
    const tocHtml = toc
      .map(
        (item, i) =>
          `<a class="toc-${item.depth}${i === 0 ? " is-current" : ""}" href="#${escapeHtml(item.id)}">${item.content}</a>`,
      )
      .join("");
    const langSwitch = `<div class="manual__lang" aria-label="Language">
      <a href="/manual/"${lang === "zh-CN" ? ' aria-current="page"' : ""}>简体中文</a>
      <a href="/manual/en/"${lang === "en" ? ' aria-current="page"' : ""}>English</a>
    </div>`;
    await writeFile(
      outPath,
      shell(
        title,
        description,
        url,
        `<div class="overlay-backdrop" data-toc-backdrop hidden></div>
        <main id="main" class="manual wrap">
          <aside class="manual__side" id="manual-toc-sheet" data-toc-sheet aria-label="${escapeHtml(c.tocLabel)}">
            <div class="manual__side-inner">
              <div class="manual__sheet-head">
                <strong>${escapeHtml(c.tocLabel)}</strong>
                <button class="glass-circle" type="button" data-toc-close aria-label="${escapeHtml(c.tocClose)}"><svg aria-hidden="true"><use href="#i-close"></use></svg></button>
              </div>
              ${langSwitch}
              <label class="manual__search">
                <svg aria-hidden="true"><use href="#i-search"></use></svg>
                <input type="search" placeholder="${escapeHtml(searchPlaceholder)}" aria-label="${escapeHtml(searchPlaceholder)}" data-manual-search>
                <kbd class="manual__kbd" aria-hidden="true" data-manual-kbd>/</kbd>
                <button class="manual__clear" type="button" data-manual-clear aria-label="${escapeHtml(c.clearSearch)}" hidden><svg aria-hidden="true"><use href="#i-close"></use></svg></button>
              </label>
              <nav aria-label="${escapeHtml(c.tocLabel)}" data-manual-toc>${tocHtml}</nav>
              <p class="manual__empty" data-manual-empty hidden>${escapeHtml(emptyText)}</p>
            </div>
          </aside>
          <article class="manual__content prose">${html}</article>
        </main>
        <button class="manual-fab" type="button" data-toc-open aria-expanded="false" aria-controls="manual-toc-sheet"><svg aria-hidden="true"><use href="#i-toc"></use></svg><span>${escapeHtml(c.legacyTocFab)}</span></button>`,
        "manual",
        lang,
      ),
    );
    return toc.length;
  }

  const zhHeadings = await buildLegacyManual({
    file: "manual.md",
    outPath: path.join(output, "manual", "index.html"),
    url: "/manual/",
    title: "用户手册 · MaaPetit",
    description: "MaaPetit 使用说明：快速开始、日常领奖、自动钓鱼、常驻辅助、三大规划工作台与常见问题。",
    lang: "zh-CN",
    searchPlaceholder: "搜索文档",
    emptyText: "没有找到相关章节。",
  });
  const enHeadings = await buildLegacyManual({
    file: "manual.en.md",
    outPath: path.join(output, "manual", "en", "index.html"),
    url: "/manual/en/",
    title: "User Manual · MaaPetit",
    description: "MaaPetit user guide: Quick Start, Daily Claims, Auto-Fishing, Resident Assist, Built-in Workbenches, and FAQ.",
    lang: "en",
    searchPlaceholder: "Search docs",
    emptyText: "No matching section found.",
  });
  await writeRedirectPage({
    outPath: path.join(output, "docs", "index.html"),
    canonicalUrl: `${siteOrigin}/manual/`,
    fallbackUrl: "/manual/",
    lang: "zh-CN",
    title: "MaaPetit 用户手册",
  });
  await writeRedirectPage({
    outPath: path.join(output, "en", "docs", "index.html"),
    canonicalUrl: `${siteOrigin}/manual/en/`,
    fallbackUrl: "/manual/en/",
    lang: "en",
    title: "MaaPetit User Manual",
  });
  sitemapUrls.push("/manual/", "/manual/en/");
  summaryLog = `legacy single-page fallback (zh=${zhHeadings} headings, en=${enHeadings} headings)`;
}

const notFoundDocsHref = isMultiPage ? `${zhPrefix}/` : "/manual/";
await writeFile(
  path.join(output, "404.html"),
  shell(
    "404 · MaaPetit",
    "页面未找到，返回 MaaPetit 首页。",
    "/",
    `<main id="main" class="not-found wrap"><div class="not-found__row"><span class="not-found__code">404</span><span class="not-found__div" aria-hidden="true"></span><h1>没有找到这个页面</h1></div><p>请检查链接地址，或返回首页与文档中心。</p><div class="not-found__actions"><a class="btn-solid" href="/">返回首页</a><a class="btn-glass" href="${notFoundDocsHref}">查看文档</a></div></main>`,
    "",
    "zh-CN",
  ),
);

// ---- Cloudflare Workers Static Assets _headers (immutable ONLY on content-hashed /assets/* and /fonts/*)
await writeFile(
  path.join(output, "_headers"),
  `/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/fonts/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
);
await writeFile(path.join(output, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${siteOrigin}/sitemap.xml\n`);
const sitemapXml = sitemapUrls.map((u) => `<url><loc>${escapeHtml(`${siteOrigin}${u}`)}</loc></url>`).join("");
await writeFile(
  path.join(output, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapXml}</urlset>\n`,
);

// ---- Cloudflare Workers Static Assets Build Output Specification (.cloudflare/output/v0)
const cfOutputRoot = path.join(root, ".cloudflare", "output", "v0");
const cfDefaultWorker = path.join(cfOutputRoot, "workers", "default");
await rm(path.join(root, ".cloudflare", "output"), { recursive: true, force: true });
await mkdir(cfDefaultWorker, { recursive: true });
await writeFile(
  path.join(cfOutputRoot, "config.json"),
  `${JSON.stringify({ buildContext: { isPreview: false } }, null, 2)}\n`,
);
await writeFile(
  path.join(cfDefaultWorker, "worker.config.json"),
  `${JSON.stringify(
    {
      name: "maapetit-website",
      compatibilityDate: "2026-10-31",
      workersDev: true,
      domains: ["maapetit.com", "www.maapetit.com"],
      assets: {
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "404-page",
      },
    },
    null,
    2,
  )}\n`,
);
await cp(output, path.join(cfDefaultWorker, "assets"), { recursive: true });

console.log(`Built v3 homepage, ${summaryLog}, saira=${hasWordmarkFont} -> ${path.relative(root, output)}`);
console.log(`Download: ${snapshot?.tag_name || "GitHub release list"}`);
