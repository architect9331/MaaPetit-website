import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { transform as esbuildTransform } from "esbuild";
import { Marked } from "marked";
import { HOME_COPY } from "./src/home-copy.mjs";

const execFileAsync = promisify(execFile);
const hashBuf = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 8);

const root = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(process.env.MAAPETIT_SOURCE_DIR || path.join(root, ".upstream"));
const output = path.join(root, "dist");
const siteOrigin = "https://maapetit.com";
const repo = "https://github.com/architect9331/MaaPetit";
const releasesUrl = `${repo}/releases`;
const mirrorUrl = "https://mirrorchyan.com/zh/projects?rid=MaaPetit&amp;source=maapetit_website";
const qqChatUrl = "https://qm.qq.com/q/h3XPlRMBYQ";
const qqDevUrl = "https://qm.qq.com/q/21lY12tVIc";
const PLATFORM_PATTERNS = {
  "win-x64": /^MaaPetit-v.+-win-x86_64\.zip$/i,
  "win-arm64": /^MaaPetit-v.+-win-(?:aarch64|arm64)\.zip$/i,
};
const assetPattern = PLATFORM_PATTERNS["win-x64"];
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
  const isWarn = type === "warning" || type === "caution";
  const labels = ALERT_LABELS[lang === "en" ? "en" : "zh-CN"];
  const label = labels[type] || match[1];
  const icon = isWarn ? "⚠" : "✦";
  const trimmed = match[2].trim();
  const body = trimmed
    ? /^<(?:p|ul|ol|div|pre|table|blockquote|h[1-6]|hr)\b/i.test(trimmed)
      ? trimmed
      : `<p>${trimmed}`
    : "";
  return `<div class="docs-callout${isWarn ? " warn" : ""}" role="note"><div class="docs-callout-title">${icon} ${escapeHtml(label)}</div><div>${body}</div></div>\n`;
}

