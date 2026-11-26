# Stops everything Simu Desk left running on this computer: the server, showcase, tunnels (cloudflared/ngrok)
# and their windows, then frees ports 3000-3010 (Simu Desk) and 4040-4041 (ngrok's local page).
$ErrorActionPreference = "SilentlyContinue"
$ports = @(3000..3010) + @(4040, 4041)
$stopped = 0
function Stop-One($id, $why) {
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and $id -ne $PID) { Write-Host ("  stopping {0} (PID {1}) - {2}" -f $p.ProcessName, $id, $why); Stop-Process -Id $id -Force; $script:stopped++ }
}

Write-Host "Simu Desk - stopping local servers"
# 1. Simu Desk processes by command line (bun server/showcase/tunnel and the .cmd windows that started them)
Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -eq "bun.exe" -and $_.CommandLine -match "showcase\.ts|tunnel\.ts|tunnel-diag\.ts|src[\\/]server\.ts|run (dev|start|showcase|tunnel)") -or
  ($_.Name -eq "cmd.exe" -and $_.CommandLine -match "showcase\.cmd|showcase-public\.cmd|tunnel\.cmd|tunnel-diag\.cmd")
} | ForEach-Object { Stop-One $_.ProcessId "Simu Desk" }

# 2. Tunnels
Get-Process cloudflared, ngrok | ForEach-Object { Stop-One $_.Id "tunnel" }

# 3. Anything still listening on the Simu Desk / ngrok ports
Start-Sleep -Milliseconds 500
Get-NetTCPConnection -State Listen | Where-Object { $ports -contains $_.LocalPort } |
  ForEach-Object { Stop-One $_.OwningProcess ("listening on port {0}" -f $_.LocalPort) }

Start-Sleep -Milliseconds 800
$left = Get-NetTCPConnection -State Listen | Where-Object { $ports -contains $_.LocalPort }
Write-Host ""
if ($stopped -eq 0) { Write-Host "Nothing was running." } else { Write-Host ("Stopped {0} process(es)." -f $stopped) }
if ($left) { Write-Host ("Still in use: port(s) {0}" -f (($left.LocalPort | Sort-Object -Unique) -join ", ")) } else { Write-Host "Ports 3000-3010 and 4040-4041 are free." }
