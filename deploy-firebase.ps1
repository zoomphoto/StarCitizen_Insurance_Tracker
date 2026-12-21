param(
  [switch]$All,
  [switch]$BuildOnly
)

$ErrorActionPreference = "Stop"

Push-Location $PSScriptRoot
try {
  if ($BuildOnly) {
    Write-Host "Running Firebase production build check (npm run build:firebase)..." -ForegroundColor Cyan
    npm run build:firebase
  } elseif ($All) {
    Write-Host "Deploying Hosting + Firestore & Storage rules to Firebase (npm run deploy:firebase:all)..." -ForegroundColor Cyan
    npm run deploy:firebase:all
  } else {
    Write-Host "Deploying Hosting to Firebase (npm run deploy:firebase)..." -ForegroundColor Cyan
    npm run deploy:firebase
  }

  $exitCode = $LASTEXITCODE
  if ($exitCode -eq 0 -and -not $BuildOnly) {
    Write-Host ""
    Write-Host "Live at: https://sc-inventory-813a1.web.app" -ForegroundColor Green
  }

  exit $exitCode
} finally {
  Pop-Location
}
