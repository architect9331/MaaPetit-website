const root = document.documentElement;
const isEn = root.lang === "en";
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
const ASSET_RE = /^MaaPetit-v.+-win-x86_64\.zip$/;
const FOCUSABLE_SEL = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
// 默认深色主题（若未显式切为 light 则始终 dark）
const isDarkTheme = () => root.dataset.theme !== "light";

// ---- 追踪键鼠输入方式（仅键盘打开浮层/灯箱时关闭恢复聚焦，防鼠标点击残留焦点环）
let lastInputKey = false;
document.addEventListener("keydown", (e) => { if (!e.metaKey && !e.ctrlKey && !e.altKey) lastInputKey = true; }, true);
document.addEventListener("pointerdown", () => { lastInputKey = false; }, true);

// ---- 统一滚动锁 & Tab 焦点陷阱
let drawerOpen = false;
let lbOpen = false;
let tocOpen = false;
let activePopKey = null;
const syncBodyScrollLock = () => {
  document.body.style.overflow = lbOpen || drawerOpen || tocOpen ? "hidden" : "";
};
const trapTabKey = (container, e) => {
  if (!container) return;
  const list = [...container.querySelectorAll(FOCUSABLE_SEL)].filter(
    (el) => !el.hidden && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden",
  );
  if (!list.length) return;
  const first = list[0];
  const last = list[list.length - 1];
  if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) {
    e.preventDefault();
    first.focus();
  }
};

// ---- 可打断底部 Toast
const toastEl = document.querySelector("[data-toast]");
let toastTimer = 0;
const showToast = (msg) => {
  if (!toastEl || !msg) return;
  toastEl.textContent = msg;
  toastEl.classList.add("is-open");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("is-open"), 2200);
};

// ---- 剪贴板复制（含 execCommand 兜底）
const copyText = async (text) => {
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
};

// ---- 主题切换动效（从触发点向外扩散的径向过渡 + 窄环带光效 Canvas，百分比裁切兼容 HiDPI）
let fallbackTimer = 0;
let activeVT = null;
let activeOverlayCleanup = null;
let vtSeq = 0;
let redrawStarsNow = () => {};
let syncStars = () => {};
const runIdle = (fn, timeout = 1400) => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fn, { timeout });
  else window.setTimeout(fn, Math.min(timeout, 900));
};

const THEME_FX_DURATION = 700;
const ACCENT_FX_DURATION = 460;

const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);

const VT_CLASSES = ["vt-snap", "vt-pending-c"];

const getOriginPoint = (originEl) => {
  const rect = originEl?.getBoundingClientRect?.();
  const hasRect = rect && (rect.width > 0 || rect.height > 0);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const x = hasRect ? rect.left + rect.width / 2 : vw - 48;
  const y = hasRect ? rect.top + rect.height / 2 : 36;
  const maxR = Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y));
  return { x, y, vw, vh, maxR };
};

const readSnapshotBox = () => {
  const g = getComputedStyle(root, "::view-transition-group(root)");
  const w = parseFloat(g.width);
  const h = parseFloat(g.height);
  return {
    w: Number.isFinite(w) && w > 0 ? w : window.innerWidth,
    h: Number.isFinite(h) && h > 0 ? h : window.innerHeight,
  };
};

const readAnimProgress = (anim, t0, duration, now) => {
  try {
    const p = anim?.effect?.getComputedTiming?.().progress;
    if (typeof p === "number" && Number.isFinite(p)) return Math.min(1, Math.max(0, p));
  } catch {}
  const ct = typeof anim?.currentTime === "number" ? anim.currentTime : now - t0;
  return Math.min(1, Math.max(0, ct / Math.max(1, duration)));
};

const clearVtRootState = () => {
  root.classList.remove(...VT_CLASSES);
  root.style.removeProperty("--vt-x");
  root.style.removeProperty("--vt-y");
};

const abortRunningTransition = () => {
  if (activeOverlayCleanup) {
    const fn = activeOverlayCleanup;
    activeOverlayCleanup = null;
    try { fn(); } catch {}
  }
  if (activeVT) {
    const vt = activeVT;
    activeVT = null;
    try { vt.skipTransition(); } catch {}
  }
  clearVtRootState();
  document.querySelectorAll(".vt-fx-canvas").forEach((n) => n.remove());
};

const pulseOriginBtn = (originEl) => {
  if (!originEl?.classList?.contains("glass-circle")) return;
  originEl.classList.remove("is-pulsing");
  void originEl.offsetWidth;
  originEl.classList.add("is-pulsing");
  window.setTimeout(() => originEl.classList.remove("is-pulsing"), 520);
};

const readCssVar = (name, fallback) =>
  (getComputedStyle(root).getPropertyValue(name) || "").trim() || fallback;

const snapMutate = (mutate, usingVT) => {
  root.classList.add("vt-snap");
  mutate(usingVT);
  redrawStarsNow();
  void root.offsetHeight;
};

// ---- 边缘粒子与画布工具
const drawFourPointStar = (ctx, cx, cy, size) => {
  const inner = size * 0.28;
  ctx.beginPath();
  ctx.moveTo(cx, cy - size);
  ctx.quadraticCurveTo(cx + inner * 0.4, cy - inner * 0.4, cx + size, cy);
  ctx.quadraticCurveTo(cx + inner * 0.4, cy + inner * 0.4, cx, cy + size);
  ctx.quadraticCurveTo(cx - inner * 0.4, cy + inner * 0.4, cx - size, cy);
  ctx.quadraticCurveTo(cx - inner * 0.4, cy - inner * 0.4, cx, cy - size);
  ctx.closePath();
  ctx.fill();
};

const createSeededParticles = (count) =>
  Array.from({ length: count }, (_, i) => {
    const s1 = Math.sin(i * 127.1 + 3.1) * 43758.5453;
    const s2 = Math.sin(i * 269.5 + 7.7) * 43758.5453;
    const s3 = Math.sin(i * 419.2 + 1.9) * 43758.5453;
    const r1 = s1 - Math.floor(s1);
    const r2 = s2 - Math.floor(s2);
    const r3 = s3 - Math.floor(s3);
    const isOuter = i % 2 === 0;
    return {
      angle: (i / count) * Math.PI * 2 + (r1 - 0.5) * 0.08,
      drift: (r2 - 0.5) * 0.24,
      offset: (isOuter ? 1 : -1) * (3 + r3 * 18),
      size: r1 > 0.8 ? 2.4 + r2 * 2.2 : 0.85 + r2 * 1.25,
      star: r1 > 0.8,
      phase: r3 * Math.PI * 2,
      isOuter,
      weight: 0.45 + r2 * 0.55,
    };
  });

const FX_C_PARTICLES = createSeededParticles(124);

const mountFxCanvas = (w, h) => {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement("canvas");
  canvas.className = "vt-fx-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d", { alpha: true });
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx?.clearRect(0, 0, w, h);
  return { canvas, ctx, dpr };
};

