import { readFile, writeFile } from 'node:fs/promises';
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const url = new URL('../extension/manifest.json', import.meta.url);
const manifest = JSON.parse(await readFile(url, 'utf8'));
manifest.version = pkg.version;
await writeFile(url, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`扩展版本已同步为 ${pkg.version}`);
