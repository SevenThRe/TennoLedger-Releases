param([Parameter(ValueFromRemainingArguments=$true)][string[]]$Command)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'import-msvc.ps1')
Push-Location (Join-Path $PSScriptRoot '../desktop/src-tauri')
try { & $Command[0] @($Command | Select-Object -Skip 1); exit $LASTEXITCODE } finally { Pop-Location }