// ---- 从点击处向外扩散的径向过渡（百分比 circle() + 同源窄环带 Canvas）
const runThemeFxRadial = (originEl, mutate, { toDark, duration, seq, onDone }) => {
  const { x, y, vw, vh } = getOriginPoint(originEl);
  const oldAccent = readCssVar("--accent", toDark ? "#2D82B7" : "#F5CF61");
  const oldInk = toDark ? "#685544" : "#F7F2E6";
  let newAccent = oldAccent;

  let canvasW = vw;
  let canvasH = vh;
  const { canvas, ctx, dpr } = mountFxCanvas(canvasW, canvasH);

  let rafId = 0;
  let stopped = false;
  let clipAnim = null;
  const stopCanvas = (cancelClip = true) => {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (cancelClip) {
      try { clipAnim?.cancel(); } catch {}
    }
    clipAnim = null;
    canvas.remove();
  };
  activeOverlayCleanup = () => stopCanvas(true);

  const paintRing = (radius, fade, t) => {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasW, canvasH);
    if (radius < 1.5 || fade <= 0.005) return;

    const bandW = 24;
    const innerR = Math.max(0.5, radius - bandW);
    const outerR = radius + bandW;
    const g = ctx.createRadialGradient(x, y, innerR, x, y, outerR);
    g.addColorStop(0, "transparent");
    g.addColorStop(0.38, toDark ? "rgba(110,200,245,0.14)" : "rgba(252,227,157,0.22)");
    g.addColorStop(0.5, toDark ? "rgba(245,207,97,0.58)" : "rgba(255,250,235,0.74)");
    g.addColorStop(0.62, toDark ? "rgba(126,217,138,0.14)" : "rgba(110,200,245,0.16)");
    g.addColorStop(1, "transparent");
    ctx.globalAlpha = fade * 0.88;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, outerR, 0, Math.PI * 2);
    if (innerR > 1) ctx.arc(x, y, innerR, 0, Math.PI * 2, true);
    ctx.fill("evenodd");

    ctx.globalAlpha = fade * 0.88;
    ctx.strokeStyle = newAccent;
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    const densityScale = Math.min(1, radius / 180);
    const innerColor = toDark ? newAccent : "#ffffff";
    const outerColor = toDark ? oldAccent : oldInk;
    for (let i = 0; i < FX_C_PARTICLES.length; i++) {
      const p = FX_C_PARTICLES[i];
      if (i / FX_C_PARTICLES.length > 0.22 + densityScale * 0.78) continue;
      const a = p.angle + p.drift * t;
      const pr = radius + p.offset * (0.65 + 0.35 * densityScale);
      if (pr <= 2) continue;
      const px = x + Math.cos(a) * pr;
      const py = y + Math.sin(a) * pr;
      if (px < -16 || py < -16 || px > canvasW + 16 || py > canvasH + 16) continue;
      const twinkle = 0.55 + 0.45 * Math.sin(t * Math.PI * 3.5 + p.phase);
      ctx.globalAlpha = fade * p.weight * twinkle * (p.star ? 0.92 : 0.7);
      ctx.fillStyle = p.isOuter ? outerColor : innerColor;
      if (p.star) {
        drawFourPointStar(ctx, px, py, p.size);
      } else {
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  };

  try {
    root.style.setProperty("--vt-x", `${((x / vw) * 100).toFixed(3)}%`);
    root.style.setProperty("--vt-y", `${((y / vh) * 100).toFixed(3)}%`);
    root.classList.add("vt-pending-c");
    const vt = document.startViewTransition(() => {
      if (seq !== vtSeq || stopped) return;
      snapMutate(mutate, true);
      newAccent = readCssVar("--accent", toDark ? "#F5CF61" : "#2D82B7");
      document.body.append(canvas);
    });
    activeVT = vt;

    vt.ready
      .then(() => {
        if (seq !== vtSeq || stopped) return;
        const box = readSnapshotBox();
        if (Math.abs(box.w - canvasW) > 0.5 || Math.abs(box.h - canvasH) > 0.5) {
          canvasW = box.w;
          canvasH = box.h;
          canvas.style.width = `${canvasW}px`;
          canvas.style.height = `${canvasH}px`;
          canvas.width = Math.round(canvasW * dpr);
          canvas.height = Math.round(canvasH * dpr);
          ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        const maxR = Math.hypot(Math.max(x, canvasW - x), Math.max(y, canvasH - y)) + 2;
        const diagNorm = Math.hypot(canvasW, canvasH) / Math.SQRT2;
        const xPct = ((x / canvasW) * 100).toFixed(3);
        const yPct = ((y / canvasH) * 100).toFixed(3);
        const STEPS = 60;
        const frames = Array.from({ length: STEPS + 1 }, (_, i) => {
          const r = maxR * easeInOutQuad(i / STEPS);
          const rPct = ((r / diagNorm) * 100).toFixed(3);
          return { clipPath: `circle(${rPct}% at ${xPct}% ${yPct}%)` };
        });
        clipAnim = root.animate(frames, {
          duration,
          easing: "linear",
          fill: "both",
          pseudoElement: "::view-transition-new(root)",
        });
        root.classList.remove("vt-pending-c");
        const t0 = performance.now();
        const renderAt = (t) => {
          const r = maxR * easeInOutQuad(t);
          const fadeIn = Math.min(1, t / 0.08);
          const fadeOut = t < 0.84 ? 1 : Math.max(0, (1 - t) / 0.16);
          paintRing(r, fadeIn * fadeOut, t);
        };
        renderAt(0);
        const tick = (now) => {
          if (stopped || seq !== vtSeq) return;
          const t = readAnimProgress(clipAnim, t0, duration, now);
          renderAt(t);
          if (t < 1) rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      })
      .catch(() => {});

    vt.finished.finally(() => {
      if (seq !== vtSeq) return;
      stopCanvas(false);
      activeOverlayCleanup = null;
      activeVT = null;
      requestAnimationFrame(() => {
        if (seq === vtSeq) clearVtRootState();
      });
      onDone?.(true);
    });
  } catch {
    stopCanvas(true);
    clearVtRootState();
    runFallback(() => mutate(false));
    onDone?.(false);
  }
};

const runFallback = (mutate) => {
  root.classList.add("theme-transitioning");
  mutate();
  clearTimeout(fallbackTimer);
  fallbackTimer = window.setTimeout(() => root.classList.remove("theme-transitioning"), 240);
};

const withThemeTransition = (originEl, mutate, opts = {}) => {
  const { isAccentOnly = false, toDark = isDarkTheme(), onDone } = opts;
  const duration = isAccentOnly ? ACCENT_FX_DURATION : THEME_FX_DURATION;

  if (reducedMotion.matches) {
    abortRunningTransition();
    mutate(false);
    onDone?.(false);
    return;
  }

  abortRunningTransition();
  const seq = ++vtSeq;

  if (typeof document.startViewTransition !== "function") {
    runFallback(() => mutate(false));
    onDone?.(false);
    return;
  }

  pulseOriginBtn(originEl);
  runThemeFxRadial(originEl, mutate, { toDark, duration, seq, onDone });
};

// ---- WeakMap 防竞态柔和文本切换
const textTimers = new WeakMap();
const clearTextSwap = (el) => {
  if (!el) return;
  const prev = textTimers.get(el);
  if (prev) { clearTimeout(prev); textTimers.delete(el); }
  el.classList.remove("is-text-swapping");
};
const swapTextSoft = (el, nextText) => {
  if (!el) return;
  clearTextSwap(el);
  if (el.textContent === nextText) return;
  if (reducedMotion.matches) { el.textContent = nextText; return; }
  el.classList.add("is-text-swapping");
  const id = window.setTimeout(() => {
    textTimers.delete(el);
    el.textContent = nextText;
    el.classList.remove("is-text-swapping");
  }, 90);
  textTimers.set(el, id);
};

// ---- 柔和图片切换（View Transition 期间传 instant=true 避免拍到半透明模糊快照）
const swapImageSoft = (img, nextSrc, nextAlt, isLightCapture, instant = false) => {
  if (!img || !nextSrc) return;
  const apply = () => {
    if (nextAlt !== undefined) img.alt = nextAlt;
    if (isLightCapture) img.setAttribute("data-light-capture", "");
    else img.removeAttribute("data-light-capture");
  };
  if (img.getAttribute("src") === nextSrc) {
    apply();
    if (instant) img.classList.remove("is-swapping");
    return;
  }
  const token = String(Number(img.dataset.swapToken || "0") + 1);
  img.dataset.swapToken = token;
  if (instant || reducedMotion.matches) {
    img.classList.remove("is-swapping");
    apply();
    img.src = nextSrc;
    return;
  }
  img.classList.add("is-swapping");
  const done = () => {
    if (img.dataset.swapToken !== token) return;
    requestAnimationFrame(() => img.classList.remove("is-swapping"));
  };
  img.addEventListener("load", done, { once: true });
  img.addEventListener("error", done, { once: true });
  apply();
  img.src = nextSrc;
  if (img.complete) done();
};

// ---- 深浅主题切换（自动跟随浏览器 prefers-color-scheme，支持手动切换与实时监听）
const colorSchemeQuery = matchMedia("(prefers-color-scheme: dark)");
const getSystemTheme = () => (colorSchemeQuery.matches ? "dark" : "light");
const getSavedTheme = () => {
  try {
    const t = localStorage.getItem("maapetit-theme");
    return t === "light" || t === "dark" ? t : null;
  } catch {
    return null;
  }
};
const initialTheme = getSavedTheme() || getSystemTheme();
if (root.dataset.theme !== initialTheme) root.dataset.theme = initialTheme;

const themeBtns = [...document.querySelectorAll("[data-theme-toggle]")];
const themeMeta = document.querySelector('meta[name="theme-color"]');
let targetTheme = initialTheme;
let syncOverviewCard = () => {};

const buildCelestialIcon = (idx, initialState) => {
  const maskId = `cel-mask-${idx}`;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "celestial-ico");
  svg.dataset.state = initialState;
  svg.innerHTML = `<defs><mask id="${maskId}"><rect x="0" y="0" width="24" height="24" fill="#fff"/><circle class="celestial-ico__cut" cx="12" cy="12" r="6.2" fill="#000"/></mask></defs><circle class="celestial-ico__core" cx="12" cy="12" r="7.4" mask="url(#${maskId})"/><g class="celestial-ico__rays"><line x1="12" y1="2.4" x2="12" y2="4.6"/><line x1="12" y1="19.4" x2="12" y2="21.6"/><line x1="2.4" y1="12" x2="4.6" y2="12"/><line x1="19.4" y1="12" x2="21.6" y2="12"/><line x1="5.2" y1="5.2" x2="6.8" y2="6.8"/><line x1="17.2" y1="17.2" x2="18.8" y2="18.8"/><line x1="5.2" y1="18.8" x2="6.8" y2="17.2"/><line x1="17.2" y1="6.8" x2="18.8" y2="5.2"/></g>`;
  return svg;
};

// 将主题按钮图标升级为几何形变日月 SVG（保留 16x16 尺寸与语义）
themeBtns.forEach((btn, idx) => {
  const oldSvg = btn.querySelector("svg");
  if (!oldSvg) return;
  const state = isDarkTheme() ? "sun" : "moon";
  oldSvg.replaceWith(buildCelestialIcon(idx, state));
});

const triggerIconSwap = (svg) => {
  if (!svg || reducedMotion.matches) return;
  svg.classList.remove("is-swapping");
  void svg.getBoundingClientRect();
  svg.classList.add("is-swapping");
  svg.addEventListener("animationend", () => svg.classList.remove("is-swapping"), { once: true });
};

const syncThemeUI = (animateIcons = false, instantImg = false) => {
  const dark = isDarkTheme();
  const nextState = dark ? "sun" : "moon";
  themeMeta?.setAttribute("content", dark ? "#151F30" : "#FAF5EA");
  themeBtns.forEach((btn) => {
    btn.setAttribute("aria-pressed", String(dark));
    if (btn.classList.contains("glass-circle")) {
      btn.setAttribute("aria-label", isEn ? (dark ? "Switch to light mode" : "Switch to dark mode") : dark ? "切换浅色模式" : "切换深色模式");
    }
    const cel = btn.querySelector(".celestial-ico");
    if (cel && cel.dataset.state !== nextState) {
      cel.dataset.state = nextState;
      if (animateIcons) triggerIconSwap(cel);
    }
    const txt = btn.querySelector("[data-theme-text]");
    if (txt) txt.textContent = isEn ? (dark ? "Dark" : "Light") : dark ? "深色" : "浅色";
  });
  syncOverviewCard(instantImg);
};

const toggleThemeFrom = (originEl) => {
  targetTheme = targetTheme === "dark" ? "light" : "dark";
  const next = targetTheme;
  withThemeTransition(
    originEl,
    (usingVT) => {
      root.dataset.theme = next;
      try {
        if (next === getSystemTheme()) localStorage.removeItem("maapetit-theme");
        else localStorage.setItem("maapetit-theme", next);
      } catch {}
      syncThemeUI(!usingVT, usingVT);
      if (!usingVT) redrawStarsNow();
    },
    {
      toDark: next === "dark",
    },
  );
};

themeBtns.forEach((btn) => {
  btn.addEventListener("click", () => toggleThemeFrom(btn));
});

const onSystemThemeChange = (e) => {
  const next = e.matches ? "dark" : "light";
  try { localStorage.removeItem("maapetit-theme"); } catch {}
  if (targetTheme === next && root.dataset.theme === next) return;
  targetTheme = next;
  if (document.hidden || reducedMotion.matches) {
    root.dataset.theme = next;
    syncThemeUI(false, true);
    redrawStarsNow();
    return;
  }
  withThemeTransition(
    themeBtns[0] || null,
    (usingVT) => {
      root.dataset.theme = next;
      syncThemeUI(!usingVT, usingVT);
      if (!usingVT) redrawStarsNow();
    },
    { toDark: next === "dark" },
  );
};
if (typeof colorSchemeQuery.addEventListener === "function") {
  colorSchemeQuery.addEventListener("change", onSystemThemeChange);
} else if (typeof colorSchemeQuery.addListener === "function") {
  colorSchemeQuery.addListener(onSystemThemeChange);
}

// ---- 视口与滚动缓存（置于星尘块之前避免 TDZ）
let vwCache = window.innerWidth;
let vhCache = window.innerHeight;
let isMobileCache = vwCache <= 680;
let maxScrollCache = Math.max(1, root.scrollHeight - vhCache);
let scrollYCache = window.scrollY;
const refreshViewportMetrics = () => {
  vwCache = window.innerWidth;
  vhCache = window.innerHeight;
  isMobileCache = vwCache <= 680;
  maxScrollCache = Math.max(1, root.scrollHeight - vhCache);
};
if ("ResizeObserver" in window && document.body) {
  new ResizeObserver(() => {
    maxScrollCache = Math.max(1, root.scrollHeight - vhCache);
  }).observe(document.body);
}

// ---- 3D 纵深星尘 Canvas（48 颗细腻光点，30 FPS + DPR 1 + 滚出首屏/后台/灯箱自动暂停）
const starCanvas = document.querySelector("[data-starfield]");
if (starCanvas && !reducedMotion.matches) {
  const ctx = starCanvas.getContext("2d");
  if (ctx) {
    const COUNT = 48;
    const STAR_FRAME_MS = 31.5;
    const stars = Array.from({ length: COUNT }, (_, i) => ({
      x: (Math.sin(i * 127.1 + 1.3) * 43758.5453 % 1) * 2 - 1,
      y: (Math.sin(i * 269.5 + 4.7) * 43758.5453 % 1) * 2 - 1,
      z: 0.2 + ((i + 0.5) / COUNT) * 0.8,
      vx: ((i % 5) - 2) * 0.000045,
      vy: -0.00004 - (i % 4) * 0.000018,
      vz: 0.00034 + (i % 3) * 0.00012,
      star: i % 4 === 0,
      hue: i % 7 === 0 ? "leaf" : i % 3 === 0 ? "sky" : i % 2 === 0 ? "gold" : "cream",
    }));
    let w = 0, h = 0;
    let mx = 0, my = 0, smx = 0, smy = 0;
    let lastDrawTs = 0;
    let raf = 0;
    const renderStars = (step, stepScale = 1) => {
      ctx.clearRect(0, 0, w, h);
      const dark = isDarkTheme();
      const hw = w * 0.5, hh = h * 0.5;
      const alphaBase = dark ? 0.42 : 0.24;
      for (const s of stars) {
        if (step) {
          s.z -= s.vz * stepScale;
          s.x += s.vx * stepScale;
          s.y += s.vy * stepScale;
          if (s.z <= 0.14 || Math.abs(s.x) > 1.35 || Math.abs(s.y) > 1.35) {
            s.z = 1;
            s.x = (Math.random() - 0.5) * 1.9;
            s.y = (Math.random() - 0.5) * 1.9;
          }
        }
        const inv = 1 / s.z;
        const px = hw + s.x * hw * 0.72 * inv - smx * 16 * inv;
        const py = hh + s.y * hh * 0.72 * inv - smy * 12 * inv;
        if (px < -10 || px > w + 10 || py < -10 || py > h + 10) continue;
        const depth = Math.min(1, Math.max(0, (1 - s.z) * 1.25));
        const r = 0.65 + depth * 1.35;
        ctx.globalAlpha = alphaBase * Math.sin(depth * Math.PI * 0.85 + 0.15);
        ctx.fillStyle = dark
          ? (s.hue === "gold" ? "#F5CF61" : s.hue === "sky" ? "#6EC8F5" : s.hue === "leaf" ? "#7ED98A" : "#F7F2E6")
          : (s.hue === "gold" ? "#E5A924" : s.hue === "sky" ? "#2D82B7" : s.hue === "leaf" ? "#4C9A3D" : "#8F7A66");
        if (s.star && depth > 0.32) {
          drawFourPointStar(ctx, px, py, r * 1.45);
        } else {
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };
    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      starCanvas.width = Math.round(w);
      starCanvas.height = Math.round(h);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      renderStars(false, 0);
    };
    resize();
    window.addEventListener("resize", resize, { passive: true });
    if (finePointer.matches) {
      window.addEventListener("pointermove", (e) => {
        mx = (e.clientX / (w || 1) - 0.5) * 2;
        my = (e.clientY / (h || 1) - 0.5) * 2;
      }, { passive: true });
    }
    const isStarsInRange = () => scrollYCache <= vhCache;
    redrawStarsNow = () => renderStars(false, 0);
    const draw = (ts = performance.now()) => {
      raf = 0;
      if (document.hidden || reducedMotion.matches || lbOpen || !isStarsInRange()) {
        lastDrawTs = 0;
        return;
      }
      if (lastDrawTs && ts - lastDrawTs < STAR_FRAME_MS) {
        raf = requestAnimationFrame(draw);
        return;
      }
      const dt = lastDrawTs ? Math.min((ts - lastDrawTs) / 1000, 1 / 20) : 1 / 30;
      lastDrawTs = ts;
      smx += (mx - smx) * (1 - Math.exp(-3.2 * dt));
      smy += (my - smy) * (1 - Math.exp(-3.2 * dt));
      renderStars(true, dt * 60);
      raf = requestAnimationFrame(draw);
    };
    const startStars = () => {
      if (!raf && !document.hidden && !reducedMotion.matches && !lbOpen && isStarsInRange()) {
        lastDrawTs = 0;
        raf = requestAnimationFrame(draw);
      }
    };
    const stopStars = () => {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      lastDrawTs = 0;
    };
    syncStars = () => (lbOpen || document.hidden || !isStarsInRange() ? stopStars() : startStars());
    document.addEventListener("visibilitychange", syncStars);
    if (isStarsInRange()) startStars();
  }
}

// ---- 双态顶栏 + 滚动浮出胶囊 + 全站纯线条返回顶部（含阅读进度环）+ 导航高亮
const siteHeader = document.querySelector("[data-site-header]");
const floatNav = document.querySelector("[data-float-nav]");
const backTopBtn = document.querySelector("[data-back-top]");
const backTopRing = backTopBtn?.querySelector("[data-back-top-ring]");
const backTopCirc = backTopRing ? 2 * Math.PI * Number(backTopRing.getAttribute("r") || 20.1) : 0;
let backTopHideTimer = 0;
let syncHeroStage = null;
let scrollQueued = false;

const updateScroll = () => {
  scrollQueued = false;
  scrollYCache = window.scrollY;
  siteHeader?.classList.toggle("is-scrolled", scrollYCache > 18);
  floatNav?.classList.toggle("is-visible", scrollYCache >= 360);
  if (backTopBtn) {
    const show = scrollYCache > 280;
    if (show && backTopBtn.hidden) {
      clearTimeout(backTopHideTimer);
      backTopBtn.hidden = false;
      requestAnimationFrame(() => { if (scrollYCache > 280) backTopBtn.classList.add("is-visible"); });
    } else if (show) {
      clearTimeout(backTopHideTimer);
      backTopBtn.classList.add("is-visible");
    } else if (!show && !backTopBtn.hidden) {
      backTopBtn.classList.remove("is-visible");
      clearTimeout(backTopHideTimer);
      backTopHideTimer = window.setTimeout(() => { if (window.scrollY <= 280) backTopBtn.hidden = true; }, 220);
    }
    if (backTopRing && backTopCirc > 0) {
      const progress = Math.min(1, Math.max(0, scrollYCache / maxScrollCache));
      backTopRing.style.strokeDashoffset = (backTopCirc * (1 - progress)).toFixed(2);
    }
  }
  syncStars();
  syncHeroStage?.();
};
window.addEventListener("scroll", () => {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(updateScroll);
}, { passive: true });
window.addEventListener("resize", () => {
  refreshViewportMetrics();
  updateScroll();
  if (drawerOpen && vwCache > 860) setDrawer(false, false);
  if (tocOpen && vwCache > 960) setTocSheet(false, false);
}, { passive: true });
updateScroll();
backTopBtn?.addEventListener("click", () => {
  // 鼠标点击不残留焦点环；键盘回车保留默认焦点流
  if (!lastInputKey) backTopBtn.blur();
  window.scrollTo({ top: 0, behavior: reducedMotion.matches ? "auto" : "smooth" });
});

const navAnchors = [...document.querySelectorAll("[data-nav-anchor]")];
if (navAnchors.length && "IntersectionObserver" in window) {
  const pairs = navAnchors.map((link) => ({ link, el: document.getElementById(link.dataset.navAnchor) })).filter((p) => p.el);
  if (pairs.length) {
    const spy = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        pairs.forEach(({ link, el }) => link.classList.toggle("is-current", el === e.target));
      }
    }, { rootMargin: "-22% 0px -65% 0px" });
    pairs.forEach(({ el }) => spy.observe(el));
  }
}

