#!/usr/bin/env node
import path from 'node:path';
import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const help = [
  'drapixai-install [--project DIR] [--apply] [--json]',
  '                 [--page app/products/[slug]/page.tsx --product-field product.id]',
  '',
  'Run in the merchant storefront project. The default is a read-only plan.',
  'Next.js App Router: --apply writes the server route and client component.',
  'Optional placement: mark the import section with a standalone // drapixai:import',
  'and the desired JSX position with a standalone {/* drapixai:try-on */}.',
  'Supply the page and its existing confirmed catalog ID field together.',
  'Supply credentials only in your server secret settings after reviewing the plan.',
  'Shopify, WooCommerce, static HTML, and React-only stores receive platform instructions.',
].join('\n');
const guide = 'https://drapixai.com/sdk-install';

function argumentsFor(args) {
  const options = { project: '.', apply: false, json: false };
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (seen.has(key)) throw Error('Specify each option once.');
    seen.add(key);
    if (key === '--help' || key === '-h') options.help = true;
    else if (key === '--json') options.json = true;
    else if (key === '--apply') options.apply = true;
    else if (['--project', '--page', '--product-field'].includes(key)) {
      const value = args[++i];
      if (!value || value.startsWith('--') || /[\x00-\x1f\x7f]/.test(value)) throw Error('Supply a value for ' + key + '.');
      options[key.slice(2)] = value;
    } else throw Error('Unknown argument. See --help. This command accepts no passwords or keys.');
  }
  if (Boolean(options.page) !== Boolean(options['product-field'])) throw Error('Use --page and --product-field together.');
  return options;
}

async function stat(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// Inspect every path component using lstat, including dangling symlinks and Windows junctions.
async function inspect(root, relative) {
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || /[\\:\x00-\x1f\x7f]/.test(part))) throw Error('Use a project-relative path with no traversal.');
  let current = root;
  let entry;
  for (const part of parts) {
    current = path.join(current, part);
    entry = await stat(current);
    if (!entry) return null;
    if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) throw Error('Unsupported link or special file at ' + relative + '.');
    if (entry.isFile() && current !== path.join(root, ...parts)) throw Error('Expected a directory on the path to ' + relative + '.');
  }
  return entry;
}

async function readText(root, relative) {
  const entry = await inspect(root, relative);
  if (!entry) return null;
  if (!entry.isFile() || entry.size > 1024 * 1024) throw Error('Expected a regular text file under 1 MiB at ' + relative + '.');
  const bytes = await fs.readFile(path.join(root, relative));
  const value = bytes.toString('utf8');
  if (!Buffer.from(value).equals(bytes) || value.includes('\0')) throw Error('Expected a UTF-8 text file at ' + relative + '.');
  return value;
}

async function platformFor(root) {
  if ((await inspect(root, 'layout/theme.liquid'))?.isFile()) return { name: 'Shopify' };
  if ((await inspect(root, 'wp-content'))?.isDirectory() || (await inspect(root, 'wp-includes'))?.isDirectory()) return { name: 'WordPress / WooCommerce' };
  const manifest = await readText(root, 'package.json');
  if (manifest !== null) {
    let data;
    try { data = JSON.parse(manifest.replace(/^\uFEFF/, '')); }
    catch { throw Error('Could not parse package.json. Run from the storefront application directory.'); }
    const deps = { ...data.dependencies, ...data.devDependencies };
    if (deps.next) {
      for (const app of ['app', 'src/app']) {
        if ((await inspect(root, app))?.isDirectory()) return { name: 'Next.js App Router', app };
      }
      return { name: 'Next.js Pages Router' };
    }
    if (deps.react) return { name: 'React' };
  }
  if ((await inspect(root, 'index.html'))?.isFile()) return { name: 'HTML' };
  return { name: 'Unknown' };
}

const manualSteps = {
  Shopify: ['Open store setup, connect the Shopify store and confirm one eligible top.', 'Preview the DrapixAI Try-On app block beside the buy button in a draft product theme.'],
  'WordPress / WooCommerce': ['If WooCommerce is active, choose WooCommerce in the installation guide.', 'Add the server-side handler and shortcode from the guide. Place [drapixai_tryon] in the product template.'],
  HTML: ['Choose HTML in the guide. Mount its token handler on a server at the storefront origin.', 'Add the hosted SDK snippet beside the buy button, using the current product’s confirmed catalog ID.'],
  React: ['Choose React in the guide. Implement its token handler on your storefront backend.', 'Mount the provided component beside the buy button with the current product’s confirmed catalog ID.'],
  'Next.js Pages Router': ['Choose React in the guide. Adapt its token handler to a Pages Router API route.', 'Use the hosted SDK component on your product page.'],
  Unknown: ['In a monorepo, rerun with --project pointing to your storefront app.', 'Alternatively choose your storefront platform in the guided installer.'],
};

