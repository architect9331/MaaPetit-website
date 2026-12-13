import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const dist = new URL("../dist/", import.meta.url);
const multiPage = readFileSync(new URL("docs/index.html", dist), "utf8").includes('id="docsView"');

for (const [lang, dir, legacy, contents, top] of [
  ["中文", "docs/", "manual/", "文档目录", "回到顶部"],
  ["英文", "en/docs/", "manual/en/", "Contents", "Back to top"],
]) {
  test(`${lang}文档的侧栏、移动目录和回顶入口各自独立`, () => {
    const root = new URL(multiPage ? dir : legacy, dist);
    const pages = multiPage
      ? readdirSync(root, { recursive: true }).filter((file) => file.endsWith("index.html"))
      : ["index.html"];
    assert.ok(pages.length);
    for (const file of pages) {
      const html = readFileSync(new URL(file, root), "utf8");
      const button = (id) => {
        const matches = html.match(new RegExp(`<button [^>]*id="${id}"[^>]*>`, "g"));
        assert.equal(matches?.length, 1, `${file} #${id}`);
        return matches[0];
      };
      assert.match(button("docsSidebarToggle"), /aria-controls="docsSidebar" aria-expanded="true"/);
      const drawer = button("docsMobileFab");
      assert.match(drawer, /aria-controls="docsSidebar" aria-expanded="false"/);
      assert.ok(drawer.includes(`aria-label="${contents}"`));
      assert.ok(button("docsMobileTop").includes(`aria-label="${top}" hidden`));
      assert.ok(button("docsBackTopBtn").includes(`aria-label="${top}" title="${top}" disabled`));
      assert.ok(html.includes(`<span>${top}</span>`));
      if (multiPage) {
        const tree = html.match(/<nav [^>]*id="docsNavTree"[^>]*>([\s\S]*?)<\/nav>/)[1];
        assert.equal(tree.match(/aria-current="page"/g)?.length, 1, file);
        const path = new URL(file, root).pathname.slice(dist.pathname.length).replace(/index\.html$/, "");
        assert.ok(tree.includes(`href="/${path}" aria-current="page"`), file);
        assert.match(html, /<article [^>]*id="docsArticle"[^>]*tabindex="-1"/);
        assert.match(html, /<div [^>]*id="docsTocList"/);
        assert.match(html, /<link rel="canonical" href="https:\/\/maapetit\.com\//);
      }
    }
  });
}
