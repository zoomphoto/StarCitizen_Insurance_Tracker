param(
  [string]$Message = "",
  [string]$Remote = "",
  [switch]$DryRun,
  [switch]$GhPagesBranch
)

$scriptArgs = @("scripts/deploy.mjs")
if ($Message) { $scriptArgs += @("-m", $Message) }
if ($Remote) { $scriptArgs += @("--remote", $Remote) }
if ($DryRun) { $scriptArgs += "--dry-run" }
if ($GhPagesBranch) { $scriptArgs += "--gh-pages" }

node @scriptArgs
exit $LASTEXITCODE
