import { detectPlatform, selectRelease } from "./downloads.js";

const root = document.documentElement;
let isEn = root.lang === "en";
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const isNightTheme = () => {
  const t = root.dataset.theme;
  return t === "night" || t === "dark";
};
const syncThemeMeta = () => {
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", isNightTheme() ? "#0B172B" : "#FBF8F1");
};
const runIdle = (fn, timeout = 1200) => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fn, { timeout });
  else window.setTimeout(fn, Math.min(timeout, 600));
};

// Normalize legacy light/dark to day/night for 1:1 CSS parity
if (root.dataset.theme === "light") root.dataset.theme = "day";
else if (root.dataset.theme === "dark") root.dataset.theme = "night";
syncThemeMeta();

const toastEl = document.getElementById("toast");
let toastTimer = null;

function showToast(msg) {
  if (!toastEl || !msg) return;
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 2200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;opacity:0";
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

document.querySelectorAll("[data-copy-qq]").forEach((el) => {
  el.addEventListener("click", async (e) => {
    e.preventDefault();
    const num = el.dataset.copyQq || "";
    const label = el.dataset.copyLabel || (isEn ? "QQ Group" : "QQ 群");
    const ok = await copyText(num);
    if (ok) {
      showToast(isEn ? `Copied ${label}: ${num}` : `已复制 ${label}：${num}`);
    } else {
      showToast(isEn ? `Please copy manually: ${num}` : `请手动复制：${num}`);
    }
    if (el.closest("#mobileDrawer")) closeMobileDrawer();
  });
});

/* ========= 1. DAY/NIGHT TOGGLE + LOCKED SCHEME 7 SOFT BLUR BREATH ========= */
const colorSchemeQuery = matchMedia("(prefers-color-scheme: dark)");
let switching = false;
let targetTheme = root.dataset.theme;
let ensureOppositeSprites = () => {};

function applyThemeSwitch(next) {
  // Keep only the latest request while a transition is in progress.
  targetTheme = next;
  if (switching || next === root.dataset.theme) return;
  switching = true;
  ensureOppositeSprites(next);

  const update = () => {
    root.dataset.theme = next;
    syncThemeMeta();
    window.renderSkyNow?.();
    window.syncThemeAwareShot?.();
  };
  const finish = () => {
    root.classList.remove("vt-snap");
    switching = false;
    if (targetTheme !== next) applyThemeSwitch(targetTheme);
  };

  if (!reducedMotion.matches && typeof document.startViewTransition === "function") {
    root.classList.add("vt-snap");
    const vt = document.startViewTransition(update);
    vt.ready.catch(() => {});
    vt.finished.then(finish, finish);
  } else {
    update();
    const main = document.getElementById("main");
    if (!reducedMotion.matches && typeof main?.animate === "function") {
      const animation = main.animate(
        [
          { opacity: 0, filter: "blur(8px)", transform: "scale(1.025)" },
          { opacity: 1, filter: "blur(0px)", transform: "scale(1)" },
        ],
        { duration: 620, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
      animation.finished.then(finish, finish);
    } else {
      finish();
    }
  }
}

const themeToggleBtn = document.getElementById("themeToggle");
if (themeToggleBtn) {
  themeToggleBtn.addEventListener("pointerenter", () => ensureOppositeSprites(isNightTheme() ? "day" : "night"), { once: true, passive: true });
  themeToggleBtn.addEventListener("click", () => {
    applyThemeSwitch(targetTheme === "night" ? "day" : "night");
  });
}

const onSystemSchemeChange = (e) => {
  applyThemeSwitch(e.matches ? "night" : "day");
};
if (typeof colorSchemeQuery.addEventListener === "function") {
  colorSchemeQuery.addEventListener("change", onSystemSchemeChange);
} else if (typeof colorSchemeQuery.addListener === "function") {
  colorSchemeQuery.addListener(onSystemSchemeChange);
}
onSystemSchemeChange(colorSchemeQuery);

/* ========= 2. TOPBAR SCROLL PROGRESS, LOGO SCHEME E, SCROLL HINT & MOBILE DRAWER ========= */
const topbarEl = document.querySelector(".topbar");
const topbarBrandEl = document.querySelector(".brand-wordmark");
const topbarBrandIconEl = document.querySelector(".brand-wordmark-icon");
const topbarBrandTextEl = document.querySelector(".brand-wordmark-text");
const heroLockupEl = document.querySelector(".hero-title-lockup");
const qqWrap = document.getElementById("qqWrap");
const qqBtn = document.getElementById("qqBtn");
const mobileMenuBtn = document.getElementById("mobileMenuBtn");
const mobileDrawer = document.getElementById("mobileDrawer");

const mapRange = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));
const easeOutCubicLogo = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutQuadLogo = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

const docsBackTopBtn = document.getElementById("docsBackTopBtn");
const docsReadingProgress = document.getElementById("docsReadingProgress");
function updateDocsProgress() {
  const y = window.scrollY;
  const hidden = y <= 240;
  if (hidden && docsBackTopBtn.hidden) return;

  const distance = root.scrollHeight - root.clientHeight;
  const percent = !hidden && distance > 0 ? Math.min(100, 100 * y / distance) : 0;
  if (docsBackTopBtn.hidden !== hidden) docsBackTopBtn.hidden = hidden;
  docsReadingProgress.style.strokeDashoffset = (100 - percent).toFixed(2);
}
if (docsBackTopBtn) {
  window.addEventListener("resize", updateDocsProgress);
  if ("ResizeObserver" in window) new ResizeObserver(updateDocsProgress).observe(root);
}

let scrollTicking = false;
function updateTopbarProgress() {
  if (docsBackTopBtn) updateDocsProgress();
  if (!topbarEl) return;
  const p = Math.min(1, Math.max(0, window.scrollY / 220));
  topbarEl.style.setProperty("--topbar-p", p.toFixed(3));
  topbarEl.classList.toggle("is-scrolled", p > 0.35);

  if (document.body.dataset.page === "home" && topbarBrandEl && topbarBrandIconEl && topbarBrandTextEl) {
    if (reducedMotion.matches) {
      if (heroLockupEl) {
        heroLockupEl.style.opacity = "";
        heroLockupEl.style.transform = "";
      }
      topbarBrandEl.style.opacity = "1";
      topbarBrandEl.style.pointerEvents = "auto";
      topbarBrandIconEl.style.opacity = "1";
      topbarBrandIconEl.style.transform = "none";
      topbarBrandTextEl.style.opacity = "1";
      topbarBrandTextEl.style.transform = "none";
      topbarBrandTextEl.style.clipPath = "none";
    } else {
      const lp = Math.min(1, Math.max(0, window.scrollY / 360));
      if (heroLockupEl) {
        const heroOut = easeInOutQuadLogo(mapRange(lp, 0.08, 0.56));
        heroLockupEl.style.opacity = (1 - heroOut).toFixed(3);
        heroLockupEl.style.transform = `translateY(${(-18 * heroOut).toFixed(2)}px) scale(${(1 - 0.1 * heroOut).toFixed(3)})`;
      }
      const iconT = easeOutCubicLogo(mapRange(lp, 0.34, 0.64));
      const textT = easeOutCubicLogo(mapRange(lp, 0.50, 0.88));
      topbarBrandEl.style.opacity = iconT > 0.01 ? "1" : "0";
      topbarBrandEl.style.pointerEvents = iconT > 0.5 ? "auto" : "none";
      topbarBrandIconEl.style.opacity = iconT.toFixed(3);
      topbarBrandIconEl.style.transform = `scale(${(0.62 + 0.38 * iconT).toFixed(3)})`;
      topbarBrandTextEl.style.opacity = textT.toFixed(3);
      topbarBrandTextEl.style.transform = `translateX(${((1 - textT) * -10).toFixed(2)}px)`;
      topbarBrandTextEl.style.clipPath = `inset(0 ${((1 - textT) * 100).toFixed(1)}% 0 0)`;
    }
  }
  scrollTicking = false;
}
window.addEventListener("scroll", () => {
  if (!scrollTicking) {
    scrollTicking = true;
    requestAnimationFrame(updateTopbarProgress);
  }
}, { passive: true });
reducedMotion.addEventListener?.("change", updateTopbarProgress);
updateTopbarProgress();

const scrollHintLink = document.querySelector(".scroll-hint");
if (scrollHintLink) {
  scrollHintLink.addEventListener("click", (e) => {
    const featEl = document.getElementById("features");
    if (!featEl || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const isMobile = window.matchMedia("(max-width: 680px)").matches;
    const topbarH = topbarEl ? topbarEl.getBoundingClientRect().height : (isMobile ? 58 : 68);
    const featTop = featEl.getBoundingClientRect().top + window.scrollY;
    const desiredY = featTop - topbarH;
    let targetY = Math.max(0, desiredY);
    if (!isMobile) {
      const footerEl = document.querySelector(".site-footer");
      const footerTop = footerEl ? (footerEl.getBoundingClientRect().top + window.scrollY) : Infinity;
      const maxYWithoutFooter = footerTop - window.innerHeight;
      targetY = Math.max(0, Math.min(desiredY, maxYWithoutFooter));
    }
    if (location.hash !== scrollHintLink.hash) history.pushState(null, "", scrollHintLink.hash);
    featEl.focus({ preventScroll: true });
    window.scrollTo({ top: targetY, behavior: reducedMotion.matches ? "auto" : "smooth" });
  });
}

if (qqBtn && qqWrap) {
  qqBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = qqWrap.classList.toggle("open");
    qqBtn.setAttribute("aria-expanded", String(open));
  });
  qqWrap.querySelectorAll(".qq-item[href^='http']").forEach((a) => {
    a.addEventListener("click", () => {
      qqWrap.classList.remove("open");
      qqBtn.setAttribute("aria-expanded", "false");
    });
  });
}

function closeMobileDrawer() {
  if (!mobileDrawer || !mobileMenuBtn) return;
  mobileDrawer.classList.remove("open");
  mobileDrawer.setAttribute("aria-hidden", "true");
  mobileMenuBtn.setAttribute("aria-expanded", "false");
  topbarEl?.classList.remove("drawer-open");
}

if (mobileMenuBtn && mobileDrawer) {
  mobileMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = mobileDrawer.classList.toggle("open");
    mobileDrawer.setAttribute("aria-hidden", String(!open));
    mobileMenuBtn.setAttribute("aria-expanded", String(open));
    topbarEl?.classList.toggle("drawer-open", open);
  });
  mobileDrawer.querySelectorAll("a[href]").forEach((a) => {
    if (!a.hasAttribute("data-copy-qq")) a.addEventListener("click", closeMobileDrawer);
  });
}

/* ========= 3. COMPONENT 03: DOWNLOAD SPLIT BUTTON & DROPDOWN + GITHUB LIVE SYNC ========= */
const homeDataEl = document.getElementById("home-data");
let homeData = homeDataEl && JSON.parse(homeDataEl.textContent);
const dlWrap = document.getElementById("dlWrap");
const dlCaretBtn = document.getElementById("dlCaretBtn");
const dlMainBtn = document.getElementById("dlMainBtn");
const dlMainLabel = document.getElementById("dlMainLabel");
const dlMenu = document.getElementById("dlMenu");

let currentDownload;

function updateDownloadLabel() {
  if (!currentDownload) {
    dlMainLabel.textContent = homeData.selectDownload;
    return;
  }
  const label = currentDownload.firstElementChild.textContent;
  const template = currentDownload.href ? homeData.download : homeData.unsupported;
  dlMainLabel.textContent = template.replace("{platform}", label);
}

