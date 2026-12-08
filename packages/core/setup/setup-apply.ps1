param(
  [string]$Base = (Split-Path -Parent $MyInvocation.MyCommand.Path)
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Base).Path
$logDir = Join-Path $root 'logs'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$log = Join-Path $logDir 'setup.log'

function Write-Log([string]$Message) {
  $line = "[{0}] {1}" -f (Get-Date -Format 's'), $Message
  Add-Content -LiteralPath $log -Value $line -Encoding UTF8
  Write-Host $line
}

try {
  $planPath = Join-Path $root 'config\install-plan.json'
  if (-not (Test-Path -LiteralPath $planPath)) {
    throw "config\install-plan.json not found. Run MMCAS-Install.bat first."
  }
  $plan = Get-Content -LiteralPath $planPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $role = [string]$plan.role
  $mode = [string]$plan.mode
  if (@('modeler', 'coder', 'writer') -notcontains $role) { throw "install-plan role 非法: $role" }
  if (@('team', 'solo') -notcontains $mode) { throw "install-plan mode 非法: $mode" }
  $mmcasHome = if ($plan.mmcasHome) { [string]$plan.mmcasHome } else { Join-Path $env:LOCALAPPDATA 'mmcas' }
  if (-not [System.IO.Path]::IsPathRooted($mmcasHome)) { throw "install-plan mmcasHome 必须是绝对路径: $mmcasHome" }
  $secrets = Join-Path $mmcasHome ("secrets\" + $role)

  function Find-CoreScript([string]$Name) {
    $packed = Join-Path $root ("pkg\core\" + $Name)
    if (Test-Path -LiteralPath $packed) { return $packed }
    $nested = Join-Path $root ("pkg\core\setup\" + $Name)
    if (Test-Path -LiteralPath $nested) { return $nested }
    return $null
  }

  if ($plan.steps.tailscale.enabled -eq $true) {
    $ts = 'C:\Program Files\Tailscale\tailscale.exe'
    if (-not (Test-Path -LiteralPath $ts)) {
      $cmd = Get-Command tailscale.exe -ErrorAction SilentlyContinue
      if ($cmd) { $ts = $cmd.Source }
    }
    if (-not (Test-Path -LiteralPath $ts)) {
      $msi = Join-Path $root 'pkg\tailscale.msi'
      if (Test-Path -LiteralPath $msi) {
        Write-Log 'Installing Tailscale MSI (silent)'
        $proc = Start-Process -FilePath 'msiexec.exe' -ArgumentList @('/i', ('"' + $msi + '"'), '/qn') -Wait -PassThru
        if ($proc.ExitCode -ne 0) { Write-Log ("Tailscale MSI exit code: " + $proc.ExitCode) }
        for ($i = 0; $i -lt 12 -and -not (Test-Path -LiteralPath $ts); $i++) { Start-Sleep -Seconds 5 }
        if (-not (Test-Path -LiteralPath $ts)) {
          $cmd = Get-Command tailscale.exe -ErrorAction SilentlyContinue
          if ($cmd) { $ts = $cmd.Source }
        }
      } else {
        throw '传输方案需要 Tailscale，但未找到 tailscale.exe，且包内缺少 pkg\tailscale.msi；请安装 Tailscale 后重试'
      }
    }
    if (-not (Test-Path -LiteralPath $ts)) {
      throw '传输方案需要 Tailscale，但 tailscale.exe 安装后仍不可用；请手动安装 Tailscale 后重试'
    }
    & $ts ip -4 *> $null
    if ($LASTEXITCODE -ne 0) {
      $keyFile = Join-Path $secrets 'authkey.txt'
      if (Test-Path -LiteralPath $keyFile) {
        $key = (Get-Content -LiteralPath $keyFile -Raw).Trim()
        # Keep the auth key out of the process command line (visible to other
        # local users/EDR); Tailscale reads TS_AUTHKEY from the environment.
        $previousAuthKey = $env:TS_AUTHKEY
        $tsExit = 1
        $env:TS_AUTHKEY = $key
        try {
          & $ts up ("--hostname=mmcas-" + $role)
          $tsExit = $LASTEXITCODE
        } finally {
          if ($null -ne $previousAuthKey) { $env:TS_AUTHKEY = $previousAuthKey }
          else { Remove-Item Env:TS_AUTHKEY -ErrorAction SilentlyContinue }
        }
        if ($tsExit -ne 0) { throw 'Tailscale up failed; 请检查 authkey 是否有效/过期' }
        $online = $false
        for ($i = 0; $i -lt 10; $i++) {
          & $ts ip -4 *> $null
          if ($LASTEXITCODE -eq 0) { $online = $true; break }
          Start-Sleep -Seconds 1
        }
        if (-not $online) { throw 'Tailscale up returned success but the node has no IPv4 tailnet address' }
        Write-Log 'Tailscale is online'
      } else {
        throw '传输方案需要 Tailscale 在线，但 secrets 中缺少 authkey.txt；请在邀请包中携带 auth key 或使用 --tailscale-authkey'
      }
    } else {
      Write-Log 'Tailscale already online'
    }
  }

  if ($plan.steps.ssh.enabled -eq $true) {
    # Materialize inbound public keys before enable-ssh.ps1 reads them. Stage A
    # normally does this in wizard.mjs; this block makes elevated/resumed runs
    # and older invitations self-healing.
    $remoteKey = Join-Path $secrets 'remote-key'
    $remotePub = $remoteKey + '.pub'
    if ((Test-Path -LiteralPath $remoteKey) -and -not (Test-Path -LiteralPath $remotePub)) {
      $bundledKeygen = Join-Path $root 'pkg\git\usr\bin\ssh-keygen.exe'
      $keygen = if (Test-Path -LiteralPath $bundledKeygen) { $bundledKeygen } else { 'ssh-keygen' }
      try {
        $pubText = (& $keygen -y -f $remoteKey 2>$null | Out-String).Trim()
        if ($pubText) { Set-Content -LiteralPath $remotePub -Value $pubText -Encoding ASCII }
      } catch { Write-Log 'Could not derive remote-key.pub (inbound SSH may be incomplete)' }
    }
    if (Test-Path -LiteralPath $remotePub) {
      $pubText = (Get-Content -LiteralPath $remotePub -Raw).Trim()
      $mapPath = Join-Path $mmcasHome 'secrets\remote-pubkeys.json'
      $map = @{}
      if (Test-Path -LiteralPath $mapPath) {
        try {
          $existing = Get-Content -LiteralPath $mapPath -Raw | ConvertFrom-Json
          foreach ($prop in $existing.PSObject.Properties) { $map[$prop.Name] = [string]$prop.Value }
        } catch {}
      }
      $map[$role] = $pubText
      New-Item -ItemType Directory -Path (Split-Path -Parent $mapPath) -Force | Out-Null
      $map | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath $mapPath -Encoding UTF8
      Write-Log 'Wrote runtime remote-pubkeys.json'
    }
    $masterPub = Join-Path $mmcasHome 'secrets\master.pub'
    if (-not (Test-Path -LiteralPath $masterPub)) {
      $deployerMaster = Join-Path $mmcasHome 'master-key\mmcas-master.pub'
      if (Test-Path -LiteralPath $deployerMaster) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $masterPub) -Force | Out-Null
        Copy-Item -LiteralPath $deployerMaster -Destination $masterPub -Force
        Write-Log 'Installed runtime master.pub from master-key'
      }
    }
    $ssh = Find-CoreScript 'enable-ssh.ps1'
    if ($ssh) {
      $previousMmcasHome = $env:MMCAS_HOME
      try {
        $env:MMCAS_HOME = $mmcasHome
        & powershell -NoProfile -ExecutionPolicy Bypass -File $ssh
        if ($LASTEXITCODE -ne 0) { Write-Log 'enable-ssh.ps1 reported a failure' }
      } finally {
        $env:MMCAS_HOME = $previousMmcasHome
      }
    }
    if (Test-Path -LiteralPath $remoteKey) {
      $remoteDir = Join-Path $mmcasHome ("remote-keys\" + $role)
      New-Item -ItemType Directory -Path $remoteDir -Force | Out-Null
      # This is a copy of a private key outside secrets\; give it the same
      # restrictive DACL before the file is created so it inherits it.
      try {
        $secretsAcl = Get-Acl -LiteralPath $secrets
        Set-Acl -LiteralPath $remoteDir -AclObject $secretsAcl
      } catch {
        Write-Log 'WARN: could not tighten remote-keys ACL'
      }
      Copy-Item -LiteralPath $remoteKey -Destination (Join-Path $remoteDir ("mmcas-" + $role)) -Force
      if (Test-Path -LiteralPath $remotePub) {
        Copy-Item -LiteralPath $remotePub -Destination (Join-Path $remoteDir ("mmcas-" + $role + '.pub')) -Force
      }
      Write-Log 'Installed per-device remote-control key'
    }
  }

  if ($plan.steps.a2a.enabled -eq $true) {
    $a2a = Find-CoreScript 'enable-a2a.ps1'
    if ($a2a) {
      $port = if ($plan.a2aPort) { [int]$plan.a2aPort } elseif ($env:MMCAS_A2A_PORT) { [int]$env:MMCAS_A2A_PORT } else { 19400 }
      & powershell -NoProfile -ExecutionPolicy Bypass -File $a2a -Port $port
      if ($LASTEXITCODE -ne 0) { Write-Log 'A2A firewall rule failed (optional)' }
    }
  }

  $shell = New-Object -ComObject WScript.Shell
  $startup = [Environment]::GetFolderPath('Startup')
  $desktop = [Environment]::GetFolderPath('Desktop')
  $agent = Join-Path $root 'MMCAS-Agent.bat'
  $trial = Join-Path $root 'MMCAS-Trial.bat'
  $teamLink = Join-Path $desktop 'MMCAS-Agent.lnk'
  $trialLink = Join-Path $desktop 'MMCAS-Trial.lnk'
  foreach ($old in @($teamLink, $trialLink)) {
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force }
  }
  if ($mode -eq 'solo') {
    if (Test-Path -LiteralPath $trial) {
      $shortcut = $shell.CreateShortcut($trialLink)
      $shortcut.TargetPath = $trial
      $shortcut.WorkingDirectory = $root
      $shortcut.Save()
      Write-Log 'Created MMCAS-Trial desktop shortcut'
    }
    $oldStartup = Join-Path $startup 'MMCAS-Sync.lnk'
    if (Test-Path -LiteralPath $oldStartup) { Remove-Item -LiteralPath $oldStartup -Force }
  } else {
    if (Test-Path -LiteralPath $agent) {
      $shortcut = $shell.CreateShortcut($teamLink)
      $shortcut.TargetPath = $agent
      $shortcut.WorkingDirectory = $root
      $shortcut.Save()
      Write-Log 'Created MMCAS-Agent desktop shortcut'
    }
    $startupLink = Join-Path $startup 'MMCAS-Agent.lnk'
    $startupShortcut = $shell.CreateShortcut($startupLink)
    $startupShortcut.TargetPath = $agent
    $startupShortcut.WorkingDirectory = $root
    $startupShortcut.WindowStyle = 7
    $startupShortcut.Save()
    Write-Log 'Installed startup shortcut'
  }

  $binDir = Join-Path $mmcasHome 'bin'
  New-Item -ItemType Directory -Path $binDir -Force | Out-Null
  $cliBat = Join-Path $binDir 'mmcas.bat'
  $cliJs = Join-Path $root 'pkg\core\mmcas.mjs'
  $nodeExe = Join-Path $root 'pkg\node\node.exe'
  if (-not (Test-Path -LiteralPath $nodeExe)) {
    $nodeDirs = Get-ChildItem -LiteralPath (Join-Path $root 'pkg\node') -Directory -Filter 'node-*' -ErrorAction SilentlyContinue
    if ($nodeDirs) { $nodeExe = Join-Path $nodeDirs[0].FullName 'node.exe' }
  }
  if (-not (Test-Path -LiteralPath $nodeExe)) { $nodeExe = 'node' }
  $cliContent = "@echo off`r`n`"$nodeExe`" `"$cliJs`" %*`r`n"
  Set-Content -LiteralPath $cliBat -Value $cliContent -Encoding ASCII
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not $userPath) { $userPath = '' }
  $parts = @($userPath -split ';' | Where-Object { $_ -ne '' })
  $already = $false
  foreach ($part in $parts) {
    if ($part.TrimEnd('\') -ieq $binDir.TrimEnd('\')) { $already = $true }
  }
  if (-not $already) {
    $newPath = (@($parts) + $binDir) -join ';'
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    Write-Log ("Added to user PATH: " + $binDir)
  }

  Write-Log 'System setup steps complete'
  exit 0
} catch {
  $message = $_.Exception.Message
  Add-Content -LiteralPath $log -Value ("[ERROR] " + $message) -Encoding UTF8
  Write-Error $message
  exit 1
}
