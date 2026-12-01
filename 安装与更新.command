#!/bin/bash
# Finder 双击时补充常见 Node.js / GitHub CLI 安装位置，不自动安装依赖。
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
cd -- "$(dirname -- "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo '请先安装 Node.js 22 或更高版本，再运行本脚本。'
  read -r -p '按回车退出…'
  exit 1
fi
node scripts/install.mjs "$@"
result=$?
if [[ -t 0 && $# -eq 0 ]]; then read -r -p '按回车关闭窗口…'; fi
exit "$result"
