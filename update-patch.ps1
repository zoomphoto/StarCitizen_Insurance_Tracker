param(
  [string]$Channel = "LIVE",
  [string]$ScDir = "",
  [switch]$SkipUnpack,
  [switch]$NoUex,
  [switch]$UseUexCache,
  [switch]$SkipBuild,
  [switch]$DeployFirebase,
  [switch]$DeployFirebaseAll,
  [switch]$Publish,
  [string]$Message = "",
  [switch]$Help
)

$ErrorActionPreference = "Stop"

Push-Location $PSScriptRoot
try {
  $nodeArgs = @("scripts/update-patch.mjs")

  if ($Help) {
    $nodeArgs += "--help"
  } else {
    if ($ScDir) {
      $nodeArgs += @("--sc-dir", $ScDir)
    } elseif ($Channel) {
      $nodeArgs += @("--channel", $Channel)
    }
    if ($SkipUnpack) { $nodeArgs += "--skip-unpack" }
    if ($NoUex) { $nodeArgs += "--no-uex" }
    if ($UseUexCache) { $nodeArgs += "--use-uex-cache" }
    if ($SkipBuild) { $nodeArgs += "--skip-build" }
    if ($DeployFirebase) { $nodeArgs += "--deploy-firebase" }
    if ($DeployFirebaseAll) { $nodeArgs += "--deploy-firebase-all" }
    if ($Publish) { $nodeArgs += "--publish" }
    if ($Message) { $nodeArgs += @("--message", $Message) }
  }

  node @nodeArgs
  exit $LASTEXITCODE
} finally {
  Pop-Location
}