function closeDownloadMenu() {
  if (!dlWrap?.classList.contains("open")) return;
  if (dlMenu.contains(document.activeElement)) dlCaretBtn.focus({ preventScroll: true });
  dlWrap.classList.remove("open");
  dlMenu.inert = true;
  dlCaretBtn.setAttribute("aria-expanded", "false");
  window.removeEventListener("resize", closeDownloadMenu);
  window.removeEventListener("scroll", closeDownloadMenu);
}

if (dlWrap && dlCaretBtn && dlMainBtn && dlMainLabel && dlMenu) {
  const options = dlMenu.querySelectorAll("[data-dl-platform]");
  const toggleMenu = (e) => {
    e.preventDefault();
    if (dlWrap.classList.contains("open")) return closeDownloadMenu();

    const rect = dlWrap.getBoundingClientRect();
    const above = rect.top - topbarEl.getBoundingClientRect().bottom;
    const below = innerHeight - rect.bottom;
    dlMenu.classList.toggle("above", above > below);
    dlMenu.style.maxHeight = Math.max(above, below) - 16 + "px";
    dlMenu.scrollTop = 0;
    dlMenu.inert = false;
    dlWrap.classList.add("open");
    dlCaretBtn.setAttribute("aria-expanded", "true");
    window.addEventListener("resize", closeDownloadMenu);
    window.addEventListener("scroll", closeDownloadMenu, { passive: true });
  };
  dlCaretBtn.addEventListener("click", toggleMenu);
  dlMainBtn.addEventListener("click", (e) => {
    if (!dlMainBtn.dataset.dlPlatform) toggleMenu(e);
  });
  dlMenu.addEventListener("click", (e) => {
    if (e.target.closest("a[href]")) closeDownloadMenu();
  });

  for (const option of options) {
    const icon = dlMainBtn.querySelector("svg").cloneNode(true);
    icon.classList.add("dl-dl-icon");
    option.append(icon);
  }

  const setDownload = (link, url) => {
    if (url) {
      link.href = url;
      link.removeAttribute("aria-disabled");
    } else {
      link.removeAttribute("href");
      link.setAttribute("aria-disabled", "true");
    }
  };
  const updateMain = () => {
    if (currentDownload) setDownload(dlMainBtn, currentDownload.href);
    updateDownloadLabel();
  };
  detectPlatform(navigator).then((platform) => {
    if (!platform) return;
    currentDownload = dlMenu.querySelector(`[data-dl-platform="${platform}"]`);
    dlMainBtn.dataset.dlPlatform = platform;
    const tag = document.createElement("span");
    tag.className = "dl-option-tag";
    tag.textContent = homeData.device;
    currentDownload.firstElementChild.after(tag);
    dlMenu.prepend(currentDownload);
    updateMain();
  });

  // Idle-deferred live GitHub Releases sync (30-min localStorage cache)
  const GH_CACHE_KEY = "maapetit-gh-meta-v3";
  const buildTag = document.querySelector("[data-release-version]").textContent;
  const GH_TTL_MS = 30 * 60 * 1000;
  const applyReleaseMeta = (meta) => {
    if (!meta?.tag || !meta.urls) return;
    document.querySelectorAll("[data-release-version]").forEach((el) => {
      el.textContent = meta.tag;
    });
    for (const option of options) {
      setDownload(option, meta.urls[option.dataset.dlPlatform]);
    }
    updateMain();
  };

  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(GH_CACHE_KEY) || "null"); } catch { cached = null; }
  if (cached?.buildTag !== buildTag) cached = null;
  if (cached?.release) applyReleaseMeta(cached.release);

  const isFresh = cached && typeof cached.expiresAt === "number" && Date.now() < cached.expiresAt;
  if (!isFresh) {
    runIdle(async () => {
      try {
        const res = await fetch("https://api.github.com/repos/architect9331/MaaPetit/releases?per_page=10", {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (res.status === 403 || res.status === 429) {
          try {
            localStorage.setItem(GH_CACHE_KEY, JSON.stringify({ buildTag, release: cached?.release || null, expiresAt: Date.now() + GH_TTL_MS * 2 }));
          } catch {}
          return;
        }
        if (!res.ok) return;
        const selected = selectRelease(await res.json());
        if (!selected) return;
        const urls = {};
        for (const [platform, asset] of Object.entries(selected.downloads)) {
          urls[platform] = asset.browser_download_url;
        }
        const releaseMeta = { tag: selected.release.tag_name, urls };
        applyReleaseMeta(releaseMeta);
        try {
          localStorage.setItem(GH_CACHE_KEY, JSON.stringify({ buildTag, release: releaseMeta, expiresAt: Date.now() + GH_TTL_MS }));
        } catch {}
      } catch {}
    }, 1800);
  }
}

document.addEventListener("click", (e) => {
  if (dlWrap && !dlWrap.contains(e.target)) closeDownloadMenu();
  if (qqWrap && !qqWrap.contains(e.target)) {
    qqWrap.classList.remove("open");
    qqBtn?.setAttribute("aria-expanded", "false");
  }
  if (mobileDrawer && mobileMenuBtn && !mobileDrawer.contains(e.target) && !mobileMenuBtn.contains(e.target)) {
    closeMobileDrawer();
  }
});

/* ========= 4. COMPONENT 02: UNIFIED HIDPI HERO SKY ENGINE (1:1 PROTOTYPE + PERF GUARDS) ========= */
(function initSkyEngine() {
  const canvas = document.getElementById("skyCanvas");
  const heroEl = document.getElementById("top");
  const heroSky = document.getElementById("heroSky");
  const bgDay = document.getElementById("bgDay");
  const bgNight = document.getElementById("bgNight");
  if (!canvas || !heroEl || !heroSky) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const OFF_SIZE = 360;
  const offCanvas = document.createElement("canvas");
  offCanvas.width = OFF_SIZE;
  offCanvas.height = OFF_SIZE;
  const offCtx = offCanvas.getContext("2d");

  const C_OFF_W = 440;
  const C_OFF_H = 330;
  const cloudOff = document.createElement("canvas");
  cloudOff.width = C_OFF_W;
  cloudOff.height = C_OFF_H;
  const cloudOffCtx = cloudOff.getContext("2d");

  function createLazyImage(src) {
    const img = new Image();
    img.decoding = "async";
    img._lazySrc = src || "";
    img._started = false;
    return img;
  }
  function loadLazyImage(img) {
    if (!img || img._started || !img._lazySrc) return;
    img._started = true;
    img.src = img._lazySrc;
  }

  const CONSTELLATION_DEFS = [
    {
      key: "flower",
      ratio: 1,
      img: createLazyImage(heroSky.dataset.constFlower),
      nodes: [
        [0.498, 0.412, 1.0], [0.488, 0.145, 1.0], [0.394, 0.289, 0.65],
        [0.236, 0.342, 1.0], [0.343, 0.625, 1.0], [0.400, 0.867, 1.0],
        [0.680, 0.734, 0.72], [0.676, 0.610, 1.0], [0.680, 0.460, 0.62],
        [0.761, 0.312, 1.0], [0.612, 0.256, 0.65],
      ],
      edges: [
        [0, 1], [1, 2], [2, 3], [3, 0], [3, 4], [4, 0], [4, 5],
        [5, 6], [6, 7], [7, 0], [7, 8], [8, 9], [9, 0], [9, 10], [10, 1],
      ],
    },
    {
      key: "fish",
      ratio: 4 / 3,
      img: createLazyImage(heroSky.dataset.constFish),
      nodes: [
        [0.200, 0.535, 1.0], [0.275, 0.411, 0.65], [0.354, 0.526, 0.75],
        [0.328, 0.662, 0.82], [0.419, 0.800, 0.65], [0.508, 0.503, 1.1],
        [0.437, 0.344, 0.85], [0.443, 0.256, 0.65], [0.555, 0.654, 0.82],
        [0.694, 0.552, 0.95], [0.831, 0.402, 0.85], [0.804, 0.720, 0.78],
      ],
      edges: [
        [0, 1], [1, 2], [2, 3], [3, 4], [2, 5], [5, 6], [6, 7],
        [5, 8], [5, 9], [9, 10], [9, 11],
      ],
    },
    {
      key: "star",
      ratio: 1,
      img: createLazyImage(heroSky.dataset.constStar),
      nodes: [
        [0.500, 0.146, 1.1], [0.399, 0.382, 0.75], [0.152, 0.402, 1.05],
        [0.341, 0.568, 0.75], [0.281, 0.822, 1.05], [0.500, 0.681, 0.75],
        [0.719, 0.822, 1.05], [0.659, 0.568, 0.75], [0.848, 0.402, 1.05],
        [0.601, 0.382, 0.75], [0.484, 0.486, 0.62],
      ],
      edges: [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9], [9, 0],
        [1, 10], [10, 9], [3, 10], [10, 7], [5, 10],
      ],
    },
  ];

  const CLOUD_ASSETS = [
    { key: "rod", img: createLazyImage(heroSky.dataset.cloudRod), baseScale: 1.04, speed: 12.5, laneY: 0.17, depth: 1.0 },
    { key: "axe", img: createLazyImage(heroSky.dataset.cloudAxe), baseScale: 0.92, speed: 9.2, laneY: 0.25, depth: 0.76 },
    { key: "shovel", img: createLazyImage(heroSky.dataset.cloudShovel), baseScale: 0.84, speed: 15.6, laneY: 0.34, depth: 1.18 },
  ];

  const loadThemeSprites = (theme) => {
    if (theme === "night" || theme === "dark") {
      CONSTELLATION_DEFS.forEach((d) => loadLazyImage(d.img));
    } else {
      CLOUD_ASSETS.forEach((c) => loadLazyImage(c.img));
    }
  };
  ensureOppositeSprites = loadThemeSprites;
  // Defer active-theme sprite loading until idle so hero background LCP paints first
  runIdle(() => loadThemeSprites(isNightTheme() ? "night" : "day"), 250);

  let W = 0, H = 0, dpr = 1;
  let stars = [];
  let meadowFluff = [];

  function seedStarfield() {
    const count = W < 680 ? 52 : 84;
    const palette = ["#FFFDF5", "#FFE9A8", "#B8DEFF", "#FFF4D2"];
    stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        x: Math.random() * W,
        y: (0.04 + Math.random() * 0.56) * H,
        r: 0.7 + Math.random() * 1.55,
        phase: Math.random() * Math.PI * 2,
        speed: 0.9 + Math.random() * 2.1,
        color: palette[i % palette.length],
        fourPoint: i % 8 === 0,
        depth: 4 + Math.random() * 10,
      });
    }
  }

  function seedDaySky() {
    meadowFluff = [];
    const count = W < 680 ? 14 : 24;
    for (let i = 0; i < count; i++) {
      meadowFluff.push({
        x: Math.random() * W,
        y: (0.16 + Math.random() * 0.68) * H,
        r: 1.0 + Math.random() * 1.9,
        vx: 8 + Math.random() * 14,
        vy: -(2.5 + Math.random() * 5.5),
        phase: Math.random() * Math.PI * 2,
        sway: 6 + Math.random() * 10,
        depth: 5 + Math.random() * 10,
        warm: i % 3 === 0,
      });
    }
  }

  function resizeCanvas() {
    const rect = heroEl.getBoundingClientRect();
    W = Math.max(320, Math.round(rect.width));
    H = Math.max(480, Math.round(rect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seedStarfield();
    seedDaySky();
  }

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeOutBack(t) {
    const c1 = 1.70158, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  function drawFourPointStar(c, x, y, r, alpha, color = "#FFF8DC") {
    if (alpha <= 0.01 || r <= 0.4) return;
    c.save();
    c.translate(x, y);
    c.globalAlpha = alpha;
    c.fillStyle = color;
    const inner = r * 0.26;
    c.beginPath();
    c.moveTo(0, -r);
    c.quadraticCurveTo(inner * 0.4, -inner * 0.4, r, 0);
    c.quadraticCurveTo(inner * 0.4, inner * 0.4, 0, r);
    c.quadraticCurveTo(-inner * 0.4, inner * 0.4, -r, 0);
    c.quadraticCurveTo(-inner * 0.4, -inner * 0.4, 0, -r);
    c.closePath();
    c.fill();
    c.restore();
  }

  /* ---------- NIGHT: 4-STAGE CONSTELLATIONS, STARDUST, CURVED METEORS ---------- */
  const CONSTELLATION_CYCLE = 6.9;
  let constIdx = 0;
  let constElapsed = 0.2;
  let constSide = 0;
  let stage3BurstDone = false;
  let stage4DissolveDone = false;
  let stardust = [];

  function getConstellationBox(def, side) {
    const isMobile = W <= 680;
    const baseSize = isMobile ? Math.min(W * 0.56, 220) : Math.min(Math.max(W * 0.21, 230), 320);
    const cw = def.ratio > 1 ? baseSize * 1.12 : baseSize;
    const ch = cw / def.ratio;
    const cx = isMobile
      ? (side === 0 ? W * 0.34 : W * 0.66)
      : (side === 0 ? W * 0.24 : W * 0.75);
    const cy = isMobile ? H * 0.25 : H * 0.30;
    return { cx, cy, cw, ch };
  }

  function emitStardust(def, box, count, liftSpeed) {
    for (let i = 0; i < count; i++) {
      const n = def.nodes[i % def.nodes.length];
      const x = box.cx - box.cw * 0.5 + n[0] * box.cw + (Math.random() - 0.5) * 26;
      const y = box.cy - box.ch * 0.5 + n[1] * box.ch + (Math.random() - 0.5) * 26;
      stardust.push({
        x, y,
        vx: (Math.random() - 0.5) * 18,
        vy: -(liftSpeed + Math.random() * 22),
        r: 1.1 + Math.random() * 2.1,
        life: 0,
        maxLife: 1.1 + Math.random() * 1.15,
        twinkle: Math.random() * Math.PI * 2,
        color: Math.random() > 0.35 ? "#FFE598" : "#FFFDF5",
      });
    }
  }

  function advanceConstellation(forceNext = false) {
    constIdx = (constIdx + 1) % CONSTELLATION_DEFS.length;
    constSide = 1 - constSide;
    constElapsed = forceNext ? 0.05 : 0;
    stage3BurstDone = false;
    stage4DissolveDone = false;
  }

  function renderConstellation(dt, nowSec) {
    constElapsed += dt;
    if (constElapsed >= CONSTELLATION_CYCLE) advanceConstellation(false);

    const def = CONSTELLATION_DEFS[constIdx];
    const box = getConstellationBox(def, constSide);
    const floatY = Math.sin(nowSec * 1.8) * 5;
    const cx = box.cx;
    const cy = box.cy + floatY;
    const left = cx - box.cw * 0.5;
    const top = cy - box.ch * 0.5;
    const t = constElapsed;
    const dissolveP = clamp01((t - 5.45) / 1.05);
    const globalFade = 1 - easeOutCubic(dissolveP);

    if (t >= 2.60 && !stage3BurstDone) {
      stage3BurstDone = true;
      emitStardust(def, { cx, cy, cw: box.cw, ch: box.ch }, 14, 14);
    }
    if (t >= 5.48 && !stage4DissolveDone) {
      stage4DissolveDone = true;
      emitStardust(def, { cx, cy, cw: box.cw, ch: box.ch }, 26, 22);
    }
    if (globalFade <= 0.01) return;

    // Stage 3: Gold-foil artwork radial bloom via offscreen canvas destination-in
    if (t >= 2.55 && def.img.complete && def.img.naturalWidth > 0 && offCtx) {
      const bloomP = easeOutCubic(clamp01((t - 2.55) / 1.15));
      const breathe = 0.88 + Math.sin(nowSec * 2.5) * 0.08;
      const artAlpha = bloomP * breathe * globalFade;

      offCtx.clearRect(0, 0, OFF_SIZE, OFF_SIZE);
      offCtx.globalCompositeOperation = "source-over";
      offCtx.globalAlpha = 1;
      offCtx.drawImage(def.img, 0, 0, OFF_SIZE, OFF_SIZE);

      offCtx.globalCompositeOperation = "destination-in";
      const rad = OFF_SIZE * (0.12 + bloomP * 0.78);
      const maskGrad = offCtx.createRadialGradient(
        OFF_SIZE * 0.5, OFF_SIZE * 0.5, rad * 0.35,
        OFF_SIZE * 0.5, OFF_SIZE * 0.5, rad,
      );
      maskGrad.addColorStop(0, "rgba(255,255,255,1)");
      maskGrad.addColorStop(0.75, "rgba(255,255,255,0.92)");
      maskGrad.addColorStop(1, "rgba(255,255,255,0)");
      offCtx.fillStyle = maskGrad;
      offCtx.fillRect(0, 0, OFF_SIZE, OFF_SIZE);
      offCtx.globalCompositeOperation = "source-over";

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      ctx.globalAlpha = artAlpha * 0.94;
      ctx.drawImage(offCanvas, left, top, box.cw, box.ch);
      ctx.restore();
    }

    // Stage 2: Sequential edge-by-edge golden lines + spark nib + resonance flash
    if (t >= 1.10) {
      const totalEdges = def.edges.length;
      const lineWindow = 1.42;
      const perEdge = lineWindow / totalEdges;
      const lineOpacity = t < 2.8 ? 1 : (0.58 + 0.14 * Math.sin(nowSec * 3.0));
      const lockFlash = Math.exp(-Math.pow((t - 2.55) / 0.18, 2));

      ctx.save();
      ctx.lineCap = "round";
      for (let i = 0; i < totalEdges; i++) {
        const edgeStart = 1.10 + i * perEdge * 0.85;
        const edgeDur = Math.max(0.24, perEdge * 1.45);
        const p = easeOutCubic(clamp01((t - edgeStart) / edgeDur));
        if (p <= 0) continue;

        const [aIdx, bIdx] = def.edges[i];
        const na = def.nodes[aIdx];
        const nb = def.nodes[bIdx];
        const x1 = left + na[0] * box.cw;
        const y1 = top + na[1] * box.ch;
        const x2 = left + nb[0] * box.cw;
        const y2 = top + nb[1] * box.ch;
        const ex = x1 + (x2 - x1) * p;
        const ey = y1 + (y2 - y1) * p;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = `rgba(255, 200, 61, ${(0.36 + lockFlash * 0.42) * lineOpacity * globalFade})`;
        ctx.lineWidth = 3.2 + lockFlash * 2.2;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(ex, ey);
        ctx.strokeStyle = `rgba(255, 244, 194, ${(0.86 + lockFlash * 0.14) * lineOpacity * globalFade})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        if (p > 0.04 && p < 0.99) {
          drawFourPointStar(ctx, ex, ey, 6.2, 0.95 * globalFade, "#FFFFFF");
        }
      }
      ctx.restore();
    }

    // Stage 1: Sequential star ignition with expanding golden halo rings
    const totalNodes = def.nodes.length;
    const nodeSpan = 0.95;
    for (let i = 0; i < totalNodes; i++) {
      const nodeStart = (i / Math.max(1, totalNodes - 1)) * nodeSpan;
      const localT = t - nodeStart;
      if (localT < 0) continue;

      const popP = clamp01(localT / 0.30);
      const scale = easeOutBack(popP);
      const [u, v, w] = def.nodes[i];
      const sx = left + u * box.cw;
      const sy = top + v * box.ch;

      if (localT < 0.72) {
        const ringP = easeOutCubic(clamp01(localT / 0.72));
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, 3 + ringP * 17 * w, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 224, 130, ${(1 - ringP) * 0.72 * globalFade})`;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.restore();
      }

      const shimmer = 0.82 + 0.18 * Math.sin(nowSec * 3.4 + i * 1.1);
      const glowR = (8.5 + w * 4.5) * Math.min(1.15, scale);
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, glowR);
      g.addColorStop(0, `rgba(255, 248, 220, ${0.85 * shimmer * globalFade})`);
      g.addColorStop(0.45, `rgba(255, 206, 86, ${0.34 * shimmer * globalFade})`);
      g.addColorStop(1, "rgba(255, 206, 86, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, glowR, 0, Math.PI * 2);
      ctx.fill();

      drawFourPointStar(ctx, sx, sy, (4.8 + w * 3.2) * Math.min(1.2, scale), 0.96 * shimmer * globalFade, "#FFFDF5");
    }
  }

  let meteors = [];
  const METEOR_LANES = [
    { xMin: 0.36, xMax: 0.48, yMin: -0.02, yMax: 0.08, lenMin: 0.34, lenMax: 0.46, depth: 0.74 },
    { xMin: 0.50, xMax: 0.62, yMin: 0.00, yMax: 0.11, lenMin: 0.44, lenMax: 0.58, depth: 0.94 },
    { xMin: 0.64, xMax: 0.76, yMin: -0.02, yMax: 0.09, lenMin: 0.54, lenMax: 0.70, depth: 1.14 },
    { xMin: 0.78, xMax: 0.92, yMin: 0.02, yMax: 0.14, lenMin: 0.62, lenMax: 0.82, depth: 1.26 },
    { xMin: 0.92, xMax: 1.08, yMin: 0.06, yMax: 0.19, lenMin: 0.66, lenMax: 0.86, depth: 1.06 },
    { xMin: 0.84, xMax: 1.02, yMin: 0.21, yMax: 0.32, lenMin: 0.50, lenMax: 0.68, depth: 0.86 },
    { xMin: 0.94, xMax: 1.10, yMin: 0.30, yMax: 0.41, lenMin: 0.46, lenMax: 0.64, depth: 0.72 },
    { xMin: 0.58, xMax: 0.72, yMin: 0.14, yMax: 0.24, lenMin: 0.42, lenMax: 0.56, depth: 0.80 },
    { xMin: 0.74, xMax: 0.88, yMin: 0.15, yMax: 0.26, lenMin: 0.52, lenMax: 0.68, depth: 1.00 },
  ];

  function spawnCurvedMeteor(delayMs = 0, fullSweep = false, lane = null) {
    window.setTimeout(() => {
      if (!isNightTheme() || !heroVisible || document.hidden) return;
      const spec = lane || METEOR_LANES[Math.floor(Math.random() * METEOR_LANES.length)];
      const sx = W * (spec.xMin + Math.random() * (spec.xMax - spec.xMin));
      const sy = H * (spec.yMin + Math.random() * (spec.yMax - spec.yMin));
      const lenFactor = spec.lenMin + Math.random() * (spec.lenMax - spec.lenMin);
      const len = W * (fullSweep ? Math.min(0.92, lenFactor * 1.06) : lenFactor * 0.92);
      const ex = sx - len;
      const slope = 0.30 + Math.random() * 0.14;
      const drop = Math.min(H * 0.62, len * slope);
      const ey = sy + drop;
      const cpx = (sx + ex) * 0.5 - len * 0.05;
      const cpy = (sy + ey) * 0.5 - drop * (0.18 + Math.random() * 0.08);
      const depthScale = spec.depth * (0.90 + Math.random() * 0.20);
      meteors.push({
        sx, sy, cpx, cpy, ex, ey,
        t: 0,
        dur: (1.05 + (1.28 - spec.depth) * 0.42) + Math.random() * 0.32,
        tailLen: 0.18 + Math.random() * 0.10,
        scale: depthScale,
        opacity: Math.min(1, 0.55 + spec.depth * 0.38),
      });
    }, delayMs);
  }

  function pickWellSpacedLanes(count) {
    const pool = METEOR_LANES.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const chosen = [pool.shift()];
    while (chosen.length < count && pool.length > 0) {
      const prev = chosen[chosen.length - 1];
      const px = (prev.xMin + prev.xMax) * 0.5;
      const py = (prev.yMin + prev.yMax) * 0.5;
      let bestIdx = 0;
      let bestDist = -1;
      for (let i = 0; i < pool.length; i++) {
        const cand = pool[i];
        const cx = (cand.xMin + cand.xMax) * 0.5;
        const cy = (cand.yMin + cand.yMax) * 0.5;
        const dist = Math.abs(cx - px) + Math.abs(cy - py) * 1.4;
        if (dist >= 0.28) {
          bestIdx = i;
          break;
        }
        if (dist > bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      chosen.push(pool.splice(bestIdx, 1)[0]);
    }
    return chosen;
  }

  function spawnMeteorShower() {
    const count = 3 + Math.floor(Math.random() * 7);
    const lanes = pickWellSpacedLanes(count);
    let delay = 0;
    for (let i = 0; i < lanes.length; i++) {
      spawnCurvedMeteor(delay, true, lanes[i]);
      delay += 280 + Math.random() * 200;
      if ((i + 1) % 3 === 0 && i + 1 < lanes.length) {
        delay += 320 + Math.random() * 220;
      }
    }
    return count;
  }

  function quadPoint(m, t) {
    const mt = 1 - t;
    return {
      x: mt * mt * m.sx + 2 * mt * t * m.cpx + t * t * m.ex,
      y: mt * mt * m.sy + 2 * mt * t * m.cpy + t * t * m.ey,
    };
  }

  function renderNightSky(dt, nowSec) {
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      const alpha = 0.25 + 0.72 * (0.5 + 0.5 * Math.sin(nowSec * s.speed + s.phase));
      if (s.fourPoint) {
        drawFourPointStar(ctx, s.x, s.y, s.r * 2.5, alpha * 0.94, s.color);
      } else {
        ctx.fillStyle = s.color;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    renderConstellation(dt, nowSec);

    for (let i = stardust.length - 1; i >= 0; i--) {
      const p = stardust[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        stardust.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const lp = p.life / p.maxLife;
      const a = Math.sin(lp * Math.PI) * (0.65 + 0.35 * Math.sin(nowSec * 9 + p.twinkle));
      drawFourPointStar(ctx, p.x, p.y, p.r * 1.9, a, p.color);
    }

    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.t += dt / m.dur;
      if (m.t >= 1 + m.tailLen) {
        meteors.splice(i, 1);
        continue;
      }
      const headT = Math.min(1, m.t);
      const tailT = Math.max(0, m.t - m.tailLen);
      const head = quadPoint(m, headT);
      const tail = quadPoint(m, tailT);
      const fadeOut = (m.t > 0.85 ? clamp01(1 - (m.t - 0.85) / (m.tailLen + 0.15)) : clamp01(m.t / 0.12)) * (m.opacity || 1);

      const grad = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
      grad.addColorStop(0, "rgba(138, 208, 255, 0)");
      grad.addColorStop(0.55, `rgba(176, 224, 255, ${0.52 * fadeOut})`);
      grad.addColorStop(1, `rgba(255, 253, 245, ${0.98 * fadeOut})`);

      ctx.save();
      const sc = m.scale || 1;
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.1 * sc;
      ctx.lineCap = "round";
      ctx.beginPath();
      const steps = 18;
      for (let k = 0; k <= steps; k++) {
        const pt = quadPoint(m, tailT + (headT - tailT) * (k / steps));
        if (k === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      if (m.t < 1.02) {
        drawFourPointStar(ctx, head.x, head.y, 7.2 * sc * fadeOut, 0.98 * fadeOut, "#FFFDF5");
      }
      ctx.restore();
    }
  }

  /* ---------- DAY: VAPOR COALESCENCE CLOUDS + DISTANT BIRDS + MEADOW FLUFF ---------- */
  const CLOUD_CYCLE = 9.2;
  let dayCloudIdx = 0;
  let dayCloudElapsed = 0.6;
  let dayCloudSide = 0;

  const CLOUD_PUFF_SEEDS = [
    [[0.26, 0.72, 0.42], [0.48, 0.46, 0.48], [0.74, 0.28, 0.44], [0.78, 0.62, 0.36]],
    [[0.36, 0.40, 0.50], [0.58, 0.56, 0.44], [0.76, 0.76, 0.40], [0.34, 0.24, 0.38]],
    [[0.34, 0.26, 0.40], [0.48, 0.48, 0.42], [0.62, 0.70, 0.52], [0.50, 0.74, 0.42]],
  ];

  let skyBirds = [];
  let nextBirdIn = 0.8;

  function spawnBirdFlock(fromClick = false) {
    const count = fromClick ? (3 + Math.floor(Math.random() * 4)) : (2 + Math.floor(Math.random() * 3));
    const goRight = Math.random() > 0.35;
    const startX = fromClick ? (goRight ? W * 0.14 : W * 0.86) : (goRight ? -24 : W + 24);
    const baseY = H * (0.14 + Math.random() * 0.20);
    const baseSpeed = (48 + Math.random() * 24) * (goRight ? 1 : -1);
    const isMobile = W <= 680;
    for (let i = 0; i < count; i++) {
      skyBirds.push({
        x: startX - (goRight ? 1 : -1) * (i * (isMobile ? 28 : 42) + Math.random() * 20),
        y: baseY + (i - 1) * (14 + Math.random() * 10),
        vx: baseSpeed * (0.92 + Math.random() * 0.16),
        vy: -2.6 + Math.random() * 5.2,
        size: isMobile ? (8.2 + Math.random() * 3.8) : (10.5 + Math.random() * 5.2),
        wingPhase: Math.random() * Math.PI * 2,
        wingSpeed: 4.4 + Math.random() * 1.6,
        alpha: 0.48 + Math.random() * 0.18,
        age: 0,
      });
    }
  }

  function advanceDayCloud(forceNext = false) {
    dayCloudIdx = (dayCloudIdx + 1) % CLOUD_ASSETS.length;
    dayCloudSide = 1 - dayCloudSide;
    dayCloudElapsed = forceNext ? 0.15 : 0;
  }

  function renderDayCloudChoreography(dt, nowSec) {
    dayCloudElapsed += dt;
    if (dayCloudElapsed >= CLOUD_CYCLE) advanceDayCloud(false);

    const asset = CLOUD_ASSETS[dayCloudIdx];
    const img = asset.img;
    if (!img.complete || img.naturalWidth === 0 || !cloudOffCtx) return;

    const t = dayCloudElapsed;
    if (t >= 8.85) return;

    const isMobile = W <= 680;
    const drawW = isMobile
      ? Math.min(W * 0.56, 225) * asset.baseScale
      : Math.min(Math.max(W * 0.215, 240), 335) * asset.baseScale;
    const drawH = drawW * (img.naturalHeight / img.naturalWidth);

    const anchorX = isMobile
      ? (dayCloudSide === 0 ? W * 0.36 : W * 0.64)
      : (dayCloudSide === 0 ? W * 0.30 : W * 0.69);
    const anchorY = isMobile ? H * 0.23 : H * 0.26;

    const driftX = (t - 4.4) * (isMobile ? 9 : 14);
    const bobY = Math.sin(nowSec * 0.72 + dayCloudIdx * 1.7) * 4.5;
    const tilt = Math.sin(nowSec * 0.45 + dayCloudIdx) * 0.016;

    const formP = easeOutCubic(clamp01(t / 2.35));
    const dissP = easeOutCubic(clamp01((t - 6.35) / 2.45));

    const scaleX = (0.90 + formP * 0.10) * (1 + dissP * 0.12) * (1 + Math.sin(nowSec * 0.55) * 0.014);
    const scaleY = (0.90 + formP * 0.10) * (1 - dissP * 0.04) * (1 + Math.sin(nowSec * 0.55) * 0.014);
    const masterAlpha = formP * (1 - dissP) * 0.88;
    if (masterAlpha <= 0.01) return;

    cloudOffCtx.clearRect(0, 0, C_OFF_W, C_OFF_H);
    cloudOffCtx.save();
    cloudOffCtx.globalCompositeOperation = "source-over";
    cloudOffCtx.globalAlpha = 1;
    const blurPx = (1 - formP) * 6.5 + dissP * 7.5;
    if (blurPx > 0.35 && "filter" in cloudOffCtx) {
      cloudOffCtx.filter = `blur(${blurPx.toFixed(1)}px)`;
    }
    cloudOffCtx.drawImage(img, 24, 18, C_OFF_W - 48, C_OFF_H - 36);
    cloudOffCtx.filter = "none";

    if (formP < 0.995) {
      cloudOffCtx.globalCompositeOperation = "destination-in";
      const seeds = CLOUD_PUFF_SEEDS[dayCloudIdx];
      for (let i = 0; i < seeds.length; i++) {
        const [u, v, radFrac] = seeds[i];
        const delay = i * 0.12;
        const lp = easeOutCubic(clamp01((formP - delay) / (1 - delay)));
        if (lp <= 0) continue;
        const cx = u * C_OFF_W;
        const cy = v * C_OFF_H;
        const r = Math.max(C_OFF_W, C_OFF_H) * (0.08 + lp * (radFrac + 0.35));
        const g = cloudOffCtx.createRadialGradient(cx, cy, r * 0.18, cx, cy, r);
        g.addColorStop(0, `rgba(255,255,255,${Math.min(1, lp * 1.25)})`);
        g.addColorStop(0.68, `rgba(255,255,255,${lp * 0.82})`);
        g.addColorStop(1, "rgba(255,255,255,0)");
        cloudOffCtx.fillStyle = g;
        cloudOffCtx.beginPath();
        cloudOffCtx.arc(cx, cy, r, 0, Math.PI * 2);
        cloudOffCtx.fill();
      }
    }

    if (dissP > 0.005) {
      cloudOffCtx.globalCompositeOperation = "destination-in";
      const sweepStart = -C_OFF_W * 0.25 + dissP * C_OFF_W * 1.35;
      const g = cloudOffCtx.createLinearGradient(sweepStart, 0, sweepStart + C_OFF_W * 0.65, C_OFF_H * 0.12);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.55, `rgba(255,255,255,${(1 - dissP) * 0.85})`);
      g.addColorStop(1, `rgba(255,255,255,${1 - dissP * 0.65})`);
      cloudOffCtx.fillStyle = g;
      cloudOffCtx.fillRect(0, 0, C_OFF_W, C_OFF_H);
    }
    cloudOffCtx.restore();

    const px = anchorX + driftX;
    const py = anchorY + bobY;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(tilt);
    ctx.scale(scaleX, scaleY);
    ctx.globalAlpha = masterAlpha;
    ctx.drawImage(cloudOff, -drawW * 0.56, -drawH * 0.56, drawW * 1.12, drawH * 1.12);
    ctx.restore();
  }

  function renderDaySky(dt, nowSec) {
    renderDayCloudChoreography(dt, nowSec);

    nextBirdIn -= dt;
    if (nextBirdIn <= 0) {
      spawnBirdFlock(false);
      nextBirdIn = 9.5 + Math.random() * 6.5;
    }
    for (let i = skyBirds.length - 1; i >= 0; i--) {
      const b = skyBirds[i];
      b.age = (b.age || 0) + dt;
      b.x += b.vx * dt;
      b.y += (b.vy + Math.sin(nowSec * 1.4 + b.wingPhase) * 2.2) * dt;
      if ((b.vx > 0 && b.x > W + 120) || (b.vx < 0 && b.x < -120)) {
        skyBirds.splice(i, 1);
        continue;
      }
      const fadeIn = clamp01(b.age / 0.55);
      const flap = Math.sin(nowSec * b.wingSpeed + b.wingPhase);
      const wingTipY = flap * b.size * 0.52;
      const wingArchY = -b.size * (0.34 - flap * 0.12);
      ctx.save();
      ctx.strokeStyle = `rgba(52, 92, 126, ${b.alpha * fadeIn})`;
      ctx.lineWidth = Math.max(1.8, b.size * 0.17);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(b.x - b.size, b.y + wingTipY);
      ctx.quadraticCurveTo(b.x - b.size * 0.46, b.y + wingArchY, b.x, b.y + b.size * 0.06);
      ctx.quadraticCurveTo(b.x + b.size * 0.46, b.y + wingArchY, b.x + b.size, b.y + wingTipY);
      ctx.stroke();
      ctx.restore();
    }

    const activeFluff = Math.floor(meadowFluff.length * 0.55);
    for (let i = 0; i < activeFluff; i++) {
      const f = meadowFluff[i];
      f.x += f.vx * dt;
      f.y += (f.vy + Math.sin(nowSec * 1.2 + f.phase) * f.sway * 0.35) * dt;
      if (f.x > W + 16 || f.y < -16) {
        f.x = -12 + Math.random() * (W * 0.35);
        f.y = H * (0.45 + Math.random() * 0.42);
      }
      const shimmer = 0.24 + 0.42 * (0.5 + 0.5 * Math.sin(nowSec * 2.1 + f.phase));
      const rad = f.r * 2.1;
      const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, rad);
      g.addColorStop(0, `rgba(255, 255, 252, ${shimmer})`);
      g.addColorStop(1, "rgba(255, 255, 252, 0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(f.x, f.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  let heroVisible = true;
  let rafId = 0;
  let lastTs = performance.now();

  function renderFrame(dt, nowSec) {
    if (bgDay) bgDay.style.transform = "scale(1.03)";
    if (bgNight) bgNight.style.transform = "scale(1.03)";
    ctx.clearRect(0, 0, W, H);
    if (isNightTheme()) {
      renderNightSky(dt, nowSec);
    } else {
      renderDaySky(dt, nowSec);
    }
  }

  window.renderSkyNow = () => {
    renderFrame(0, performance.now() / 1000);
  };

  function loop(ts) {
    rafId = 0;
    if (!heroVisible || document.hidden || reducedMotion.matches) return;
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    renderFrame(dt, ts / 1000);
    rafId = requestAnimationFrame(loop);
  }

  function syncSkyLoop() {
    if (heroVisible && !document.hidden && !reducedMotion.matches) {
      if (!rafId) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(loop);
      }
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  resizeCanvas();
  window.addEventListener("resize", () => {
    resizeCanvas();
    if (reducedMotion.matches) renderFrame(0, performance.now() / 1000);
  }, { passive: true });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      heroVisible = entries.some((e) => e.isIntersecting);
      syncSkyLoop();
    }, { rootMargin: "120px 0px" }).observe(heroEl);
  }
  document.addEventListener("visibilitychange", syncSkyLoop);

  if (reducedMotion.matches) {
    renderFrame(0, performance.now() / 1000);
  } else {
    syncSkyLoop();
    window.setInterval(() => {
      if (!heroVisible || document.hidden || !isNightTheme()) return;
      spawnCurvedMeteor(0);
    }, 5200);
  }

  heroEl.addEventListener("dblclick", (e) => {
    if (reducedMotion.matches) return;
    if (e.target.closest("button, a, .dl-dropdown")) return;
    if (isNightTheme()) {
      const n = spawnMeteorShower();
      showToast(homeData.meteors.replace("{count}", n));
    } else {
      spawnBirdFlock(true);
      showToast(homeData.birds);
    }
  });
})();

/* ========= 5. LIGHTBOX (SHARED BY HOME SHOWCASE & DOCS FIGURES) ========= */
const lightboxEl = document.getElementById("lightbox");
const lightboxImg = document.getElementById("lightboxImg");
const lbTitle = document.getElementById("lbTitle");
const lbCount = document.getElementById("lbCount");
const lbPrev = document.getElementById("lbPrev");
const lbNext = document.getElementById("lbNext");

let lbStepHandler = null;

function closeLightbox() {
  lightboxEl?.classList.remove("open");
}

window.openSingleLightbox = (src, title) => {
  if (!lightboxEl || !lightboxImg || !src) return;
  lbStepHandler = null;
  lightboxImg.src = src;
  if (lbTitle) lbTitle.textContent = title || (isEn ? "Screenshot" : "图片预览");
  if (lbCount) lbCount.style.display = "none";
  if (lbPrev) lbPrev.style.display = "none";
  if (lbNext) lbNext.style.display = "none";
  lightboxEl.classList.add("open");
};

lightboxEl?.addEventListener("click", closeLightbox);
lightboxEl?.querySelector(".lightbox-inner")?.addEventListener("click", (e) => e.stopPropagation());
lbPrev?.addEventListener("click", () => lbStepHandler?.(-1));
lbNext?.addEventListener("click", () => lbStepHandler?.(1));

/* ========= 6. SCREEN 2: 3-TAB SHOWCASE STAGE + SYNCED FEATURE RAIL ========= */
const featuresEl = document.getElementById("features");
if (featuresEl) {
  let activeTabIdx = 0;
  let activeItemIdx = 0;
  let shotSwapToken = 0;
  let finishShotSwap = null;

  const shotFrame = document.getElementById("shotFrame");
  const shotImg = document.getElementById("shotImg");
  const shotImgNext = document.getElementById("shotImgNext");
  const shotCaption = document.getElementById("shotCaption");
  const shotCounter = document.getElementById("shotCounter");
  const featTitle = document.getElementById("featTitle");
  const featSummary = document.getElementById("featSummary");
  const railList = document.getElementById("railList");
  const mobileRailPills = document.getElementById("mobileRailPills");
  const mobileRailCard = document.getElementById("mobileRailCard");
  const featDocLink = document.getElementById("featDocLink");
  const segBtns = [...document.querySelectorAll(".seg-btn")];
  const segIndicator = document.getElementById("segIndicator");

  // Start prefetching when the showcase reaches the viewport, after the opening screen.
  const preloadShowcase = () => runIdle(() => {
    const seen = new Set();
    homeData.tabs.forEach((tab) => {
      tab.items.forEach((it) => {
        [it.src, it.srcDay, it.srcNight].forEach((u) => {
          if (!u || seen.has(u)) return;
          seen.add(u);
          const img = new Image();
          img.decoding = "async";
          img.fetchPriority = "low";
          img.src = u;
        });
      });
    });
  }, 900);
  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio <= 0) return;
      observer.disconnect();
      preloadShowcase();
    }, { threshold: 0.01 });
    observer.observe(featuresEl);
  } else if (document.readyState === "complete") {
    preloadShowcase();
  } else {
    window.addEventListener("load", preloadShowcase, { once: true });
  }

  function getItemSrc(item) {
    if (item.srcDay && item.srcNight) {
      return isNightTheme() ? item.srcNight : item.srcDay;
    }
    return item.src;
  }

  function updateIndicator(tabIdx) {
    const btn = segBtns[tabIdx];
    if (!btn || !segIndicator) return;
    segIndicator.style.width = `${btn.offsetWidth}px`;
    segIndicator.style.transform = `translateX(${btn.offsetLeft - 5}px)`;
  }

  function syncStageVisual(animate = true) {
    const tab = homeData.tabs[activeTabIdx];
    const item = tab.items[activeItemIdx];
    const src = getItemSrc(item);
    const countStr = `${activeItemIdx + 1} / ${tab.items.length}`;

    railList?.querySelectorAll(".rail-item").forEach((el, i) => {
      el.classList.toggle("active", i === activeItemIdx);
      el.setAttribute("aria-selected", String(i === activeItemIdx));
    });
    if (mobileRailPills) {
      mobileRailPills.querySelectorAll(".mobile-rail-pill").forEach((el, i) => {
        const on = i === activeItemIdx;
        el.classList.toggle("active", on);
        el.setAttribute("aria-selected", String(on));
        if (on && mobileRailPills.clientWidth) {
          const pill = el.getBoundingClientRect();
          const rail = mobileRailPills.getBoundingClientRect();
          const left = Math.min(0, pill.left - rail.left) + Math.max(0, pill.right - rail.right);
          mobileRailPills.scrollBy({ left, behavior: animate && left && !reducedMotion.matches ? "smooth" : "instant" });
        }
      });
    }

    if (!shotImg) return;
    finishShotSwap?.();
    const token = ++shotSwapToken;
    const showShot = () => {
      if (shotImg.getAttribute("src") !== src) shotImg.src = src;
      shotImg.alt = item.title;
      if (shotCaption) shotCaption.textContent = item.title;
      if (shotCounter) shotCounter.textContent = countStr;
      if (mobileRailCard) mobileRailCard.textContent = item.desc;
      if (lightboxEl?.classList.contains("open") && lbStepHandler) {
        if (lightboxImg) lightboxImg.src = src;
        if (lbTitle) lbTitle.textContent = item.title;
        if (lbCount) lbCount.textContent = countStr;
      }
    };
    if (shotImg.getAttribute("src") === src) {
      showShot();
      return;
    }

    const loader = new Image();
    loader.decoding = "async";
    const commit = () => {
      if (token !== shotSwapToken) return;
      if (!animate || reducedMotion.matches || !shotImgNext) {
        showShot();
        return;
      }
      shotImgNext.src = src;
      void shotImgNext.offsetWidth;
      shotImgNext.style.transition = "opacity 220ms ease";
      shotImgNext.style.opacity = "1";
      const finish = () => {
        if (finishShotSwap !== finish) return;
        finishShotSwap = null;
        showShot();
        shotImgNext.style.transition = "none";
        shotImgNext.style.opacity = "0";
      };
      finishShotSwap = finish;
      window.setTimeout(finish, 230);
    };
    const showLoadError = () => {
      if (token === shotSwapToken && mobileRailCard) {
        mobileRailCard.textContent = homeData.loadError;
      }
    };
    const canDecode = typeof loader.decode === "function";
    if (!canDecode) {
      loader.onload = commit;
      loader.onerror = showLoadError;
    }
    loader.src = src;
    if (canDecode) loader.decode().then(commit, showLoadError);
  }

  function selectTabItem(idx) {
    const len = homeData.tabs[activeTabIdx].items.length;
    activeItemIdx = (idx + len) % len;
    syncStageVisual(true);
  }

  function renderTab(tabIdx, animate = true, itemIdx = 0) {
    activeTabIdx = tabIdx;
    activeItemIdx = itemIdx;
    segBtns.forEach((b, i) => {
      b.classList.toggle("active", i === tabIdx);
      b.setAttribute("aria-selected", String(i === tabIdx));
    });
    updateIndicator(tabIdx);

    const tab = homeData.tabs[tabIdx];
    if (featTitle) featTitle.textContent = tab.title;
    if (featSummary) featSummary.textContent = tab.summary;
    if (featDocLink) {
      featDocLink.href = tab.docHref;
      featDocLink.innerHTML = `${escapeHtml(tab.docLabel)} <span>↗</span>`;
    }

    if (railList) {
      railList.innerHTML = tab.items.map((it, i) => `
        <button type="button" class="rail-item${i === itemIdx ? " active" : ""}" role="tab" aria-selected="${i === itemIdx}" data-item-idx="${i}">
          <div class="rail-item-head">
            <span class="rail-num">0${i + 1}</span>
            <span class="rail-item-title">${escapeHtml(it.title)}</span>
          </div>
          <div class="rail-item-body">
            <div><p class="rail-item-desc">${escapeHtml(it.desc)}</p></div>
          </div>
        </button>
      `).join("");

      railList.querySelectorAll(".rail-item").forEach((btn) => {
        btn.addEventListener("click", () => selectTabItem(Number(btn.dataset.itemIdx)));
      });
    }

    if (mobileRailPills) {
      mobileRailPills.innerHTML = tab.items.map((it, i) => `
        <button type="button" class="mobile-rail-pill${i === itemIdx ? " active" : ""}" role="tab" aria-selected="${i === itemIdx}" data-item-idx="${i}">
          <span class="mobile-rail-pill-num">0${i + 1}</span>
          <span>${escapeHtml(it.title)}</span>
        </button>
      `).join("");
      mobileRailPills.querySelectorAll(".mobile-rail-pill").forEach((btn) => {
        btn.addEventListener("click", () => selectTabItem(Number(btn.dataset.itemIdx)));
      });
    }

    syncStageVisual(animate);
  }

  // Both homepages share one template. Read the other page once, leaving the
  // live canvas, controls, screenshot and download URLs in place.
  const languageLink = document.querySelector(".lang-switch");
  const translations = new Map();
  const translationFields = [
    ["textContent", `head title, .nav-link-label, .qq-item-title, .qq-item-sub, .mobile-drawer-link span:first-child,
      .hero-slogan, .dl-status-pill, .dl-option-muted span:first-child, .secondary-pill, .scroll-hint-label,
      .seg-label-full, .seg-label-short, .stage-caption-hint, .stage-caption-mobile-hint,
      .footer-desc, .footer-credits, .footer-col-title, .footer-links a, .footer-legal`],
    ["content", 'meta[name="description"], meta[property^="og:"]'],
    ["href", 'link[rel="canonical"], .brand-wordmark, .lang-switch, .topbar-nav a.nav-link[href^="/"], .mobile-drawer-link[href^="/"], .footer-links a[href^="/"]'],
    ["aria-label", `#lightbox, #lbPrev, #lbNext, .brand-wordmark, .topbar-nav, .lang-switch, #themeToggle,
      #mobileMenuBtn, #dlCaretBtn, #segControl, #prevShot, #nextShot, #railList, #mobileRailPills`],
    ["title", ".lang-switch, #themeToggle, #shotFrame"],
    ["alt", ".hero-app-logo, #lightboxImg"],
    ["data-lang", ".lang-switch"],
  ];

  function readTranslation(page) {
    const json = page.getElementById("home-data").textContent;
    const data = JSON.parse(json);
    const values = translationFields.map(([attr, selector]) =>
      Array.from(page.querySelectorAll(selector), (el) => attr === "textContent" ? el.textContent : el.getAttribute(attr)));
    return { data, values, json };
  }

  function applyTranslation(lang) {
    const { data, values, json } = translations.get(lang);
    const y = window.scrollY;
    const footer = document.querySelector(".site-footer");
    const atBottom = y + innerHeight >= root.scrollHeight - 1;
    // Keep the block near the top of the viewport in place when longer text wraps above it.
    const readingLine = topbarEl.offsetHeight + 56;
    const blocks = [footer, featDocLink, mobileRailCard, mobileRailPills, railList, featSummary, featTitle, shotFrame, featuresEl];
    const anchor = blocks.find((el) => el.offsetHeight && el.getBoundingClientRect().top <= readingLine);
    const anchorTop = anchor?.getBoundingClientRect().top;

    root.lang = lang;
    isEn = lang === "en";
    translationFields.forEach(([attr, selector], i) => {
      document.querySelectorAll(selector).forEach((el, j) => {
        if (attr === "textContent") el.textContent = values[i][j];
        else el.setAttribute(attr, values[i][j]);
      });
    });
    homeData = data;
    homeDataEl.textContent = json;
    updateDownloadLabel();
    const tag = dlWrap.querySelector(".dl-option-tag");
    if (tag) tag.textContent = data.device;
    renderTab(activeTabIdx, false, activeItemIdx);
    segIndicator.getAnimations().forEach((animation) => animation.finish());

    const top = anchor ? window.scrollY + anchor.getBoundingClientRect().top - anchorTop : y;
    window.scrollTo({ top: atBottom ? root.scrollHeight : top, behavior: "instant" });
  }

  let loadingLanguage = false;
  languageLink.addEventListener("click", async (event) => {
    const target = new URL(languageLink.href);
    target.search = location.search;
    const preferred = navigator.languages?.[0] || navigator.language;
    if (isEn && preferred && !/^zh(?:-|$)/i.test(preferred)) target.searchParams.set("lang", "zh");
    else target.searchParams.delete("lang");
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      target.hash = location.hash;
      languageLink.href = target.href;
      return;
    }
    event.preventDefault();
    if (loadingLanguage) return;
    const lang = isEn ? "zh-CN" : "en";
    if (!translations.has(lang)) {
      loadingLanguage = true;
      try {
        const response = await fetch(target.pathname, { mode: "same-origin" });
        if (!response.ok) throw new Error("Homepage unavailable");
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        const next = readTranslation(page);
        const current = readTranslation(document);
        if (page.documentElement.lang !== lang ||
            next.values.some((list, i) => list.length !== current.values[i].length) ||
            next.data.tabs.length !== homeData.tabs.length ||
            next.data.tabs.some((tab, i) => tab.items.length !== homeData.tabs[i].items.length)) {
          throw new Error("Homepage templates differ");
        }
        translations.set(root.lang, current);
        translations.set(lang, next);
      } catch {
        showToast(isEn ? "Could not load Chinese. Please try again." : "英文首页加载失败，请重试。");
        return;
      } finally {
        loadingLanguage = false;
      }
    }
    target.hash = location.hash;
    history.pushState(null, "", target);
    applyTranslation(lang);
  });

  window.addEventListener("popstate", () => {
    const lang = location.pathname.startsWith("/en/") ? "en" : "zh-CN";
    if (root.lang !== lang && translations.has(lang)) applyTranslation(lang);
  });

  window.syncThemeAwareShot = () => syncStageVisual(false);

  segBtns.forEach((btn, idx) => btn.addEventListener("click", () => renderTab(idx, true)));
  document.getElementById("prevShot")?.addEventListener("click", () => selectTabItem(activeItemIdx - 1));
  document.getElementById("nextShot")?.addEventListener("click", () => selectTabItem(activeItemIdx + 1));

  shotFrame?.addEventListener("click", () => {
    if (!lightboxEl || !lightboxImg) return;
    const tab = homeData.tabs[activeTabIdx];
    const item = tab.items[activeItemIdx];
    lbStepHandler = (delta) => selectTabItem(activeItemIdx + delta);
    lightboxImg.src = shotImg?.currentSrc || shotImg?.src || getItemSrc(item);
    if (lbTitle) lbTitle.textContent = shotImg?.alt || item.title;
    if (lbCount) {
      lbCount.textContent = shotCounter?.textContent || `${activeItemIdx + 1} / ${tab.items.length}`;
      lbCount.style.display = "";
    }
    if (lbPrev) lbPrev.style.display = "";
    if (lbNext) lbNext.style.display = "";
    lightboxEl.classList.add("open");
  });

  // Touch swipe on screenshot gallery for mobile
  let touchStartX = 0;
  shotFrame?.addEventListener("touchstart", (e) => {
    touchStartX = e.changedTouches[0]?.clientX || 0;
  }, { passive: true });
  shotFrame?.addEventListener("touchend", (e) => {
    const dx = (e.changedTouches[0]?.clientX || 0) - touchStartX;
    if (Math.abs(dx) > 40) selectTabItem(dx < 0 ? activeItemIdx + 1 : activeItemIdx - 1);
  }, { passive: true });

  window.addEventListener("resize", () => updateIndicator(activeTabIdx), { passive: true });
  requestAnimationFrame(() => renderTab(0, false));
}