// ---- 移动端抽屉
const drawer = document.querySelector("[data-drawer]");
const drawerBackdrop = document.querySelector("[data-drawer-backdrop]");
const drawerOpenBtn = document.querySelector("[data-drawer-open]");
const drawerCloseBtn = document.querySelector("[data-drawer-close]");
let drawerRestore = false;

const setDrawer = (open, restoreFocus = true) => {
  if (!drawer || !drawerBackdrop || drawerOpen === open) return;
  drawerOpen = open;
  drawerOpenBtn?.setAttribute("aria-expanded", String(open));
  if (open) {
    closeAllPopovers(false);
    drawerRestore = lastInputKey;
    drawer.hidden = false;
    drawerBackdrop.hidden = false;
    syncBodyScrollLock();
    requestAnimationFrame(() => {
      drawer.classList.add("is-open");
      drawerBackdrop.classList.add("is-open");
    });
    if (drawerRestore) drawerCloseBtn?.focus({ preventScroll: true });
  } else {
    drawer.classList.remove("is-open");
    drawerBackdrop.classList.remove("is-open");
    syncBodyScrollLock();
    window.setTimeout(() => { if (!drawerOpen) { drawer.hidden = true; drawerBackdrop.hidden = true; } }, 280);
    if (restoreFocus && drawerRestore) drawerOpenBtn?.focus({ preventScroll: true });
  }
};
drawerOpenBtn?.addEventListener("click", () => setDrawer(!drawerOpen));
drawerCloseBtn?.addEventListener("click", () => setDrawer(false));
drawerBackdrop?.addEventListener("click", () => setDrawer(false, false));
drawer?.querySelectorAll("[data-drawer-link]").forEach((el) => el.addEventListener("click", () => setDrawer(false, false)));

