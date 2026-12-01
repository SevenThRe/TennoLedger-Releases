param(
 [Parameter(Mandatory=$true)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{40}$')][string]$SourceCommit,
 [string]$Directory,
 [string]$GitLabProject='SevenThRe/TennoLedger-Releases',
 [string]$GitLabHost='https://gitlab.com',
 [string]$TokenPath=(Join-Path $env:USERPROFILE '.tauri/TennoLedger/gitlab-token.dpapi.xml'),
 [switch]$SkipVerify
)
$ErrorActionPreference='Stop'
$psExe=if(Get-Command pwsh -ErrorAction SilentlyContinue){'pwsh'}else{'powershell'}
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$folder=if($Directory){(Resolve-Path -LiteralPath $Directory).Path}else{Join-Path $root "builds/updates/$Version"}
$manifest=Join-Path $folder 'latest.json'
$value=Get-Content -LiteralPath $manifest -Raw -Encoding UTF8|ConvertFrom-Json
$githubRepo='SevenThRe/TennoLedger-Releases'
$name="TennoLedger_${Version}_x64-setup.exe"
$portable="TennoLedger_${Version}_x64-portable.zip"
$expected="https://github.com/$githubRepo/releases/download/v$Version/$name"
if($value.version -ne $Version -or $value.platforms.'windows-x86_64'.url -ne $expected){throw 'Manifest version/destination mismatch'}
$sig=(Get-Content -LiteralPath (Join-Path $folder "$name.sig") -Raw).Trim()
if($sig -ne $value.platforms.'windows-x86_64'.signature){throw 'Manifest and signature sidecar differ'}
$allowed=@($name,"$name.sig",$portable,'latest.json','incremental.json','incremental.json.sig','incremental.bin',"TennoLedger_${Version}_build-resources.zip")
$files=@()
$hashes=@{}
foreach($line in Get-Content -LiteralPath (Join-Path $folder 'SHA256SUMS.txt')){
 if($line -notmatch '^([a-f0-9]{64})  ([A-Za-z0-9_.-]+)$'){throw 'Invalid checksum entry'}
 $hash=$matches[1];$file=$matches[2]
 if($file -notin $allowed -or $file -in $files){throw 'Unexpected or duplicate release asset'}
 if((Get-FileHash -LiteralPath (Join-Path $folder $file) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash){throw "Candidate changed: $file"}
 $files+=$file
 $hashes[$file]=$hash
}
foreach($required in @($name,"$name.sig",$portable,'latest.json','incremental.json','incremental.json.sig','incremental.bin')){
 if($required -notin $files){throw "Missing release asset: $required"}
}
if(-not $SkipVerify){
 & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'verify-update.ps1') -Manifest $manifest
 if($LASTEXITCODE -ne 0){throw 'Candidate signature verification failed'}
}

$token=$env:GITLAB_TOKEN
if(-not $token){
 if(-not (Test-Path -LiteralPath $TokenPath)){throw "GitLab token not found. Set GITLAB_TOKEN or save DPAPI token to $TokenPath"}
 $secure=Import-Clixml -LiteralPath $TokenPath
 $token=[Net.NetworkCredential]::new('',$secure).Password
}
if(-not $token){throw 'GitLab token is empty'}

$hostBase=$GitLabHost.TrimEnd('/')
$encodedProject=[Uri]::EscapeDataString($GitLabProject)
$apiBase="$hostBase/api/v4/projects/$encodedProject"
$pkgBase="$apiBase/packages/generic/tennoledger/$Version"
$tempDir=Join-Path ([IO.Path]::GetTempPath()) ("tennoledger-gitlab-"+[Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempDir|Out-Null

try {
 $curlCfg=Join-Path $tempDir 'curl-auth.cfg'
 [IO.File]::WriteAllText($curlCfg,"header = `"PRIVATE-TOKEN: $token`"`n",[Text.UTF8Encoding]::new($false))

 # 1. Verify commit exists on GitLab remote
 $commitJson=& curl.exe -sS --fail-with-body -K $curlCfg "$apiBase/repository/commits/$SourceCommit"
 if($LASTEXITCODE -ne 0){throw "Commit $SourceCommit was not found on GitLab ($GitLabProject). Push the reviewed commit to gitlab remote first."}
 $remoteCommit=($commitJson|ConvertFrom-Json).id
 if($remoteCommit -ne $SourceCommit){throw "GitLab commit mismatch: expected $SourceCommit, got $remoteCommit"}

 # 2. Refuse to overwrite an existing GitLab release that already has binary asset links
 $existingPath=Join-Path $tempDir 'existing-release.json'
 $existingCode=& curl.exe -sS -o $existingPath -w '%{http_code}' -K $curlCfg "$apiBase/releases/v$Version"
 $existingRelease=$null
 if($existingCode -eq '200'){
  $existingRelease=Get-Content -LiteralPath $existingPath -Raw -Encoding UTF8|ConvertFrom-Json
  $existingLinks=@($existingRelease.assets.links)
  if($existingLinks.Count -gt 0){throw "GitLab release v$Version already has $($existingLinks.Count) asset links; assets are never overwritten."}
  Write-Output "GitLab release v$Version exists with 0 asset links; attaching verified release assets..."
 }elseif($existingCode -ne '404'){throw "Failed to inspect GitLab release v$Version (HTTP $existingCode)"}

 # 3. Build GitLab-targeted latest.json (identical version, notes, pub_date, and minisign signature; GitLab installer URL)
 $gitlabLatestPath=Join-Path $tempDir 'latest.json'
 $gitlabInstallerUrl="$pkgBase/$name"
 $gitlabManifest=[ordered]@{
  version=$value.version
  notes=[string]$value.notes
  pub_date=[string]$value.pub_date
  platforms=[ordered]@{
   'windows-x86_64'=[ordered]@{
    url=$gitlabInstallerUrl
    signature=$sig
   }
  }
 }
 $utf8NoBom=[Text.UTF8Encoding]::new($false)
 [IO.File]::WriteAllText($gitlabLatestPath,(($gitlabManifest|ConvertTo-Json -Depth 5)+"`n"),$utf8NoBom)
 $gitlabLatestHash=(Get-FileHash -LiteralPath $gitlabLatestPath -Algorithm SHA256).Hash.ToLowerInvariant()

 # Build matching SHA256SUMS.txt for GitLab assets
 $gitlabSumsPath=Join-Path $tempDir 'SHA256SUMS.txt'
 $sumLines=@($files|ForEach-Object {
  $h=if($_ -eq 'latest.json'){$gitlabLatestHash}else{$hashes[$_]}
  "$h  $_"
 })
 [IO.File]::WriteAllText($gitlabSumsPath,(($sumLines -join "`n")+"`n"),$utf8NoBom)

 # 4. Upload all release assets to GitLab Generic Package Registry (skipping exact SHA-256 matches on retry)
 $uploadedHashes=@{}
 $pkgsJson=& curl.exe -sS --fail-with-body -K $curlCfg "$apiBase/packages?package_name=tennoledger&package_version=$Version&package_type=generic"
 if($LASTEXITCODE -eq 0 -and $pkgsJson){
  $matchedPkg=($pkgsJson|ConvertFrom-Json)|Where-Object {$_.name -eq 'tennoledger' -and $_.version -eq $Version}|Select-Object -First 1
  if($matchedPkg){
   $pkgFilesJson=& curl.exe -sS --fail-with-body -K $curlCfg "$apiBase/packages/$($matchedPkg.id)/package_files?per_page=100"
   if($LASTEXITCODE -eq 0 -and $pkgFilesJson){
    ($pkgFilesJson|ConvertFrom-Json)|ForEach-Object {
     if($_.file_name -and $_.file_sha256){$uploadedHashes[$_.file_name]=[string]$_.file_sha256.ToLowerInvariant()}
    }
   }
  }
 }

 $uploadList=@($files)+'SHA256SUMS.txt'
 foreach($asset in $uploadList){
  $sourcePath=if($asset -eq 'latest.json'){$gitlabLatestPath}elseif($asset -eq 'SHA256SUMS.txt'){$gitlabSumsPath}else{Join-Path $folder $asset}
  $expectedSha=(Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if($uploadedHashes.ContainsKey($asset) -and $uploadedHashes[$asset] -eq $expectedSha){
   Write-Output "Skipping already uploaded GitLab Generic Package asset (SHA-256 verified): $asset"
   continue
  }
  $sizeMB=[Math]::Round((Get-Item -LiteralPath $sourcePath).Length/1MB,2)
  Write-Output "Uploading to GitLab Generic Package: $asset ($sizeMB MB)..."
  $out=& curl.exe -sS --fail-with-body --retry 3 --retry-delay 2 --max-time 1800 -K $curlCfg -X PUT --upload-file $sourcePath "$pkgBase/$asset"
  if($LASTEXITCODE -ne 0){throw "GitLab upload failed for ${asset}: $out"}
 }

 # 4b. Ensure git tag v$Version exists on GitLab pointing to $SourceCommit
 $tagPath=Join-Path $tempDir 'existing-tag.json'
 $tagCode=& curl.exe -sS -o $tagPath -w '%{http_code}' -K $curlCfg "$apiBase/repository/tags/v$Version"
 if($tagCode -eq '404'){
  Write-Output "Creating GitLab tag v$Version at $SourceCommit..."
  $tagPayload=[ordered]@{tag_name="v$Version";ref=$SourceCommit}
  $tagPayloadPath=Join-Path $tempDir 'tag-payload.json'
  [IO.File]::WriteAllText($tagPayloadPath,($tagPayload|ConvertTo-Json -Depth 3),$utf8NoBom)
  $tagCreated=& curl.exe -sS --fail-with-body -K $curlCfg -X POST -H 'Content-Type: application/json' --data-binary "@$tagPayloadPath" "$apiBase/repository/tags"
  if($LASTEXITCODE -ne 0){throw "GitLab tag creation failed: $tagCreated"}
 }elseif($tagCode -eq '200'){
  $existingTag=Get-Content -LiteralPath $tagPath -Raw -Encoding UTF8|ConvertFrom-Json
  if($existingTag.commit.id -ne $SourceCommit){throw "GitLab tag v$Version points to $($existingTag.commit.id), expected $SourceCommit"}
 }else{throw "Failed to inspect GitLab tag v$Version (HTTP $tagCode)"}

 # 5. Create GitLab Release (or populate an empty imported release) with direct asset links
 $links=@($uploadList|ForEach-Object {
  [ordered]@{
   name=$_
   url="$pkgBase/$_"
   direct_asset_path="/$_"
   link_type=if($_ -match '\.(exe|zip|bin)$'){'package'}else{'other'}
  }
 })
 $description=if([string]::IsNullOrWhiteSpace([string]$value.notes)){"TennoLedger $Version"}else{[string]$value.notes}
 if($existingRelease){
  $updatePayload=[ordered]@{name="TennoLedger $Version";description=$description}
  $updatePath=Join-Path $tempDir 'release-update.json'
  [IO.File]::WriteAllText($updatePath,($updatePayload|ConvertTo-Json -Depth 4),$utf8NoBom)
  $updated=& curl.exe -sS --fail-with-body -K $curlCfg -X PUT -H 'Content-Type: application/json' --data-binary "@$updatePath" "$apiBase/releases/v$Version"
  if($LASTEXITCODE -ne 0){throw "GitLab release metadata update failed: $updated"}
  foreach($link in $links){
   $linkPath=Join-Path $tempDir 'release-link.json'
   [IO.File]::WriteAllText($linkPath,($link|ConvertTo-Json -Depth 4),$utf8NoBom)
   $linked=& curl.exe -sS --fail-with-body -K $curlCfg -X POST -H 'Content-Type: application/json' --data-binary "@$linkPath" "$apiBase/releases/v$Version/assets/links"
   if($LASTEXITCODE -ne 0){throw "GitLab asset link creation failed for $($link.name): $linked"}
  }
 }else{
  $releasePayload=[ordered]@{
   name="TennoLedger $Version"
   tag_name="v$Version"
   ref=$SourceCommit
   description=$description
   assets=[ordered]@{links=$links}
  }
  $payloadPath=Join-Path $tempDir 'release-payload.json'
  [IO.File]::WriteAllText($payloadPath,($releasePayload|ConvertTo-Json -Depth 6),$utf8NoBom)
  $created=& curl.exe -sS --fail-with-body -K $curlCfg -X POST -H 'Content-Type: application/json' --data-binary "@$payloadPath" "$apiBase/releases"
  if($LASTEXITCODE -ne 0){throw "GitLab release creation failed: $created"}
 }
 Write-Output "Published GitLab release v$Version -> $hostBase/$GitLabProject/-/releases/v$Version"
} finally {
 $token=$null
 if(Test-Path -LiteralPath $tempDir){Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue}
}
