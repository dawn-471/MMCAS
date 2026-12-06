@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
set "FAILED="
set "WARNED="

:: ---------- 0. 统一包先选角色 ----------
set "UNIFIED="
if /i not "%ROLE%"=="unified" goto role_ready
set "UNIFIED=1"
:pick_role
set /p "ROLE=选择本机角色 modeler/coder/writer: "
if /i "%ROLE%"=="modeler" goto role_ready
if /i "%ROLE%"=="coder" goto role_ready
if /i "%ROLE%"=="writer" goto role_ready
echo   输入无效，请重新输入。
goto pick_role
:role_ready
if defined UNIFIED set "MMCAS_MULTI_PRESET=1"
set "SECRETS=pkg\secrets"
if exist "pkg\secrets\%ROLE%" set "SECRETS=pkg\secrets\%ROLE%"
if defined UNIFIED echo   统一包：角色密钥放在 pkg\secrets\%ROLE%\（authkey.txt / id_ed25519 / apikey.txt / remote-key）

:: ---------- 0. 管理员自提权（一次性；否则 msiexec/SSH 静默安装全部失败） ----------
net session >nul 2>&1
if errorlevel 1 (
  echo   需要管理员权限，正在弹窗... 请在弹窗中点"是"
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs -WorkingDirectory '%~dp0'"
  exit /b
)
echo   管理员权限 OK

echo ============================================
echo   MMCAS 安装程序（%ROLE%）
echo   请保持联网，全程约 3-5 分钟
echo ============================================

:: ---------- 1. Tailscale ----------
echo [1/9] 安装 Tailscale 并上线...
set "TSBIN=C:\Program Files\Tailscale\tailscale.exe"
if exist "%TSBIN%" (
  echo   Tailscale 已安装，跳过 MSI 安装
) else (
  if exist "pkg\tailscale.msi" (
    echo   安装中（静默，最长等待 60s）...
    start /wait msiexec /i "pkg\tailscale.msi" /qn
    set "MSIEXIT=!errorlevel!"
    :: 轮询等待 exe 就绪（最长 60s）
    for /l %%i in (1,1,12) do (
      if not exist "%TSBIN%" timeout /t 5 /nobreak >nul
    )
    if not exist "%TSBIN%" echo   msiexec 退出码 !MSIEXIT!（0=成功;1602=取消;1603/1618=被杀软拦截或安装失败）
  ) else (
    set "FAILED=!FAILED! [1]缺少tailscale.msi"
  )
)
if exist "%TSBIN%" (
  rem 已登录（有 Tailscale IP）则跳过上线——重装时 authkey 已消耗，硬跑 up 会报假失败
  "%TSBIN%" ip -4 >nul 2>&1
  if not errorlevel 1 (
    echo   Tailscale 已登录，跳过上线
  ) else (
    if exist "%SECRETS%\authkey.txt" (
      set /p AUTHKEY=<"%SECRETS%\authkey.txt"
      "%TSBIN%" up --authkey=!AUTHKEY! --hostname=mmcas-%ROLE%
      if errorlevel 1 (set "FAILED=!FAILED! [1]Tailscale上线") else (echo   OK)
    ) else (
      if defined UNIFIED (set "WARNED=!WARNED! [1]缺少角色 authkey，跳过自动上线（可手动 tailscale up）") else (set "FAILED=!FAILED! [1]缺少authkey.txt")
    )
  )
) else (
  set "FAILED=!FAILED! [1]Tailscale安装失败(未找到exe，可能被杀软拦截或MSI安装失败)"
)

