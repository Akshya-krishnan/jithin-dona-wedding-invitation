<#
  Builds the invitation and puts it live on the Hostinger VPS, behind the Traefik
  that already serves the VPS (as a Docker project in /docker/jithin-dona-wedding).

    npm run deploy -- -Server root@200.234.40.193 -Domain jithin-dona-wedding.upgrowa.com

  Asks for the VPS password twice (upload, install). Guests' wishes and game totals
  live in /docker/jithin-dona-wedding/data on the server and are never touched.
#>
param(
  [Parameter(Mandatory = $true)][string]$Server,   # e.g. root@200.234.40.193
  [Parameter(Mandatory = $true)][string]$Domain    # e.g. jithin-dona-wedding.upgrowa.com
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "==> Building for https://$Domain"
$env:VITE_SITE_URL = "https://$Domain"
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Build failed' }

Write-Host '==> Packing'
$pkg = Join-Path $env:TEMP 'jd-wedding-release.tgz'
if (Test-Path $pkg) { Remove-Item $pkg -Force }
tar -czf $pkg dist server deploy/install-docker.sh
if ($LASTEXITCODE -ne 0) { throw 'Packing failed' }

Write-Host "==> Uploading to $Server"
scp $pkg "${Server}:/tmp/jd-wedding-release.tgz"
if ($LASTEXITCODE -ne 0) { throw 'Upload failed' }

Write-Host '==> Installing on the server'
$remote = @"
set -e
rm -rf /tmp/jd-release && mkdir -p /tmp/jd-release
tar -xzf /tmp/jd-wedding-release.tgz -C /tmp/jd-release
bash /tmp/jd-release/deploy/install-docker.sh '$Domain' /tmp/jd-release
rm -rf /tmp/jd-release /tmp/jd-wedding-release.tgz
"@
ssh $Server ($remote -replace "`r", '')
if ($LASTEXITCODE -ne 0) { throw 'Remote install failed' }

Write-Host ''
Write-Host "Live at https://$Domain (the HTTPS certificate can take up to a minute the first time)"
