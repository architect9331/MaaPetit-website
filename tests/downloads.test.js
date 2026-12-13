import assert from "node:assert/strict";
import { test } from "node:test";
import { detectPlatform, selectRelease } from "../src/downloads.js";

test("Android 优先于 Linux，苹果移动设备和未知设备使用手动选择", async () => {
  for (const [userAgent, platform, maxTouchPoints] of [
    ["Linux; Android 14; Pixel", "android"],
    ["iPhone; CPU iPhone OS 17 like Mac OS X", null],
    ["iPod touch; CPU iPhone OS 15 like Mac OS X", null],
    ["iPad; CPU OS 17 like Mac OS X", null],
    ["Macintosh; Intel Mac OS X", null, 5],
    ["Macintosh; Intel Mac OS X", "macos", 0],
    ["Windows NT 10.0; Win64; x64", "win-x64"],
    ["Windows NT 10.0; ARM64", "win-arm64"],
    ["X11; Linux x86_64", "linux-x64"],
    ["X11; Linux aarch64", "linux-arm64"],
    ["Linux armv7l", null],
    ["Unknown", null],
  ]) {
    assert.equal(await detectPlatform({ userAgent, maxTouchPoints }), platform, userAgent);
  }
});

test("优先使用浏览器提供的架构，拒绝提供时使用 UA", async () => {
  const device = {
    userAgent: "Windows NT 10.0; Win64; x64",
    userAgentData: { getHighEntropyValues: async () => ({ architecture: "arm", bitness: "64" }) },
  };
  assert.equal(await detectPlatform(device), "win-arm64");
  device.userAgentData.getHighEntropyValues = async () => { throw new Error("denied"); };
  assert.equal(await detectPlatform(device), "win-x64");
});

function asset(name) {
  return { name: "MaaPetit-v1-" + name, browser_download_url: "https://example.org/" + name };
}

test("同版 Windows 优先 ZIP，Linux 只取完整包", () => {
  const zip = asset("win-x86_64.zip");
  const linux = asset("linux-x86_64.tar.gz");
  const setup = asset("win-arm64-setup.exe");
  const assets = [
    asset("win-x86_64-setup.exe"), zip, setup, asset("linux-x86_64.tar.gz.sha256"),
    asset("source.zip"), asset("win-aarch64.patch.zip"), linux,
  ];
  const { downloads } = selectRelease([{ tag_name: "v1", assets }]);
  assert.deepEqual(downloads, { "win-x64": zip, "win-arm64": setup, "linux-x64": linux });
});

test("跳过草稿和错版附件，仅有 Linux 包时不拼接其他版本的 Windows 链接", () => {
  const linux = asset("linux-aarch64.tar.gz");
  const win = asset("win-x86_64.zip");
  const { downloads } = selectRelease([
    { tag_name: "v1", draft: true, assets: [win] },
    { tag_name: "v2", assets: [win] },
    { tag_name: "v1", assets: [linux] },
    { tag_name: "v0", assets: [asset("win-x86_64.zip")] },
  ]);
  assert.deepEqual(downloads, { "linux-arm64": linux });
  assert.equal(selectRelease([{ tag_name: "v1", assets: [] }]), undefined);
});