:: ---------- 2. SSH Server（第 0 步已提权，直接执行；失败仅 WARNED——SSH 为软依赖，装不上不影响协作核心） ----------
echo [2/9] 配置 SSH 服务（离线安装，秒级）...
powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\pkg\core\enable-ssh.ps1"
if errorlevel 1 (set "WARNED=!WARNED! [2]SSH服务配置失败") else (echo   OK)
if exist "%SECRETS%\remote-key" (
  mkdir "%LOCALAPPDATA%\mmcas\remote-keys\%ROLE%" 2>nul
  copy /y "%SECRETS%\remote-key" "%LOCALAPPDATA%\mmcas\remote-keys\%ROLE%\mmcas-%ROLE%" >nul
  echo   remote SSH key OK
) else (
  set "WARNED=!WARNED! [2b]缺少 per-role remote key"
)
set "A2APORT=19400"
if defined MMCAS_A2A_PORT set "A2APORT=%MMCAS_A2A_PORT%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%CD%\pkg\core\enable-a2a.ps1" -Port !A2APORT!
if errorlevel 1 (set "WARNED=!WARNED! [2]A2A防火墙配置失败") else (echo   A2A firewall OK)

:: ---------- 3. PortableGit ----------
echo [3/9] 解压 Git...
"pkg\portablegit.exe" -y -o"pkg\git" >nul 2>&1
if not exist "pkg\git\cmd\git.exe" (set "FAILED=!FAILED! [3]Git解压") else (echo   OK)

:: ---------- 4. Node ----------
echo [4/9] 解压 Node...
powershell -NoProfile -Command "Expand-Archive -Force 'pkg\node.zip' 'pkg\node'" >nul 2>&1
for /d %%d in ("pkg\node\node-*") do set "NODEDIR=%%d"
if not defined NODEDIR (
  set "FAILED=!FAILED! [4]Node解压"
) else (
  set "PATH=%CD%\!NODEDIR!;%CD%\pkg\git\cmd;%PATH%"
  echo   OK
)

:: ---------- 4b. 加密邀请包（可选，v1.8.1） ----------
if exist "pkg\secrets\invite-bundle.json" (
  if exist "pkg\secrets\invite-code.txt" (
    node pkg\core\team\keybundle.mjs open --bundle "pkg\secrets\invite-bundle.json" --code-file "pkg\secrets\invite-code.txt" --out "pkg\secrets\%ROLE%"
    if errorlevel 1 (
      set "WARNED=!WARNED! [4b]邀请包解密失败（检查邀请码/过期）"
    ) else (
      set "SECRETS=pkg\secrets\%ROLE%"
      echo   加密邀请包已导入：pkg\secrets\%ROLE%
    )
  ) else (
    set "WARNED=!WARNED! [4b]发现邀请包但缺少 invite-code.txt"
  )
)

:: ---------- 5. uv（环境同步用） ----------
echo [5/9] 解压 uv...
if exist "pkg\uv.zip" (
  powershell -NoProfile -Command "Expand-Archive -Force 'pkg\uv.zip' 'pkg\uv'" >nul 2>&1
  if exist "pkg\uv\uv.exe" (
    set "PATH=%CD%\pkg\uv;%PATH%"
    echo   OK
  ) else (
    set "FAILED=!FAILED! [5]uv解压"
  )
) else (
  set "WARNED=!WARNED! [5]包内无uv.zip（环境同步不可用）"
  echo   -- 跳过
)

