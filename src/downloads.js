// Android also reports Linux. Desktop-mode iPads report Macintosh with touch support.
export async function detectPlatform({ userAgent = "", userAgentData, maxTouchPoints }) {
  if (/Windows Phone|iPhone|iPad|iPod/i.test(userAgent)) return null;
  if (userAgentData?.platform === "Android" || /Android/i.test(userAgent)) return "android";
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return null;
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macos";

  const os = /Windows/i.test(userAgent) ? "win" : /Linux/i.test(userAgent) ? "linux" : null;
  if (!os || /i[3-6]86|armv[5-8]l|riscv|ppc64|s390x/i.test(userAgent)) return null;
  try {
    const hints = await userAgentData?.getHighEntropyValues?.(["architecture", "bitness"]);
    if (hints?.bitness === "32") return null;
    if (hints?.architecture) {
      if (/^arm/i.test(hints.architecture)) return os + "-arm64";
      return /^x86/i.test(hints.architecture) ? os + "-x64" : null;
    }
  } catch {
    // Browsers may withhold architecture hints.
  }
  if (/arm64|aarch64/i.test(userAgent)) return os + "-arm64";
  if (os === "linux" && !/x86_64|amd64|x64/i.test(userAgent)) return null;
  return os + "-x64";
}

const packages = {
  "win-x64": ["win-x86_64.zip", "win-x86_64-setup.exe"],
  "win-arm64": ["win-aarch64.zip", "win-arm64.zip", "win-aarch64-setup.exe", "win-arm64-setup.exe"],
  "linux-x64": ["linux-x86_64.tar.gz"],
  "linux-arm64": ["linux-aarch64.tar.gz", "linux-arm64.tar.gz"],
};

// Keep the version and all links together, including when a new release drops a package.
export function selectRelease(releases) {
  for (const release of releases) {
    if (release.draft || !release.tag_name || !Array.isArray(release.assets)) continue;
    const prefix = `maapetit-${release.tag_name}-`.toLowerCase();
    const assets = new Map(release.assets.map((asset) => [asset.name.toLowerCase(), asset]));
    const downloads = {};
    for (const [platform, names] of Object.entries(packages)) {
      for (const name of names) {
        const asset = assets.get(prefix + name);
        if (asset?.browser_download_url) {
          downloads[platform] = asset;
          break;
        }
      }
    }
    if (Object.keys(downloads).length) return { release, downloads };
  }
}