// ---- 实时倒计时（Asia/Shanghai 06:00 日切 · 格连早/午/晚市 12:00 / 20:00 / 06:00）
const resetNodes = [...document.querySelectorAll("[data-clock-reset]")];
const marketNodes = [...document.querySelectorAll("[data-clock-market]")];
const periodNodes = [...document.querySelectorAll("[data-clock-market-period]")];
if (resetNodes.length || marketNodes.length) {
  const shFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Shanghai", hour12: false, hour: "2-digit", minute: "2-digit" });
  const fmt = (mins) => {
    const m = Math.max(1, mins);
    const h = Math.floor(m / 60);
    const r = m % 60;
    return h > 0 ? `${h}h${String(r).padStart(2, "0")}m` : `${r}m`;
  };
  const tickClock = () => {
    const p = Object.fromEntries(shFmt.formatToParts(new Date()).map((x) => [x.type, Number(x.value)]));
    const nowMin = (p.hour % 24) * 60 + p.minute;
    const resetMin = nowMin < 360 ? 360 - nowMin : 1440 - nowMin + 360;
    const rText = fmt(resetMin);
    resetNodes.forEach((n) => (n.textContent = rText));
    let period = "晚市", mMin = resetMin;
    if (nowMin >= 360 && nowMin < 720) { period = "早市"; mMin = 720 - nowMin; }
    else if (nowMin >= 720 && nowMin < 1200) { period = "午市"; mMin = 1200 - nowMin; }
    periodNodes.forEach((n) => (n.textContent = period));
    const mText = fmt(mMin);
    marketNodes.forEach((n) => (n.textContent = mText));
  };
  tickClock();
  window.setInterval(tickClock, 15000);
}

// ---- 全局全屏灯箱
const lightbox = document.querySelector("[data-lightbox]");
const lbImg = document.querySelector("[data-lb-img]");
const lbTitle = document.querySelector("[data-lb-title]");
const lbCount = document.querySelector("[data-lb-count]");
const lbCaption = document.querySelector("[data-lb-caption]");
const lbPrev = document.querySelector("[data-lb-prev]");
const lbNext = document.querySelector("[data-lb-next]");
const lbClose = document.querySelector("[data-lb-close]");
const lbStage = document.querySelector("[data-lb-stage]");
let lbItems = [];
let lbIndex = 0;
let lbTrigger = null;
let lbByKey = false;

const renderLightbox = () => {
  const item = lbItems[lbIndex];
  if (!item || !lbImg || !lightbox) return;
  swapImageSoft(lbImg, item.src, item.alt || item.title || "", Boolean(item.light));
  if (lbTitle) lbTitle.textContent = item.title || (isEn ? "Screenshot" : "实机截图");
  if (lbCaption) lbCaption.textContent = item.caption || "";
  const multi = lbItems.length > 1;
  if (lbCount) lbCount.textContent = multi ? `${lbIndex + 1} / ${lbItems.length}` : "";
  if (lbPrev) lbPrev.hidden = !multi;
  if (lbNext) lbNext.hidden = !multi;
};
const openLightbox = (items, start = 0, trigger = document.activeElement) => {
  if (!lightbox || !items.length) return;
  closeAllPopovers(false);
  lbItems = items;
  lbIndex = (start + items.length) % items.length;
  lbTrigger = trigger;
  lbByKey = lastInputKey;
  lbOpen = true;
  syncStars();
  syncHeroStage?.();
  lightbox.hidden = false;
  syncBodyScrollLock();
  renderLightbox();
  requestAnimationFrame(() => lightbox.classList.add("is-open"));
  if (lbByKey) lbClose?.focus({ preventScroll: true });
};
const closeLightbox = () => {
  if (!lightbox || !lbOpen) return;
  lbOpen = false;
  syncStars();
  syncHeroStage?.();
  lightbox.classList.remove("is-open");
  syncBodyScrollLock();
  window.setTimeout(() => { if (!lbOpen) lightbox.hidden = true; }, 220);
  if (lbByKey) lbTrigger?.focus?.({ preventScroll: true });
  else if (document.activeElement && lightbox.contains(document.activeElement)) document.activeElement.blur();
};
const stepLightbox = (d) => {
  if (!lbOpen || lbItems.length < 2) return;
  lbIndex = (lbIndex + d + lbItems.length) % lbItems.length;
  renderLightbox();
};
lbClose?.addEventListener("click", closeLightbox);
lbPrev?.addEventListener("click", () => stepLightbox(-1));
lbNext?.addEventListener("click", () => stepLightbox(1));
lbStage?.addEventListener("click", (e) => { if (e.target === lbStage) closeLightbox(); });
let lbTouchX = 0;
lbStage?.addEventListener("touchstart", (e) => (lbTouchX = e.changedTouches[0]?.clientX || 0), { passive: true });
lbStage?.addEventListener("touchend", (e) => {
  const dx = (e.changedTouches[0]?.clientX || 0) - lbTouchX;
  if (Math.abs(dx) > 48) stepLightbox(dx > 0 ? -1 : 1);
});

document.querySelectorAll("img[data-zoomable]").forEach((img) => {
  img.addEventListener("click", () => {
    const group = img.dataset.zoomGroup;
    const nodes = group ? [...document.querySelectorAll(`img[data-zoomable][data-zoom-group="${group}"]`)] : [img];
    openLightbox(
      nodes.map((n) => ({
        src: n.dataset.zoomSrc || n.currentSrc || n.getAttribute("src"),
        alt: n.alt,
        title: n.dataset.zoomTitle || n.alt,
        caption: n.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || "",
        light: n.hasAttribute("data-light-capture"),
      })),
      Math.max(0, nodes.indexOf(img)),
      img,
    );
  });
});
document.querySelectorAll("[data-zoom-src]").forEach((btn) => {
  btn.addEventListener("click", () => {
    openLightbox([{
      src: btn.dataset.zoomSrc,
      alt: btn.dataset.zoomTitle || "",
      title: btn.dataset.zoomTitle || "",
      caption: btn.dataset.zoomCaption || "",
      light: btn.dataset.zoomLight !== "false",
    }], 0, btn);
  });
});

// ---- Hero 真 3D 三联屏弧形轮播 + 鼠标阻尼透视 + 呼吸悬浮 + 滚动扇形展散 + 拖拽滑动
const tripRoot = document.querySelector("[data-triptych]");
const tripWorld = document.querySelector("[data-trip-world]");
const tripRig = document.querySelector("[data-trip-rig]");
const tripCards = [...document.querySelectorAll("[data-trip-card]")];
const tripDots = [...document.querySelectorAll("[data-trip-go]")];
const tripTitleEl = document.querySelector("[data-trip-title]");
const tripCountEl = document.querySelector("[data-trip-count]");
const tripPrevBtn = document.querySelector("[data-trip-prev]");
const tripNextBtn = document.querySelector("[data-trip-next]");
const tripZoomBtn = document.querySelector("[data-trip-zoom]");