/* ========= 7. COMPONENT 06: PRODUCTION MULTI-PAGE DOCS ENGINE ========= */
const docsView = document.getElementById("docsView");
if (docsView) {
  const docsSidebar = document.getElementById("docsSidebar");
  const docsSidebarToggle = document.getElementById("docsSidebarToggle");
  const mobileDocs = window.matchMedia("(max-width: 920px)");
  const docsSidebarBackdrop = document.getElementById("docsSidebarBackdrop");
  const docsSidebarCloseBtn = document.getElementById("docsSidebarCloseBtn");
  const docsMobileFab = document.getElementById("docsMobileFab");
  const docsFilterInput = document.getElementById("docsFilterInput");
  const docsFilterClear = document.getElementById("docsFilterClear");
  const docsFilterSlash = document.getElementById("docsFilterSlash");
  const docsNavTree = document.getElementById("docsNavTree");
  let currentLink = docsNavTree.querySelector('[aria-current="page"]');
  const docsFilterEmpty = document.getElementById("docsFilterEmpty");
  const docsArticle = document.getElementById("docsArticle");
  const docsTocList = document.getElementById("docsTocList");

  const cmdkOverlay = document.getElementById("cmdkOverlay");
  const cmdkTrigger = document.getElementById("cmdkTrigger");
  const cmdkInput = document.getElementById("cmdkInput");
  const cmdkResults = document.getElementById("cmdkResults");
  const cmdkCount = document.getElementById("cmdkCount");

  const setSidebarCollapsed = (collapsed) => {
    docsView.classList.toggle("sidebar-collapsed", collapsed);
    docsSidebarToggle.setAttribute("aria-expanded", String(!collapsed));
  };
  docsSidebarToggle.addEventListener("click", () => {
    setSidebarCollapsed(!docsView.classList.contains("sidebar-collapsed"));
  });

  const openDocsMobileSidebar = () => {
    docsSidebar.classList.add("mobile-open");
    docsSidebarBackdrop.classList.add("open");
    docsMobileFab.setAttribute("aria-expanded", "true");
    docsSidebarCloseBtn.focus({ preventScroll: true });
  };
  const closeDocsMobileSidebar = () => {
    if (!docsSidebar.classList.contains("mobile-open")) return;
    docsSidebar.classList.remove("mobile-open");
    docsSidebarBackdrop.classList.remove("open");
    docsMobileFab.setAttribute("aria-expanded", "false");
    if (mobileDocs.matches) docsMobileFab.focus({ preventScroll: true });
  };

  mobileDocs.addEventListener("change", closeDocsMobileSidebar);
  docsMobileFab.addEventListener("click", openDocsMobileSidebar);
  docsSidebarBackdrop.addEventListener("click", closeDocsMobileSidebar);
  docsSidebarCloseBtn.addEventListener("click", closeDocsMobileSidebar);
  docsNavTree.addEventListener("click", (event) => {
    if (event.target.closest('a[href^="#"]')) closeDocsMobileSidebar();
  });
  const backToTop = () => {
    docsArticle.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? "instant" : "smooth" });
  };
  docsBackTopBtn.addEventListener("click", backToTop);

  // Theme-aware docs images
  const syncDocsThemeImages = () => {
    const night = isNightTheme();
    docsArticle?.querySelectorAll("img[data-src-day][data-src-night]").forEach((img) => {
      img.src = night ? img.dataset.srcNight : img.dataset.srcDay;
    });
  };
  const prevSync = window.syncThemeAwareShot;
  window.syncThemeAwareShot = () => {
    prevSync?.();
    syncDocsThemeImages();
  };
  let tocObserver;
  function bindDocsArticle() {
    tocObserver?.disconnect();
    const docsInlineToc = document.getElementById("docsInlineToc");
    const docsInlineTocBtn = document.getElementById("docsInlineTocBtn");
    docsInlineTocBtn?.addEventListener("click", () => {
      docsInlineToc?.classList.toggle("open");
    });
    docsInlineToc?.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => docsInlineToc.classList.remove("open"));
    });

    syncDocsThemeImages();

    // Frameless docs screenshots open shared lightbox
    docsArticle?.querySelectorAll(".docs-figure img").forEach((img) => {
      img.addEventListener("click", () => {
        window.openSingleLightbox?.(img.currentSrc || img.src, img.alt || (isEn ? "Screenshot" : "实机截图"));
      });
    });

    // Copy section anchor links
    docsArticle?.querySelectorAll("[data-copy-anchor]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        const hash = btn.dataset.copyAnchor || "";
        if (hash) history.replaceState(null, "", hash);
        const ok = await copyText(`${location.origin}${location.pathname}${hash}`);
        showToast(ok ? (isEn ? "Section link copied" : "已复制章节链接") : (isEn ? "Copy failed" : "复制失败"));
      });
    });

    // Copy code blocks
    docsArticle?.querySelectorAll("[data-copy-code]").forEach((btn) => {
      const orig = btn.textContent || (isEn ? "Copy" : "复制");
      let timer = 0;
      btn.addEventListener("click", async () => {
        const code = btn.closest(".docs-code-wrap")?.querySelector("pre code")?.textContent || "";
        const ok = await copyText(code.replace(/\r?\n$/, ""));
        clearTimeout(timer);
        if (ok) {
          btn.textContent = isEn ? "Copied ✓" : "已复制 ✓";
          showToast(isEn ? "Code copied" : "已复制代码");
        } else {
          showToast(isEn ? "Copy failed" : "复制失败");
        }
        timer = window.setTimeout(() => { btn.textContent = orig; }, 1600);
      });
    });

    // Right Sticky TOC Scroll Spy
    if (docsTocList && "IntersectionObserver" in window) {
      const tocLinks = [...docsTocList.querySelectorAll(".docs-toc-link")];
      const headings = tocLinks
        .map((l) => {
          const id = decodeURIComponent((l.getAttribute("href") || "").replace(/^#/, ""));
          return id ? document.getElementById(id) : null;
        })
        .filter(Boolean);

      if (headings.length) {
        const setActive = (id) => {
          tocLinks.forEach((l) => {
            const targetId = decodeURIComponent((l.getAttribute("href") || "").replace(/^#/, ""));
            l.classList.toggle("active", targetId === id);
          });
        };
        tocObserver = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) setActive(entry.target.id);
          }
        }, { rootMargin: "-84px 0px -68% 0px", threshold: 0 });
        headings.forEach((h) => tocObserver.observe(h));
      }
    }
  }
  bindDocsArticle();

  // Sidebar branch collapse persistence
  if (docsNavTree) {
    const BRANCH_KEY = "maapetit-doc-collapsed-v2";
    const readCollapsed = () => {
      try {
        const arr = JSON.parse(localStorage.getItem(BRANCH_KEY) || "[]");
        return new Set(Array.isArray(arr) ? arr : []);
      } catch {
        return new Set();
      }
    };
    const writeCollapsed = (set) => {
      try { localStorage.setItem(BRANCH_KEY, JSON.stringify([...set])); } catch {}
    };
    const collapsed = readCollapsed();
    docsNavTree.querySelectorAll(".docs-branch").forEach((branch) => {
      const key = branch.dataset.branch || "";
      const hasActive = Boolean(branch.querySelector(".docs-nav-item.active"));
      if (key && !hasActive && collapsed.has(key)) branch.classList.remove("open");
      const toggle = branch.querySelector("[data-toggle-branch]");
      toggle?.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = branch.classList.toggle("open");
        if (key) {
          if (isOpen) collapsed.delete(key);
          else collapsed.add(key);
          writeCollapsed(collapsed);
        }
      });
    });
  }

  // Restore after branch visibility is resolved. Never scroll the article to reveal a nav link.
  if (currentLink) {
    const scrollKey = () => `maapetit-doc-scroll-${root.lang}`;
    try {
      docsSidebar.scrollTop = Number(sessionStorage.getItem(scrollKey()));
    } catch {}
    function revealCurrentLink() {
      const link = currentLink.getBoundingClientRect();
      const sidebar = docsSidebar.getBoundingClientRect();
      const top = mobileDocs.matches ? docsSidebarCloseBtn.parentElement.getBoundingClientRect().bottom : sidebar.top;
      if (link.top < top) docsSidebar.scrollTop -= top - link.top + 12;
      else if (link.bottom > sidebar.bottom) docsSidebar.scrollTop += link.bottom - sidebar.bottom + 12;
    }
    revealCurrentLink();

    // Both languages use the same navigation tree. Keep its nodes and event handlers.
    const links = [...docsNavTree.querySelectorAll("a[href]")];
    const languageLink = document.querySelector(".lang-switch");
    const fields = [
      ["textContent", `.docs-brand-badge, .docs-top-tab, .docs-search-trigger-text, .nav-link-label,
        .qq-item-title, .qq-item-sub, .mobile-drawer-link span:first-child, .docs-sidebar-mobile-close span,
        .docs-nav-group-title, .docs-nav-item, #docsFilterEmpty > div, #openCmdkFromEmpty,
        .docs-toc-title, #cmdkCount, #lbTitle`],
      ["innerHTML", ".cmdk-hints"],
      ["href", '.brand-wordmark, .docs-brand-badge, .docs-top-tab, .topbar-nav a[href^="/"], .mobile-drawer-link[href^="/"], .docs-nav-item'],
      ["aria-label", `#lightbox, #lbPrev, #lbNext, .brand-wordmark, .docs-top-tabs, .topbar-nav, #cmdkTrigger,
        .lang-switch, #themeToggle, #mobileMenuBtn, #docsSidebarToggle, #docsSidebar, #docsSidebarCloseBtn,
        #docsFilterClear, #docsNavTree, .docs-branch-toggle, #docsToc, #docsBackTopBtn,
        #docsMobileFab, .cmdk-modal`],
      ["title", ".lang-switch, #themeToggle, #docsSidebarToggle, #docsBackTopBtn"],
      ["placeholder", "#docsFilterInput, #cmdkInput"],
      ["alt", "#lightboxImg"],
      ["data-lang", ".lang-switch"],
      ["data-search-index", "#cmdkOverlay"],
    ];
    const translations = new Map();
    function readLabels(doc) {
      return fields.map(([field, selector]) => Array.from(doc.querySelectorAll(selector), (el) =>
        field === "textContent" || field === "innerHTML" ? el[field] : el.getAttribute(field)));
    }
    function setLanguage(lang) {
      const values = translations.get(lang);
      root.lang = lang;
      isEn = lang === "en";
      fields.forEach(([field, selector], i) => {
        document.querySelectorAll(selector).forEach((el, j) => {
          if (field === "textContent" || field === "innerHTML") el[field] = values[i][j];
          else el.setAttribute(field, values[i][j]);
        });
      });
      docsFilterInput.value = "";
      docsFilterInput.dispatchEvent(new Event("input"));
      cmdkResults.replaceChildren();
    }

    // Align the section at the reading line if both outlines match. Translations
    // with a different structure can only share overall reading progress.
    function captureReadingPosition() {
      const selector = ".docs-prose h2, .docs-prose h3";
      const headings = [...docsArticle.querySelectorAll(selector)];
      const line = topbarEl.offsetHeight + 16;
      const offset = (el) => el.getBoundingClientRect().top + scrollY - line;
      const offsets = headings.map(offset);
      const last = root.scrollHeight - innerHeight;
      const y = scrollY;
      return () => {
        const limit = root.scrollHeight - innerHeight;
        if (y <= 0 || last <= 0) return 0;
        if (y >= last - 1) return limit;
        const next = docsArticle.querySelectorAll(selector);
        if (next.length !== headings.length || headings.some((el, i) => el.tagName !== next[i].tagName)) {
          return limit * y / last;
        }
        let i = offsets.length - 1;
        while (i >= 0 && offsets[i] > y) i--;
        const start = i < 0 ? 0 : offsets[i];
        const end = offsets[i + 1] ?? last;
        const from = i < 0 ? 0 : offset(next[i]);
        const to = next[i + 1] ? offset(next[i + 1]) : limit;
        return from + (to - from) * (y - start) / (end - start);
      };
    }

    const metadata = ['meta[name="description"]', 'meta[property="og:title"]',
      'meta[property="og:description"]', 'meta[property="og:url"]'];
    function readPage(doc) {
      const lang = doc.documentElement.lang;
      if (!translations.has(lang)) {
        const labels = readLabels(doc);
        const current = translations.get(root.lang);
        if (current && labels.some((list, i) => list.length !== current[i].length)) {
          throw new Error("Document navigation differs");
        }
        translations.set(lang, labels);
      }
      return {
        lang,
        title: doc.title,
        article: doc.getElementById("docsArticle").innerHTML,
        toc: doc.getElementById("docsTocList").innerHTML,
        section: doc.querySelector(".docs-top-tab.active")?.pathname,
        language: doc.querySelector(".lang-switch").getAttribute("href"),
        canonical: doc.head.querySelector('link[rel="canonical"]').href,
        metadata: metadata.map((selector) => doc.head.querySelector(selector).content),
      };
    }

    // Keep visited articles so popstate can restore the DOM before native scroll restoration.
    const pages = new Map([[currentLink.pathname, readPage(document)]]);
    let pending;
    function showPage(path, page) {
      const translating = page.lang !== root.lang;
      const sidebarTop = docsSidebar.scrollTop;
      const tocTop = docsTocList.scrollTop;
      if (translating) setLanguage(page.lang);
      const link = links.find((item) => item.pathname === path);
      currentLink.classList.remove("active");
      currentLink.removeAttribute("aria-current");
      currentLink = link;
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
      link.closest(".docs-branch")?.classList.add("open");
      if (link.closest("[hidden]")) {
        docsFilterInput.value = "";
        docsFilterInput.dispatchEvent(new Event("input"));
      }
      if (translating) docsSidebar.scrollTop = sidebarTop;
      else revealCurrentLink();
      document.title = page.title;
      document.head.querySelector('link[rel="canonical"]').href = page.canonical;
      metadata.forEach((selector, i) => { document.head.querySelector(selector).content = page.metadata[i]; });
      languageLink.setAttribute("href", page.language);
      document.querySelectorAll(".docs-top-tab").forEach((tab) => {
        tab.classList.toggle("active", tab.pathname === page.section);
      });
      docsArticle.innerHTML = page.article;
      docsTocList.innerHTML = page.toc;
      docsTocList.scrollTop = translating ? tocTop : 0;
      bindDocsArticle();
      closeDocsMobileSidebar();
      closeLightbox();
      closeCmdk();
      docsArticle.focus({ preventScroll: true });
    }

    document.addEventListener("click", async (event) => {
      const link = event.target.closest("a[href]");
      if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
          event.shiftKey || event.altKey || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;

      // A later native navigation must also win while the browser waits for its response.
      pending?.abort();
      const translating = link === languageLink;
      if (link.origin !== location.origin || (!translating && !links.includes(link))) return;
      event.preventDefault();
      const controller = new AbortController();
      pending = controller;
      try {
        let page = pages.get(link.pathname);
        if (!page) {
          const response = await fetch(link.href, { mode: "same-origin", signal: controller.signal });
          if (!response.ok || response.redirected) throw new Error("Document unavailable");
          const html = await response.text();
          if (controller.signal.aborted) return;
          const doc = new DOMParser().parseFromString(html, "text/html");
          const expectedLang = translating ? (isEn ? "zh-CN" : "en") : root.lang;
          if (doc.documentElement.lang !== expectedLang ||
              (translating && doc.querySelector(".lang-switch")?.pathname !== currentLink.pathname) ||
              doc.querySelector('#docsNavTree [aria-current="page"]')?.getAttribute("href") !== link.getAttribute("href") ||
              doc.head.querySelector("script[defer]")?.src !== document.head.querySelector("script[defer]").src ||
              doc.head.querySelector('link[rel="stylesheet"]')?.href !== document.head.querySelector('link[rel="stylesheet"]').href) {
            throw new Error("Document templates differ");
          }
          page = readPage(doc);
          pages.set(link.pathname, page);
        }
        const restore = translating ? captureReadingPosition() : null;
        if (location.href !== link.href) history.pushState(null, "", link.href);
        if (link !== currentLink) showPage(link.pathname, page);
        else closeDocsMobileSidebar();
        window.scrollTo({ top: restore ? restore() : 0, behavior: "instant" });
      } catch {
        if (!controller.signal.aborted) location.assign(link.href);
      } finally {
        if (pending === controller) pending = null;
      }
    });

    window.addEventListener("popstate", () => {
      pending?.abort();
      if (location.pathname === currentLink.pathname) return;
      const page = pages.get(location.pathname);
      if (page) showPage(location.pathname, page);
      else location.reload();
    });

    window.addEventListener("pagehide", () => {
      pending?.abort();
      try { sessionStorage.setItem(scrollKey(), String(docsSidebar.scrollTop)); } catch {}
    });
  }

  // Sidebar real-time filter
  if (docsFilterInput && docsNavTree) {
    const applySidebarFilter = () => {
      const q = docsFilterInput.value.trim().toLowerCase();
      docsFilterClear?.classList.toggle("show", q.length > 0);
      if (docsFilterSlash) docsFilterSlash.style.display = q.length > 0 ? "none" : "";

      let visibleCount = 0;
      const topItems = [...docsNavTree.querySelectorAll(":scope > .docs-nav-list > .docs-nav-item")];
      topItems.forEach((item) => {
        const hit = !q || (item.textContent || "").toLowerCase().includes(q);
        item.hidden = !hit;
        if (hit) visibleCount++;
      });

      docsNavTree.querySelectorAll(".docs-nav-group").forEach((group) => {
        let groupHits = 0;
        group.querySelectorAll(":scope > .docs-nav-list > .docs-nav-item").forEach((item) => {
          const hit = !q || (item.textContent || "").toLowerCase().includes(q);
          item.hidden = !hit;
          if (hit) groupHits++;
        });
        group.querySelectorAll(":scope > .docs-nav-list > .docs-branch").forEach((branch) => {
          const parentLink = branch.querySelector(":scope > .docs-branch-row > .docs-nav-item");
          const childLinks = [...branch.querySelectorAll(":scope > .docs-branch-children > .docs-nav-item")];
          const parentHit = !q || (parentLink?.textContent || "").toLowerCase().includes(q);
          let childHits = 0;
          childLinks.forEach((ch) => {
            const hit = !q || parentHit || (ch.textContent || "").toLowerCase().includes(q);
            ch.hidden = !hit;
            if (hit) childHits++;
          });
          const showBranch = parentHit || childHits > 0;
          branch.hidden = !showBranch;
          if (q && showBranch) branch.classList.add("open");
          if (showBranch) groupHits++;
        });
        group.hidden = groupHits === 0;
        visibleCount += groupHits;
      });

      if (docsFilterEmpty) {
        docsFilterEmpty.hidden = visibleCount > 0;
      }
    };

    docsFilterInput.addEventListener("input", applySidebarFilter);
    docsFilterClear?.addEventListener("click", () => {
      docsFilterInput.value = "";
      applySidebarFilter();
      docsFilterInput.focus();
    });
    document.getElementById("openCmdkFromEmpty")?.addEventListener("click", () => {
      openCmdk(docsFilterInput.value.trim());
    });
  }

  // Global Command Palette (⌘K / Ctrl+K) with lazy search-{zh|en}.json fetch
  const searchIndexes = new Map();
  let cmdkMatches = [];
  let cmdkActiveIdx = 0;

  const ensureSearchIndex = () => {
    const url = cmdkOverlay.dataset.searchIndex;
    if (!searchIndexes.has(url)) {
      const request = fetch(url)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((rows) => {
          return Array.isArray(rows)
            ? rows.map((row) => {
                const titleLow = (row.title || "").toLowerCase();
                const secLow = (row.section || "").toLowerCase();
                const excerptLow = (row.excerpt || "").toLowerCase();
                const headings = Array.isArray(row.headings)
                  ? row.headings.map((h) => ({ ...h, _low: (h.text || "").toLowerCase() }))
                  : [];
                const headingsLow = headings.map((h) => h._low).join(" ");
                return {
                  ...row,
                  headings,
                  _titleLow: titleLow,
                  _secLow: secLow,
                  _excerptLow: excerptLow,
                  _haystack: `${titleLow} ${secLow} ${headingsLow} ${excerptLow}`,
                };
              })
            : [];
        })
        .catch(() => {
          searchIndexes.delete(url);
          return [];
        });
      searchIndexes.set(url, request);
    }
    return searchIndexes.get(url);
  };

  const highlightTerms = (text, terms) => {
    const safe = escapeHtml(text || "");
    if (!terms.length) return safe;
    const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
    if (!escaped.length) return safe;
    return safe.replace(new RegExp(`(${escaped.join("|")})`, "ig"), "<mark>$1</mark>");
  };

  const renderCmdkResults = async () => {
    if (!cmdkInput || !cmdkResults) return;
    const raw = cmdkInput.value.trim();
    const lang = root.lang;
    const rows = await ensureSearchIndex();
    if (root.lang !== lang || cmdkInput.value.trim() !== raw) return;

    const terms = raw ? raw.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const fullQuery = raw.toLowerCase();

    if (!raw) {
      cmdkMatches = rows.slice(0, 8).map((row) => ({ row, matchedHeading: null }));
    } else {
      const scored = [];
      for (const row of rows) {
        if (!terms.every((t) => row._haystack.includes(t))) continue;
        let score = 0;
        if (row._titleLow === fullQuery) score += 120;
        else if (row._titleLow.startsWith(fullQuery)) score += 90;
        else if (row._titleLow.includes(fullQuery)) score += 65;

        let matchedHeading = null;
        for (const h of row.headings) {
          if (terms.every((t) => h._low.includes(t))) {
            matchedHeading = h;
            score += h._low === fullQuery ? 80 : 48;
            break;
          }
          if (!matchedHeading && terms.some((t) => h._low.includes(t))) {
            matchedHeading = h;
            score += 24;
          }
        }
        for (const t of terms) {
          if (row._titleLow.includes(t)) score += 26;
          if (row._secLow.includes(t)) score += 10;
          if (row._excerptLow.includes(t)) score += 8;
        }
        scored.push({ row, score, matchedHeading });
      }
      scored.sort((a, b) => b.score - a.score);
      cmdkMatches = scored.slice(0, 14);
    }

    cmdkActiveIdx = Math.min(cmdkActiveIdx, Math.max(0, cmdkMatches.length - 1));
    if (cmdkCount) {
      cmdkCount.textContent = isEn ? `${cmdkMatches.length} results` : `${cmdkMatches.length} 篇匹配`;
    }

    if (!cmdkMatches.length) {
      cmdkResults.innerHTML = `<div style="padding:28px 16px;text-align:center;font-size:13.5px;color:var(--ink-muted)">${isEn ? "No matching documentation found." : "未找到相关文档，试试“钓鱼”“工作台”或“F9”"}</div>`;
      return;
    }

    cmdkResults.innerHTML = cmdkMatches.map(({ row, matchedHeading }, i) => {
      const safeUrl = typeof row.url === "string" && row.url.startsWith("/") && !row.url.startsWith("//") ? row.url : "/docs/";
      const href = matchedHeading?.id ? `${safeUrl}#${encodeURIComponent(matchedHeading.id)}` : safeUrl;
      const desc = matchedHeading?.text ? `# ${matchedHeading.text}` : (row.excerpt || "").slice(0, 72);
      return `<a href="${escapeHtml(href)}" class="cmdk-item${i === cmdkActiveIdx ? " active" : ""}" data-cmdk-idx="${i}">
        <div class="cmdk-item-main">
          <div class="cmdk-item-top">
            ${row.section ? `<span class="cmdk-item-sec">${escapeHtml(row.section)}</span>` : ""}
            <span class="cmdk-item-title">${highlightTerms(row.title, terms)}</span>
          </div>
          ${desc ? `<div class="cmdk-item-desc">${highlightTerms(desc, terms)}</div>` : ""}
        </div>
        <span class="kbd-pill">↵</span>
      </a>`;
    }).join("");

    cmdkResults.querySelectorAll(".cmdk-item").forEach((el) => {
      el.addEventListener("mouseenter", () => {
        cmdkActiveIdx = Number(el.dataset.cmdkIdx);
        cmdkResults.querySelectorAll(".cmdk-item").forEach((node, idx) => node.classList.toggle("active", idx === cmdkActiveIdx));
      });
      el.addEventListener("click", () => closeCmdk());
    });
  };

  function openCmdk(prefill = "") {
    if (!cmdkOverlay || !cmdkInput) return;
    cmdkInput.value = prefill;
    cmdkActiveIdx = 0;
    cmdkOverlay.classList.add("open");
    cmdkOverlay.setAttribute("aria-hidden", "false");
    renderCmdkResults();
    window.setTimeout(() => cmdkInput.focus(), 40);
  }
  function closeCmdk() {
    if (!cmdkOverlay) return;
    cmdkOverlay.classList.remove("open");
    cmdkOverlay.setAttribute("aria-hidden", "true");
  }

  cmdkTrigger?.addEventListener("click", () => openCmdk(""));
  cmdkOverlay?.addEventListener("click", closeCmdk);
  cmdkOverlay?.querySelector(".cmdk-modal")?.addEventListener("click", (e) => e.stopPropagation());

  let cmdkTimer = 0;
  cmdkInput?.addEventListener("input", () => {
    cmdkActiveIdx = 0;
    clearTimeout(cmdkTimer);
    cmdkTimer = window.setTimeout(renderCmdkResults, 70);
  });
  cmdkInput?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      cmdkActiveIdx = (cmdkActiveIdx + 1) % Math.max(1, cmdkMatches.length);
      cmdkResults?.querySelectorAll(".cmdk-item").forEach((node, idx) => {
        const on = idx === cmdkActiveIdx;
        node.classList.toggle("active", on);
        if (on) node.scrollIntoView({ block: "nearest" });
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      cmdkActiveIdx = (cmdkActiveIdx - 1 + Math.max(1, cmdkMatches.length)) % Math.max(1, cmdkMatches.length);
      cmdkResults?.querySelectorAll(".cmdk-item").forEach((node, idx) => {
        const on = idx === cmdkActiveIdx;
        node.classList.toggle("active", on);
        if (on) node.scrollIntoView({ block: "nearest" });
      });
    } else if (e.key === "Enter") {
      const activeEl = cmdkResults?.querySelector(`.cmdk-item[data-cmdk-idx="${cmdkActiveIdx}"]`);
      if (activeEl) {
        e.preventDefault();
        activeEl.click();
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (cmdkOverlay && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (cmdkOverlay?.classList.contains("open")) closeCmdk();
      else openCmdk("");
    } else if (e.key === "/" && !cmdkOverlay?.classList.contains("open") && docsFilterInput) {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag !== "input" && tag !== "textarea" && !document.activeElement?.isContentEditable) {
        e.preventDefault();
        if (mobileDocs.matches) openDocsMobileSidebar();
        else setSidebarCollapsed(false);
        docsFilterInput.focus();
      }
    } else if (e.key === "Escape") {
      closeCmdk();
      closeDocsMobileSidebar();
    }
  });
}

/* ========= 8. GLOBAL KEYBOARD HANDLER ========= */
document.addEventListener("keydown", (e) => {
  if (lightboxEl?.classList.contains("open")) {
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") lbStepHandler?.(-1);
    else if (e.key === "ArrowRight") lbStepHandler?.(1);
    return;
  }
  if (e.key === "Escape") {
    closeDownloadMenu();
    qqWrap?.classList.remove("open");
    qqBtn?.setAttribute("aria-expanded", "false");
    closeMobileDrawer();
  }
});
