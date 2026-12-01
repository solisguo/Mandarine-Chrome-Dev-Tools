#!/usr/bin/env node
import { readdir, readFile, writeFile, mkdir, mkdtemp, lstat, realpath, rename, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { homedir, platform } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY = 'solisguo/Mandarine-Chrome-Dev-Tools';
const DIRECTORY = 'Mandarine-Chrome-Dev-Tools';
const MARKER = '.mandarine-install.json';
export const DEFAULT_LOCATION = '/Users/pineapple-guo/Documents/Backup/浏览器扩展';

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function installLocation(input, home = homedir()) {
  const value = input.trim() || DEFAULT_LOCATION;
  const expanded = value === '~' ? home : value.startsWith('~/') ? path.join(home, value.slice(2)) : value;
  if (!path.isAbsolute(expanded)) throw new Error('安装位置请填写绝对路径，例如 /Users/你的用户名/浏览器扩展');
  return path.resolve(expanded);
}

// 通过应用注册的 HTTP/HTTPS 协议识别实际浏览器，不把 Chrome 网站快捷方式当浏览器。
export async function discoverBrowsers(roots = ['/Applications', path.join(homedir(), 'Applications')], readInfo = app => {
  return JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path.join(app, 'Contents/Info.plist')]));
}) {
  const browsers = [], seen = new Set();
  async function scan(directory, depth = 0) {
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const app = path.join(directory, entry.name);
      if (!entry.name.endsWith('.app')) {
        if (depth < 1) await scan(app, depth + 1);
        continue;
      }
      let info;
      try { info = await readInfo(app); } catch { continue; }
      const schemes = (info.CFBundleURLTypes ?? []).flatMap(type => type.CFBundleURLSchemes ?? []);
      if (!schemes.includes('http') || !schemes.includes('https') || !info.CFBundleIdentifier || seen.has(info.CFBundleIdentifier)) continue;
      const id = info.CFBundleIdentifier.toLowerCase();
      const ego = id === 'com.citrolabs.ego.lite';
      const supported = ego || /chrome|chromium|edgemac|brave|vivaldi|operasoftware|company\.thebrowser|sigmaos/.test(id);
      if (!supported && !/com\.apple\.safari|mozilla\.firefox|orion|zen-browser/.test(id)) continue;
      seen.add(info.CFBundleIdentifier);
      browsers.push({ name: info.CFBundleDisplayName || info.CFBundleName || entry.name.slice(0, -4), app, id, ego, supported });
    }
  }
  for (const root of roots) await scan(root);
  return browsers.sort((a, b) => Number(b.ego) - Number(a.ego) || Number(b.supported) - Number(a.supported) || a.name.localeCompare(b.name));
}

export function selectBrowser(input, browsers) {
  const defaultIndex = browsers.findIndex(browser => browser.ego);
  const choice = input.trim() || (defaultIndex >= 0 ? String(defaultIndex + 1) : '');
  if (!/^\d+$/.test(choice)) throw new Error('请输入列表中的浏览器数字编号');
  const browser = browsers[Number(choice) - 1];
  if (!browser) throw new Error('编号超出范围，请重新选择');
  if (!browser.supported) throw new Error('该浏览器不支持此 Chromium 扩展，请选择 Ego Lite、Chrome 或其他 Chromium 浏览器');
  return browser;
}

export function verifyChecksum(bytes, checksumText, name) {
  const line = checksumText.split(/\r?\n/).find(row => row.trim().split(/\s+/).slice(1).join(' ').replace(/^\*/, '') === name);
  const hash = line?.trim().split(/\s+/)[0];
  if (!/^[a-f0-9]{64}$/i.test(hash ?? '')) throw new Error(`SHA256SUMS 缺少 ${name} 的有效校验值`);
  if (createHash('sha256').update(bytes).digest('hex') !== hash.toLowerCase()) throw new Error('安装包 SHA256 校验失败，未修改现有安装');
}

