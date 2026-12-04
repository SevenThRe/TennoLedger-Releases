<#
.SYNOPSIS
    Authenticode code-signing and verification helper for TennoLedger Windows binaries.

.DESCRIPTION
    Wraps Windows SDK `signtool.exe` with RFC 3161 SHA-256 timestamping. Supports three
    environment-driven signing backends (no secrets or certificate material are hardcoded):
      1. PFX file / base64 PFX:
         WINDOWS_SIGN_PFX_PATH (or WINDOWS_SIGN_PFX_BASE64) + WINDOWS_SIGN_PFX_PASSWORD
      2. Certificate Store / EV Hardware Token Thumbprint:
         WINDOWS_SIGN_CERT_SHA1 (+ optional WINDOWS_SIGN_CERT_STORE, WINDOWS_SIGN_CSP, WINDOWS_SIGN_KEY_CONTAINER)
      3. Azure Trusted Signing (Artifact Signing):
         AZURE_SIGNING_ENDPOINT + AZURE_SIGNING_ACCOUNT + AZURE_SIGNING_CERT_PROFILE (+ AZURE_SIGNING_DLIB_PATH)

.PARAMETER FilePath
    One or more paths to `.exe`, `.dll`, or `.msi` artifacts to sign or verify.

.PARAMETER VerifyOnly
    Verify existing Authenticode signatures (`signtool verify /pa /v`) without signing.
    Also accepts CLI flag `--VerifyOnly`.

.PARAMETER TimestampUrl
    RFC 3161 timestamp authority URL (default: env `SIGN_TIMESTAMP_URL` or DigiCert).

.PARAMETER DigestAlgorithm
    File digest and timestamp digest algorithm (default: SHA256).

.PARAMETER Description
    Signed content description (`/d`). Default: TennoLedger.

.PARAMETER DescriptionUrl
    Signed content description URL (`/du`). Default: https://github.com/TennoLedger.

.PARAMETER SignToolPath
    Optional explicit path to `signtool.exe`. Auto-discovers from PATH or Windows 10/11 SDK.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0, ValueFromRemainingArguments = $false)]
    [string[]]$FilePath,

    [Alias('Verify')]
    [switch]$VerifyOnly,

    [string]$TimestampUrl = $(if ($env:SIGN_TIMESTAMP_URL) { $env:SIGN_TIMESTAMP_URL } else { 'https://timestamp.digicert.com' }),

    [ValidateSet('SHA256', 'SHA384', 'SHA512')]
    [string]$DigestAlgorithm = 'SHA256',

    [string]$Description = 'TennoLedger',

    [string]$DescriptionUrl = 'https://github.com/TennoLedger',

    [string]$SignToolPath = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Normalize POSIX-style `--VerifyOnly` if forwarded via non-PowerShell callers.
$resolvedFiles = New-Object System.Collections.Generic.List[string]
foreach ($item in $FilePath) {
    if ($item -eq '--VerifyOnly' -or $item -eq '--verify-only') {
        $VerifyOnly = $true
        continue
    }
    if (-not (Test-Path -LiteralPath $item -PathType Leaf)) {
        throw "Target file not found: $item"
    }
    $resolvedFiles.Add((Resolve-Path -LiteralPath $item).Path)
}

if ($resolvedFiles.Count -eq 0) {
    throw "No target files specified. Pass one or more paths via -FilePath."
}

function Find-SignTool {
    param([string]$ExplicitPath)
    if ($ExplicitPath) {
        if (-not (Test-Path -LiteralPath $ExplicitPath -PathType Leaf)) {
            throw "Configured SignToolPath does not exist: $ExplicitPath"
        }
        return (Resolve-Path -LiteralPath $ExplicitPath).Path
    }

    $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }

    $sdkRoots = @(
        "${env:ProgramFiles(x86)}\Windows Kits\10\bin",
        "${env:ProgramFiles}\Windows Kits\10\bin"
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

    foreach ($root in $sdkRoots) {
        $candidates = Get-ChildItem -Path $root -Filter 'signtool.exe' -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\x64\\signtool\.exe$' } |
            Sort-Object FullName -Descending
        if ($candidates) {
            return $candidates[0].FullName
        }
    }

    throw "signtool.exe was not found in PATH or Windows Kits SDK. Install the Windows 10/11 SDK or pass -SignToolPath."
}

function Invoke-SignTool {
    param(
        [string]$Tool,
        [string[]]$Arguments
    )
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "signtool.exe exited with code $LASTEXITCODE"
    }
}

$signTool = Find-SignTool -ExplicitPath $SignToolPath
Write-Host "[sign-windows] Using signtool: $signTool"

if ($VerifyOnly) {
    foreach ($file in $resolvedFiles) {
        Write-Host "[sign-windows] Verifying signature: $file"
        Invoke-SignTool -Tool $signTool -Arguments @('verify', '/pa', '/v', $file)
    }
    Write-Host "[sign-windows] Verified $($resolvedFiles.Count) file(s) successfully."
    exit 0
}

$tempFiles = New-Object System.Collections.Generic.List[string]

