#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
for tool in node npm; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "缺少 ${tool}，请安装 Node.js $(cat .node-version) 和 npm 后再运行初始化。" >&2
    exit 1
  fi
done

echo "Node.js $(node --version) · npm $(npm --version)"
cd app
npm ci