:: ---------- 6. SSH 配置（github 走 443 + deploy key）+ 克隆工作区 ----------
echo [6/9] 配置工作区访问...
mkdir "%USERPROFILE%\.ssh" 2>nul
set "SSHKEY=%CD%\%SECRETS%\id_ed25519"
set "SSHKEY=!SSHKEY:\=/!"
if not exist "%SSHKEY%" if defined UNIFIED set "WARNED=!WARNED! [6]缺少角色 deploy key（pkg\secrets\%ROLE%\id_ed25519），工作区克隆会失败；放入后重跑 setup"
findstr /c:"Host github.com" "%USERPROFILE%\.ssh\config" >nul 2>&1
if errorlevel 1 (
  >> "%USERPROFILE%\.ssh\config" (
    echo Host github.com
    echo   HostName ssh.github.com
    echo   Port 443
    echo   IdentityFile !SSHKEY!
    echo   StrictHostKeyChecking accept-new
  )
)
:: v1.2 修复：已存在的工作区分支也要刷新 repo 级 sshCommand（包迁移/重装后旧路径会让同步 push 全败）；
:: 刷新由 update-ssh-command.mjs 幂等完成（删旧行 + 写标记新段）。
:: clone 显式指定 SSH 通道（GIT_SSH_COMMAND env），不依赖用户级 .ssh/config（队友机器可能有旧 GitHub 配置干扰）；
:: repo 级 sshCommand 由 node 脚本幂等写入（实测 cmd 下 git config 带空格值 128 失败）。
:: 注：此段之后的括号块内一律不放注释——cmd 对括号块内的连续注释行解析异常（实测会误报系统找不到指定的驱动器）。
set "REPO="
if exist "config\workspace-repo.txt" set /p REPO=<"config\workspace-repo.txt"
if not defined REPO (
  set "FAILED=!FAILED! [6]缺少仓库地址(config\workspace-repo.txt)"
) else (
  set "GIT_SSH_COMMAND=ssh -i !SSHKEY! -p 443 -o StrictHostKeyChecking=accept-new -o HostKeyAlias=github.com"
  if exist "workspace\.git" (
    echo   工作区已存在，刷新访问配置...
    node "pkg\core\update-ssh-command.mjs" "workspace" "!SSHKEY!"
    if errorlevel 1 (set "FAILED=!FAILED! [6]sshCommand刷新") else (echo   OK)
  ) else (
    if exist "workspace" rmdir /s /q workspace
    git clone -q !REPO! workspace 2>nul
    if not exist "workspace\.git" (
      if exist "workspace" rmdir /s /q workspace
      set "FAILED=!FAILED! [6]工作区克隆"
    ) else (
      node "pkg\core\update-ssh-command.mjs" "workspace" "!SSHKEY!"
      if errorlevel 1 (set "FAILED=!FAILED! [6]sshCommand写入") else (echo   OK)
    )
  )
  set "GIT_SSH_COMMAND="
)

:: ---------- 7. DSH（由用户安装官方版本；setup 只检测，不安装/锁定版本）+ codex CLI ----------
echo [7/9] 检查 Agent 运行环境（官方 DSH + codex）...
call npm config set registry https://registry.npmmirror.com >nul 2>&1
set "HASCLI="
call dsh --version >nul 2>&1
if not errorlevel 1 set "HASCLI=1"
if exist "pkg\core\setup\doctor.mjs" (
  node pkg\core\setup\doctor.mjs --dsh-only --quiet
  if errorlevel 1 (
    set "FAILED=!FAILED! [7]未安装兼容的 DeepSeek Harness（请先从官方安装 CLI 或桌面端；需 >=0.2.1-rc.3 <0.3.0）"
  ) else (
    if defined HASCLI (echo   dsh CLI OK) else (echo   dsh 桌面端 OK（未发现 CLI）)
    if not defined HASCLI set "WARNED=!WARNED! [7]未发现 dsh CLI：仅桌面端可用，MMCAS-Agent/start-agent.bat 不可用"
  )
) else (
  if defined HASCLI (echo   dsh CLI OK（缺少 doctor.mjs，跳过版本检查）) else (
    set "FAILED=!FAILED! [7]未安装 DeepSeek Harness（缺少 doctor.mjs，无法校验版本）"
  )
)
:: codex CLI：仅 PackyAPI Codex 通道需要（可选，体积约 380MB）
if exist "pkg\secrets\packy-key.txt" (
  call npm install -g @openai/codex >nul 2>&1
  call codex --version >nul 2>&1
  if errorlevel 1 (set "WARNED=!WARNED! [7]codex安装失败（PackyAPI通道不可用，DeepSeek通道不受影响）") else (echo   codex OK)
) else (
  echo   未预配 PackyAPI key，跳过 codex（可选通道）
)

