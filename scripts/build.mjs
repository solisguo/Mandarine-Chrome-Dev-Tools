import { readFile, mkdir, rm, cp, writeFile, chmod } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(await readFile(path.join(root, 'extension/manifest.json'), 'utf8'));
if (manifest.version !== version) throw new Error('版本不一致，请先执行 npm run sync-version');
const out = path.join(root, 'dist');
const unpacked = path.join(out, 'unpacked');
await mkdir(out, { recursive: true });
await rm(unpacked, { recursive: true, force: true });
await cp(path.join(root, 'extension'), unpacked, { recursive: true, filter: source => !source.endsWith('demo.mjs') });
await cp(path.join(root, 'LICENSE'), path.join(unpacked, 'LICENSE'));
const name = `Mandarine-Chrome-Dev-Tools-v${version}.zip`;
const zip = path.join(out, name);
await rm(zip, { force: true });
const result = spawnSync('zip', ['-q', '-r', zip, '.'], { cwd: unpacked, stdio: 'inherit' });
if (result.status !== 0) throw new Error('ZIP 打包失败，请安装系统 zip 命令');
const hash = createHash('sha256').update(await readFile(zip)).digest('hex');
// 单文件启动器随 Release 提供，下载后即可运行，不依赖源码目录。
const installerName = 'Mandarine-Install.command';
const installerSource = await readFile(path.join(root, 'scripts/install.mjs'), 'utf8');
const launcher = `#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo '请先安装 Node.js 22+，再运行本脚本。'
  if [[ -t 0 ]]; then read -r -p '按回车退出…'; fi
  exit 1
fi
task_dir=$(mktemp -d "\${TMPDIR:-/tmp}/mandarine-install.XXXXXX") || exit 1
trap 'rm -rf -- "$task_dir"' EXIT
awk '/^__MANDARINE_INSTALL_MJS__$/ { found=1; next } found' "$0" > "$task_dir/install.mjs"
node "$task_dir/install.mjs" "$@"
result=$?
if [[ -t 0 && $# -eq 0 ]]; then read -r -p '按回车关闭窗口…'; fi
exit "$result"
__MANDARINE_INSTALL_MJS__
${installerSource}`;
await writeFile(path.join(out, installerName), launcher);
await chmod(path.join(out, installerName), 0o755);
const installerHash = createHash('sha256').update(launcher).digest('hex');
await writeFile(path.join(out, 'SHA256SUMS'), `${hash}  ${name}\n${installerHash}  ${installerName}\n`);
console.log(`打包完成：${zip}\n加载目录：${unpacked}\nSHA256：${hash}`);
