# 安装 MMCAS v2.0

> 本文档在 v2.0 发布前持续补全；完整版本见 Phase 8。

## 快速开始

1. 下载 `MMCAS-<version>-universal.zip`，解压到任意目录（路径不要含中文/空格更稳）。
2. 面板试用：双击 `MMCAS-Trial.bat`（不需要 API key、UAC、Tailscale）。
3. 团队安装：双击 `MMCAS-Install.bat`，按向导选择 `team` 并输入邀请包/邀请码。
4. 安装后双击 `MMCAS-doctor.bat` 验证。

## 命令行入口

安装完成后，`mmcas` 会加入当前用户 PATH：

```text
mmcas version
mmcas doctor --json
mmcas repair
mmcas invite --help
```

如果新终端找不到 `mmcas`，重开终端或手动把 `%LOCALAPPDATA%\mmcas\bin` 加入用户 PATH。

## 失败排查

| 现象 | 处理 |
|---|---|
| 双击无反应/闪退 | 从 cmd 运行 `MMCAS-Install.bat` 查看输出；检查 `logs\setup-error.log` |
| UAC 被拒绝 | team + Tailscale 方案才需要管理员；可改用 `--transport github-only` |
| DSH 版本不兼容 | 安装 `>=0.2.1-rc.3 <0.3.0` 的官方 DSH，运行 `MMCAS-doctor.bat` |
| 端口占用 | 设置 `MMCAS_A2A_PORT`（默认 19400）后重跑安装/重启 |
