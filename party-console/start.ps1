# 派對主機一鍵啟動（Windows）：自動找區網 IP、用 Docker 啟動、打開主畫面
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$port = if ($env:PORT) { $env:PORT } else { '3000' }

# 找有預設閘道、而且是啟用中的網卡（也就是正在上網的 Wi-Fi 或有線網路）
$cfg = Get-NetIPConfiguration |
  Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } |
  Select-Object -First 1
$ip = $null
if ($cfg) { $ip = ($cfg.IPv4Address | Select-Object -First 1).IPAddress }

if (-not $ip) {
  Write-Host '找不到區網 IP，手機可能需要在主畫面「掃不到？」裡手動改網址' -ForegroundColor Yellow
} else {
  $env:HOST_IP = $ip
  $env:PUBLIC_URL = "http://${ip}:$port"
  Write-Host "手機加入網址：$($env:PUBLIC_URL)" -ForegroundColor Green
}
$env:PORT = $port

docker compose up -d --build
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Docker 啟動失敗，請確認 Docker Desktop 已經打開' -ForegroundColor Red
  exit 1
}

# 等伺服器準備好
for ($i = 0; $i -lt 30; $i++) {
  try {
    Invoke-WebRequest -UseBasicParsing "http://localhost:$port/healthz" -TimeoutSec 2 | Out-Null
    break
  } catch { Start-Sleep -Seconds 1 }
}

Start-Process "http://localhost:$port"
Write-Host '主畫面已打開，按 F11 或右上角「全螢幕」效果更好。要關閉請執行 stop.bat' -ForegroundColor Cyan
