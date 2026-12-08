# MMCAS enable-ssh.ps1（由 setup.bat 以管理员权限调用；全部幂等）
# OpenSSH 安装：优先系统内置组件（秒级检测），否则用包内离线版（Win32-OpenSSH zip，不依赖 Windows Update）
param([string]$MmcasHome = '')
$ErrorActionPreference = 'Continue'

function Test-MmcasPublicKey([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return $false }
  if ($Text -match '[\r\n]') { return $false }
  return $Text -match '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com)\s+[A-Za-z0-9+/=]{32,}(\s+[^\r\n]*)?$'
}
$mmcasHome = if ($MmcasHome) { $MmcasHome } elseif ($env:MMCAS_HOME) { $env:MMCAS_HOME } else { Join-Path $env:LOCALAPPDATA 'mmcas' }
$secretsRoot = Join-Path $mmcasHome 'secrets'
# 0. sshd 服务存在性
$svc = Get-Service sshd -ErrorAction SilentlyContinue
if (-not $svc) {
  $cap = Get-WindowsCapability -Online -Name 'OpenSSH.Server*' -ErrorAction SilentlyContinue
  if ($cap -and ($cap | Select-Object -First 1).State -eq 'Installed' -and (Test-Path "$env:Windir\System32\OpenSSH\sshd.exe")) {
    Write-Output '  使用 Windows 内置 OpenSSH（已安装）'
  } else {
    Write-Output '  从包内离线安装 OpenSSH（解压 + 注册服务）...'
    $dst = "$env:ProgramFiles\OpenSSH-Win64"
    if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
    $tmp = "$env:ProgramFiles\ssh-inst-tmp"
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    Expand-Archive -Path "$PSScriptRoot\..\..\openssh.zip" -DestinationPath $tmp -Force
    Move-Item "$tmp\OpenSSH-Win64" $dst -Force
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    & "$dst\install-sshd.ps1" | Out-Null
  }
}
# 1. 固定 sshd_config（含 Match Group administrators -> administrators_authorized_keys）
New-Item -ItemType Directory -Force "$env:ProgramData\ssh" | Out-Null
Copy-Item -Force "$PSScriptRoot\sshd_config.template" "$env:ProgramData\ssh\sshd_config"
# The bundled and Windows-built-in OpenSSH installations keep sftp-server.exe
# in different directories; point the template at whichever one exists.
$configPath = "$env:ProgramData\ssh\sshd_config"
$bundledSftp = "$env:ProgramFiles\OpenSSH-Win64\sftp-server.exe"
$builtinSftp = "$env:Windir\System32\OpenSSH\sftp-server.exe"
if (-not (Test-Path -LiteralPath $bundledSftp) -and (Test-Path -LiteralPath $builtinSftp)) {
  $text = Get-Content -LiteralPath $configPath -Raw
  $text = $text.Replace('C:\Program Files\OpenSSH-Win64\sftp-server.exe', $builtinSftp)
  Set-Content -LiteralPath $configPath -Value $text -Encoding ASCII
}
# 2. Master 公钥幂等注入（v2.0：公钥放运行时 secrets，不随安装包）
$masterCandidates = @(
  (Join-Path $secretsRoot 'master.pub'),
  (Join-Path $mmcasHome 'master.pub')
)
$kp = ''
foreach ($candidate in $masterCandidates) {
  if (Test-Path $candidate) { $kp = (Get-Content -Raw $candidate).Trim(); break }
}
if ($kp) {
  if (-not (Test-MmcasPublicKey $kp)) {
    Write-Output '  WARN: master.pub 不是单个合法 OpenSSH 公钥，已忽略'
    $kp = ''
  }
}
if ($kp) {
  $authFile = "$env:ProgramData\ssh\administrators_authorized_keys"
  if (-not (Test-Path $authFile) -or -not (Get-Content $authFile -Raw -ErrorAction SilentlyContinue).Contains($kp)) {
    Add-Content -Path $authFile -Value $kp
    Write-Output '  Master 公钥已注入'
  } else {
    Write-Output '  Master 公钥已存在'
  }
} else {
  Write-Output '  WARN: 包内无 master.pub，Master 无法 SSH 控制'
}
# 2a. 每角色远程控制公钥（remote-pubkeys.json；公钥无敏感）
$remoteCandidates = @(
  (Join-Path $secretsRoot 'remote-pubkeys.json'),
  (Join-Path $mmcasHome 'remote-pubkeys.json')
)
$rp = ''
foreach ($candidate in $remoteCandidates) {
  if (Test-Path $candidate) { $rp = $candidate; break }
}
if ($rp) {
  try {
    $map = Get-Content $rp -Raw | ConvertFrom-Json
    $authFile = "$env:ProgramData\ssh\administrators_authorized_keys"
    $content = if (Test-Path $authFile) { Get-Content $authFile -Raw -ErrorAction SilentlyContinue } else { '' }
    $added = 0
    foreach ($prop in $map.PSObject.Properties) {
      $pub = [string]$prop.Value
      if (-not $pub) { continue }
      if (-not (Test-MmcasPublicKey $pub)) {
        Write-Output "  WARN: remote-pubkeys.json 中 $($prop.Name) 不是单个合法 OpenSSH 公钥，已跳过"
        continue
      }
      $parts = $pub -split '\s+'
      if ($parts.Length -lt 2) { continue }
      $keyBody = $parts[0] + ' ' + $parts[1]
      if ($content -and $content.Contains($keyBody)) { continue }
      Add-Content -Path $authFile -Value "# mmcas-remote $($prop.Name)"
      Add-Content -Path $authFile -Value $pub
      $content += "`n$pub"
      $added++
    }
    Write-Output "  remote pubkeys 已注入（$added）"
  } catch {
    Write-Output '  WARN: remote-pubkeys.json 注入失败'
  }
}
# 2b. 密钥文件权限修正（Win32-OpenSSH 严格检查：仅 Administrators/SYSTEM 可写，否则拒绝读取密钥）
& icacls "$env:ProgramData\ssh\administrators_authorized_keys" /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F" 2>$null | Out-Null
& icacls "$env:ProgramData\ssh\sshd_config" /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F" 2>$null | Out-Null
# 3. 防火墙规则幂等（仅限 Tailscale 网段 22 端口）
if (-not (Get-NetFirewallRule -Name 'SSH-over-Tailscale' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -Name 'SSH-over-Tailscale' -DisplayName 'SSH over Tailscale' -Direction Inbound -Protocol TCP -LocalPort 22 -Action Allow -RemoteAddress 100.64.0.0/10 | Out-Null
  Write-Output '  防火墙规则已创建'
} else {
  Write-Output '  防火墙规则已存在'
}
# 4. 服务自启 + 启动
Set-Service sshd -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service sshd -ErrorAction SilentlyContinue
Write-Output '  SSH 服务就绪'
