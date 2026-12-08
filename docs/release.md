# 发布流程

## 版本与产物

每个 tag 只产出一个资产：

```text
MMCAS-<version>-universal.zip
MMCAS-<version>-universal.zip.sha256
```

要求：

- 零凭据；
- 通过 `verify-public-package`；
- 通过 gitleaks；
- `VERSION` 与 tag 一致；
- 含 `LICENSE`、`README.md`、`README.en.md` 与 `docs/`（安装/安全文档可离线查看）；
- `build-manifest.json` 含 `version/commit/builtAt/files{path:sha256}`。

## 本地演练

```bash
node scripts/test-all.mjs
node scripts/pack.mjs --out build
node scripts/verify-public-package.mjs build/MMCAS-universal --json
node scripts/release-check.mjs --tag v2.0.0 --zip build/MMCAS-2.0.0-universal.zip
```

## CI

`.github/workflows/ci.yml`（`windows-latest`）：

1. Node 24；
2. `bash scripts/download-vendor.sh`（缓存 `vendor/`）；
3. `node scripts/test-all-mapped.mjs`（Windows 端口映射副本；CI 与本地一致）；
4. `node scripts/pack.mjs --out build/ci --no-zip`；
5. `verify-public-package`；
6. gitleaks；
7. 上传构建目录 artifact（7 天）。

## Release

`.github/workflows/release.yml` 由 `v*` tag 触发：

1. 构建 public zip；
2. 验尸 + gitleaks；
3. 生成 sha256；
4. `gh release create <tag>`，上传 zip + `.sha256`；
5. 发布说明引用 CHANGELOG 对应段落，写明 trial/team 两种安装与旧包不支持。

## 发布清单

- [ ] `VERSION`、`packages/dsh-panel-mmcas/package.json` 版本一致
- [ ] CHANGELOG 有对应条目
- [ ] `node scripts/test-all.mjs` 全绿（端口冲突按 baseline 副本映射）
- [ ] `verify-public-package` OK
- [ ] gitleaks 0 命中
- [ ] zip 内无 `pkg/secrets` / `providers.yaml` / `*.key`
- [ ] 干净 Windows 上 trial ≤3 分钟、team 邀请 ≤10 分钟
- [ ] 旧包拒绝行为已验证
- [ ] Release 资产含 zip + sha256

## 预发布

先在 `v2.0.0-rc.1` 上跑一次完整 release，确认资产、下载与验收流程，再发 `v2.0.0`。