function integrate(page, original, app, field) {
  // A property path only: the CLI never evaluates or embeds an arbitrary expression.
  if (!/^[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*$/.test(field) ||
      /^(?:await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|function|if|implements|import|in|instanceof|interface|let|new|null|package|private|protected|public|return|super|switch|throw|true|try|typeof|var|void|while|with|yield)(?:\.|$)/.test(field)) throw Error('Use an in-scope identifier or dotted product field such as product.id.');
  const specifier = path.posix.relative(path.posix.dirname(page), app + '/_drapixai/DrapixTryOn');
  const importLine = 'import DrapixTryOn from ' + JSON.stringify(specifier.startsWith('.') ? specifier : './' + specifier) + ';';
  const element = '<DrapixTryOn productId={' + field + '} />';
  const marker = /^\uFEFF?[ \t]*\/\/ drapixai:import[ \t]*$/gm;
  const placement = /^[ \t]*\{\/\* drapixai:try-on \*\/\}[ \t]*$/gm;
  const imports = [...original.matchAll(marker)];
  const mounts = [...original.matchAll(placement)];
  const lines = original.split(/\r?\n/).map(line => line.trim());
  if (!imports.length && !mounts.length && lines.includes(importLine) && lines.includes(element)) return original;
  if (imports.length !== 1 || mounts.length !== 1 || imports[0].index >= mounts[0].index || /\bDrapixTryOn\b/.test(original)) {
    throw Error('Place exactly one standalone // drapixai:import in the import section and one standalone {/* drapixai:try-on */} beside the buy button, without an existing DrapixTryOn binding.');
  }
  return original.replace(marker, line => line.replace('// drapixai:import', () => importLine))
    .replace(placement, line => line.replace('{/* drapixai:try-on */}', () => element));
}

async function checkAppRoute(root, app, dir = app, depth = 0) {
  // Route groups have no URL segment. Inspect only directories which could map to this endpoint.
  const segments = ['api', 'drapixai-token'];
  const entry = await inspect(root, dir);
  if (!entry?.isDirectory()) return;
  for (const child of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const target = dir + '/' + child.name;
    if (depth === segments.length && /^(?:route|page)\.(?:js|jsx|ts|tsx|mjs)$/.test(child.name)) {
      if (target !== app + '/api/drapixai-token/route.js') throw Error('An existing handler or page at ' + target + ' occupies /api/drapixai-token. Review it before installing.');
      continue;
    }
    if (!child.isDirectory() && !child.isSymbolicLink()) continue;
    if (child.name === segments[depth]) await checkAppRoute(root, app, target, depth + 1);
    else if (/^\(.+\)$/.test(child.name) || child.name.startsWith('@')) await checkAppRoute(root, app, target, depth);
  }
}

async function makePlan(root, options) {
  const platform = await platformFor(root);
  if (!platform.app) {
    if (options.page) throw Error('Automatic page placement requires a Next.js App Router storefront.');
    return { platform: platform.name, manual: true, files: [], nextSteps: [...manualSteps[platform.name], guide] };
  }
  const app = platform.app;
  for (const config of ['next.config.js', 'next.config.cjs', 'next.config.mjs', 'next.config.ts', 'next.config.mts']) {
    const source = await readText(root, config);
    if (source && /\b(?:basePath|pageExtensions)\s*:|\boutput\s*:\s*['"]export['"]/.test(source)) {
      return { platform: platform.name, manual: true, files: [], nextSteps: ['This Next.js configuration customizes routing or static export. Use the React guide to adapt token handling to your storefront.', guide] };
    }
  }
  const route = app + '/api/drapixai-token';
  for (const dir of ['pages', 'src/pages']) {
    for (const suffix of ['.js', '.ts', '.tsx', '.jsx', '/index.js', '/index.ts', '/index.tsx', '/index.jsx']) {
      if (await inspect(root, dir + '/api/drapixai-token' + suffix)) throw Error('An existing Pages Router API handler occupies /api/drapixai-token. Review it before installing.');
    }
  }
  await checkAppRoute(root, app);
  const component = app + '/_drapixai/DrapixTryOn';
  for (const ext of ['.js', '.ts', '.tsx', '.mjs', '.cjs']) {
    if (await inspect(root, component + ext)) throw Error('An existing component uses ' + component + ext + '. Review it before installing.');
  }
  const files = [];
  for (const [name, target] of [['route.js', route + '/route.js'], ['DrapixTryOn.jsx', component + '.jsx'], ['DrapixTryOn.d.ts', component + '.d.ts']]) {
    const template = await fs.readFile(new URL('./templates/' + name, import.meta.url), 'utf8');
    const before = await readText(root, target);
    if (before !== null && before.replaceAll('\r\n', '\n') !== template.replaceAll('\r\n', '\n')) throw Error('Existing file differs: ' + target + '. No files were changed. Review the existing implementation.');
    files.push({ name: target, before, after: before ?? template });
  }
  if (options.page) {
    const page = options.page.replaceAll('\\', '/');
    if (!page.startsWith(app + '/') || !/\/page\.(?:jsx|tsx|js)$/.test(page)) throw Error('Select an existing page.js, page.jsx or page.tsx under ' + app + '.');
    const original = await readText(root, page);
    if (original === null) throw Error('The requested product page was not found.');
    files.push({ name: page, before: original, after: integrate(page, original, app, options['product-field']) });
  }
  const nextSteps = [];
  if (!options.page) nextSteps.push('Import ' + component + '.jsx in your product page and render <DrapixTryOn productId={product.id} /> beside Add to cart. Use your actual confirmed catalog ID. For automatic placement, see --help.');
  nextSteps.push('In your server secret settings, set DRAPIXAI_SERVER_KEY and STOREFRONT_ORIGIN (the exact verified shop origin).',
    'Preview a confirmed upper-body product on the verified storefront. Check that its button opens for the current item.');
  return { platform: platform.name, manual: false, files, nextSteps };
}

async function ensureParents(root, file, createdDirs) {
  let parent = '';
  for (const part of file.split('/').slice(0, -1)) {
    parent = parent ? parent + '/' + part : part;
    if (!await inspect(root, parent)) {
      await fs.mkdir(path.join(root, parent));
      createdDirs.push(parent);
    }
  }
}

async function apply(root, files) {
  if (files.every(file => file.before === file.after)) return;
  const lockName = path.join(root, '.drapixai-install.lock');
  let lock;
  try { lock = await fs.open(lockName, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw Error('Another install is active or interrupted. Check that installer before retrying and remove its leftover .drapixai-install.lock only after it has stopped.');
    throw error;
  }
  const createdDirs = [];
  const created = [];
  try {
    for (const file of files) {
      if (file.before === file.after) continue;
      if (await readText(root, file.name) !== file.before) throw Error('Storefront changed during setup. Review a fresh plan.');
      await ensureParents(root, file.name, createdDirs);
      const dest = path.join(root, file.name);
      const temp = dest + '.' + randomUUID() + '.tmp';
      const mode = file.before === null ? 0o644 : (await fs.lstat(dest)).mode & 0o777;
      const handle = await fs.open(temp, 'wx', mode);
      try {
        try { await handle.writeFile(file.after, 'utf8'); }
        finally { await handle.close(); }
        if (file.before === null) {
          // A hard link creates the fully written file only if the name is still free.
          await fs.link(temp, dest);
          created.push(file);
        } else {
          if (await readText(root, file.name) !== file.before) throw Error('Product page changed during setup. Review a fresh plan.');
          await fs.rename(temp, dest); // The explicitly marked product page is always written last.
        }
      } finally { await fs.rm(temp, { force: true }); }
    }
  } catch (error) {
    for (const file of created.reverse()) {
      if (await readText(root, file.name) === file.after) await fs.unlink(path.join(root, file.name));
    }
    for (const dir of createdDirs.reverse()) await fs.rmdir(path.join(root, dir)).catch(() => {});
    throw error;
  } finally {
    await lock.close();
    await fs.unlink(lockName);
  }
}

const args = process.argv.slice(2);
try {
  const options = argumentsFor(args);
  if (options.help) console.log(help);
  else {
    const root = await fs.realpath(path.resolve(options.project));
    if (!(await fs.stat(root)).isDirectory()) throw Error('Select a storefront project directory.');
    const plan = await makePlan(root, options);
    if (options.apply && !plan.manual) await apply(root, plan.files);
    const status = plan.manual ? 'guided' : !options.apply ? 'preview' : options.page ? 'wired' : 'scaffolded';
    const files = plan.files.map(({ name, before, after }) => ({
      path: name, action: before === after ? 'unchanged' : before === null ? 'create' : 'update',
    }));
    const report = { status, platform: plan.platform, files, nextSteps: plan.nextSteps };
    if (options.json) console.log(JSON.stringify(report));
    else {
      console.log('DrapixAI storefront setup · ' + plan.platform + ' · ' + status);
      for (const file of files) console.log('  ' + file.action + '  ' + file.path);
      if (status === 'preview') console.log('Run the same command with --apply to write these changes.');
      for (const step of plan.nextSteps) console.log('  ' + step);
    }
  }
} catch (error) {
  const message = error.code ? 'Cannot access a required file (' + error.code + '). Check project permissions and paths.' : error.message;
  if (args.includes('--json')) console.log(JSON.stringify({ status: 'error', error: message }));
  else console.error('DrapixAI: ' + message);
  process.exitCode = 1;
}