:: ---------- 8. 配置生成 ----------
echo [8/9] 生成配置...
if not exist "%LOCALAPPDATA%\mmcas" mkdir "%LOCALAPPDATA%\mmcas"
if exist "%SECRETS%\a2a-token.txt" (
  copy /y "%SECRETS%\a2a-token.txt" "%LOCALAPPDATA%\mmcas\a2a-token.txt" >nul
  echo   A2A device token OK
) else if exist "pkg\secrets\a2a-tokens.json" (
  copy /y "pkg\secrets\a2a-tokens.json" "%LOCALAPPDATA%\mmcas\a2a-tokens.json" >nul
  echo   A2A per-role tokens OK
) else if exist "pkg\secrets\a2a-token.txt" (
  copy /y "pkg\secrets\a2a-token.txt" "%LOCALAPPDATA%\mmcas\a2a-token.txt" >nul
  set "WARNED=!WARNED! [8]仅预配共享 A2A token（建议重打包启用每角色 token）"
) else (
  set "WARNED=!WARNED! [8]未预配 A2A token（A2A 关闭，notices 仍可用）"
)
:: 独立 DSH_HOME（与队友日常/历史 dsh 物理隔离：会话/工作区/skills/settings 全独立）
set "MMDSH=%LOCALAPPDATA%\mmcas\dsh-home"
if exist "%SECRETS%\apikey.txt" (
  set /p APIKEY=<"%SECRETS%\apikey.txt"
  setx DEEPSEEK_API_KEY "!APIKEY!" >nul
)
if defined UNIFIED set "MMCAS_MULTI_PRESET=1"
node pkg\core\write-config.mjs --role %ROLE% --base "%CD%" --dsh-home "!MMDSH!"
if errorlevel 1 set "FAILED=!FAILED! [8]write-config"
:: PackyAPI Codex 通道（可选；缺 key 则跳过，不影响 DeepSeek 通道）
if exist "%SECRETS%\packy-key.txt" (
  set "PROXYARG="
  if exist "config\proxy.txt" for /f "usebackq delims=" %%p in ("config\proxy.txt") do set "PROXYARG=--proxy %%p"
  node pkg\core\codex-bridge\install-bridge.mjs --key-file "pkg\secrets\packy-key.txt" --dsh-home "!MMDSH!" --profiles web,desktop !PROXYARG!
  if errorlevel 1 (set "WARNED=!WARNED! [8]PackyAPI通道配置失败") else (echo   PackyAPI 通道 OK)
) else (
  set "WARNED=!WARNED! [8]未预配 PackyAPI key（可选通道）"
)
if exist "pkg\secrets\apikey.txt" (
  node pkg\core\switch-provider.mjs switch deepseek --config "%CD%\config\providers.yaml" --dsh-home "!MMDSH!" --profiles web,desktop --credentials "!MMDSH!\.credentials.yaml" --role %ROLE%
  if errorlevel 1 set "FAILED=!FAILED! [8]provider切换"
) else (
  set "WARNED=!WARNED! [8]未预配API key（请在页面填写）"
)
:: 专家 profile（v1.8.1）：按 team.json 的专家宿主/模式生成 profiles/guide|reviewer
if exist "pkg\core\experts\setup-experts.mjs" (
  node pkg\core\experts\setup-experts.mjs --base "%CD%" --dsh-home "!MMDSH!" --mmcas-home "%LOCALAPPDATA%\mmcas"
  if errorlevel 1 set "WARNED=!WARNED! [8]专家 profile 生成失败（可在面板专家设置中重试）"
)
call npm install -g pnpm >nul 2>&1
call pnpm --version >nul 2>&1
if errorlevel 1 (set "WARNED=!WARNED! [8]pnpm安装失败") else (
  call pnpm config set registry https://registry.npmmirror.com >nul 2>&1
  echo   pnpm OK
)
if not exist "!MMDSH!\profiles\web" (
  set "FAILED=!FAILED! [8]web profile 缺失"
) else (
  pushd "!MMDSH!\profiles\web"
  call pnpm install >nul 2>&1
  if errorlevel 1 set "FAILED=!FAILED! [8]web profile 依赖安装（面板插件不可用，可手动 cd profiles\web 后 pnpm install）"
  popd
)
:: 专家 profile 依赖（v1.8.1；有 profile 才安装）
for %%e in (guide reviewer) do (
  if exist "%LOCALAPPDATA%\mmcas\experts\dsh-home\profiles\%%e\package.json" (
    pushd "%LOCALAPPDATA%\mmcas\experts\dsh-home\profiles\%%e"
    call pnpm install >nul 2>&1
    if errorlevel 1 (set "WARNED=!WARNED! [8]专家 profile %%e 依赖安装失败") else (echo   专家 profile %%e OK)
    popd
  )
)
:: 设备信息上报（Master 运维需要用户名，随 git 同步）
if exist "workspace\docs" (
  (
    echo # 设备信息（setup 自动生成，供维护者运维使用）
    echo.
    echo - 角色: %ROLE%
    echo - Windows 用户名: %USERNAME%
    echo - 主机名: %COMPUTERNAME%
    echo - 装机时间: %DATE% %TIME%
  ) > "workspace\docs\device-info-%ROLE%.md"
)
echo   OK

