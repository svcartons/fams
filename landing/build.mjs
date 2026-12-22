// Builds the landing page as plain HTML: Astryx and React run here, not in the visitor's browser.
import {readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PurgeCSS} from 'purgecss';
import {build} from 'vite';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const ssrDir = here('./node_modules/.render/');
const page = here('../frontend/public/welcome-next/index.html');

await build({root: here('.')});
await build({root: here('.'), logLevel: 'warn', build: {ssr: 'src/render.tsx', outDir: ssrDir, emptyOutDir: true, copyPublicDir: false}});

const {render} = await import(pathToFileURL(`${ssrDir}render.js`).href);
const shell = await readFile(page, 'utf8');
if (!shell.includes('<!--page-->')) throw new Error('index.html has lost its <!--page--> marker');
const html = shell.replace('<!--page-->', () => render());
await writeFile(page, html);

// Astryx ships the styles of every component; keep the ones this page's HTML uses.
const assets = here('../frontend/public/welcome-next/assets/');
for (const name of (await readdir(assets)).filter(file => file.endsWith('.css'))) {
  const css = await readFile(assets + name, 'utf8');
  const [{css: used}] = await new PurgeCSS().purge({
    content: [{raw: html, extension: 'html'}],
    css: [{raw: css}],
    defaultExtractor: text => text.match(/[\w-]+/g) ?? [],
    safelist: ['html', 'body', 'hidden'],
  });
  await writeFile(assets + name, used);
  console.log(`${name}: ${Math.round(css.length / 1024)} KB to ${Math.round(used.length / 1024)} KB`);
}
await rm(ssrDir, {recursive: true});
console.log('page written as plain HTML');