if (tripRoot && tripRig && tripCards.length) {
  const N = tripCards.length;
  const overviewCard = tripCards.find((c) => c.dataset.key === "overview");
  const overviewImg = overviewCard?.querySelector("img");
  let activeIdx = 0;

  // 仅在浏览器空闲或悬停主题按钮时预加载另一套主题主屏图，避免抢占首屏 LCP 带宽
  if (overviewCard) {
    let oppositePreloaded = false;
    const preloadOpposite = () => {
      if (oppositePreloaded) return;
      oppositePreloaded = true;
      const src = isDarkTheme() ? overviewCard.dataset.lightSrc : overviewCard.dataset.darkSrc;
      if (!src) return;
      const im = new Image();
      im.src = src;
      im.decode?.().catch(() => {});
    };
    runIdle(preloadOpposite, 1600);
    themeBtns.forEach((btn) => {
      btn.addEventListener("pointerenter", preloadOpposite, { once: true, passive: true });
      btn.addEventListener("focus", preloadOpposite, { once: true });
    });
  }

  const updateCenterMeta = (animateTitle = true) => {
    const cur = tripCards[activeIdx];
    if (tripTitleEl && cur.dataset.title) {
      if (animateTitle) swapTextSoft(tripTitleEl, cur.dataset.title);
      else { clearTextSwap(tripTitleEl); tripTitleEl.textContent = cur.dataset.title; }
    }
    if (tripCountEl) tripCountEl.textContent = `${activeIdx + 1} / ${N}`;
    tripDots.forEach((d, i) => {
      const on = i === activeIdx;
      d.classList.toggle("is-active", on);
      d.setAttribute("aria-selected", String(on));
      d.tabIndex = on ? 0 : -1;
    });
    };

  syncOverviewCard = (instant = false) => {
    if (!overviewCard || !overviewImg) return;
    const wantDark = isDarkTheme();
    const src = wantDark ? overviewCard.dataset.darkSrc : overviewCard.dataset.lightSrc;
    swapImageSoft(overviewImg, src, overviewImg.alt, !wantDark, instant);
    updateCenterMeta(false);
  };

  let invalidateHeroRects = () => {};
  const applySlots = (animateTitle = true) => {
    tripCards.forEach((card, idx) => {
      let diff = (idx - activeIdx + N) % N;
      if (diff > N / 2) diff -= N;
      const slot =
        diff === 0 ? "center"
        : diff === -1 ? "left"
        : diff === 1 ? "right"
        : diff === -2 ? "far-left"
        : diff === 2 ? "far-right"
        : "hidden";
      card.dataset.slot = slot;
      card.setAttribute("aria-hidden", String(Math.abs(diff) > 1));
    });
    invalidateHeroRects();
    updateCenterMeta(animateTitle);
  };

  const goTo = (next, animateTitle = true) => {
    activeIdx = ((next % N) + N) % N;
    applySlots(animateTitle);
  };

  const openTripLightbox = (trigger) => {
    const items = tripCards.map((c) => {
      const im = c.querySelector("img");
      return {
        src: im.currentSrc || im.getAttribute("src"),
        alt: im.alt,
        title: c.dataset.title || im.alt,
        caption: c.dataset.caption || "",
        light: im.hasAttribute("data-light-capture"),
      };
    });
    openLightbox(items, activeIdx, trigger);
  };

  tripPrevBtn?.addEventListener("click", () => goTo(activeIdx - 1));
  tripNextBtn?.addEventListener("click", () => goTo(activeIdx + 1));
  tripZoomBtn?.addEventListener("click", () => openTripLightbox(tripZoomBtn));
  tripDots.forEach((dot, i) => {
    dot.addEventListener("click", () => goTo(i));
    dot.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); goTo(i + 1); tripDots[(i + 1) % N]?.focus({ preventScroll: true }); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); goTo(i - 1); tripDots[(i - 1 + N) % N]?.focus({ preventScroll: true }); }
      else if (e.key === "Home") { e.preventDefault(); goTo(0); tripDots[0]?.focus({ preventScroll: true }); }
      else if (e.key === "End") { e.preventDefault(); goTo(N - 1); tripDots[N - 1]?.focus({ preventScroll: true }); }
    });
  });

  // 水平拖拽/触摸滑动 + 点击左右翼旋转 / 点击中央进灯箱
  let dragStartX = 0, dragging = false, didDrag = false;
  tripWorld?.addEventListener("pointerdown", (e) => {
    if (e.button && e.button !== 0) return;
    dragStartX = e.clientX;
    dragging = true;
    didDrag = false;
  });
  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    if (Math.abs(e.clientX - dragStartX) > 12) didDrag = true;
  }, { passive: true });
  window.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartX;
    dragging = false;
    if (Math.abs(dx) > 45) goTo(activeIdx + (dx < 0 ? 1 : -1));
  });
  window.addEventListener("pointercancel", () => { dragging = false; didDrag = false; });
  const inRect = (rect, x, y) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  // 统一委托点击 + 3D 投影包围盒兜底，避免部分 Chromium 对 translateZ<0 侧翼外露边缘漏命中
  tripWorld?.addEventListener("click", (e) => {
    if (didDrag) { didDrag = false; return; }
    const hitCard = e.target.closest?.(".triptych__card");
    const hitSlot = hitCard?.dataset.slot;
    if (hitSlot === "center") { openTripLightbox(hitCard); return; }
    if (hitSlot === "left") { goTo(activeIdx - 1); return; }
    if (hitSlot === "right") { goTo(activeIdx + 1); return; }
    const { clientX: x, clientY: y } = e;
    const centerCard = tripCards[activeIdx];
    const leftCard = tripCards[(activeIdx - 1 + N) % N];
    const rightCard = tripCards[(activeIdx + 1) % N];
    if (centerCard && inRect(centerCard.getBoundingClientRect(), x, y)) { openTripLightbox(centerCard); return; }
    if (leftCard && inRect(leftCard.getBoundingClientRect(), x, y)) { goTo(activeIdx - 1); return; }
    if (rightCard && inRect(rightCard.getBoundingClientRect(), x, y)) goTo(activeIdx + 1);
  });

  // 交互按需 GPU 阻尼 3D 透视跟随 + 向下滚动 3D 扇形展散（阻尼收敛后自动停帧，静止零 GPU 合成开销）
  if (!reducedMotion.matches) {
    const heroEl = document.getElementById("download");
    const auroraBtn = heroEl?.querySelector(".btn-aurora");
    const ambientBg = document.querySelector(".ambient-bg:not(.ambient-bg--doc)");
    const inners = tripCards.map((c) => ({ card: c, el: c.querySelector(".triptych__inner"), glare: c.querySelector(".triptych__glare") }));
    const EPS = 0.001;
    let tx = 0, ty = 0, cx = 0, cy = 0, pointerInHero = false, tRaf = 0;
    let heroRect = null, centerRect = null, ptrX = 0, ptrY = 0, ptrDirty = false;
    let lastP = -1, lastMobile = null, stageDirty = true;

    const isHeroInRange = () => scrollYCache < vhCache * 1.45;
    const isHeroActive = () => !document.hidden && !reducedMotion.matches && !lbOpen && isHeroInRange();
    const cancelStageRaf = () => {
      if (tRaf) { cancelAnimationFrame(tRaf); tRaf = 0; }
    };
    const wakeStage = () => {
      if (!tRaf && isHeroActive()) tRaf = requestAnimationFrame(animateStage);
    };

    invalidateHeroRects = () => {
      centerRect = null;
      stageDirty = true;
      if (pointerInHero) ptrDirty = true;
      inners.forEach((it, i) => { if (i !== activeIdx) it.glare?.classList.remove("is-lit"); });
      wakeStage();
    };
    const sampleDocRect = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, docTop: r.top + scrollYCache, width: r.width || 1, height: r.height || 1 };
    };
    window.addEventListener("resize", () => { heroRect = null; centerRect = null; stageDirty = true; }, { passive: true });

    if (finePointer.matches && heroEl) {
      heroEl.addEventListener("pointerenter", () => {
        heroRect = sampleDocRect(heroEl);
        const centerItem = inners[activeIdx];
        if (centerItem?.el) centerRect = sampleDocRect(centerItem.el);
      }, { passive: true });
      heroEl.addEventListener("pointermove", (e) => {
        ptrX = e.clientX;
        ptrY = e.clientY;
        pointerInHero = true;
        ptrDirty = true;
        wakeStage();
      }, { passive: true });
      heroEl.addEventListener("pointerleave", () => {
        tx = 0; ty = 0; pointerInHero = false; ptrDirty = false;
        inners.forEach((it) => it.glare?.classList.remove("is-lit"));
        wakeStage();
      });
    }

    const animateStage = () => {
      tRaf = 0;
      if (!isHeroActive()) return;
      if (ptrDirty && heroEl) {
        ptrDirty = false;
        if (!heroRect) heroRect = sampleDocRect(heroEl);
        const hTop = heroRect.docTop - scrollYCache;
        tx = Math.max(-1, Math.min(1, ((ptrX - heroRect.left) / heroRect.width - 0.5) * 2));
        ty = Math.max(-1, Math.min(1, ((ptrY - hTop) / heroRect.height - 0.5) * 2));
        const centerItem = inners[activeIdx];
        if (centerItem?.glare) {
          if (!centerRect) centerRect = sampleDocRect(centerItem.el);
          const cTop = centerRect.docTop - scrollYCache;
          centerItem.glare.style.setProperty("--gx", `${(ptrX - centerRect.left).toFixed(1)}px`);
          centerItem.glare.style.setProperty("--gy", `${(ptrY - cTop).toFixed(1)}px`);
          centerItem.glare.classList.add("is-lit");
        }
      }
      const p = Math.min(1, Math.max(0, scrollYCache / 760));
      cx += (tx - cx) * 0.06;
      cy += (ty - cy) * 0.06;
      const settled = Math.abs(tx - cx) < EPS && Math.abs(ty - cy) < EPS;
      if (settled) { cx = tx; cy = ty; }

      const rotY = cx * 3.8;
      const rotX = -cy * 2.2 + p * 2.8;
      const scale = 1 - p * 0.026;
      tripRig.style.transform = `translate3d(0, ${(-p * 10).toFixed(2)}px, ${(-p * 34).toFixed(1)}px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale(${scale.toFixed(4)})`;

      const fanX = (isMobileCache ? 10 : 34) * p;
      const fanRot = (isMobileCache ? 2 : 4.2) * p;
      for (const { card, el } of inners) {
        const slot = card.dataset.slot;
        if (slot === "center") {
          el.style.transform = `translate3d(${(cx * 4.8).toFixed(2)}px, ${(cy * 2.8).toFixed(2)}px, 0)`;
        } else if (slot === "left") {
          el.style.transform = `translate3d(${(-cx * 6.5 - fanX).toFixed(2)}px, ${(cy * 3.8 + p * 6).toFixed(2)}px, ${(-p * 22).toFixed(1)}px) rotateY(${fanRot.toFixed(2)}deg)`;
        } else if (slot === "right") {
          el.style.transform = `translate3d(${(-cx * 6.5 + fanX).toFixed(2)}px, ${(cy * 3.8 + p * 6).toFixed(2)}px, ${(-p * 22).toFixed(1)}px) rotateY(${(-fanRot).toFixed(2)}deg)`;
        } else if (el.style.transform) {
          el.style.transform = "";
        }
      }
      lastP = p;
      lastMobile = isMobileCache;
      stageDirty = false;
      if (!settled || ptrDirty) tRaf = requestAnimationFrame(animateStage);
    };

    // 视口活跃态独立控制 .btn-aurora / .ambient-bg 暂停，仅在存在视觉变化时按需唤醒 rAF
    syncHeroStage = () => {
      const active = isHeroActive();
      auroraBtn?.classList.toggle("is-paused", !active);
      ambientBg?.classList.toggle("is-paused", !active);
      if (!active) {
        cancelStageRaf();
        return;
      }
      const curP = Math.min(1, Math.max(0, scrollYCache / 760));
      const needsFrame =
        stageDirty ||
        ptrDirty ||
        Math.abs(curP - lastP) > 1e-4 ||
        lastMobile !== isMobileCache ||
        Math.abs(tx - cx) >= EPS ||
        Math.abs(ty - cy) >= EPS;
      if (needsFrame) wakeStage();
    };
    document.addEventListener("visibilitychange", syncHeroStage);
    syncHeroStage();
  }

  applySlots(false);
}
syncThemeUI(false, true);

// ---- 「其他平台」彩蛋轻巧躲避按钮（远离主下载钮 + 严格视口安全区约束）
const otherOsBtn = document.querySelector("[data-other-os]");
if (otherOsBtn) {
  let dodges = 0;
  let lastDodge = 0;
  const resetDodge = () => {
    dodges = 0;
    otherOsBtn.style.transform = "";
  };
  const tryDodge = () => {
    if (!finePointer.matches || reducedMotion.matches || dodges >= 2) return false;
    const now = performance.now();
    if (now - lastDodge < 260) return true;
    lastDodge = now;
    dodges += 1;
    const rect = otherOsBtn.getBoundingClientRect();
    const roomRight = Math.max(0, window.innerWidth - rect.right - 20);
    const dx = dodges === 1 ? Math.min(34, roomRight) : Math.min(16, roomRight * 0.5);
    const dy = dodges === 1 ? -12 : 14;
    otherOsBtn.style.transform = `translate3d(${dx.toFixed(0)}px, ${dy}px, 0)`;
    return true;
  };
  otherOsBtn.addEventListener("pointerenter", () => { if (!lastInputKey) tryDodge(); });
  otherOsBtn.addEventListener("click", () => {
    if (!lastInputKey && finePointer.matches && !reducedMotion.matches && dodges < 2) {
      tryDodge();
      return;
    }
    resetDodge();
    showToast("目前仅支持 Windows 10 / 11 x64 版《星布谷地》");
  });
}

// ---- 底部 5 键 Dock 锚点弹出浮卡（互斥开关 + Esc / 外部点击关闭 + 仅键盘恢复焦点）
const popTriggers = [...document.querySelectorAll("[data-pop-trigger]")];
const popPanels = new Map([...document.querySelectorAll("[data-popover]")].map((el) => [el.dataset.popover, el]));
let popByKey = false;

