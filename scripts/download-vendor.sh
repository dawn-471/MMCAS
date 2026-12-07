#!/usr/bin/env bash
# 下载 MMCAS 三包离线组件到 vendor/（本机构建缓存，不入仓）
# 用法: bash scripts/download-vendor.sh
set -euo pipefail
cd "$(dirname "$0")/.."
V=vendor
mkdir -p "$V"

echo "[1/7] 探测 Node v24 LTS 最新版本（npmmirror；DSH CLI 要求 >=24.9.0）..."
NODE_VERSION=$(curl -sL https://npmmirror.com/mirrors/node/index.json | grep -o '"version":"v24\.[0-9.]*"' | head -1 | grep -o 'v24\.[0-9.]*' || true)
# Keep CI reproducible when the mirror index is unavailable.
NODE_VERSION=${NODE_VERSION:-v24.23.0}
echo "  -> ${NODE_VERSION}"
curl -L --fail -o "$V/node.zip" "https://npmmirror.com/mirrors/node/${NODE_VERSION}/node-${NODE_VERSION}-win-x64.zip" &

echo "[2/7] 探测 PortableGit 最新版本（GitHub API，镜像下载）..."
PG_INFO=$(curl -sL -m 15 "https://api.github.com/repos/git-for-windows/git/releases/latest" || true)
PG_TAG=$(echo "$PG_INFO" | grep -o '"tag_name": "[^"]*"' | head -1 | sed 's/.*"tag_name": "//; s/"$//' || true)
PG_FILE=$(echo "$PG_INFO" | grep -o 'PortableGit-[0-9.]*-64-bit.7z.exe' | head -1 || true)
if [ -z "$PG_FILE" ]; then
  # Fallback for rate-limited/unreachable GitHub API; matches the audited bundle.
  PG_TAG="v2.55.0.windows.1"
  PG_FILE="PortableGit-2.55.0-64-bit.7z.exe"
fi
echo "  -> ${PG_TAG} / ${PG_FILE}"
curl -L --fail -m 600 -o "$V/portablegit.exe" "https://npmmirror.com/mirrors/git-for-windows/${PG_TAG}/${PG_FILE}" &

echo "[3/7] Tailscale MSI 1.102.3（官方源，已实测 200 OK）..."
curl -L --fail -m 600 -o "$V/tailscale.msi" "https://pkgs.tailscale.com/stable/tailscale-setup-1.102.3-amd64.msi" &

echo "[4/7] uv（Windows 单文件，环境同步用；GitHub 直链，需代理时自动读 HTTPS_PROXY）..."
curl -L --fail -m 600 -o "$V/uv.zip" "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip" &

echo "[5/7] Win32-OpenSSH（离线 sshd，pack.mjs 必需）..."
curl -L --fail -m 600 -o "$V/openssh.zip" "https://github.com/PowerShell/Win32-OpenSSH/releases/latest/download/OpenSSH-Win64.zip" &

wait

echo "[6/7] sqlite-vec 0.1.9（Windows x64，可选语义向量加速）..."
mkdir -p "$V/sqlite-vec"
curl -L --fail -m 120 -o "$V/sqlite-vec/sqlite-vec.tgz" "https://registry.npmmirror.com/sqlite-vec-windows-x64/-/sqlite-vec-windows-x64-0.1.9.tgz"
tar -xzf "$V/sqlite-vec/sqlite-vec.tgz" -C "$V/sqlite-vec"
cp "$V/sqlite-vec/package/vec0.dll" "$V/sqlite-vec/vec0.dll"
rm -rf "$V/sqlite-vec/package" "$V/sqlite-vec/sqlite-vec.tgz"

echo "[7/7] node-pty 0.15.0（Windows x64 预编译 PTY，可选）..."
mkdir -p "$V/node-pty"
curl -L --fail -m 120 -o "$V/node-pty/package.tgz" "https://registry.npmmirror.com/@homebridge/node-pty-prebuilt-multiarch/-/node-pty-prebuilt-multiarch-0.15.0.tgz"
tar -xzf "$V/node-pty/package.tgz" -C "$V/node-pty"
rm -f "$V/node-pty/package.tgz"

echo "=== 下载完成 ==="
ls -la "$V"
