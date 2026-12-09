param(
    [Alias('StagingDir')]
    [string]$OutDir = "$PSScriptRoot\dist\myframe-collector",
    [string]$VenvRoot = "$PSScriptRoot\..\.venv",
    [switch]$SkipSelfTest
)

$ErrorActionPreference = 'Stop'

$crateDir = $PSScriptRoot
$resolvedOutDir = [IO.Path]::GetFullPath($OutDir)
$ortDll = Join-Path $VenvRoot 'Lib\site-packages\onnxruntime\capi\onnxruntime.dll'
$modelsDir = Join-Path $VenvRoot 'Lib\site-packages\rapidocr_onnxruntime\models'
$detModel = Join-Path $modelsDir 'ch_PP-OCRv4_det_infer.onnx'
$recModel = Join-Path $modelsDir 'ch_PP-OCRv4_rec_infer.onnx'
$keysFile = Join-Path $crateDir 'assets\ppocr_keys_v1.txt'

foreach ($required in @($ortDll, $detModel, $recModel, $keysFile)) {
    if (-not (Test-Path -LiteralPath $required)) {
        throw "Required runtime asset not found: $required"
    }
}

Write-Host "Building myframe-collector (release)..."
Push-Location $crateDir
try {
    & cargo build --release
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build --release failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}

$targetDir = if ($env:CARGO_TARGET_DIR) {
    if ([IO.Path]::IsPathRooted($env:CARGO_TARGET_DIR)) {
        [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR)
    } else {
        [IO.Path]::GetFullPath((Join-Path $crateDir $env:CARGO_TARGET_DIR))
    }
} else {
    Join-Path $crateDir 'target'
}
$exeSrc = Join-Path $targetDir 'release\myframe-collector.exe'
if (-not (Test-Path -LiteralPath $exeSrc)) {
    throw "Built binary not found: $exeSrc"
}

if (Test-Path -LiteralPath $resolvedOutDir) {
    Remove-Item -LiteralPath $resolvedOutDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $resolvedOutDir | Out-Null

$stagedFiles = @(
    @{ Src = $exeSrc; Name = 'myframe-collector.exe' },
    @{ Src = $ortDll; Name = 'onnxruntime.dll' },
    @{ Src = $detModel; Name = 'ch_PP-OCRv4_det_infer.onnx' },
    @{ Src = $recModel; Name = 'ch_PP-OCRv4_rec_infer.onnx' },
    @{ Src = $keysFile; Name = 'ppocr_keys_v1.txt' }
)

foreach ($item in $stagedFiles) {
    Copy-Item -LiteralPath $item.Src -Destination (Join-Path $resolvedOutDir $item.Name) -Force
}

$stagedExe = Join-Path $resolvedOutDir 'myframe-collector.exe'
if (-not $SkipSelfTest) {
    Write-Host "Running staged worker --self-test..."
    $out = & $stagedExe --self-test
    if ($LASTEXITCODE -ne 0) {
        throw "Staged worker --self-test failed with exit code $LASTEXITCODE"
    }
    Write-Host "Self-test output: $out"
}

$totalBytes = (Get-ChildItem -LiteralPath $resolvedOutDir -File | Measure-Object -Property Length -Sum).Sum
$exeBytes = (Get-Item -LiteralPath $stagedExe).Length
Write-Host ("Staged {0} files to {1}" -f $stagedFiles.Count, $resolvedOutDir)
Write-Host ("  myframe-collector.exe : {0:N2} MB ({1} bytes)" -f ($exeBytes / 1MB), $exeBytes)
Write-Host ("  Total staged dir      : {0:N2} MB ({1} bytes)" -f ($totalBytes / 1MB), $totalBytes)
