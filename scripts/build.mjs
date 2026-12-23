// Writes the generated parts of public/ before Wrangler runs or publishes.
// The page's CSP allows only same-origin scripts, so the passkey library is served from here.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('public/vendor', { recursive: true });
copyFileSync('node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js', 'public/vendor/simplewebauthn.js');

// The app may be renamed, so its displayed name is written only in app-name.json.
const { name } = JSON.parse(readFileSync('app-name.json', 'utf8'));
for (const file of ['index.html', 'manifest.webmanifest'])
  writeFileSync(`public/${file}`, readFileSync(`page/${file}`, 'utf8').replaceAll('{{name}}', name));