function renderCodeBlock(text, rawLang, copyText, copyLabel) {
  const langTag = String(rawLang || "")
    .trim()
    .split(/\s+/)[0]
    .replace(/[^\w.+-]/g, "");
  const langAttr = langTag ? ` data-lang="${escapeHtml(langTag)}"` : "";
  const codeClass = langTag ? ` class="language-${escapeHtml(langTag)}"` : "";
  return `<div class="docs-code-wrap"${langAttr}><div class="docs-code-head"><span>${escapeHtml(langTag || "text")}</span><button class="docs-copy-btn" type="button" data-copy-code aria-label="${escapeHtml(copyLabel)}">${escapeHtml(copyText)}</button></div><pre><code${codeClass}>${escapeHtml(text)}</code></pre></div>\n`;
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
    .replace(/<div class="docs-code-head">[\s\S]*?<\/div>/g, " ")
    .replace(/<pre>[\s\S]*?<\/pre>/g, " ")
    .replace(/<figure class="docs-figure">[\s\S]*?<\/figure>/g, " ")
    .replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi, " ")
    .replace(/<button class="docs-anchor-btn"[^>]*>[\s\S]*?<\/button>/g, " ")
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
async function encodeWebpBuffer(srcPath, rawBuf, { maxDim = 0, quality = 88 } = {}) {
  const sharp = await getSharp();
  if (sharp) {
    let img = sharp(rawBuf);
    if (maxDim > 0) {
      img = img.resize({ width: maxDim, height: maxDim, fit: "inside", withoutEnlargement: true });
    }
    return img.webp({ quality, effort: 5 }).toBuffer();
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

/** 读取 PNG 像素尺寸，供 <img> 输出真实宽高、避免非 16:10 插图在加载后跳动。 */
function readPngSize(buf) {
  if (buf.length < 24) return null;
  const signature = buf.readUInt32BE(0);
  const ihdr = buf.readUInt32BE(4);
  if (signature !== 0x89504e47 || ihdr !== 0x0d0a1a0a) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height) return null;
  return { width, height };
}

async function processImageAssets(srcDir, dstDir, imageUrlMap, imageSizeMap = null, relPrefix = "") {
  let entries = [];
  try {
    entries = await readdir(srcDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const relOrig = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await mkdir(path.join(dstDir, entry.name), { recursive: true });
      await processImageAssets(srcPath, path.join(dstDir, entry.name), imageUrlMap, imageSizeMap, relOrig);
      continue;
    }
    if (entry.name.toLowerCase() === "icon.png") continue;
    if (!/\.(png|webp|jpg|jpeg|gif|svg)$/i.test(entry.name)) continue;

    const rawBuf = await readFile(srcPath);
    const parsed = path.posix.parse(entry.name);
    let outBuf = rawBuf;
    let outExt = parsed.ext.toLowerCase();
    if (/\.(png|jpg|jpeg)$/i.test(outExt)) {
      const isSkySprite = /^(?:constellation|cloud)-/i.test(parsed.name);
      const isHeroBg = /^hero-bg-/i.test(parsed.name);
      const webpOpts = isSkySprite ? { maxDim: 760, quality: 84 } : isHeroBg ? { quality: 86 } : { quality: 88 };
      const webpBuf = await encodeWebpBuffer(srcPath, rawBuf, webpOpts);
      if (webpBuf && webpBuf.length < rawBuf.length) {
        outBuf = webpBuf;
        outExt = ".webp";
      }
    }
    const hashedName = `${parsed.name}.${hashBuf(outBuf)}${outExt}`;
    await writeFile(path.join(dstDir, hashedName), outBuf);
    const relHashed = relPrefix ? `${relPrefix}/${hashedName}` : hashedName;
    imageUrlMap.set(`/assets/${relOrig}`, `/assets/${relHashed}`);
    if (imageSizeMap) {
      const size = readPngSize(rawBuf);
      if (size) imageSizeMap.set(`/assets/${relOrig}`, size);
    }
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
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.6 system-ui,-apple-system,sans-serif;background:#151F30;color:#F7F2E6}a{color:#F5CF61;text-decoration:none;border-bottom:1px solid currentColor}@media(prefers-color-scheme:light){body{background:#FAF5EA;color:#3D2E22}a{color:#2D82B7}}</style>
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

// ---- Process & content-hash static assets (CSS, JS, WebP screenshots, sky art, favicon/icon)
const imageUrlMap = new Map();
const imageSizeMap = new Map();
await processImageAssets(path.join(source, "docs", "images"), path.join(output, "assets"), imageUrlMap, imageSizeMap);
await processImageAssets(path.join(root, "src", "assets"), path.join(output, "assets"), imageUrlMap);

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
      const matchedAssets = [];
      for (const re of Object.values(PLATFORM_PATTERNS)) {
        const hit = release.assets.find((item) => re.test(item.name));
        if (hit) {
          matchedAssets.push({
            name: hit.name,
            size: hit.size,
            browser_download_url: hit.browser_download_url,
          });
        }
      }
      snapshot = {
        tag_name: release.tag_name,
        published_at: release.published_at,
        html_url: release.html_url,
        body: release.body || "",
        stargazers_count: stargazersCount,
        assets: matchedAssets,
      };
    }
  } else {
    console.warn(`Release snapshot unavailable; trying local fallback: ${relSettled.reason?.message || relSettled.reason}`);
    if (cachedSnapshot?.tag_name && cachedSnapshot?.assets?.[0]?.browser_download_url) {
      snapshot = { ...cachedSnapshot, stargazers_count: stargazersCount };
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

const findPlatformUrl = (plat) => {
  const re = PLATFORM_PATTERNS[plat];
  const hit = (snapshot?.assets || []).find((a) => re && re.test(a.name));
  return hit?.browser_download_url || snapshot?.html_url || releasesUrl;
};

// ---- Shared bilingual chrome (1:1 prototype copy & tokens)
const COPY = {
  "zh-CN": {
    homePage: HOME_COPY["zh-CN"],
    home: "首页",
    homeLabel: "MaaPetit 首页",
    navLabel: "主导航",
    docsTabsLabel: "文档分区",
    langLabel: "文档语言",
    docs: "文档",
    manual: "使用文档",
    protocol: "协议规范",
    develop: "开发文档",
    qqGroup: "QQ 群",
    qqChatTitle: "交流 QQ 群",
    qqDevTitle: "开发 QQ 群",
    qqDevSub: "1136899996 · 需验证",
    themeLabel: "切换昼夜主题",
    themeTitle: "切换白昼田园 / 星海夜航",
    menuOpen: "打开导航菜单",
    drawerDocs: "使用文档",
    drawerHome: "返回官网首页",
    drawerGithub: "GitHub 仓库",
    tagline: "基于 MaaFramework 的《星布谷地》开源纯视觉小助手。",
    credits: "Powered by MaaFramework &amp; MXU · 钓鱼检测思路参考 XXB",
    communityTitle: "社区交流",
    projectTitle: "项目",
    source: "源码",
    releases: "发行版",
    issues: "问题反馈",
    zhManual: "使用手册",
    enDocs: "English Docs",
    zhDocs: "中文文档",
    linksTitle: "友情链接",
    mirror: "Mirror酱",
    footerNote: "开源社区项目 · AGPL-3.0-only · 《星布谷地》(Petit Planet) 相关游戏内容与商标归其权利方所有。",
    docsMetaUpdated: "适配《星布谷地》当前版本",
    docsFootNote: "AGPL-3.0-only · MaaPetit 官方文档",
    backTop: "回到顶部",
    toggleSidebar: "切换文档目录",
    tocLabel: "文档目录",
    tocFab: "文档目录",
    tocClose: "关闭目录",
    onThisPage: "本页目录",
    docsRoot: "文档",
    docsOverview: "文档总览",
    breadcrumbLabel: "面包屑导航",
    searchTrigger: "搜索文档…",
    searchLabel: "搜索文档",
    filterPlaceholder: "筛选目录…",
    cmdkPlaceholder: "搜索全部文档、功能参数或快捷键…",
    cmdkSwitch: "切换",
    cmdkOpen: "打开",
    emptyFilter: "未找到匹配的目录项",
    openCmdk: "打开全局搜索 (⌘K)",
    clearFilter: "清空筛选",
    copyAnchor: "复制章节链接",
    copy: "复制",
    copyCode: "复制代码",
    editOnGithub: "在 GitHub 上编辑此页",
    prevPage: "上一篇",
    nextPage: "下一篇",
    toggleBranch: "展开或折叠子目录",
    lbTitle: "实机截图",
    lbPrev: "上一张",
    lbNext: "下一张",
  },
  en: {
    homePage: HOME_COPY.en,
    home: "Home",
    homeLabel: "MaaPetit Home",
    navLabel: "Main navigation",
    docsTabsLabel: "Documentation sections",
    langLabel: "Documentation language",
    docs: "Docs",
    manual: "Manual",
    protocol: "Protocol",
    develop: "Develop",
    qqGroup: "QQ Group",
    qqChatTitle: "Community QQ",
    qqDevTitle: "Developer QQ",
    qqDevSub: "1136899996 · Verification required",
    themeLabel: "Toggle day and night theme",
    themeTitle: "Switch Day Meadow / Starry Night",
    menuOpen: "Open navigation menu",
    drawerDocs: "Documentation",
    drawerHome: "Back to Home",
    drawerGithub: "GitHub Repository",
    tagline: "Open-source vision-based PC assistant for Petit Planet, powered by MaaFramework.",
    credits: "Powered by MaaFramework &amp; MXU · Fishing detection inspired by XXB",
    communityTitle: "Community",
    projectTitle: "Project",
    source: "Source Code",
    releases: "Releases",
    issues: "Issues",
    zhManual: "Manual",
    enDocs: "English Docs",
    zhDocs: "中文文档",
    linksTitle: "Links",
    mirror: "MirrorChyan",
    footerNote: "Open-source community project · AGPL-3.0-only · Petit Planet assets and trademarks belong to their respective owners.",
    docsMetaUpdated: "Updated for Petit Planet",
    docsFootNote: "AGPL-3.0-only · MaaPetit Docs",
    backTop: "Back to top",
    toggleSidebar: "Toggle documentation sidebar",
    tocLabel: "Documentation",
    tocFab: "Contents",
    tocClose: "Close navigation",
    onThisPage: "On this page",
    docsRoot: "Docs",
    docsOverview: "Overview",
    breadcrumbLabel: "Breadcrumb",
    searchTrigger: "Search docs…",
    searchLabel: "Search docs",
    filterPlaceholder: "Filter sidebar…",
    cmdkPlaceholder: "Search all docs, options, or shortcuts…",
    cmdkSwitch: "Navigate",
    cmdkOpen: "Open",
    emptyFilter: "No sidebar matches found",
    openCmdk: "Search all docs (⌘K)",
    clearFilter: "Clear filter",
    copyAnchor: "Copy section link",
    copy: "Copy",
    copyCode: "Copy code",
    editOnGithub: "Edit this page on GitHub",
    prevPage: "Previous",
    nextPage: "Next",
    toggleBranch: "Toggle subsection",
    lbTitle: "Screenshot",
    lbPrev: "Previous image",
    lbNext: "Next image",
  },
};

const getCopy = (lang) => COPY[lang === "en" ? "en" : "zh-CN"];
const zhPrefix = isMultiPage ? navData.locales["zh-cn"].urlPrefix.replace(/\/+$/, "") : "/manual";
const enPrefix = isMultiPage ? navData.locales["en-us"].urlPrefix.replace(/\/+$/, "") : "/manual/en";

const DN_SWITCH_HTML = (c) => `<button type="button" class="dn-switch" id="themeToggle" aria-label="${escapeHtml(c.themeLabel)}" title="${escapeHtml(c.themeTitle)}">
  <svg class="dn-ambient dn-ambient-day" width="72" height="32" viewBox="0 0 72 32" fill="none" aria-hidden="true">
    <path d="M40.5 22.8H56.5C58.2 22.8 59.5 21.6 59.5 20.0C59.5 18.6 58.4 17.4 57.0 17.3C56.5 15.4 54.8 14.0 52.8 14.0C50.7 14.0 49.0 15.4 48.6 17.3C46.9 17.2 45.4 18.4 45.4 20.0C45.4 21.6 44.0 22.8 40.5 22.8Z" fill="#FFFFFF" fill-opacity="0.88" stroke="rgba(92, 134, 172, 0.26)" stroke-width="0.7"/>
    <path d="M53.0 12.2H61.8C62.9 12.2 63.8 11.4 63.8 10.4C63.8 9.4 63.0 8.7 62.0 8.6C61.6 7.4 60.5 6.6 59.2 6.6C57.8 6.6 56.7 7.5 56.4 8.7C55.4 8.6 54.5 9.4 54.5 10.4C54.5 11.4 53.8 12.2 53.0 12.2Z" fill="#FFFFFF" fill-opacity="0.68"/>
  </svg>
  <svg class="dn-ambient dn-ambient-night" width="72" height="32" viewBox="0 0 72 32" fill="none" aria-hidden="true">
    <path d="M18.5 10.2L19.3 12.4L21.5 13.2L19.3 14.0L18.5 16.2L17.7 14.0L15.5 13.2L17.7 12.4L18.5 10.2Z" fill="#FCE7A2" fill-opacity="0.92"/>
    <circle cx="11.5" cy="9.5" r="1.15" fill="#90D2FF" fill-opacity="0.85"/>
    <circle cx="27.8" cy="11.0" r="1.0" fill="#FFFDF5" fill-opacity="0.75"/>
    <circle cx="13.2" cy="21.5" r="1.25" fill="#FCE7A2" fill-opacity="0.78"/>
    <circle cx="25.2" cy="21.8" r="0.95" fill="#90D2FF" fill-opacity="0.72"/>
    <circle cx="31.5" cy="16.8" r="0.8" fill="#FFFDF5" fill-opacity="0.55"/>
  </svg>
  <span class="dn-thumb">
    <span class="dn-face dn-face-day">
      <svg width="22" height="22" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path d="M5.2 21.2 A 12.4 12.4 0 0 1 28.8 18.6" stroke="#FF5E7A" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M7.8 21.8 A 9.7 9.7 0 0 1 26.3 19.6" stroke="#FFC933" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M10.4 22.3 A 7.0 7.0 0 0 1 23.8 20.6" stroke="#36B2FF" stroke-width="2.7" stroke-linecap="round"/>
        <circle cx="9.6" cy="13.8" r="4.2" fill="#F5B429"/>
        <path d="M9.6 7.4V8.6M9.6 19.0V20.2M3.2 13.8H4.4M14.8 13.8H16.0M5.2 9.4L6.1 10.3M13.1 17.3L14.0 18.2M5.2 18.2L6.1 17.3M13.1 10.3L14.0 9.4" stroke="#F5B429" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M11.4 27.0H24.8C26.9 27.0 28.5 25.5 28.5 23.6C28.5 21.8 27.1 20.4 25.3 20.2C24.7 18.0 22.8 16.4 20.4 16.4C17.9 16.4 15.8 18.1 15.4 20.4C13.4 20.2 11.6 21.7 11.6 23.7C11.6 25.4 10.6 27.0 11.4 27.0Z" fill="#FFFFFF" stroke="#1C2F4A" stroke-opacity="0.18" stroke-width="1.1"/>
      </svg>
    </span>
    <span class="dn-face dn-face-night">
      <svg width="22" height="22" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="protoTail" x1="12" y1="21" x2="27" y2="7" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#FFFDF5"/>
            <stop offset="45%" stop-color="#8AD0FF"/>
            <stop offset="100%" stop-color="#8AD0FF" stop-opacity="0.08"/>
          </linearGradient>
        </defs>
        <path d="M21.8 19.4A8.3 8.3 0 0 1 12.2 7.4a8.6 8.6 0 1 0 11.4 11.8c-.6.2-1.2.2-1.8.2Z" fill="#FCE38A"/>
        <path class="meteor-tail" d="M26.8 7.8L12.4 20.8" stroke="url(#protoTail)" stroke-width="2.4" stroke-linecap="round"/>
        <path class="meteor-tail" d="M25.6 12.4L16.2 21.0" stroke="#FCE38A" stroke-width="1.2" stroke-linecap="round" opacity="0.7"/>
        <path class="meteor-head" d="M11.6 17.4L12.7 20.2L15.5 21.3L12.7 22.4L11.6 25.2L10.5 22.4L7.7 21.3L10.5 20.2L11.6 17.4Z" fill="#FFFDF5"/>
        <circle cx="24.2" cy="18.2" r="1.2" fill="#8AD0FF"/>
      </svg>
    </span>
  </span>
</button>`;

const NAV_ICONS = {
  docs: `<svg class="nav-link-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`,
  home: `<svg class="nav-link-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/></svg>`,
  qq: `<svg class="nav-link-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C8.36 2 6.08 4.42 6.08 7.82c0 .65.09 1.38.15 1.85-.86.94-1.95 2.57-1.95 4.24 0 .92.34 1.5.75 1.5.39 0 .74-.45 1.15-1.15.27.95.77 1.88 1.48 2.61-.88.36-1.69.92-1.69 1.62 0 .85 1.36 1.51 3.32 1.51 1.15 0 2.08-.23 2.71-.61.63.38 1.56.61 2.71.61 1.96 0 3.32-.66 3.32-1.51 0-.7-.81-1.26-1.69-1.62.71-.73 1.21-1.66 1.48-2.61.41.7.76 1.15 1.15 1.15.41 0 .75-.58.75-1.5 0-1.67-1.09-3.3-1.95-4.24.06-.47.15-1.2.15-1.85C17.92 4.42 15.64 2 12 2Z"/></svg>`,
  github: `<svg class="nav-link-icon" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.09.68-.22.68-.49 0-.24-.01-1.04-.01-1.88-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.35 1.12 2.92.86.09-.66.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.36 9.36 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.26 10.26 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z"/></svg>`,
};

const topbar = (pageType = "home", lang = "zh-CN", opts = {}) => {
  const c = getCopy(lang);
  const isDocs = pageType === "docs";
  const isEnLang = lang === "en";
  const docSection = opts.docSection || "overview";
  const prefix = isEnLang ? enPrefix : zhPrefix;
  const docsEntryHref = `${prefix}/`;
  const homeHref = isEnLang ? "/en/" : "/?lang=zh";
  const zhLangHref = isDocs ? (opts.altZhUrl || `${zhPrefix}/`) : "/?lang=zh";
  const enLangHref = isDocs ? (opts.altEnUrl || `${enPrefix}/`) : "/en/";
  const altLangHref = isEnLang ? zhLangHref : enLangHref;
  const langSwitchLabel = isEnLang ? "Switch to Chinese" : "切换至英文";

  const docsTabs = isDocs && isMultiPage
    ? `<div class="docs-top-tabs" role="navigation" aria-label="${escapeHtml(c.docsTabsLabel)}">
      <a href="${prefix}/manual/" class="docs-top-tab${docSection === "manual" ? " active" : ""}">${escapeHtml(c.manual)}</a>
      <a href="${prefix}/protocol/" class="docs-top-tab${docSection === "protocol" ? " active" : ""}">${escapeHtml(c.protocol)}</a>
      <a href="${prefix}/develop/" class="docs-top-tab${docSection === "develop" ? " active" : ""}">${escapeHtml(c.develop)}</a>
    </div>`
    : "";

  const searchTrigger = isDocs && isMultiPage
    ? `<button type="button" class="docs-search-trigger" id="cmdkTrigger" aria-label="${escapeHtml(c.searchLabel)}">
      <span class="docs-search-trigger-left">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        <span class="docs-search-trigger-text">${escapeHtml(c.searchTrigger)}</span>
      </span>
      <span class="kbd-pill">⌘K</span>
    </button>`
    : "";

  return `<header class="topbar">
  <div class="topbar-left">
    <div class="brand-group">
      <a href="${homeHref}" class="brand-wordmark" aria-label="${escapeHtml(c.homeLabel)}"><img class="brand-wordmark-icon" src="${ogIconUrl}" alt="" width="26" height="26" decoding="async" /><span class="brand-wordmark-text">MaaPetit</span></a>
      ${isDocs ? `<a href="${prefix}/" class="docs-brand-badge">${escapeHtml(c.docs)}</a>` : ""}
    </div>
    ${docsTabs}
  </div>
  <nav class="topbar-nav" aria-label="${escapeHtml(c.navLabel)}">
    ${searchTrigger}
    ${isDocs ? `<a href="${homeHref}" class="nav-link">${NAV_ICONS.home}<span class="nav-link-label">${escapeHtml(c.home)}</span></a>` : `<a href="${docsEntryHref}" class="nav-link">${NAV_ICONS.docs}<span class="nav-link-label">${escapeHtml(c.docs)}</span></a>`}
    <div class="qq-trigger-wrap" id="qqWrap">
      <button type="button" class="nav-link" id="qqBtn" aria-expanded="false">${NAV_ICONS.qq}<span class="nav-link-label">${escapeHtml(c.qqGroup)}</span></button>
      <div class="qq-popover" role="menu">
        <a href="${qqChatUrl}" class="qq-item" target="_blank" rel="noopener noreferrer">
          <div>
            <div class="qq-item-title">${escapeHtml(c.qqChatTitle)}</div>
            <div class="qq-item-sub">1129074063</div>
          </div>
          <span class="qq-arrow">↗</span>
        </a>
        <a href="${qqDevUrl}" class="qq-item" target="_blank" rel="noopener noreferrer">
          <div>
            <div class="qq-item-title">${escapeHtml(c.qqDevTitle)}</div>
            <div class="qq-item-sub">${escapeHtml(c.qqDevSub)}</div>
          </div>
          <span class="qq-arrow">↗</span>
        </a>
      </div>
    </div>
    <a href="${repo}" class="nav-link" target="_blank" rel="noopener noreferrer">${NAV_ICONS.github}<span class="nav-link-label">GitHub</span></a>
    <span class="topbar-divider" aria-hidden="true"></span>
    <div class="topbar-controls">
      <a href="${escapeHtml(altLangHref)}" class="lang-switch" data-lang="${isEnLang ? "en" : "zh"}" aria-label="${escapeHtml(langSwitchLabel)}" title="${escapeHtml(langSwitchLabel)}">
        <span class="lang-thumb" aria-hidden="true"></span>
        <span class="lang-opt" data-opt="zh">中</span>
        <span class="lang-opt" data-opt="en">EN</span>
      </a>
      ${DN_SWITCH_HTML(c)}
    </div>
    <button type="button" class="mobile-menu-btn" id="mobileMenuBtn" aria-label="${escapeHtml(c.menuOpen)}" aria-expanded="false">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
        <line x1="4" y1="7" x2="20" y2="7"/>
        <line x1="4" y1="12" x2="20" y2="12"/>
        <line x1="4" y1="17" x2="20" y2="17"/>
      </svg>
    </button>
  </nav>
</header>
<div class="mobile-drawer" id="mobileDrawer" aria-hidden="true">
  <div class="mobile-drawer-links">
    ${isDocs ? `<a href="${homeHref}" class="mobile-drawer-link"><span>${escapeHtml(c.drawerHome)}</span><span style="opacity:.5">↗</span></a>` : `<a href="${docsEntryHref}" class="mobile-drawer-link"><span>${escapeHtml(c.drawerDocs)}</span><span style="opacity:.5">↗</span></a>`}
    <a href="${repo}" class="mobile-drawer-link" target="_blank" rel="noopener noreferrer"><span>${escapeHtml(c.drawerGithub)}</span><span style="opacity:.5">↗</span></a>
  </div>
  <div class="mobile-drawer-qq">
    <a href="${qqChatUrl}" class="footer-qq-card" target="_blank" rel="noopener noreferrer">
      <div>
        <div class="qq-item-title">${escapeHtml(c.qqChatTitle)}</div>
        <div class="qq-item-sub">1129074063</div>
      </div>
      <span class="qq-arrow">↗</span>
    </a>
    <a href="${qqDevUrl}" class="footer-qq-card" target="_blank" rel="noopener noreferrer">
      <div>
        <div class="qq-item-title">${escapeHtml(c.qqDevTitle)}</div>
        <div class="qq-item-sub">1136899996</div>
      </div>
      <span class="qq-arrow">↗</span>
    </a>
  </div>
</div>`;
};

const footer = (lang = "zh-CN") => {
  const c = getCopy(lang);
  const isEn = lang === "en";
  const prefix = isEn ? enPrefix : zhPrefix;
  const projectDocLinks = isMultiPage
    ? isEn
      ? `<li><a href="${prefix}/manual/">${escapeHtml(c.manual)}</a></li><li><a href="${prefix}/develop/">${escapeHtml(c.develop)}</a></li><li><a href="${prefix}/protocol/">${escapeHtml(c.protocol)}</a></li><li><a href="${zhPrefix}/">${escapeHtml(c.zhDocs)}</a></li>`
      : `<li><a href="${prefix}/manual/">${escapeHtml(c.zhManual)}</a></li><li><a href="${prefix}/develop/">${escapeHtml(c.develop)}</a></li><li><a href="${prefix}/protocol/">${escapeHtml(c.protocol)}</a></li><li><a href="${enPrefix}/">${escapeHtml(c.enDocs)}</a></li>`
    : `<li><a href="/manual/">${escapeHtml(c.zhManual)}</a></li><li><a href="/manual/en/">${escapeHtml(c.enDocs)}</a></li>`;
  return `<footer class="site-footer">
  <div class="footer-inner">
    <div class="footer-grid">
      <div>
        <div class="footer-brand-head">
          <img src="${ogIconUrl}" alt="MaaPetit" width="34" height="34" loading="lazy" decoding="async" />
          <span>MaaPetit</span>
        </div>
        <p class="footer-desc">${escapeHtml(c.tagline)}</p>
        <p class="footer-credits">${c.credits}</p>
      </div>
      <div>
        <div class="footer-col-title">${escapeHtml(c.communityTitle)}</div>
        <div class="footer-qq-list">
          <a href="${qqChatUrl}" class="footer-qq-card" target="_blank" rel="noopener noreferrer">
            <div>
              <div class="qq-item-title">${escapeHtml(c.qqChatTitle)}</div>
              <div class="qq-item-sub">1129074063</div>
            </div>
            <span class="qq-arrow">↗</span>
          </a>
          <a href="${qqDevUrl}" class="footer-qq-card" target="_blank" rel="noopener noreferrer">
            <div>
              <div class="qq-item-title">${escapeHtml(c.qqDevTitle)}</div>
              <div class="qq-item-sub">${escapeHtml(c.qqDevSub)}</div>
            </div>
            <span class="qq-arrow">↗</span>
          </a>
        </div>
      </div>
      <div>
        <div class="footer-col-title">${escapeHtml(c.projectTitle)}</div>
        <ul class="footer-links">
          <li><a href="${repo}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.source)}</a></li>
          <li><a href="${releasesUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.releases)}</a></li>
          <li><a href="${repo}/issues" target="_blank" rel="noopener noreferrer">${escapeHtml(c.issues)}</a></li>
          ${projectDocLinks}
        </ul>
      </div>
      <div>
        <div class="footer-col-title">${escapeHtml(c.linksTitle)}</div>
        <ul class="footer-links">
          <li><a href="https://github.com/MaaXYZ/MaaFramework" target="_blank" rel="noopener noreferrer">MaaFramework</a></li>
          <li><a href="https://github.com/MistEO/MXU" target="_blank" rel="noopener noreferrer">MXU</a></li>
          <li><a href="https://maanikki.cn/" target="_blank" rel="noopener noreferrer">MaaNikki</a></li>
          <li><a href="https://maaend.com/" target="_blank" rel="noopener noreferrer">MaaEnd</a></li>
          <li><a href="${mirrorUrl}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.mirror)}</a></li>
        </ul>
      </div>
    </div>
    <div class="footer-legal">${escapeHtml(c.footerNote)}</div>
  </div>
</footer>`;
};

const globalOverlays = (lang = "zh-CN") => {
  const c = getCopy(lang);
  return `<div id="washCurtain" class="theme-wash-curtain" aria-hidden="true"></div>
<div id="toast" class="toast" role="status" aria-live="polite" aria-atomic="true"></div>
<div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="${escapeHtml(c.lbTitle)}">
  <div class="lightbox-inner">
    <img id="lightboxImg" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="${escapeHtml(c.lbTitle)}" />
    <div class="lightbox-bar">
      <button type="button" class="lightbox-nav" id="lbPrev" aria-label="${escapeHtml(c.lbPrev)}">‹</button>
      <span id="lbTitle">${escapeHtml(c.lbTitle)}</span>
      <span id="lbCount" style="font-family:var(--font-mono);opacity:.72">1 / 3</span>
      <button type="button" class="lightbox-nav" id="lbNext" aria-label="${escapeHtml(c.lbNext)}">›</button>
    </div>
  </div>
</div>`;
};

const homeLanguage = await esbuildTransform(await readFile(path.join(root, "src", "home-language.js"), "utf8"), {
  loader: "js", minify: true, target: ["es2020"], format: "iife",
});

const antiFlash = `(function(){var dark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.dataset.theme=dark?'night':'day';var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute('content',dark?'#0B172B':'#FBF8F1')})()`;

const assetUrl = (name) => imageUrlMap.get(`/assets/${name}`) || `/assets/${name}`;
const heroBgDayUrl = assetUrl("hero-bg-day.jpg");
const heroBgNightUrl = assetUrl("hero-bg-night.jpg");

const shell = (title, description, url, body, pageType = "home", lang = "zh-CN", opts = {}) => `<!doctype html>
<html lang="${lang}" data-theme="day">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><meta name="description" content="${escapeHtml(description)}">
<meta name="theme-color" content="#FBF8F1">
<meta property="og:title" content="${escapeHtml(title)}"><meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${siteOrigin}${ogIconUrl}"><meta property="og:url" content="${siteOrigin}${url}">
<link rel="canonical" href="${siteOrigin}${url}"><link rel="icon" href="${faviconUrl}" type="image/png"><link rel="apple-touch-icon" href="${ogIconUrl}">
<script>${pageType === "home" && lang === "zh-CN" ? homeLanguage.code : ""}${antiFlash}</script>
${pageType === "home" ? `<link rel="preload" as="image" href="${heroBgDayUrl}" media="(prefers-color-scheme: light)" fetchpriority="high"><link rel="preload" as="image" href="${heroBgNightUrl}" media="(prefers-color-scheme: dark)" fetchpriority="high">` : ""}<link rel="stylesheet" href="${stylesUrl}"><script src="${appUrl}" defer></script>
</head>
<body data-page="${pageType}">${globalOverlays(lang)}${topbar(pageType, lang, opts)}${body}${pageType === "docs" ? "" : footer(lang)}</body>
</html>`;

// ---- Markdown document parser factory (1:1 Component 06 editorial classes)
function renderMarkdownDoc(raw, { lang, currentRepoRel, fileToUrl }) {
  const c = getCopy(lang);
  const toc = [];
  const usedIds = new Map();
  const overviewLightUrl = assetUrl("overview-light.png");
  const overviewDarkUrl = assetUrl("overview-dark.png");
  const overviewLightSize = imageSizeMap.get("/assets/overview-light.png");
  const overviewDarkSize = imageSizeMap.get("/assets/overview-dark.png");
  const overviewSize = overviewLightSize && overviewLightSize.width === overviewDarkSize?.width
    && overviewLightSize.height === overviewDarkSize.height ? overviewLightSize : null;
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
          return `<h${depth} id="${escapeHtml(id)}"><span>${content}</span><button type="button" class="docs-anchor-btn" aria-label="${escapeHtml(c.copyAnchor)}" title="${escapeHtml(c.copyAnchor)}" data-copy-anchor="#${escapeHtml(id)}">#</button></h${depth}>\n`;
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
            target = `${resolved === "README.en.md" ? "/en/" : "/?lang=zh"}${hashPart}`;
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
        let imgSize = null;
        if (trimmed && !/^(?:https?:|\/(?!\/))/i.test(trimmed)) {
          const { pathPart, queryPart } = splitHref(trimmed);
          const resolved = resolveRepoRel(currentRepoRel, pathPart);
          if (resolved === null) return escapeHtml(text || "");
          const imgMatch = resolved.match(/^docs\/images\/(.+)$/i);
          if (imgMatch) {
            const origAsset = `/assets/${imgMatch[1]}`;
            imgHref = `${imageUrlMap.get(origAsset) || origAsset}${queryPart}`;
            imgSize = imageSizeMap.get(origAsset);
          } else if (resolved) {
            imgHref = `${repo}/raw/main/${resolved}${queryPart}`;
          }
        }
        const isOverviewShot = /(?:^|\/)overview-(?:light|dark)(?:\.[0-9a-f]{8})?\.(?:png|webp)(?:[?#].*)?$/i.test(imgHref);
        const themeAttrs = isOverviewShot
          ? ` data-src-day="${escapeHtml(overviewLightUrl)}" data-src-night="${escapeHtml(overviewDarkUrl)}"`
          : "";
        const size = isOverviewShot ? overviewSize : imgSize;
        const sizeAttrs = size ? ` width="${size.width}" height="${size.height}"` : "";
        const safeHref = escapeHtml(imgHref);
        const safeText = escapeHtml(text || "");
        return `<figure class="docs-figure"><img src="${safeHref}"${themeAttrs} alt="${safeText}"${sizeAttrs} loading="lazy" decoding="async"${imgTitle ? ` title="${escapeHtml(imgTitle)}"` : ""}></figure>`;
      },
      table(token) {
        const rawTable = parser.Renderer.prototype.table.call(this, token).replace("<table>", '<table class="docs-table">');
        return `<div class="docs-table-wrap">${rawTable}</div>`;
      },
    },
  });

  const html = parser
    .parse(raw)
    .replace(/^\s*<h1\b[^>]*>[\s\S]*?<\/h1>\s*/i, "")
    .replace(/<p>\s*(<figure class="docs-figure">[\s\S]*?<\/figure>)\s*<\/p>/g, "$1");
  return { html, toc };
}

// ---- Homepage
const versionTag = snapshot?.tag_name || upstreamMeta?.release || "v0.2.6-beta.1";
const homeTemplate = (await readFile(path.join(root, "src", "home.html"), "utf8"))
  .replaceAll("/assets/icon.png", ogIconUrl)
  .replaceAll("{{VERSION}}", escapeHtml(versionTag))
  .replaceAll("{{DOWNLOAD_WIN_X64}}", escapeHtml(findPlatformUrl("win-x64")))
  .replaceAll("{{DOWNLOAD_WIN_ARM64}}", escapeHtml(findPlatformUrl("win-arm64")))
  .replaceAll("{{ASSET_CONST_FLOWER}}", escapeHtml(assetUrl("constellation-flower.png")))
  .replaceAll("{{ASSET_CONST_FISH}}", escapeHtml(assetUrl("constellation-fish.png")))
  .replaceAll("{{ASSET_CONST_STAR}}", escapeHtml(assetUrl("constellation-star.png")))
  .replaceAll("{{ASSET_CLOUD_ROD}}", escapeHtml(assetUrl("cloud-rod.png")))
  .replaceAll("{{ASSET_CLOUD_AXE}}", escapeHtml(assetUrl("cloud-axe.png")))
  .replaceAll("{{ASSET_CLOUD_SHOVEL}}", escapeHtml(assetUrl("cloud-shovel.png")))
  .replaceAll("{{ASSET_HERO_BG_DAY}}", escapeHtml(heroBgDayUrl))
  .replaceAll("{{ASSET_HERO_BG_NIGHT}}", escapeHtml(heroBgNightUrl));

const sitemapUrls = [];
for (const lang of ["zh-CN", "en"]) {
  const c = getCopy(lang).homePage;
  const isEn = lang === "en";
  const url = isEn ? "/en/" : "/";
  const prefix = isEn ? enPrefix : zhPrefix;
  const featureUrl = (slug, zhAnchor, enAnchor) => isMultiPage
    ? slugToUrl(prefix, `manual/features/${slug}`)
    : `${prefix}/#${isEn ? enAnchor : zhAnchor}`;
  const tabs = [
    {
      title: c.fishingTitle,
      summary: c.fishingSummary,
      docLabel: c.fishingGuide,
      docHref: featureUrl("fishing", "自动钓鱼", "auto-fishing"),
      items: [
        { title: c.coastalTitle, desc: c.coastalDesc, src: assetUrl("fishing-coastal.png") },
        {
          title: c.overviewTitle,
          desc: c.overviewDesc,
          srcDay: assetUrl("overview-light.png"),
          srcNight: assetUrl("overview-dark.png"),
        },
        { title: c.queueTitle, desc: c.queueDesc, src: assetUrl("add-task.png") },
      ],
    },
    {
      title: c.toolsTitle,
      summary: c.toolsSummary,
      docLabel: c.toolsGuide,
      docHref: featureUrl("workbenches", "内置规划工作台", "built-in-planning-workbenches"),
      items: [
        { title: c.cropsTitle, desc: c.cropsDesc, src: assetUrl("crop-workbench.png") },
        { title: c.compostTitle, desc: c.compostDesc, src: assetUrl("crop-fertilizer.png") },
        { title: c.flowersTitle, desc: c.flowersDesc, src: assetUrl("flower-workbench.png") },
        { title: c.recipesTitle, desc: c.recipesDesc, src: assetUrl("cooking-workbench.png") },
        { title: c.pantryTitle, desc: c.pantryDesc, src: assetUrl("cooking-pantry.png") },
      ],
    },
    {
      title: c.assistTitle,
      summary: c.assistSummary,
      docLabel: c.assistGuide,
      docHref: featureUrl("resident-assist", "常驻辅助", "resident-assist"),
      items: [
        { title: c.helpersTitle, desc: c.helpersDesc, src: assetUrl("resident-assist.png") },
        {
          title: c.themesTitle,
          desc: c.themesDesc,
          srcDay: assetUrl("overview-dark.png"),
          srcNight: assetUrl("overview-light.png"),
        },
      ],
    },
  ];

  const values = { ...c, fishingHref: tabs[0].docHref, coastalSrc: tabs[0].items[0].src };
  const homeData = {
    tabs,
    downloads: { "win-x64": c.downloadX64, "win-arm64": c.downloadArm },
    device: c.device,
    meteors: c.meteors,
    birds: c.birds,
    loadError: c.loadError,
  };
  const body = homeTemplate.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (key === "HOME_DATA") return jsonForScript(homeData);
    if (!Object.hasOwn(values, key)) throw new Error(`Unknown homepage placeholder: ${key}`);
    return escapeHtml(values[key]);
  });
  const outPath = urlToOutPath(url);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, shell(c.pageTitle, c.description, url, body, "home", lang));
  sitemapUrls.push(url);
}

