import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { DEFAULT_LOCATION, installLocation, selectBrowser, discoverBrowsers, verifyChecksum, validateArchive, deployArchive } from '../scripts/install.mjs';

test('安装位置回车用指定默认路径，支持空格中文和 ~，拒绝相对路径', () => {
  assert.equal(installLocation(''), DEFAULT_LOCATION);
  assert.equal(installLocation('  /tmp/中文 路径  '), '/tmp/中文 路径');
  assert.equal(installLocation('~/extensions', '/Users/demo'), '/Users/demo/extensions');
  assert.throws(() => installLocation('relative/path'), /绝对路径/);
});

test('浏览器默认 Ego Lite，数字选择其他浏览器；拒绝越界、文本与不兼容浏览器', () => {
  const browsers = [{ name: 'Safari', supported: false }, { name: 'Ego', supported: true, ego: true }, { name: 'Chrome', supported: true }];
  assert.equal(selectBrowser('', browsers), browsers[1]);
  assert.equal(selectBrowser('3', browsers), browsers[2]);
  for (const value of ['0', '4', '1', '-1', '2x']) assert.throws(() => selectBrowser(value, browsers));
  assert.throws(() => selectBrowser('', [browsers[2]]), /数字编号/);
});

test('浏览器扫描覆盖用户与系统目录、符号链接应用，去重并排除网页快捷方式与普通应用', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mandarine-browsers-'));
  try {
    for (const name of ['Chrome.app', 'Ego.app', 'Safari.app', 'ChatGPT.app', 'Web Shortcut.app']) await mkdir(path.join(root, name));
    await symlink(path.join(root, 'Safari.app'), path.join(root, 'Safari Link.app'));
    const ids = { Chrome: 'com.google.Chrome', Ego: 'com.citrolabs.ego.lite', Safari: 'com.apple.Safari', 'Safari Link': 'com.apple.Safari', ChatGPT: 'com.openai.chat', 'Web Shortcut': 'com.google.Chrome.app.shortcut' };
    const results = await discoverBrowsers([root, root], async app => {
      const name = path.basename(app, '.app');
      return { CFBundleIdentifier: ids[name], CFBundleName: name, CFBundleURLTypes: name === 'Web Shortcut' ? [] : [{ CFBundleURLSchemes: ['http', 'https'] }] };
    });
    assert.equal(results.length, 3);
    assert.equal(results[0].ego, true);
    assert.equal(results[1].name, 'Chrome');
    assert.equal(results[2].supported, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('校验精确匹配文件名和 SHA256，拒绝目录穿越、符号链接和演示包', () => {
  const bytes = Buffer.from('demo');
  const hash = createHash('sha256').update(bytes).digest('hex');
  verifyChecksum(bytes, `${hash}  package.zip\n`, 'package.zip');
  assert.throws(() => verifyChecksum(bytes, `${hash}  other.zip`, 'package.zip'), /缺少/);
  assert.throws(() => verifyChecksum(Buffer.from('tampered'), `${hash}  package.zip`, 'package.zip'), /失败/);
  for (const names of [['../outside'], ['/absolute'], ['folder/../../outside'], ['folder\\outside'], ['manifest.json', 'demo.mjs']]) assert.throws(() => validateArchive(names, ''));
  assert.throws(() => validateArchive(['manifest.json', 'link'], 'lrwxrwxrwx  3.0 unx 12 link'), /符号链接/);
});

async function fixture(root, version, manifestName = 'Mandarine Chrome Dev Tools') {
  const source = path.join(root, `source-${version}-${manifestName.length}`);
  await mkdir(source, { recursive: true });
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify({ name: manifestName, version, manifest_version: 3 }));
  await writeFile(path.join(source, 'version.txt'), version);
  const name = `Mandarine-Chrome-Dev-Tools-v${version}.zip`, zip = path.join(root, name), sums = path.join(root, `${version}.sums`);
  await rm(zip, { force: true });
  execFileSync('zip', ['-q', '-r', zip, '.'], { cwd: source });
  const bytes = await readFile(zip);
  await writeFile(sums, `${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`);
  return [zip, sums, name, version];
}

test('真实 ZIP 首装、固定目录更新和同版跳过；拒绝降级、损坏包和无关目录，保留旧版', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mandarine-install-'));
  const parent = path.join(root, '中文 空格'); await mkdir(parent);
  try {
    const v1 = await fixture(root, '0.1.1');
    const first = await deployArchive(...v1, parent);
    assert.equal(first.previous, false);
    const v2 = await fixture(root, '0.1.2', 'Mandarine 浏览器开发工具');
    const second = await deployArchive(...v2, parent);
    assert.equal(first.target, second.target);
    assert.equal(second.previous, true);
    assert.equal(await readFile(path.join(second.target, 'version.txt'), 'utf8'), '0.1.2');
    assert.equal((await deployArchive(...v2, parent)).changed, false);
    await assert.rejects(deployArchive(...v1, parent), /降级/);
    const bad = await fixture(root, '0.1.3', 'Other app');
    await assert.rejects(deployArchive(...bad, parent), /Manifest/);
    await writeFile(v2[0], 'broken');
    await assert.rejects(deployArchive(...v2, parent), /校验失败/);
    assert.equal(await readFile(path.join(second.target, 'version.txt'), 'utf8'), '0.1.2');
    const unowned = path.join(root, 'unowned'); await mkdir(path.join(unowned, 'Mandarine-Chrome-Dev-Tools'), { recursive: true });
    await assert.rejects(deployArchive(...v1, unowned), /并非本脚本/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
