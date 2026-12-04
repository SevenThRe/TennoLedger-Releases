param(
    [string]$OutputDirectory,
    [switch]$PreBuild
)
$ErrorActionPreference = 'Stop'
$source = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../desktop/src-tauri/notification-host'))
if (-not $OutputDirectory) { $OutputDirectory = $source }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$kitCandidates = @()
if ($env:WindowsSdkDir) { $kitCandidates += (Join-Path $env:WindowsSdkDir 'References') }
foreach ($regPath in @('HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows Kits\Installed Roots')) {
    $root = (Get-ItemProperty -Path $regPath -Name KitsRoot10 -ErrorAction SilentlyContinue).KitsRoot10
    if ($root) { $kitCandidates += (Join-Path $root 'References') }
}
$kitCandidates += (Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/References')
$kitCandidates += (Join-Path $env:ProgramFiles 'Windows Kits/10/References')
$sdk = $kitCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique | ForEach-Object {
    Get-ChildItem -LiteralPath $_ -Directory -ErrorAction SilentlyContinue
} | Where-Object { Test-Path (Join-Path $_.FullName 'Windows.Foundation.UniversalApiContract') } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if (-not $sdk) { throw 'Windows SDK reference contracts are required to build the notification host.' }
$refs = @('/reference:System.Web.Extensions.dll', '/reference:System.Windows.Forms.dll')
$refs += '/reference:' + (Join-Path $source 'Microsoft.Toolkit.Uwp.Notifications.dll')
$refs += '/reference:' + (Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/System.Runtime.WindowsRuntime.dll')
$refs += '/reference:' + (Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/System.Runtime.InteropServices.WindowsRuntime.dll')
$refs += '/reference:' + (Join-Path ${env:ProgramFiles(x86)} 'Reference Assemblies/Microsoft/Framework/.NETFramework/v4.8/Facades/System.Runtime.dll')
foreach ($contract in @('Windows.Foundation.FoundationContract','Windows.Foundation.UniversalApiContract')) {
    $file = Get-ChildItem -LiteralPath (Join-Path $sdk.FullName $contract) -Recurse -Filter '*.winmd' | Sort-Object FullName -Descending | Select-Object -First 1
    $refs += '/reference:' + $file.FullName
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$isPre = $PreBuild.IsPresent -or ([bool]$env:CARGO_FEATURE_PRE_BUILD)
$config = Get-Content -LiteralPath (Join-Path $source '../tauri.conf.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$brand = $config.app.windows[0].title
if (-not $brand) { $brand = $config.productName }
if ($isPre -and -not $brand.EndsWith(' [Pre]')) {
    $brand = "$brand [Pre]"
}
$company = if ($isPre) { 'TennoLedger Pre' } else { 'TennoLedger' }
$exeName = if ($isPre) { 'TennoLedger.Pre.Notifications.exe' } else { 'TennoLedger.Notifications.exe' }
$brandLiteral = ConvertTo-Json -InputObject ([string]$brand) -Compress
$companyLiteral = ConvertTo-Json -InputObject ([string]$company) -Compress
$brandingFile = Join-Path $OutputDirectory 'NotificationBranding.cs'
[IO.File]::WriteAllText($brandingFile, "using System.Reflection;`n[assembly: AssemblyTitle($brandLiteral)]`n[assembly: AssemblyProduct($brandLiteral)]`n[assembly: AssemblyCompany($companyLiteral)]`n", (New-Object Text.UTF8Encoding($false)))
& $compiler /nologo /target:exe /platform:x64 /nowarn:1701 ('/win32icon:' + (Join-Path $source '../icons/tenno-ledger.ico')) ('/out:' + (Join-Path $OutputDirectory $exeName)) @refs $brandingFile (Join-Path $source 'Program.cs')
if ($LASTEXITCODE -ne 0) { throw "Notification host compiler failed: $LASTEXITCODE" }
