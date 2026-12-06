import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
async function project(t, app = 'app') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'drapix-install-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  if (app) {
    await fs.mkdir(path.join(root, app), { recursive: true });
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({dependencies: {next: '16'}}));
  }
  return root;
}

function execute(root, args = [], expected = 0) {
  const result = spawnSync(process.execPath, [cli, '--project', root, '--json', ...args], { encoding: 'utf8' });
  assert.equal(result.status, expected, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
}

const example = [
  "'use client';",
  '// drapixai:import',
  'export default function Product({ product }) {',
  '  return <section>',
  '    <button>Add to cart</button>',
  '    {/* drapixai:try-on */}',
  '  </section>;',
  '}',
].join('\r\n');
const placement = ['--page', 'src/app/products/[slug]/page.tsx', '--product-field', 'product.catalogId'];

test('inspection is read-only; apply wires only the opted-in section and re-runs are idempotent', async t => {
  const root = await project(t, 'src/app');
  const page = path.join(root, placement[1]);
  await fs.mkdir(path.dirname(page), { recursive: true });
  await fs.writeFile(page, example);
  assert.equal(execute(root, placement).status, 'preview');
  assert.deepEqual(await fs.readdir(path.join(root, 'src/app')), ['products']);
  assert.equal(await fs.readFile(page, 'utf8'), example);
  const applied = execute(root, [...placement, '--apply']);
  assert.equal(applied.status, 'wired');
  assert.equal(applied.files.length, 4);
  const changed = await fs.readFile(page, 'utf8');
  assert.equal(changed, example.replace('// drapixai:import', 'import DrapixTryOn from "../../_drapixai/DrapixTryOn";')
    .replace('{/* drapixai:try-on */}', '<DrapixTryOn productId={product.catalogId} />'));
  assert.ok(execute(root, [...placement, '--apply']).files.every(f => f.action === 'unchanged'));
  assert.equal(await fs.readFile(page, 'utf8'), changed);
});

test('without opt-in the scaffolder preserves product pages and never creates a merchant secret', async t => {
  const root = await project(t);
  await fs.writeFile(path.join(root, 'app/page.jsx'), 'export default () => null;');
  const report = execute(root, ['--apply']);
  assert.equal(report.status, 'scaffolded');
  assert.deepEqual(report.files.map(f => f.path), ['app/api/drapixai-token/route.js', 'app/_drapixai/DrapixTryOn.jsx', 'app/_drapixai/DrapixTryOn.d.ts']);
  assert.equal(await fs.readFile(path.join(root, 'app/page.jsx'), 'utf8'), 'export default () => null;');
  await assert.rejects(fs.stat(path.join(root, '.env')), {code:'ENOENT'});
  const route = path.join(root,'app/api/drapixai-token/route.js');
  const crlf = (await fs.readFile(route,'utf8')).replace(/\r?\n/g, '\r\n');
  await fs.writeFile(route, crlf);
  assert.equal(execute(root, ['--apply']).files.filter(f => f.action !== 'unchanged').length, 0);
  assert.equal(await fs.readFile(route,'utf8'), crlf);
});

test('a custom component, API handler, competing route, or TS/JS variant blocks the whole change', async t => {
  for (const conflict of ['app/_drapixai/DrapixTryOn.jsx', 'app/_drapixai/DrapixTryOn.tsx', 'app/api/drapixai-token/route.js', 'app/api/drapixai-token/route.ts', 'app/(shop)/api/(public)/drapixai-token/route.ts', 'pages/api/drapixai-token.ts']) {
    const root = await project(t);
    const name = path.join(root, conflict);
    await fs.mkdir(path.dirname(name), {recursive:true});
    await fs.writeFile(name, '// merchant original');
    assert.equal(execute(root, ['--apply'], 1).status, 'error');
    assert.equal(await fs.readFile(name, 'utf8'), '// merchant original');
    await assert.rejects(fs.stat(path.join(root, 'app/_drapixai/DrapixTryOn.d.ts')), {code:'ENOENT'});
  }
});

test('explicit wiring fails as a unit if markers/field/path do not fit the page', async t => {
  const root = await project(t, 'src/app');
  const name = path.join(root, placement[1]);
  await fs.mkdir(path.dirname(name), {recursive:true});
  for (const text of [example.replace('// drapixai:import', ''), example.replace('{/* drapixai:try-on */}', ''), example + '\n// drapixai:import', example + '\n// existing DrapixTryOn']) {
    await fs.writeFile(name, text);
    assert.equal(execute(root, ['--apply', ...placement], 1).status, 'error');
    assert.equal(await fs.readFile(name, 'utf8'), text);
  }
  await fs.writeFile(name, example);
  for (const opts of [['--page', placement[1]], ['--page','src/app/../page.tsx','--product-field','item.id'], ['--page',placement[1],'--product-field','getId()'], ['--page',placement[1],'--product-field','this is not a field']]) {
    assert.equal(execute(root, ['--apply', ...opts], 1).status, 'error');
  }
  assert.equal(await fs.readFile(name, 'utf8'), example);
  await assert.rejects(fs.stat(path.join(root, 'src/app/api')), {code:'ENOENT'});
});

test('a linked output directory never receives files', async t => {
  const root = await project(t);
  const target = await project(t, null);
  try { await fs.symlink(target, path.join(root, 'app/_drapixai'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('host denies creating test junction'); throw error; }
  assert.equal(execute(root, ['--apply'], 1).status, 'error');
  assert.deepEqual(await fs.readdir(target), []);
  await assert.rejects(fs.stat(path.join(root, 'app/api')), {code:'ENOENT'});
});

test('a running install lock preserves the original project', async t => {
  const root = await project(t);
  await fs.writeFile(path.join(root,'.drapixai-install.lock'), 'another process');
  assert.equal(execute(root, ['--apply'], 1).status, 'error');
  assert.deepEqual(await fs.readdir(path.join(root,'app')), []);
  assert.equal(await fs.readFile(path.join(root,'.drapixai-install.lock'),'utf8'), 'another process');
});

test('unsupported platforms receive tailored instructions and no files', async t => {
  for (const [file, content, platform] of [
    ['index.html','<html></html>','HTML'],
    ['package.json','{"devDependencies":{"react":"19"}}','React'],
    ['package.json','{"dependencies":{"next":"16"}}','Next.js Pages Router'],
    ['layout/theme.liquid','{{ content_for_layout }}','Shopify'],
    ['wp-content/index.php','<?php','WordPress / WooCommerce'],
  ]) {
    const root = await project(t, null);
    await fs.mkdir(path.dirname(path.join(root, file)), {recursive:true});
    await fs.writeFile(path.join(root,file), content);
    const result = execute(root, ['--apply']);
    assert.equal(result.status, 'guided'); assert.equal(result.platform, platform); assert.deepEqual(result.files, []);
    assert.ok(result.nextSteps.includes('https://drapixai.com/sdk-install'));
    assert.equal(await fs.readFile(path.join(root,file), 'utf8'), content);
  }
  const root = await project(t);
  await fs.writeFile(path.join(root, 'next.config.js'), "module.exports = { output: 'export' };");
  assert.equal(execute(root,['--apply']).status, 'guided');
  assert.deepEqual(await fs.readdir(path.join(root,'app')), []);
});