// ---- Build documentation (Component 06 1:1 multi-page OR legacy single-page fallback)
let summaryLog = "";

const renderCmdkModal = (c, searchUrl, pageCount) => `<div class="cmdk-overlay" id="cmdkOverlay" aria-hidden="true" data-search-index="${escapeHtml(searchUrl)}">
  <div class="cmdk-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(c.searchLabel)}">
    <div class="cmdk-input-row">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--ink-muted);flex-shrink:0" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <input type="text" class="cmdk-input" id="cmdkInput" placeholder="${escapeHtml(c.cmdkPlaceholder)}" autocomplete="off" />
      <span class="kbd-pill">Esc</span>
    </div>
    <div class="cmdk-results" id="cmdkResults"></div>
    <div class="cmdk-foot">
      <div class="cmdk-hints">
        <span><span class="kbd-pill">↑</span> <span class="kbd-pill">↓</span> ${escapeHtml(c.cmdkSwitch)}</span>
        <span><span class="kbd-pill">↵</span> ${escapeHtml(c.cmdkOpen)}</span>
      </div>
      <span id="cmdkCount">${pageCount}</span>
    </div>
  </div>
</div>`;

function renderSidebarToggle(c) {
  return `<button type="button" class="docs-sidebar-toggle" id="docsSidebarToggle" aria-controls="docsSidebar" aria-expanded="true" aria-label="${escapeHtml(c.toggleSidebar)}" title="${escapeHtml(c.toggleSidebar)}">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16"/><path class="docs-toggle-arrow" d="m16.5 9-3 3 3 3"/>
    </svg>
  </button>`;
}

