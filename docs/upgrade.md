# 升级到 v2.0

## 结论先行

- **旧角色定制包不受支持**：v1.8.1 及更早的 `--role coder|writer|modeler` / `--edition team` 包不能升级到 v2.0，必须改用 `MMCAS-<version>-universal.zip`。
- **workspace 数据格式不变**：任务卡、记忆、notices、team.json 继续可用。
- **安装目录可整体替换**：secrets 永远在 `%LOCALAPPDATA%\mmcas`，替换安装目录不会丢凭据。

## 升级前

1. 退出 dsh / 面板 / 同步守护。
2. 备份：

```text
workspace\                 # 工作区仓（或直接 git push）
%LOCALAPPDATA%\mmcas\secrets\
%LOCALAPPDATA%\mmcas\a2a-token.txt
%LOCALAPPDATA%\mmcas\members.json  # 若存在
```

3. 记录当前 DSH 版本：`dsh --version`（要求 `>=0.2.1-rc.3 <0.3.0`）。

## 升级步骤

1. 下载 `MMCAS-<version>-universal.zip`，解压到**新目录**（不要覆盖旧安装目录）。
2. 双击 `MMCAS-Install.bat`，按提示选择 `team` 或 `solo`：
   - 团队成员：邀请包/邀请码，或工作区 Git URL；
   - 只想看面板：`solo`（也可直接双击 `MMCAS-Trial.bat`）。
3. 向导会复用 `%LOCALAPPDATA%\mmcas` 下的 secrets 与 dsh-home。若要继续使用旧 workspace，请把它复制/移动到新安装目录的 `workspace\`（必须保留 `.git` 和 origin），不要让它变成非空但非 git 的目录。
4. 运行 `MMCAS-doctor.bat`，确认 0 FAIL。
5. 确认新安装可用后，再删除旧安装目录。

## 从旧包迁移时会发生什么

- 如果旧安装目录里存在 `pkg\secrets`，setup.bat 会直接：

```text
ERROR: v2.0 does not support legacy role packages. Download MMCAS-<version>-universal.zip and run MMCAS-Install.bat.
```

并退出 1，**不读取、不迁移、不删除**旧 secrets。
- 请把旧 secrets 中的 deploy key / API key / auth key 通过新的邀请包重新分发，或手动放入 `%LOCALAPPDATA%\mmcas\secrets\<role>\`。

## 回滚

- 只回滚**代码/安装目录**：重新解压旧版本安装目录。
- 不要回滚配置：v2.0 的 secrets 目录、dsh profile、`install-plan.json` 与旧包布局不兼容；回滚后需重新运行旧版安装器并重新导入凭据。
- workspace 内容与 git 历史不受影响。

## 常见问题

| 现象 | 处理 |
|---|---|
| 安装器拒绝旧包 | 使用 universal 包；不要试图删除 `pkg/secrets` 后原地升级 |
| doctor 报 `node-version` FAIL | 使用随包 Node 24（不要用系统旧 Node 覆盖 PATH） |
| 工作区未克隆 | 检查 `--repo`/邀请包中的 repo 地址与网络/凭据 |
| 旧 `providers.yaml` 含明文 key | 删除并用 `providers.example.yaml` 重建；key 放入 `secrets/<role>/provider.key` |
| DSH 0.3+ | 明确不支持；降级到 0.2.x 或等待 MMCAS 适配 |