function closeAllPopovers(restoreFocus = false) {
  if (!activePopKey) return;
  const key = activePopKey;
  activePopKey = null;
  const btn = popTriggers.find((b) => b.dataset.popTrigger === key);
  const panel = popPanels.get(key);
  btn?.setAttribute("aria-expanded", "false");
  if (panel) {
    panel.classList.remove("is-open");
    window.setTimeout(() => { if (activePopKey !== key) panel.hidden = true; }, 220);
  }
  if (restoreFocus && popByKey) btn?.focus({ preventScroll: true });
}
const togglePopover = (key, btn) => {
  if (activePopKey === key) { closeAllPopovers(true); return; }
  closeAllPopovers(false);
  const panel = popPanels.get(key);
  if (!panel) return;
  activePopKey = key;
  popByKey = lastInputKey;
  btn.setAttribute("aria-expanded", "true");
  panel.hidden = false;
  requestAnimationFrame(() => {
    if (activePopKey !== key) return;
    panel.classList.add("is-open");
    // 仅键盘打开时将焦点送入浮卡首个可见可聚焦元素，避免鼠标点击残留焦点环
    if (popByKey) {
      const first = [...panel.querySelectorAll(FOCUSABLE_SEL)].find(
        (el) => !el.hidden && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden",
      );
      first?.focus({ preventScroll: true });
    }
  });
};
popTriggers.forEach((btn) => {
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePopover(btn.dataset.popTrigger, btn);
  });
});
document.addEventListener("click", (e) => {
  if (!activePopKey) return;
  const panel = popPanels.get(activePopKey);
  if (panel && !panel.contains(e.target) && !e.target.closest?.("[data-pop-trigger]")) closeAllPopovers(false);
});

