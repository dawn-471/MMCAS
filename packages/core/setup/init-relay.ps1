param(
  [string]$Path = "$env:USERPROFILE\mmcas-relay.git",
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$git = Get-Command git.exe -ErrorAction SilentlyContinue
if (-not $git) { throw '未找到 git.exe，请先安装/加载 MMCAS 的 PortableGit' }

if (Test-Path -LiteralPath $Path) {
  if (-not $Force) { throw "已存在 $Path（需要重建请加 -Force）" }
  Remove-Item -LiteralPath $Path -Recurse -Force
}
New-Item -ItemType Directory -Path $Path -Force | Out-Null
& $git.Source init --bare $Path | Out-Null
if ($LASTEXITCODE -ne 0) { throw "git init --bare 失败: $Path" }

$ip = ''
try {
  $ts = Get-Command tailscale.exe -ErrorAction SilentlyContinue
  if ($ts) { $ip = (& $ts.Source ip -4 2>$null | Select-Object -First 1).Trim() }
} catch {}

Write-Host ''
Write-Host 'Relay bare repo 已创建：' -ForegroundColor Green
$plain = $Path.Replace('\','/')
Write-Host "  path: $Path"
Write-Host "  file URL: file://$plain"
Write-Host "  local git URL: $plain"
if ($ip) {
  Write-Host "  Tailscale SSH URL: ${env:USERNAME}@${ip}:$plain"
}
Write-Host ''
Write-Host '下一步：在 team.json 的 transport.relay.url 填入上面的 URL（relay-hybrid/relay-only）。'
Write-Host '确保 relay 宿主的 SSH 账号对该目录可读写，并在客户端配置好对应 SSH key。'
