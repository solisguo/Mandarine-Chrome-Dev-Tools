import { readFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

export const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'extension/manifest.json'), 'utf8'));
assert.equal(manifest.version, pkg.version, 'package.json 与 manifest.json 版本必须一致');
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.name, 'Mandarine Chrome Dev Tools');
for (const directory of ['extension', 'scripts']) {
  for (const file of await readdir(path.join(root, directory))) {
    if (file.endsWith('.mjs')) {
      const result = spawnSync(process.execPath, ['--check', path.join(root, directory, file)], { stdio: 'inherit' });
      assert.equal(result.status, 0, `${file} 语法检查失败`);
    }
  }
}
for (const size of [16, 32, 48, 128]) {
  const png = await readFile(path.join(root, `extension/icons/icon${size}.png`));
  assert.equal(png.readUInt32BE(16), size, 'PNG 图标宽度不正确');
  assert.equal(png.readUInt32BE(20), size, 'PNG 图标高度不正确');
}
const html = await readFile(path.join(root, 'extension/popup.html'), 'utf8');
assert(!/<script(?![^>]*src=)[^>]*>\s*\S/.test(html), '扩展不能包含内联脚本');
assert(!/https?:\/\//.test(await readFile(path.join(root, 'extension/popup.css'), 'utf8')), '字体与样式必须随扩展离线打包');
console.log(`检查通过 · Manifest V3 · v${pkg.version} · 语法/图标/离线资源`);
