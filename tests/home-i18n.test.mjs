import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { HOME_COPY } from "../src/home-copy.mjs";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const script = read("src/home-language.js");

function openHome(language, saved, path = "/") {
  let result = path;
  runInNewContext(script, {
    URL,
    location: { href: "https://maapetit.com" + path, replace: (url) => { result = url; } },
    history: { replaceState: (_, __, url) => { result = url.pathname + url.search + url.hash; } },
    navigator: { languages: language ? [language] : [] },
    localStorage: { getItem: (key) => key === "maapetit-lang" ? saved : null },
  });
  return result;
}

test("首页忽略旧版保存的语言，尊重显式中文链接和浏览器首选语言", () => {
  assert.equal(openHome("zh-TW"), "/");
  assert.equal(openHome(undefined), "/");
  assert.equal(openHome("fr-FR", undefined, "/?from=docs#features"), "/en/?from=docs#features");
  assert.equal(openHome("zh-CN", "en"), "/");
  assert.equal(openHome("en-US", "zh"), "/en/");
  assert.equal(openHome("en-US", "en", "/?lang=zh&from=docs#features"), "/?lang=zh&from=docs#features");
  assert.equal(openHome("zh-CN", "en", "/?lang=zh&from=docs#features"), "/?from=docs#features");
});

test("首屏跟随浏览器配色，首页和交互脚本不再使用旧的主题和语言存储键", () => {
  const page = read("dist/en/index.html");
  const init = page.match(/<script>(.*?)<\/script>/s)[1];
  const app = read("dist" + page.match(/<script src="([^"]+)" defer>/)[1]);
  assert.doesNotMatch(read("dist/index.html") + page + app, /maapetit-(theme|lang)/);
  for (const dark of [false, true]) {
    const dataset = {};
    runInNewContext(init, {
      document: { documentElement: { dataset }, querySelector: () => null },
      window: { matchMedia: (query) => ({ matches: query === "(prefers-color-scheme: dark)" && dark }) },
    });
    assert.equal(dataset.theme, dark ? "night" : "day");
  }
});

test("中英文首页使用同一套文案键，切换链接指向另一语言的首页", () => {
  assert.deepEqual(Object.keys(HOME_COPY.en).sort(), Object.keys(HOME_COPY["zh-CN"]).sort());
  for (const [lang, dir, target] of [["zh-CN", "", "/en/"], ["en", "en/", "/?lang=zh"]]) {
    const page = read(`dist/${dir}index.html`);
    assert.ok(page.includes(`<html lang="${lang}"`));
    assert.ok(page.includes(`href="${target}" class="lang-switch"`));
    assert.ok(page.includes(HOME_COPY[lang].slogan));
    assert.doesNotMatch(page, /\{\{\w+\}\}/);
    const data = JSON.parse(page.match(/id="home-data">(.+?)<\/script>/s)[1]);
    for (const tab of data.tabs) {
      const path = tab.docHref.split("#")[0];
      assert.ok(path.startsWith(`/${dir}docs/`) || path === (dir ? "/manual/en/" : "/manual/"));
      const other = path.startsWith("/manual/")
        ? (dir ? "/manual/" : "/manual/en/")
        : (dir ? path.slice(3) : "/en" + path);
      assert.ok(read(`dist${path}index.html`).includes(`href="${other}" class="lang-switch"`));
    }
  }
});
