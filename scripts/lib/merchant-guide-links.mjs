import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

export const merchantGuides = ['architecture', 'brand_launch_package', 'merchant-onboarding-2026-10-16', 'public-api-v1', 'shopify-launch']
  .map(name => 'docs/' + name + '.md');
const contents = file => fs.readFileSync(file, 'utf8').replace(/^```[^\n]*\n[\s\S]*?^```/gm, '');

// The guides use inline links and ATX headings. Check path case even on Windows.
export function checkMerchantGuideLinks(root) {
  let checked = 0, anchors = 0;
  const routes = new Set();
  for (const file of merchantGuides) {
    const source = contents(path.join(root, file));
    for (const [, href] of source.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:|tel:)/i.test(href)) continue;
      assert.ok(!href.startsWith('/') && !href.includes('\\'), file + ' requires a relative repository link');
      const [target, fragment] = decodeURIComponent(href).split('#');
      const relative = target ? path.posix.normalize('docs/' + target) : file;
      assert.ok(!relative.startsWith('../'), file + ' links outside the repository');
      let current = root;
      for (const part of relative.split('/')) {
        assert.ok(fs.readdirSync(current).includes(part), file + ' missing target ' + href);
        current = path.join(current, part);
      }
      if (fragment) {
        assert.ok(current.endsWith('.md'), 'Expected Markdown heading in ' + href);
        const ids = [...contents(current).matchAll(/^#{1,6}\s+(.+)$/gm)].map(([,title]) =>
          title.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'));
        assert.ok(ids.includes(fragment), file + ' missing heading ' + href);
        anchors++;
      }
      checked++;
    }
    // UI paths in backticks are verified against the actual browser DOM.
    for (const [, route] of source.matchAll(/`(\/(?:onboarding|dashboard|sdk-install|shopify\/connect|help|pricing|docs|virtual-try-on)(?:#[\w-]+)?)`/g)) {
      routes.add(route);
    }
  }
  return { guides: merchantGuides.length, checked, anchors, routes: [...routes] };
}