// ---- 下屏卡片克制微立体倾角（±1.4°）+ 柔光光标反光 ([data-tilt]，缓存文档坐标 + rAF 节流)
if (finePointer.matches && !reducedMotion.matches) {
  const tiltBoxes = [...document.querySelectorAll("[data-tilt]")];
  const tiltResetters = [];
  tiltBoxes.forEach((box) => {
    const glare = box.querySelector(".shot-3d__glare");
    let rect = null, rafId = 0, mx = 0, my = 0;
    const sample = () => {
      const r = box.getBoundingClientRect();
      rect = { left: r.left, docTop: r.top + scrollYCache, width: r.width || 1, height: r.height || 1 };
    };
    tiltResetters.push(() => { rect = null; });
    const applyTilt = () => {
      rafId = 0;
      if (!rect) sample();
      const top = rect.docTop - scrollYCache;
      const lx = mx - rect.left;
      const ly = my - top;
      const nx = lx / rect.width;
      const ny = ly / rect.height;
      const ry = (nx - 0.5) * 2.8;
      const rx = -(ny - 0.5) * 2.8;
      box.classList.add("is-tilting");
      box.style.transform = `perspective(1200px) translate3d(0, -2px, 0) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      if (glare) {
        glare.style.setProperty("--gx", `${lx.toFixed(1)}px`);
        glare.style.setProperty("--gy", `${ly.toFixed(1)}px`);
      }
    };
    box.addEventListener("pointerenter", sample, { passive: true });
    box.addEventListener("pointermove", (e) => {
      mx = e.clientX;
      my = e.clientY;
      if (!rafId) rafId = requestAnimationFrame(applyTilt);
    }, { passive: true });
    box.addEventListener("pointerleave", () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      rect = null;
      box.classList.remove("is-tilting");
      box.style.transform = "";
    });
  });
  if (tiltResetters.length) {
    window.addEventListener("resize", () => tiltResetters.forEach((fn) => fn()), { passive: true });
  }
}

// ---- 自动钓鱼 3 模式硬件参数带联动
const FISH_SPECS = {
  coastal: [["鱼影筛选", "全部 / 金边优先 / 仅金边"], ["巡航路径", "深水线 + 栈桥绕行"], ["安全保护", "红线泄力 · Z 键进食"]],
  market: [["鱼影识别", "运河专属识鱼模型"], ["巡航路径", "拱桥 H 形四桥角"], ["安全保护", "抢鱼回避 · 防游走收竿"]],
  fixed: [["适用场景", "河塘 / 皇家蓝水池"], ["抛竿方式", "闭环瞄准 · 固定蓄力"], ["安全保护", "跳新图鉴 · 缺粮停机"]],
};
const fishBtns = [...document.querySelectorAll("[data-fish-mode]")];
const fishSpecPanel = document.getElementById("fish-spec-panel");
if (fishBtns.length && fishSpecPanel) {
  const selectFish = (btn, moveFocus = false) => {
    fishBtns.forEach((b) => {
      const on = b === btn;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    fishSpecPanel.setAttribute("aria-labelledby", btn.id);
    FISH_SPECS[btn.dataset.fishMode]?.forEach(([k, v], i) => {
      swapTextSoft(fishSpecPanel.querySelector(`[data-spec-k="${i}"]`), k);
      swapTextSoft(fishSpecPanel.querySelector(`[data-spec-v="${i}"]`), v);
    });
    if (moveFocus) btn.focus({ preventScroll: true });
  };
  fishBtns.forEach((btn, i) => {
    btn.addEventListener("click", () => selectFish(btn, false));
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); selectFish(fishBtns[(i + 1) % fishBtns.length], true); }
      else if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); selectFish(fishBtns[(i - 1 + fishBtns.length) % fishBtns.length], true); }
    });
  });
}

// ---- 三大工作台子视图切换
document.querySelectorAll("[data-wb-card]").forEach((card) => {
  const img = card.querySelector("[data-wb-img]");
  const btns = [...card.querySelectorAll("[data-wb-src]")];
  btns.forEach((btn) => {
    btn.addEventListener("click", () => {
      btns.forEach((b) => {
        const on = b === btn;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-pressed", String(on));
      });
      if (img) {
        if (btn.dataset.wbTitle) img.dataset.zoomTitle = btn.dataset.wbTitle;
        swapImageSoft(img, btn.dataset.wbSrc, btn.dataset.wbAlt || img.alt, true);
      }
    });
  });
});

// ---- 11 项常驻辅助 3D F9 机械键帽交互演示
const assistDemo = document.querySelector("[data-assist-demo]");
if (assistDemo) {
  const master = assistDemo.querySelector("[data-assist-master]");
  const stateEl = assistDemo.querySelector("[data-assist-state]");
  const countEl = assistDemo.querySelector("[data-assist-count]");
  const pills = [...assistDemo.querySelectorAll(".pill")];
  const syncAssist = () => {
    const on = master?.classList.contains("is-on");
    const n = pills.filter((p) => p.classList.contains("is-on")).length;
    assistDemo.classList.toggle("is-paused", !on);
    if (stateEl) stateEl.textContent = on ? "运行中" : "已暂停";
    if (countEl) countEl.textContent = `${n} / ${pills.length}`;
  };
  master?.addEventListener("click", () => {
    const next = !master.classList.contains("is-on");
    master.classList.toggle("is-on", next);
    master.setAttribute("aria-pressed", String(next));
    syncAssist();
  });
  pills.forEach((pill) => {
    pill.addEventListener("click", () => {
      const next = !pill.classList.contains("is-on");
      pill.classList.toggle("is-on", next);
      pill.setAttribute("aria-pressed", String(next));
      syncAssist();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "F9" || e.ctrlKey || e.metaKey || e.altKey || lbOpen || drawerOpen || tocOpen) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable) return;
    e.preventDefault();
    master?.click();
  });
  if ("IntersectionObserver" in window && !reducedMotion.matches) {
    let assistInView = false;
    const syncAssistAnim = () => {
      assistDemo.classList.toggle("is-offscreen", !assistInView || document.hidden);
    };
    assistDemo.classList.add("is-offscreen");
    new IntersectionObserver((entries) => {
      assistInView = entries.some((entry) => entry.isIntersecting);
      syncAssistAnim();
    }, { rootMargin: "80px 0px" }).observe(assistDemo);
    document.addEventListener("visibilitychange", syncAssistAnim);
  }
}

// ---- 平滑 FAQ 手风琴
document.querySelectorAll("[data-faq] details").forEach((details) => {
  const summary = details.querySelector("summary");
  if (!summary || !details.querySelector(".faq__panel")) return;
  if (details.open) details.classList.add("is-open");
  let timer = 0;
  summary.addEventListener("click", (e) => {
    e.preventDefault();
    clearTimeout(timer);
    if (details.classList.contains("is-open")) {
      details.classList.remove("is-open");
      if (reducedMotion.matches) details.open = false;
      else timer = window.setTimeout(() => { if (!details.classList.contains("is-open")) details.open = false; }, 240);
    } else {
      details.open = true;
      requestAnimationFrame(() => details.classList.add("is-open"));
    }
  });
});

// ---- 更新日志折叠（仅 > 504px 时触发）+ GitHub API 实时同步
const relCollapse = document.querySelector("[data-release-collapse]");
const relToggle = document.querySelector("[data-release-toggle]");
const relToggleLabel = document.querySelector("[data-release-toggle-label]");
if (relCollapse && relToggle) {
  if (relCollapse.scrollHeight > 504) {
    relCollapse.classList.add("is-collapsed");
    relToggle.hidden = false;
  }
  relToggle.addEventListener("click", () => {
    const exp = relToggle.getAttribute("aria-expanded") === "true";
    relToggle.setAttribute("aria-expanded", String(!exp));
    relCollapse.classList.toggle("is-collapsed", exp);
    if (relToggleLabel) relToggleLabel.textContent = exp ? "展开完整更新日志" : "收起更新日志";
  });
}
const syncFactRows = () => {
  const d = document.querySelector("[data-release-date]")?.textContent?.trim();
  const s = document.querySelector("[data-release-size]")?.textContent?.trim();
  const dr = document.querySelector("[data-fact-date]");
  const sr = document.querySelector("[data-fact-size]");
  if (dr) dr.hidden = !d;
  if (sr) sr.hidden = !s;
};
syncFactRows();

if (document.querySelector("[data-download]")) {
  const GH_CACHE_KEY = "maapetit-gh-meta-v1";
  const GH_TTL_MS = 30 * 60 * 1000;
  const applyReleaseMeta = (meta) => {
    if (!meta?.downloadUrl) return;
    const dlSub = [meta.tag, meta.size].filter(Boolean).join(" · ");
    document.querySelectorAll("[data-download]").forEach((a) => (a.href = meta.downloadUrl));
    document.querySelectorAll("[data-release-version]").forEach((n) => (n.textContent = meta.tag));
    document.querySelectorAll("[data-dl-sub]").forEach((n) => (n.textContent = dlSub));
    document.querySelectorAll("[data-release-date]").forEach((n) => (n.textContent = meta.date || ""));
    document.querySelectorAll("[data-release-size]").forEach((n) => (n.textContent = meta.size || ""));
    if (meta.htmlUrl) document.querySelectorAll("[data-release-link]").forEach((a) => (a.href = meta.htmlUrl));
    syncFactRows();
  };
  const applyStars = (stars) => {
    if (!Number.isFinite(stars) || stars <= 0) return;
    document.querySelectorAll("[data-stars]").forEach((el) => {
      el.textContent = el.closest(".dock-btn") ? ` ★ ${stars}` : ` · ★ ${stars}`;
    });
  };
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(GH_CACHE_KEY) || "null"); } catch { cached = null; }
  if (cached) {
    applyReleaseMeta(cached.release);
    applyStars(cached.stars);
  }
  const now = Date.now();
  const isFresh = cached && typeof cached.expiresAt === "number" && now < cached.expiresAt;
  if (!isFresh) {
    runIdle(async () => {
      let releaseMeta = cached?.release || null;
      let stars = cached?.stars || 0;
      let rateLimited = false;
      const [relRes, repoRes] = await Promise.allSettled([
        fetch("https://api.github.com/repos/architect9331/MaaPetit/releases?per_page=10", { headers: { Accept: "application/vnd.github+json" } }),
        fetch("https://api.github.com/repos/architect9331/MaaPetit", { headers: { Accept: "application/vnd.github+json" } }),
      ]);
      if (relRes.status === "fulfilled") {
        if (relRes.value.status === 403 || relRes.value.status === 429) rateLimited = true;
        else if (relRes.value.ok) {
          try {
            const list = await relRes.value.json();
            const rel = list.find((item) => !item.draft && item.assets.some((a) => ASSET_RE.test(a.name)));
            const asset = rel?.assets?.find((a) => ASSET_RE.test(a.name));
            if (asset) {
              releaseMeta = {
                tag: rel.tag_name,
                date: rel.published_at ? new Date(rel.published_at).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" }) : "",
                size: asset.size ? `${Math.round(asset.size / 1024 / 1024)} MB` : "",
                downloadUrl: asset.browser_download_url,
                htmlUrl: rel.html_url || "",
              };
              applyReleaseMeta(releaseMeta);
            }
          } catch {}
        }
      }
      if (repoRes.status === "fulfilled") {
        if (repoRes.value.status === 403 || repoRes.value.status === 429) rateLimited = true;
        else if (repoRes.value.ok) {
          try {
            const info = await repoRes.value.json();
            if (info?.stargazers_count) {
              stars = info.stargazers_count;
              applyStars(stars);
            }
          } catch {}
        }
      }
      if (releaseMeta || stars || rateLimited) {
        try {
          localStorage.setItem(GH_CACHE_KEY, JSON.stringify({
            release: releaseMeta,
            stars,
            expiresAt: Date.now() + (rateLimited ? GH_TTL_MS * 2 : GH_TTL_MS),
          }));
        } catch {}
      }
    }, 1800);
  }
}

// ---- 复制 QQ 群号 & 手册章节锚点
document.querySelectorAll("[data-copy]").forEach((btn) => {
  const label = btn.querySelector("[data-copy-label]");
  const use = btn.querySelector("use[href='#i-copy']");
  const orig = label?.textContent || "复制";
  let timer = 0;
  btn.addEventListener("click", async () => {
    if (!lastInputKey) btn.blur();
    const val = btn.dataset.copy;
    const ok = await copyText(val);
    clearTimeout(timer);
    if (ok) {
      btn.classList.add("is-copied");
      use?.setAttribute("href", "#i-check");
      if (label) label.textContent = "已复制";
      showToast(`已复制${btn.dataset.copyName || "群号"}：${val}`);
    } else {
      if (label) label.textContent = "手动复制";
      showToast(`请手动复制：${val}`);
    }
    timer = window.setTimeout(() => {
      btn.classList.remove("is-copied");
      use?.setAttribute("href", "#i-copy");
      if (label) label.textContent = orig;
    }, 1800);
  });
});

document.querySelectorAll("[data-copy-anchor]").forEach((anchor) => {
  anchor.addEventListener("click", async (e) => {
    e.preventDefault();
    const hash = anchor.dataset.copyAnchor;
    history.replaceState(null, "", hash);
    const ok = await copyText(`${window.location.origin}${window.location.pathname}${hash}`);
    showToast(ok ? (isEn ? "Section link copied" : "已复制章节链接") : isEn ? "Copy failed" : "复制失败");
  });
});

document.querySelectorAll("[data-copy-code]").forEach((btn) => {
  const label = btn.querySelector("[data-copy-label]");
  const use = btn.querySelector("use");
  const orig = label?.textContent || (isEn ? "Copy" : "复制");
  let timer = 0;
  btn.addEventListener("click", async () => {
    if (!lastInputKey) btn.blur();
    const code = btn.closest(".code-block")?.querySelector("pre code")?.textContent || "";
    const ok = await copyText(code.replace(/\r?\n$/, ""));
    clearTimeout(timer);
    if (ok) {
      btn.classList.add("is-copied");
      use?.setAttribute("href", "#i-check");
      if (label) label.textContent = isEn ? "Copied" : "已复制";
      showToast(isEn ? "Code copied" : "已复制代码");
    } else {
      showToast(isEn ? "Copy failed" : "复制失败");
    }
    timer = window.setTimeout(() => {
      btn.classList.remove("is-copied");
      use?.setAttribute("href", "#i-copy");
      if (label) label.textContent = orig;
    }, 1800);
  });
});

// ---- 下屏平顺滚动入场（首屏与 hashchange 立即显隐，绝不卡空白）
const revealNodes = [...document.querySelectorAll(".reveal-3d")];
const revealNow = (n) => n?.classList.add("is-visible");
const revealHash = () => {
  if (!window.location.hash) return;
  let id = window.location.hash.slice(1);
  try { id = decodeURIComponent(id); } catch {}
  const target = document.getElementById(id);
  if (!target) return;
  revealNow(target.closest(".reveal-3d"));
  target.querySelectorAll(".reveal-3d").forEach(revealNow);
};
if ("IntersectionObserver" in window && !reducedMotion.matches) {
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      revealNow(e.target);
      io.unobserve(e.target);
    }
  }, { rootMargin: "0px 0px 90px 0px" });
  revealNodes.forEach((n) => (n.getBoundingClientRect().top < window.innerHeight + 90 ? revealNow(n) : io.observe(n)));
  revealHash();
  window.addEventListener("hashchange", revealHash);
} else {
  revealNodes.forEach(revealNow);
}

// ---- 文档侧栏（多页导航树 + 跨文档即时搜索 + 右栏 Scroll Spy / 兼容单页 TOC 回退）
const search = document.querySelector("[data-manual-search]");
const searchClear = document.querySelector("[data-manual-clear]");
const searchKbd = document.querySelector("[data-manual-kbd]");
const searchEmpty = document.querySelector("[data-manual-empty]");
const searchResults = document.querySelector("[data-search-results]");
const docTree = document.querySelector("[data-doc-tree]");
const tocLinks = [...document.querySelectorAll("[data-manual-toc] a")];
const pageTocLinks = [...document.querySelectorAll("[data-page-toc] a, .inline-toc nav a")];
const inlineTocEl = document.querySelector(".inline-toc");
const tocSheet = document.querySelector("[data-toc-sheet]");
const tocBackdrop = document.querySelector("[data-toc-backdrop]");
const tocOpenBtn = document.querySelector("[data-toc-open]");
const tocCloseBtn = document.querySelector("[data-toc-close]");
const decodeHash = (l) => { try { return decodeURIComponent(l.hash.slice(1)); } catch { return l.hash.slice(1); } };
let tocRestore = false;

const setTocSheet = (open, restoreFocus = true) => {
  if (!tocSheet || !tocBackdrop || tocOpen === open) return;
  tocOpen = open;
  tocOpenBtn?.setAttribute("aria-expanded", String(open));
  if (open) {
    tocRestore = lastInputKey;
    tocSheet.setAttribute("role", "dialog");
    tocSheet.setAttribute("aria-modal", "true");
    tocBackdrop.hidden = false;
    syncBodyScrollLock();
    requestAnimationFrame(() => {
      tocSheet.classList.add("is-open");
      tocBackdrop.classList.add("is-open");
    });
    if (tocRestore) tocCloseBtn?.focus({ preventScroll: true });
  } else {
    tocSheet.classList.remove("is-open");
    tocBackdrop.classList.remove("is-open");
    tocSheet.removeAttribute("role");
    tocSheet.removeAttribute("aria-modal");
    syncBodyScrollLock();
    window.setTimeout(() => { if (!tocOpen) tocBackdrop.hidden = true; }, 280);
    if (restoreFocus && tocRestore) tocOpenBtn?.focus({ preventScroll: true });
  }
};
tocOpenBtn?.addEventListener("click", () => setTocSheet(true));
tocCloseBtn?.addEventListener("click", () => setTocSheet(false));
tocBackdrop?.addEventListener("click", () => setTocSheet(false, false));

const bindScrollSpy = (links) => {
  if (!links.length) return [];
  const seen = new Set();
  const headings = [];
  for (const link of links) {
    const id = decodeHash(link);
    if (!id || seen.has(id)) continue;
    const el = document.getElementById(id);
    if (el) {
      seen.add(id);
      headings.push(el);
    }
  }
  const setCur = (id) => links.forEach((l) => l.classList.toggle("is-current", decodeHash(l) === id));
  if (headings[0]) setCur(headings[0].id);
  if ("IntersectionObserver" in window && headings.length) {
    const spy = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setCur(e.target.id);
    }, { rootMargin: "-14% 0px -74% 0px" });
    headings.forEach((h) => spy.observe(h));
  }
  return headings;
};

// 多页导航树分组折叠持久化（当前激活页所在的祖先分组始终自动展开）
if (docTree) {
  const STORAGE_KEY = "maapetit-doc-collapsed";
  const readCollapsed = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  };
  const writeCollapsed = (set) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...set])); } catch {}
  };
  const collapsed = readCollapsed();
  const applyToggle = (btn, isCollapsed) => {
    const targetId = btn.getAttribute("aria-controls");
    const list = targetId ? document.getElementById(targetId) : null;
    btn.setAttribute("aria-expanded", String(!isCollapsed));
    if (list) list.hidden = isCollapsed;
  };
  docTree.querySelectorAll("[data-group-toggle]").forEach((btn) => {
    const key = btn.dataset.groupToggle;
    if (!key) return;
    const holder = btn.closest("[data-group-active='true'], [data-branch-active='true']");
    const forceOpen = Boolean(holder && (holder.dataset.docGroup === key || holder.dataset.docBranch === key));
    applyToggle(btn, !forceOpen && collapsed.has(key));
    btn.addEventListener("click", () => {
      const nextCollapsed = btn.getAttribute("aria-expanded") === "true";
      applyToggle(btn, nextCollapsed);
      if (nextCollapsed) collapsed.add(key);
      else collapsed.delete(key);
      writeCollapsed(collapsed);
    });
  });
  docTree.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => setTocSheet(false, false)));
}

// 右栏与移动端折叠本页目录 Scroll Spy
if (pageTocLinks.length) {
  bindScrollSpy(pageTocLinks);
  inlineTocEl?.querySelectorAll("a").forEach((a) => {
    a.addEventListener("click", () => { inlineTocEl.open = false; });
  });
}

// 多页跨文档异步搜索（首次聚焦或输入时懒加载 search-{zh|en}.json）
const searchIndexUrl = search?.dataset.searchIndex || "";
if (search && searchIndexUrl && searchResults) {
  let indexData = null;
  let indexPromise = null;
  let activeHit = -1;
  let hitNodes = [];

  const ensureIndex = () => {
    if (indexData) return Promise.resolve(indexData);
    if (!indexPromise) {
      indexPromise = fetch(searchIndexUrl)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((rows) => {
          indexData = Array.isArray(rows)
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
          return indexData;
        })
        .catch(() => {
          indexPromise = null;
          return null;
        });
    }
    return indexPromise;
  };

  const appendHighlighted = (parent, text, terms) => {
    if (!text) return;
    const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
    if (!escaped.length) { parent.textContent = text; return; }
    const re = new RegExp(`(${escaped.join("|")})`, "gi");
    const parts = text.split(re);
    for (let i = 0; i < parts.length; i += 1) {
      if (!parts[i]) continue;
      if (i % 2 === 1) {
        const mark = document.createElement("mark");
        mark.textContent = parts[i];
        parent.append(mark);
      } else {
        parent.append(document.createTextNode(parts[i]));
      }
    }
  };

  const buildSnippet = (excerpt, terms) => {
    if (!excerpt) return "";
    const low = excerpt.toLowerCase();
    let pos = -1;
    for (const term of terms) {
      const idx = low.indexOf(term);
      if (idx !== -1 && (pos === -1 || idx < pos)) pos = idx;
    }
    if (pos === -1) return excerpt.length > 76 ? `${excerpt.slice(0, 76)}...` : excerpt;
    const start = Math.max(0, pos - 22);
    const end = Math.min(excerpt.length, pos + 58);
    return `${start > 0 ? "..." : ""}${excerpt.slice(start, end)}${end < excerpt.length ? "..." : ""}`;
  };

  const setActiveHit = (idx) => {
    if (!hitNodes.length) { activeHit = -1; return; }
    activeHit = (idx + hitNodes.length) % hitNodes.length;
    hitNodes.forEach((node, i) => {
      const on = i === activeHit;
      node.classList.toggle("is-active", on);
      node.setAttribute("aria-selected", String(on));
      if (on) node.scrollIntoView({ block: "nearest" });
    });
  };

  const renderCrossDocResults = async () => {
    const raw = search.value.trim();
    if (searchClear) searchClear.hidden = !raw;
    if (searchKbd) searchKbd.hidden = Boolean(raw);
    if (!raw) {
      searchResults.hidden = true;
      searchResults.replaceChildren();
      hitNodes = [];
      activeHit = -1;
      if (searchEmpty) searchEmpty.hidden = true;
      if (docTree) docTree.hidden = false;
      return;
    }
    if (docTree) docTree.hidden = true;
    const rows = await ensureIndex();
    if (search.value.trim() !== raw) return;
    if (!rows) {
      searchResults.hidden = true;
      if (searchEmpty) {
        searchEmpty.textContent = isEn ? "Failed to load search index." : "搜索索引加载失败，请稍后重试。";
        searchEmpty.hidden = false;
      }
      return;
    }
    const terms = raw.toLowerCase().split(/\s+/).filter(Boolean);
    const scored = [];
    const fullQuery = raw.toLowerCase();
    for (const row of rows) {
      const titleLow = row._titleLow;
      const secLow = row._secLow;
      const excerptLow = row._excerptLow;
      const headings = row.headings;
      if (!terms.every((t) => row._haystack.includes(t))) continue;

      let score = 0;
      if (titleLow === fullQuery) score += 120;
      else if (titleLow.startsWith(fullQuery)) score += 90;
      else if (titleLow.includes(fullQuery)) score += 65;

      let matchedHeading = null;
      for (const h of headings) {
        const hl = h._low;
        if (terms.every((t) => hl.includes(t))) {
          matchedHeading = h;
          score += hl === fullQuery ? 80 : 48;
          break;
        }
        if (!matchedHeading && terms.some((t) => hl.includes(t))) {
          matchedHeading = h;
          score += 24;
        }
      }
      for (const t of terms) {
        if (titleLow.includes(t)) score += 26;
        if (secLow.includes(t)) score += 10;
        if (excerptLow.includes(t)) score += 8;
      }
      scored.push({ row, score, matchedHeading });
    }
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 14);

    searchResults.replaceChildren();
    hitNodes = [];
    activeHit = -1;
    if (!top.length) {
      searchResults.hidden = true;
      if (searchEmpty) {
        searchEmpty.textContent = isEn ? "No matching docs found." : "没有找到相关内容。";
        searchEmpty.hidden = false;
      }
      return;
    }
    if (searchEmpty) searchEmpty.hidden = true;
    const frag = document.createDocumentFragment();
    for (const { row, matchedHeading } of top) {
      const link = document.createElement("a");
      link.className = "doc-search-hit";
      link.setAttribute("role", "option");
      link.setAttribute("aria-selected", "false");
      const safeUrl = typeof row.url === "string" && row.url.startsWith("/") && !row.url.startsWith("//") ? row.url : "/docs/";
      link.href = matchedHeading?.id ? `${safeUrl}#${encodeURIComponent(matchedHeading.id)}` : safeUrl;

      const topRow = document.createElement("span");
      topRow.className = "doc-search-hit__top";
      const titleEl = document.createElement("span");
      titleEl.className = "doc-search-hit__title";
      appendHighlighted(titleEl, row.title || "", terms);
      topRow.append(titleEl);
      if (row.section) {
        const secEl = document.createElement("span");
        secEl.className = "doc-search-hit__sec";
        secEl.textContent = row.section;
        topRow.append(secEl);
      }
      link.append(topRow);

      if (matchedHeading?.text) {
        const subEl = document.createElement("span");
        subEl.className = "doc-search-hit__sub";
        appendHighlighted(subEl, `# ${matchedHeading.text}`, terms);
        link.append(subEl);
      }
      const snippet = buildSnippet(row.excerpt || "", terms);
      if (snippet) {
        const snipEl = document.createElement("span");
        snipEl.className = "doc-search-hit__snippet";
        appendHighlighted(snipEl, snippet, terms);
        link.append(snipEl);
      }
      link.addEventListener("click", () => setTocSheet(false, false));
      frag.append(link);
      hitNodes.push(link);
    }
    searchResults.append(frag);
    searchResults.hidden = false;
    setActiveHit(0);
  };

  let searchTimer = 0;
  let composing = false;
  const scheduleSearch = () => {
    if (composing) return;
    clearTimeout(searchTimer);
    if (!search.value.trim()) { renderCrossDocResults(); return; }
    searchTimer = window.setTimeout(renderCrossDocResults, 80);
  };
  search.addEventListener("focus", () => { ensureIndex(); }, { once: true });
  search.addEventListener("compositionstart", () => { composing = true; });
  search.addEventListener("compositionend", () => { composing = false; scheduleSearch(); });
  search.addEventListener("input", scheduleSearch);
  search.addEventListener("keydown", (e) => {
    if (searchResults.hidden || !hitNodes.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveHit(activeHit + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveHit(activeHit - 1); }
    else if (e.key === "Enter") {
      const target = hitNodes[activeHit >= 0 ? activeHit : 0];
      if (target) { e.preventDefault(); target.click(); }
    }
  });
  searchClear?.addEventListener("click", () => {
    search.value = "";
    renderCrossDocResults();
    search.focus();
  });
} else if (tocLinks.length) {
  // 单页兜底模式：沿用原页内章节全文过滤与 Scroll Spy
  const headings = bindScrollSpy(tocLinks);
  const sectionText = headings.map((h, i) => {
    let t = h.textContent || "";
    for (let n = h.nextElementSibling; n && n !== headings[i + 1]; n = n.nextElementSibling) t += ` ${n.textContent || ""}`;
    return t.toLowerCase();
  });
  const filterToc = () => {
    const q = (search?.value || "").trim().toLowerCase();
    if (searchClear) searchClear.hidden = !q;
    if (searchKbd) searchKbd.hidden = Boolean(q);
    let shown = 0;
    tocLinks.forEach((l, i) => {
      const m = !q || sectionText[i]?.includes(q);
      l.hidden = !m;
      if (m) shown += 1;
    });
    if (searchEmpty) searchEmpty.hidden = shown > 0;
  };
  search?.addEventListener("input", filterToc);
  searchClear?.addEventListener("click", () => { if (search) { search.value = ""; filterToc(); search.focus(); } });
  tocLinks.forEach((l) => l.addEventListener("click", () => setTocSheet(false, false)));
}

// ---- 全局快捷键（模态焦点陷阱 / Esc / 灯箱翻页 / 首页三联屏方向键 / `/` 搜索）
document.addEventListener("keydown", (e) => {
  if (e.key === "Tab") {
    if (lbOpen) trapTabKey(lightbox, e);
    else if (drawerOpen) trapTabKey(drawer, e);
    else if (tocOpen) trapTabKey(tocSheet, e);
    else if (activePopKey) trapTabKey(popPanels.get(activePopKey), e);
    return;
  }
  if (lbOpen) {
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") stepLightbox(-1);
    else if (e.key === "ArrowRight") stepLightbox(1);
    return;
  }
  if (e.key === "Escape") {
    if (activePopKey) closeAllPopovers(true);
    else if (drawerOpen) setDrawer(false);
    else if (search && document.activeElement === search && search.value) {
      search.value = "";
      search.dispatchEvent(new Event("input"));
    }
    else if (tocOpen) setTocSheet(false);
    else if (search && document.activeElement === search) search.blur();
    return;
  }
  if (tripRoot && !activePopKey && !drawerOpen && scrollYCache < window.innerHeight * 0.6 && !/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(document.activeElement?.tagName || "")) {
    if (e.key === "ArrowLeft") { e.preventDefault(); tripPrevBtn?.click(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); tripNextBtn?.click(); }
  }
  if (e.key === "/" && search && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") && !document.activeElement?.isContentEditable) {
    e.preventDefault();
    if (window.matchMedia("(max-width: 960px)").matches) setTocSheet(true);
    window.setTimeout(() => search.focus(), 40);
  }
});