:: ---------- 9. 自启 + 快捷方式 ----------
echo [9/9] 配置开机自启与快捷方式...
:: 自启用快捷方式（直接拷 bat 到 Startup 后 %~dp0 会变成 Startup 目录，找不到包路径）
del /q "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\start-sync.bat" >nul 2>&1
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s1 = $ws.CreateShortcut([Environment]::GetFolderPath('Startup') + '\MMCAS-Sync.lnk'); $s1.TargetPath = '%CD%\pkg\core\start-sync.bat'; $s1.WorkingDirectory = '%CD%'; $s1.WindowStyle = 7; $s1.Save(); $s2 = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\MMCAS-Agent.lnk'); $s2.TargetPath = '%CD%\pkg\core\start-agent.bat'; $s2.WorkingDirectory = '%CD%'; $s2.Save()"
if errorlevel 1 (set "FAILED=!FAILED! [9]快捷方式") else (echo   OK)

set "DSHEXE="
if exist "%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe" set "DSHEXE=%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe"
if not defined DSHEXE if exist "%ProgramFiles%\DeepSeek Harness\DeepSeek Harness.exe" set "DSHEXE=%ProgramFiles%\DeepSeek Harness\DeepSeek Harness.exe"
if not defined DSHEXE if exist "%ProgramFiles(x86)%\DeepSeek Harness\DeepSeek Harness.exe" set "DSHEXE=%ProgramFiles(x86)%\DeepSeek Harness\DeepSeek Harness.exe"
if defined DSHEXE (
  powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s3 = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\MMCAS-Desktop.lnk'); $s3.TargetPath = '%CD%\pkg\core\start-desktop.bat'; $s3.WorkingDirectory = '%CD%'; $s3.Save()"
  if errorlevel 1 (set "WARNED=!WARNED! [9]桌面快捷方式") else (echo   桌面端快捷方式 OK)
)

echo ============================================
if defined FAILED echo   安装完成，但以下步骤失败：!FAILED!
if defined FAILED echo   请截图发给维护者
if not defined FAILED echo   安装完成！桌面双击 MMCAS-Agent 打开助手页面（如装桌面端，用 MMCAS-Desktop 启动）
if defined WARNED echo   提示：!WARNED!
echo   建议运行 MMCAS-doctor.bat 做版本/插件/端口自检
echo ============================================
pause
