$portBusy = Get-NetTCPConnection -LocalPort 8082 -State Listen -ErrorAction SilentlyContinue
if (-not $portBusy) {
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "fcc-server"
    Start-Sleep -Seconds 2
}

Set-Location "C:\Users\kanre\project"
omp
