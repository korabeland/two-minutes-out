// Writes the generated parts of public/ before Wrangler runs or publishes.
// The page's CSP allows only same-origin files, so the libraries it uses are served from here.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

mkdirSync('public/vendor', { recursive: true });
const basecoat = 'node_modules/basecoat-css/dist';
for (const [from, to] of [
  ['node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js', 'simplewebauthn.js'],
  [`${basecoat}/basecoat.cdn.min.css`, 'basecoat.css'],
  [`${basecoat}/js/basecoat.min.js`, 'basecoat.js'],
  [`${basecoat}/js/combobox.min.js`, 'combobox.js'],
])
  copyFileSync(from, `public/vendor/${to}`);

// The app may be renamed, so its displayed name is written only in app-name.json.
const { name } = JSON.parse(readFileSync('app-name.json', 'utf8'));
for (const file of ['index.html', 'manifest.webmanifest'])
  writeFileSync(`public/${file}`, readFileSync(`page/${file}`, 'utf8').replaceAll('{{name}}', name));

// Counting adds to every first visit, so it is served without comments or spare bytes.
writeFileSync('public/count.js', transformSync(readFileSync('page/count.js', 'utf8'), { minify: true, format: 'esm' }).code);