try {
    $signArgs = New-Object System.Collections.Generic.List[string]
    $signArgs.Add('sign')
    $signArgs.Add('/fd')
    $signArgs.Add($DigestAlgorithm)
    $signArgs.Add('/tr')
    $signArgs.Add($TimestampUrl)
    $signArgs.Add('/td')
    $signArgs.Add($DigestAlgorithm)
    $signArgs.Add('/d')
    $signArgs.Add($Description)
    $signArgs.Add('/du')
    $signArgs.Add($DescriptionUrl)

    $mode = ''

    if ($env:AZURE_SIGNING_ENDPOINT -and $env:AZURE_SIGNING_ACCOUNT -and $env:AZURE_SIGNING_CERT_PROFILE) {
        $mode = 'azure-trusted-signing'
        $dlib = $env:AZURE_SIGNING_DLIB_PATH
        if (-not $dlib -or -not (Test-Path -LiteralPath $dlib -PathType Leaf)) {
            throw "AZURE_SIGNING_DLIB_PATH must point to Azure.CodeSigning.Dlib.dll when using Azure Trusted Signing."
        }
        $metaPath = Join-Path ([System.IO.Path]::GetTempPath()) ("tennoledger-azsign-" + [Guid]::NewGuid().ToString('N') + '.json')
        $tempFiles.Add($metaPath)
        $metaObj = @{
            Endpoint               = $env:AZURE_SIGNING_ENDPOINT
            CodeSigningAccountName = $env:AZURE_SIGNING_ACCOUNT
            CertificateProfileName = $env:AZURE_SIGNING_CERT_PROFILE
        }
        if ($env:AZURE_SIGNING_CORRELATION_ID) {
            $metaObj.CorrelationId = $env:AZURE_SIGNING_CORRELATION_ID
        }
        ($metaObj | ConvertTo-Json -Depth 3) | Set-Content -LiteralPath $metaPath -Encoding UTF8

        $signArgs.Add('/v')
        $signArgs.Add('/dlib')
        $signArgs.Add((Resolve-Path -LiteralPath $dlib).Path)
        $signArgs.Add('/dmdf')
        $signArgs.Add($metaPath)
    }
    elseif ($env:WINDOWS_SIGN_PFX_PATH -or $env:WINDOWS_SIGN_PFX_BASE64) {
        $mode = 'pfx'
        $pfxPath = $env:WINDOWS_SIGN_PFX_PATH
        if (-not $pfxPath -and $env:WINDOWS_SIGN_PFX_BASE64) {
            $pfxBytes = [System.Convert]::FromBase64String($env:WINDOWS_SIGN_PFX_BASE64)
            $pfxPath = Join-Path ([System.IO.Path]::GetTempPath()) ("tennoledger-cert-" + [Guid]::NewGuid().ToString('N') + '.pfx')
            $tempFiles.Add($pfxPath)
            try {
                [System.IO.File]::Create($pfxPath).Dispose()
                $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
                $acl = New-Object System.Security.AccessControl.FileSecurity
                $acl.SetAccessRuleProtection($true, $false)
                $rule = New-Object System.Security.AccessControl.FileSystemAccessRule(
                    $currentUser,
                    [System.Security.AccessControl.FileSystemRights]::FullControl,
                    [System.Security.AccessControl.AccessControlType]::Allow
                )
                $acl.AddAccessRule($rule)
                Set-Acl -LiteralPath $pfxPath -AclObject $acl
                [System.IO.File]::WriteAllBytes($pfxPath, $pfxBytes)
            }
            finally {
                [Array]::Clear($pfxBytes, 0, $pfxBytes.Length)
            }
        }
        if (-not (Test-Path -LiteralPath $pfxPath -PathType Leaf)) {
            throw "PFX file not found: $pfxPath"
        }
        $signArgs.Add('/f')
        $signArgs.Add((Resolve-Path -LiteralPath $pfxPath).Path)
        if ($env:WINDOWS_SIGN_PFX_PASSWORD) {
            $signArgs.Add('/p')
            $signArgs.Add($env:WINDOWS_SIGN_PFX_PASSWORD)
        }
    }
    elseif ($env:WINDOWS_SIGN_CERT_SHA1) {
        $mode = 'cert-store'
        $sha1 = $env:WINDOWS_SIGN_CERT_SHA1.Trim()
        if ($sha1 -notmatch '^[0-9A-Fa-f]{40}$') {
            throw "WINDOWS_SIGN_CERT_SHA1 must be a 40-character hex thumbprint."
        }
        $store = if ($env:WINDOWS_SIGN_CERT_STORE) { $env:WINDOWS_SIGN_CERT_STORE } else { 'My' }
        $signArgs.Add('/s')
        $signArgs.Add($store)
        $signArgs.Add('/sha1')
        $signArgs.Add($sha1)
        if ($env:WINDOWS_SIGN_CSP) {
            $signArgs.Add('/csp')
            $signArgs.Add($env:WINDOWS_SIGN_CSP)
        }
        if ($env:WINDOWS_SIGN_KEY_CONTAINER) {
            $signArgs.Add('/kc')
            $signArgs.Add($env:WINDOWS_SIGN_KEY_CONTAINER)
        }
    }
    else {
        throw "No Authenticode signing credentials configured. Set WINDOWS_SIGN_PFX_PATH (or WINDOWS_SIGN_PFX_BASE64), WINDOWS_SIGN_CERT_SHA1, or AZURE_SIGNING_* environment variables, or pass -VerifyOnly."
    }

    Write-Host "[sign-windows] Signing $($resolvedFiles.Count) file(s) using mode=$mode timestamp=$TimestampUrl"
    foreach ($file in $resolvedFiles) {
        $perFileArgs = @($signArgs.ToArray()) + @($file)
        Write-Host "[sign-windows] Signing: $file"
        Invoke-SignTool -Tool $signTool -Arguments $perFileArgs
        Write-Host "[sign-windows] Verifying signed binary: $file"
        Invoke-SignTool -Tool $signTool -Arguments @('verify', '/pa', '/v', $file)
    }

    Write-Host "[sign-windows] Successfully signed and verified $($resolvedFiles.Count) file(s)."
}
finally {
    foreach ($tmp in $tempFiles) {
        if (Test-Path -LiteralPath $tmp) {
            Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        }
    }
}