function renderDocsActions(c) {
  const label = escapeHtml(c.backTop);
  return `<div class="docs-actions">
  <button type="button" id="docsBackTopBtn" aria-label="${label}" title="${label}" hidden>
    <svg class="docs-progress-ring" viewBox="0 0 46 46" fill="none" stroke-width="2.5" aria-hidden="true">
      <circle cx="23" cy="23" r="21.5" stroke="var(--accent-secondary-border)"/>
      <circle id="docsReadingProgress" cx="23" cy="23" r="21.5" pathLength="100" stroke="var(--seg-indicator)" stroke-linecap="round" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90 23 23)"/>
    </svg>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14M12 20V8m-6 6 6-6 6 6"/></svg>
  </button>
  <button type="button" id="docsMobileFab" aria-controls="docsSidebar" aria-expanded="false" aria-label="${escapeHtml(c.tocFab)}">
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h8M4 6h.1M4 12h.1M4 18h.1"/></svg>
  </button>
</div>`;
}

function renderSidebarTree(locale, currentSlug) {
  const locMeta = navData.locales[locale];
  const lang = locMeta.htmlLang || (locale === "en-us" ? "en" : "zh-CN");
  const c = getCopy(lang);
  const prefix = locMeta.urlPrefix.replace(/\/+$/, "");

  const renderItem = (item) => {
    const href = slugToUrl(prefix, item.slug);
    const title = item.title?.[locale] || item.slug;
    const isCurrent = item.slug === currentSlug;
    const curCls = isCurrent ? " active" : "";
    const curAttr = isCurrent ? ' aria-current="page"' : "";
    if (!item.children?.length) {
      return `<a class="docs-nav-item${curCls}" href="${escapeHtml(href)}"${curAttr}>${escapeHtml(title)}</a>`;
    }
    const childHtml = item.children.map(renderItem).join("");
    return `<div class="docs-branch open" data-branch="${escapeHtml(item.slug)}">
      <div class="docs-branch-row">
        <button type="button" class="docs-branch-toggle" data-toggle-branch="${escapeHtml(item.slug)}" aria-label="${escapeHtml(c.toggleBranch)}">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
        <a class="docs-nav-item${curCls}" href="${escapeHtml(href)}"${curAttr}>${escapeHtml(title)}</a>
      </div>
      <div class="docs-branch-children">${childHtml}</div>
    </div>`;
  };

  const overviewCls = currentSlug === "" ? " active" : "";
  const overviewAttr = currentSlug === "" ? ' aria-current="page"' : "";
  const groupsHtml = navData.sections
    .map((group) => {
      const groupTitle = group.title?.[locale] || group.id;
      const itemsHtml = (group.items || []).map(renderItem).join("");
      return `<div class="docs-nav-group">
        <div class="docs-nav-group-title">${escapeHtml(groupTitle)}</div>
        <div class="docs-nav-list">${itemsHtml}</div>
      </div>`;
    })
    .join("");

  return `<nav class="docs-nav-tree" id="docsNavTree" aria-label="${escapeHtml(c.tocLabel)}">
    <div class="docs-nav-list">
      <a class="docs-nav-item${overviewCls}" href="${escapeHtml(slugToUrl(prefix, ""))}"${overviewAttr}>${escapeHtml(c.docsOverview)}</a>
    </div>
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

      const tocLinksHtml = toc
        .map(
          (item, i) =>
            `<a class="docs-toc-link depth-${item.depth}${i === 0 ? " active" : ""}" href="#${escapeHtml(item.id)}">${item.content}</a>`,
        )
        .join("");

      const inlineToc = toc.length > 0
        ? `<div class="docs-inline-toc" id="docsInlineToc">
          <button type="button" class="docs-inline-toc-btn" id="docsInlineTocBtn">
            <span>${escapeHtml(c.onThisPage)}</span>
            <svg class="docs-inline-toc-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="transition:transform 200ms ease" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <div class="docs-inline-toc-list" id="docsInlineTocList">${tocLinksHtml}</div>
        </div>`
        : "";

      const crumbs = [];
      if (page.slug === "") {
        crumbs.push(`<span class="crumb-current" aria-current="page">${escapeHtml(c.docsRoot)}</span>`);
      } else {
        crumbs.push(`<a href="${escapeHtml(slugToUrl(prefix, ""))}">${escapeHtml(c.docsRoot)}</a>`);
        const groupUrl = slugToUrl(prefix, page.sectionId);
        if (page.slug === page.sectionId) {
          crumbs.push("<span>/</span>", `<span class="crumb-current" aria-current="page">${escapeHtml(page.sectionTitle)}</span>`);
        } else {
          crumbs.push("<span>/</span>", `<a href="${escapeHtml(groupUrl)}">${escapeHtml(page.sectionTitle)}</a>`);
          if (page.parent && page.parent.slug !== page.sectionId) {
            crumbs.push("<span>/</span>", `<a href="${escapeHtml(slugToUrl(prefix, page.parent.slug))}">${escapeHtml(page.parent.title)}</a>`);
          }
          crumbs.push("<span>/</span>", `<span class="crumb-current" aria-current="page">${escapeHtml(page.title)}</span>`);
        }
      }
      const breadcrumbHtml = `<nav class="docs-breadcrumb" aria-label="${escapeHtml(c.breadcrumbLabel)}">${crumbs.join("")}</nav>`;

      const prev = idx > 0 ? orderedPages[idx - 1] : null;
      const next = idx + 1 < orderedPages.length ? orderedPages[idx + 1] : null;
      const prevBtn = prev
        ? `<a class="docs-pager-btn prev" href="${escapeHtml(slugToUrl(prefix, prev.slug))}"><span class="docs-pager-orb" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg></span><span class="docs-pager-meta"><span class="docs-pager-label">${escapeHtml(c.prevPage)} · ${escapeHtml(prev.sectionTitle)}</span><span class="docs-pager-title">${escapeHtml(prev.title)}</span></span></a>`
        : "<div></div>";
      const nextBtn = next
        ? `<a class="docs-pager-btn next" href="${escapeHtml(slugToUrl(prefix, next.slug))}"><span class="docs-pager-meta"><span class="docs-pager-label">${escapeHtml(c.nextPage)} · ${escapeHtml(next.sectionTitle)}</span><span class="docs-pager-title">${escapeHtml(next.title)}</span></span><span class="docs-pager-orb" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg></span></a>`
        : "<div></div>";
      const editUrl = `${repo}/blob/main/${currentRepoRel}`;

      const body = `<div id="docsView" class="docs-view">
  <div class="docs-sidebar-backdrop" id="docsSidebarBackdrop"></div>
  <div class="docs-shell">
    ${renderSidebarToggle(c)}
    <aside class="docs-sidebar" id="docsSidebar" aria-label="${escapeHtml(c.tocLabel)}">
      <div class="docs-sidebar-mobile-close">
        <span>${escapeHtml(c.tocLabel)}</span>
        <button type="button" id="docsSidebarCloseBtn" aria-label="${escapeHtml(c.tocClose)}" style="padding:4px 8px;font-size:18px;color:var(--ink-muted)">×</button>
      </div>
      <div class="docs-sidebar-head">
        <div class="docs-filter-box">
          <span class="docs-filter-icon" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          </span>
          <input type="text" class="docs-filter-input" id="docsFilterInput" placeholder="${escapeHtml(c.filterPlaceholder)}" autocomplete="off" />
          <span class="docs-filter-suffix">
            <span class="kbd-pill" id="docsFilterSlash">/</span>
            <button type="button" class="docs-filter-clear" id="docsFilterClear" aria-label="${escapeHtml(c.clearFilter)}">×</button>
          </span>
        </div>
      </div>
      ${renderSidebarTree(locale, page.slug)}
      <div class="docs-filter-empty" id="docsFilterEmpty" hidden>
        <div>${escapeHtml(c.emptyFilter)}</div>
        <button type="button" class="docs-filter-empty-btn" id="openCmdkFromEmpty">${escapeHtml(c.openCmdk)}</button>
      </div>
    </aside>
    <main id="main" class="docs-main">
      <article class="docs-article-wrap" id="docsArticle" tabindex="-1">
        ${breadcrumbHtml}
        <h1 class="docs-page-title">${escapeHtml(page.title)}</h1>
        ${page.description ? `<p class="docs-page-lead">${escapeHtml(page.description)}</p>` : ""}
        <div class="docs-meta-row">
          <span class="docs-meta-pill">${escapeHtml(page.sectionTitle)}</span>
          <span>${escapeHtml(versionTag)}</span>
          <span>·</span>
          <span>${escapeHtml(c.docsMetaUpdated)}</span>
        </div>
        ${inlineToc}
        <div class="docs-prose">${html}</div>
        <div class="docs-article-foot">
          <div class="docs-edit-row">
            <a href="${escapeHtml(editUrl)}" class="docs-edit-link" target="_blank" rel="noopener noreferrer">${escapeHtml(c.editOnGithub)} ↗</a>
            <span>${escapeHtml(c.docsFootNote)}</span>
          </div>
          <div class="docs-pager">${prevBtn}${nextBtn}</div>
        </div>
      </article>
    </main>
    <aside class="docs-toc" id="docsToc" aria-label="${escapeHtml(c.onThisPage)}">
      <div class="docs-toc-title">${escapeHtml(c.onThisPage)}</div>
      <div class="docs-toc-list" id="docsTocList">${tocLinksHtml}</div>
    </aside>
  </div>
</div>
${renderDocsActions(c)}
${renderCmdkModal(c, searchPlaceholder, `${orderedPages.length}${lang === "en" ? " docs" : " 篇文档"}`)}`;

      const pageTitle = `${page.title} · MaaPetit`;
      const outPath = urlToOutPath(url);
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(
        outPath,
        shell(pageTitle, page.description, url, body, "docs", lang, {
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
  await mkdir(path.join(output, "manual", "en"), { recursive: true });
  const emptyMap = new Map();
  async function buildLegacyManual({ file, outPath, url, title, description, lang }) {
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
    const tocLinksHtml = toc
      .map(
        (item, i) =>
          `<a class="docs-toc-link depth-${item.depth}${i === 0 ? " active" : ""}" href="#${escapeHtml(item.id)}">${item.content}</a>`,
      )
      .join("");
    const navLinksHtml = toc
      .map((item, i) => `<a class="docs-nav-item${i === 0 ? " active" : ""}" href="#${escapeHtml(item.id)}">${item.content}</a>`)
      .join("");
    const body = `<div id="docsView" class="docs-view">
  <div class="docs-sidebar-backdrop" id="docsSidebarBackdrop"></div>
  <div class="docs-shell">
    ${renderSidebarToggle(c)}
    <aside class="docs-sidebar" id="docsSidebar" aria-label="${escapeHtml(c.tocLabel)}">
      <div class="docs-sidebar-mobile-close">
        <span>${escapeHtml(c.tocLabel)}</span>
        <button type="button" id="docsSidebarCloseBtn" aria-label="${escapeHtml(c.tocClose)}" style="padding:4px 8px;font-size:18px;color:var(--ink-muted)">×</button>
      </div>
      <div class="docs-sidebar-head">
        <div class="docs-filter-box">
          <span class="docs-filter-icon" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          </span>
          <input type="text" class="docs-filter-input" id="docsFilterInput" placeholder="${escapeHtml(c.filterPlaceholder)}" autocomplete="off" />
          <span class="docs-filter-suffix">
            <span class="kbd-pill" id="docsFilterSlash">/</span>
            <button type="button" class="docs-filter-clear" id="docsFilterClear" aria-label="${escapeHtml(c.clearFilter)}">×</button>
          </span>
        </div>
      </div>
      <nav class="docs-nav-tree" id="docsNavTree" aria-label="${escapeHtml(c.tocLabel)}"><div class="docs-nav-list">${navLinksHtml}</div></nav>
      <div class="docs-filter-empty" id="docsFilterEmpty" hidden><div>${escapeHtml(c.emptyFilter)}</div></div>
    </aside>
    <main id="main" class="docs-main">
      <article class="docs-article-wrap" id="docsArticle" tabindex="-1">
        <h1 class="docs-page-title">${escapeHtml(title.replace(/ · MaaPetit$/, ""))}</h1>
        <p class="docs-page-lead">${escapeHtml(description)}</p>
        <div class="docs-prose">${html}</div>
      </article>
    </main>
    <aside class="docs-toc" id="docsToc" aria-label="${escapeHtml(c.onThisPage)}">
      <div class="docs-toc-title">${escapeHtml(c.onThisPage)}</div>
      <div class="docs-toc-list" id="docsTocList">${tocLinksHtml}</div>
    </aside>
  </div>
</div>
${renderDocsActions(c)}`;
    await writeFile(outPath, shell(title, description, url, body, "docs", lang));
    return toc.length;
  }

  const zhHeadings = await buildLegacyManual({
    file: "manual.md",
    outPath: path.join(output, "manual", "index.html"),
    url: "/manual/",
    title: "用户手册 · MaaPetit",
    description: "MaaPetit 使用说明：快速开始、日常领奖、自动钓鱼、常驻辅助、三大规划工作台与常见问题。",
    lang: "zh-CN",
  });
  const enHeadings = await buildLegacyManual({
    file: "manual.en.md",
    outPath: path.join(output, "manual", "en", "index.html"),
    url: "/manual/en/",
    title: "User Manual · MaaPetit",
    description: "MaaPetit user guide: Quick Start, Daily Claims, Auto-Fishing, Resident Assist, Built-in Workbenches, and FAQ.",
    lang: "en",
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
    `<main id="main" class="not-found"><div class="not-found-code">404</div><h1 class="not-found-title">没有找到这个页面</h1><p class="not-found-desc">请检查链接地址，或返回首页与文档中心。</p><div class="not-found-actions"><a class="not-found-primary" href="/">返回首页</a><a class="secondary-pill" href="${notFoundDocsHref}">查看文档</a></div></main>`,
    "not-found",
    "zh-CN",
  ),
);

// ---- Cloudflare Workers Static Assets _headers (immutable ONLY on content-hashed /assets/*)
await writeFile(
  path.join(output, "_headers"),
  `/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`,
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

console.log(`Built v3 homepage, ${summaryLog} -> ${path.relative(root, output)}`);
console.log(`Download: ${snapshot?.tag_name || "GitHub release list"}`);
