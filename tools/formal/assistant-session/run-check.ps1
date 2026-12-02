<#
.SYNOPSIS
  Run TLC model checking for the TennoLedger Ordis Assistant session, streaming,
  compaction, cancellation, and persistence protocol.
  Pins tla2tools.jar v1.7.4 (SHA-256 verified) and requires Java 11+.
#>
param(
    [string]$Spec = (Join-Path $PSScriptRoot "AssistantSession.tla"),
    [string]$Config = (Join-Path $PSScriptRoot "AssistantSession.cfg"),
    [switch]$ContinueOnError
)

$ErrorActionPreference = "Stop"

$tlaVersion = "1.7.4"
$tlaUrl = "https://github.com/tlaplus/tlaplus/releases/download/v$tlaVersion/tla2tools.jar"
$tlaSha256 = "936A262061C914694DFD669A543BE24573C45D5AA0FF20A8B96B23D01E050E88"

function Resolve-Java11Plus {
    $candidates = @()
    if ($env:JAVA) { $candidates += $env:JAVA }
    if ($env:JAVA_HOME) { $candidates += (Join-Path $env:JAVA_HOME "bin\java.exe") }
    $javaCmd = Get-Command java -ErrorAction SilentlyContinue
    if ($javaCmd) { $candidates += $javaCmd.Source }
    foreach ($root in @("C:\Program Files\Java", "C:\Program Files\Eclipse Adoptium", "C:\Program Files\Microsoft")) {
        if (Test-Path $root) {
            Get-ChildItem $root -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object {
                $bin = Join-Path $_.FullName "bin\java.exe"
                if (Test-Path $bin) { $candidates += $bin }
            }
        }
    }
    foreach ($c in ($candidates | Select-Object -Unique)) {
        if (-not (Test-Path $c)) { continue }
        $prev = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $verText = (& $c -version 2>&1 | Out-String)
        } finally {
            $ErrorActionPreference = $prev
        }
        if ($verText -match 'version "(\d+)(\.(\d+))?') {
            $major = [int]$Matches[1]
            if ($major -ge 11) { return $c }
        }
    }
    throw "Java 11+ is required to run TLC (tla2tools $tlaVersion). Set `$env:JAVA or install JDK 17+."
}

function Resolve-TlaJar {
    if ($env:TLA2TOOLS -and (Test-Path $env:TLA2TOOLS)) {
        return $env:TLA2TOOLS
    }
    $cacheDir = Join-Path $env:LOCALAPPDATA "tlaplus"
    $jar = Join-Path $cacheDir "tla2tools-$tlaVersion.jar"
    if (-not (Test-Path $jar)) {
        New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
        Write-Host "Downloading tla2tools.jar v$tlaVersion to $jar ..."
        Invoke-WebRequest -Uri $tlaUrl -OutFile $jar
    }
    $actual = (Get-FileHash $jar -Algorithm SHA256).Hash
    if ($actual -ne $tlaSha256) {
        Remove-Item $jar -Force -ErrorAction SilentlyContinue
        throw "SHA-256 mismatch for $jar (expected $tlaSha256, got $actual)"
    }
    return $jar
}

$java = Resolve-Java11Plus
$jar = Resolve-TlaJar
$metaDir = Join-Path ([System.IO.Path]::GetTempPath()) ("tlc-assistant-session-" + [System.Guid]::NewGuid().ToString("N"))

try {
    $args = @(
        "-XX:+UseParallelGC",
        "-cp", $jar,
        "tlc2.TLC",
        "-workers", "1",
        "-fp", "0",
        "-lncheck", "final",
        "-metadir", $metaDir,
        "-config", $Config
    )
    if ($ContinueOnError) { $args += "-continue" }
    $args += $Spec

    & $java @args
    exit $LASTEXITCODE
} finally {
    if (Test-Path $metaDir) {
        Remove-Item $metaDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