export function validateArchive(names, details) {
  for (const name of names) {
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some(part => part === '..' || part === '.') || /[\x00-\x1f]/.test(name)) {
      throw new Error('安装包包含不安全的路径');
    }
  }
  // unzip 在解压前检查 Unix 文件类型，防止 ZIP 中的符号链接指向目录外。
  if (details.split('\n').some(line => /^l[rwx-]{9}\s/.test(line))) throw new Error('安装包不得包含符号链接');
  if (!names.includes('manifest.json') || names.includes('demo.mjs') || names.includes(MARKER)) throw new Error('安装包内容不符合发布约定');
}

async function exists(file) {
  try { return await lstat(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function deployArchive(zip, checksums, assetName, version, parent) {
  verifyChecksum(await readFile(zip), await readFile(checksums, 'utf8'), assetName);
  const names = run('/usr/bin/unzip', ['-Z1', zip]).trimEnd().split('\n');
  validateArchive(names, run('/usr/bin/unzip', ['-Z', '-l', zip]));
  const target = path.join(parent, DIRECTORY);
  const previous = await exists(target);
  if (previous) {
    if (!previous.isDirectory() || previous.isSymbolicLink()) throw new Error('安装目录不是普通文件夹，请选择其他安装位置');
    const marker = JSON.parse(await readFile(path.join(target, MARKER), 'utf8').catch(() => 'null'));
    if (marker?.repository !== REPOSITORY) throw new Error('目标目录并非本脚本创建；为保留原文件，请选择其他安装位置');
    const installed = JSON.parse(await readFile(path.join(target, 'manifest.json'), 'utf8'));
    const compare = installed.version.split('.').map(Number);
    const incoming = version.split('.').map(Number);
    for (let index = 0; index < 3; index++) {
      if (compare[index] > incoming[index]) throw new Error('本机版本比 Release 更新，已停止，避免降级');
      if (compare[index] < incoming[index]) break;
    }
    if (installed.version === version) return { target, changed: false, previous: true };
  }
  const work = await mkdtemp(path.join(parent, '.mandarine-stage-'));
  const unpacked = path.join(work, 'unpacked'), backup = path.join(work, 'previous');
  let movedPrevious = false;
  try {
    await mkdir(unpacked);
    run('/usr/bin/unzip', ['-q', zip, '-d', unpacked]);
    const manifest = JSON.parse(await readFile(path.join(unpacked, 'manifest.json'), 'utf8'));
    if (!['Mandarine Chrome Dev Tools', 'Mandarine 浏览器开发工具'].includes(manifest.name) || manifest.manifest_version !== 3 || manifest.version !== version) throw new Error('Manifest 名称、类型或版本与 Release 不一致');
    await writeFile(path.join(unpacked, MARKER), JSON.stringify({ repository: REPOSITORY, version }) + '\n');
    // 校验完成后才切换固定目录；切换失败则恢复旧版，避免失败时破坏已有安装。
    if (previous) { await rename(target, backup); movedPrevious = true; }
    try { await rename(unpacked, target); }
    catch (error) { if (movedPrevious) { await rename(backup, target); movedPrevious = false; } throw error; }
    movedPrevious = false;
    return { target, changed: true, previous: Boolean(previous) };
  } finally {
    // 恢复异常时保留备份供人工恢复，不能随临时目录一起删除。
    if (movedPrevious) console.error(`旧版备份保留在：${backup}`);
    else await rm(work, { recursive: true, force: true });
  }
}

export async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('请使用 Node.js 22 或更高版本');
  if (process.argv.includes('--help')) {
    console.log('Mandarine 扩展安装与更新（macOS，Node.js 22+，GitHub CLI）\n运行：node scripts/install.mjs\n只查看本机浏览器：node scripts/install.mjs --list-browsers\n首次在浏览器手动加载，更新后点击重新加载；不会修改浏览器配置或关闭浏览器。');
    return;
  }
  if (platform() !== 'darwin') throw new Error('当前脚本支持 macOS；其他平台尚未适配');
  const browsers = await discoverBrowsers();
  console.log('\n本机浏览器：');
  browsers.forEach((browser, index) => console.log(`${index + 1}. ${browser.name}${browser.ego ? '（默认）' : ''}${browser.supported ? '' : '（不支持此扩展）'} — ${browser.app}`));
  if (process.argv.includes('--list-browsers')) return;
  if (!browsers.some(browser => browser.supported)) throw new Error('没有找到支持的 Chromium 浏览器，请先安装 Ego Lite 或 Chrome');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let parent, browser;
  try {
    console.log('\n关闭扩展弹窗后再更新。脚本更新文件，浏览器中的加载／重新加载需要你点击。');
    while (!parent) {
      try { parent = installLocation(await rl.question(`安装位置 [${DEFAULT_LOCATION}]：`)); }
      catch (error) { if (rl.closed) throw new Error('输入已取消，未执行安装'); console.log(error.message); }
    }
    while (!browser) {
      try { browser = selectBrowser(await rl.question('选择浏览器编号（回车默认 Ego Lite）：'), browsers); }
      catch (error) { if (rl.closed) throw new Error('输入已取消，未执行安装'); console.log(error.message); }
    }
  } finally { rl.close(); }
  try { run('gh', ['auth', 'status']); }
  catch { throw new Error('私有仓库下载需要 GitHub CLI：请先安装 gh，并在本机执行 gh auth login，再重新运行脚本。无需向脚本提供密码或令牌。'); }
  console.log('\n正在查询 GitHub 最新正式版本…');
  let release;
  try { release = JSON.parse(run('gh', ['release', 'view', '--repo', REPOSITORY, '--json', 'tagName,isDraft,isPrerelease,assets'])); }
  catch { throw new Error('无法读取最新 Release，请检查网络及当前 gh 账号是否有仓库访问权限'); }
  if (!/^v\d+\.\d+\.\d+$/.test(release.tagName) || release.isDraft || release.isPrerelease) throw new Error('最新 Release 不是有效的正式版本');
  const assetName = `${DIRECTORY}-${release.tagName}.zip`;
  for (const name of [assetName, 'SHA256SUMS']) if (!release.assets.some(asset => asset.name === name)) throw new Error(`Release 缺少 ${name}，未修改安装`);
  await mkdir(parent, { recursive: true });
  parent = await realpath(parent);
  const lock = path.join(parent, '.mandarine-install.lock');
  try { await mkdir(lock); } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`此目录已有安装任务；若上次被强制退出，确认没有任务运行后再删除锁目录：${lock}`);
    throw error;
  }
  let downloads;
  try {
    downloads = await mkdtemp(path.join(parent, '.mandarine-download-'));
    console.log(`正在下载并校验 ${release.tagName}…`);
    try { run('gh', ['release', 'download', release.tagName, '--repo', REPOSITORY, '--dir', downloads, '--pattern', assetName, '--pattern', 'SHA256SUMS']); }
    catch { throw new Error('下载 Release 失败，请检查网络和仓库权限；现有安装未修改'); }
    const result = await deployArchive(path.join(downloads, assetName), path.join(downloads, 'SHA256SUMS'), assetName, release.tagName.slice(1), parent);
    console.log(`\n${result.changed ? '文件安装／更新完成' : '文件已是最新版'}：${release.tagName}\n固定扩展目录：${result.target}\n所选浏览器：${browser.name}`);
    console.log('首次安装：在扩展管理页打开“开发者模式” → “加载已解压的扩展程序” → 选择上述固定目录。');
    console.log('已有安装：若原来加载的就是上述目录，点击 Mandarine 的“重新加载”；若原路径不同，请先加载上述目录，原安装数据不会自动迁移。');
    console.log('重新加载会清除临时暂存；同一路径安装的请求头和分组偏好保留。文件完成更新不等于浏览器已加载成功。');
    try {
      execFileSync('/usr/bin/open', ['-a', browser.app, browser.id.includes('edgemac') ? 'edge://extensions/' : 'chrome://extensions/']);
      execFileSync('/usr/bin/open', ['-R', path.join(result.target, 'manifest.json')]);
    } catch { console.log('未能自动打开管理页，请手动打开浏览器扩展管理页和上述目录。'); }
  } finally {
    try { if (downloads) await rm(downloads, { recursive: true, force: true }); }
    finally { await rm(lock, { recursive: true, force: true }); }
  }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(`安装／更新失败：${error.message}`); process.exitCode = 1; });
}
