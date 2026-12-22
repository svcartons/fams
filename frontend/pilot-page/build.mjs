// Builds the page with its first view already in the HTML, then drops the Astryx styles it never uses.
import {readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {PurgeCSS} from 'purgecss';
import {build} from 'vite';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const out = here('../public/welcome/pilot/');
const ssr = here('./node_modules/.render/');

await build({root: here('.'), logLevel: 'warn'});
await build({root: here('.'), logLevel: 'warn', build: {ssr: 'src/server.tsx', outDir: ssr, emptyOutDir: true}});
const {render} = await import(pathToFileURL(`${ssr}server.js`).href);
const shell = await readFile(`${out}index.html`, 'utf8');
if (!shell.includes('<!--page-->')) throw new Error('index.html has lost its <!--page--> marker');
const html = shell.replace('<!--page-->', () => render());
await writeFile(`${out}index.html`, html);
await rm(ssr, {recursive: true});

// The scripts count too: errors and the sent message are not in the first view
const assets = await readdir(`${out}assets`);
const scripts = await Promise.all(assets.filter(f => f.endsWith('.js')).map(f => readFile(`${out}assets/${f}`, 'utf8')));
for (const name of assets.filter(f => f.endsWith('.css'))) {
  const [{css}] = await new PurgeCSS().purge({
    content: [html, ...scripts].map(raw => ({raw, extension: 'html'})),
    css: [{raw: await readFile(`${out}assets/${name}`, 'utf8')}],
    defaultExtractor: text => text.match(/[\w-]+/g) ?? [],
  });
  await writeFile(`${out}assets/${name}`, css);
}
