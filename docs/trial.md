# 面板试用（solo / trial）

> **trial 不是完整本地协作。** 它只安装 dsh 面板 + 一份本地演示工作区，用于预览界面和任务卡/记忆交互。

## 适用场景

- 想先看 MMCAS 面板长什么样；
- 没有 API key、不想配置 Tailscale/SSH；
- 不需要同步、专家、A2A 或团队协作。

## 使用步骤

1. 解压 `MMCAS-<version>-universal.zip`。
2. 双击 `MMCAS-Trial.bat`。
3. 首次运行会在后台执行：

```text
wizard.mjs --mode solo --role modeler --non-interactive --yes
```

4. dsh 以 `web` profile 启动，面板指向演示工作区。

## 数据位置

```text
%LOCALAPPDATA%\mmcas\trial\workspace\
├── tasks\          # 示例任务卡
├── memory\         # 示例记忆
├── notices\        # 示例 notices
└── team.json       # permissions.mode = legacy，无 repo
```

- 数据只在本机，重启后仍在。
- 重新运行 `MMCAS-Trial.bat` 不会覆盖已存在的文件。
- 不创建 `%LOCALAPPDATA%\mmcas\secrets`、`a2a-token.txt`、`experts`。

## 明确不具备的能力

- 不安装同步守护，工作区不会 commit/push/pull；
- 不安装专家（Guide/Reviewer）；
- 不启用 A2A；
- 不要求 API key（面板可以后来在 dsh 中配置，但 trial 安装器不收集）；
- 不提供团队邀请/成员管理。

## 验收

```text
MMCAS-doctor.bat
```

solo 模式只检查 DSH、面板插件、profile patch、演示工作区；team 专属检查会跳过。

## 重置

退出 dsh，删除 `%LOCALAPPDATA%\mmcas\trial\workspace`，再双击 `MMCAS-Trial.bat`。
