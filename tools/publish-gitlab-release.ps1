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
$utf8NoBom=[Text.UTF8Encoding]::new($false)
$manifest=Join-Path $folder 'latest.json'
$value=[IO.File]::ReadAllText($manifest,$utf8NoBom)|ConvertFrom-Json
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

function Format-Rfc3339PubDate {
 param($RawPubDate)
 if($RawPubDate -is [DateTimeOffset]){
  return $RawPubDate.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ',[Globalization.CultureInfo]::InvariantCulture)
 }
 if($RawPubDate -is [DateTime]){
  $utc=if($RawPubDate.Kind -eq [DateTimeKind]::Unspecified){[DateTime]::SpecifyKind($RawPubDate,[DateTimeKind]::Utc)}else{$RawPubDate.ToUniversalTime()}
  return $utc.ToString('yyyy-MM-ddTHH:mm:ss.fffZ',[Globalization.CultureInfo]::InvariantCulture)
 }
 $text=([string]$RawPubDate).Trim()
 if($text -notmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$'){
  throw "Manifest pub_date is not valid RFC3339: $text"
 }
 $parsed=[DateTimeOffset]::MinValue
 if(-not [DateTimeOffset]::TryParse($text,[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::RoundtripKind,[ref]$parsed)){
  throw "Manifest pub_date is not parseable RFC3339: $text"
 }
 return $text
}

function Invoke-GitLabCurl {
 param(
  [Parameter(Mandatory=$true)][string[]]$Arguments,
  [int]$MaxAttempts=5,
  [switch]$ReturnStatusCode
 )
 for($attempt=1;$attempt -le $MaxAttempts;$attempt++){
  $output=& curl.exe --http1.1 @Arguments
  $exit=$LASTEXITCODE
  if($ReturnStatusCode){
   $code=([string]($output -join '')).Trim()
   if($exit -eq 0 -and $code -match '^\d{3}$' -and $code -ne '000' -and -not ($code -match '^5\d\d$' -or $code -eq '429')){
    return $code
   }
  }elseif($exit -eq 0){
   return ($output -join "`n")
  }
  if($attempt -lt $MaxAttempts){Start-Sleep -Seconds ([Math]::Min(12,2*$attempt))}
 }
 if($ReturnStatusCode){return '000'}
 throw "GitLab request failed after $MaxAttempts attempts: $($output -join ' ')"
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
 [IO.File]::WriteAllText($curlCfg,"header = `"PRIVATE-TOKEN: $token`"`n",$utf8NoBom)

 # 1. Verify commit exists on GitLab remote
 $commitJson=Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,"$apiBase/repository/commits/$SourceCommit")
 $remoteCommit=($commitJson|ConvertFrom-Json).id
 if($remoteCommit -ne $SourceCommit){throw "GitLab commit mismatch: expected $SourceCommit, got $remoteCommit"}

 # 2. Inspect existing GitLab release; allow resumable link attachment for matching URLs, fail closed on conflicts
 $uploadList=@($files)+'SHA256SUMS.txt'
 $expectedLinkUrls=@{}
 foreach($asset in $uploadList){$expectedLinkUrls[$asset]="$pkgBase/$asset"}
 $existingPath=Join-Path $tempDir 'existing-release.json'
 $existingCode=Invoke-GitLabCurl -ReturnStatusCode -Arguments @('-sS','-o',$existingPath,'-w','%{http_code}','-K',$curlCfg,"$apiBase/releases/v$Version")
 $existingRelease=$null
 $existingLinksByName=@{}
 if($existingCode -eq '200'){
  $existingRelease=[IO.File]::ReadAllText($existingPath,$utf8NoBom)|ConvertFrom-Json
  if($existingRelease.commit -and $existingRelease.commit.id -and $existingRelease.commit.id -ne $SourceCommit){
   throw "GitLab release v$Version targets commit $($existingRelease.commit.id), expected $SourceCommit"
  }
  $existingLinks=@()
  if($existingRelease.assets -and $null -ne $existingRelease.assets.links){
   $existingLinks=@($existingRelease.assets.links)
  }
  foreach($existingLink in $existingLinks){
   if($null -eq $existingLink){ continue }
   $linkName=[string]$existingLink.name
   $linkUrl=[string]$existingLink.url
   if(-not $expectedLinkUrls.ContainsKey($linkName) -or $linkUrl -ne $expectedLinkUrls[$linkName] -or $existingLinksByName.ContainsKey($linkName)){
    throw "GitLab release v$Version has conflicting asset link '$linkName' ($linkUrl); assets are never overwritten."
   }
   $existingLinksByName[$linkName]=$linkUrl
  }
  Write-Output "GitLab release v$Version exists with $($existingLinksByName.Count) matching asset link(s); resuming missing assets/links..."
 }elseif($existingCode -ne '404'){throw "Failed to inspect GitLab release v$Version (HTTP $existingCode)"}

 # 3. Build GitLab-targeted latest.json (identical version, notes, RFC3339 pub_date, and minisign signature; GitLab installer URL)
 $gitlabLatestPath=Join-Path $tempDir 'latest.json'
 $gitlabInstallerUrl="$pkgBase/$name"
 $gitlabManifest=[ordered]@{
  version=$value.version
  notes=[string]$value.notes
  pub_date=(Format-Rfc3339PubDate $value.pub_date)
  platforms=[ordered]@{
   'windows-x86_64'=[ordered]@{
    url=$gitlabInstallerUrl
    signature=$sig
   }
  }
 }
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
 try {
  $pkgsJson=Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,"$apiBase/packages?package_name=tennoledger&package_version=$Version&package_type=generic")
  if($pkgsJson){
   $matchedPkg=($pkgsJson|ConvertFrom-Json)|Where-Object {$_.name -eq 'tennoledger' -and $_.version -eq $Version}|Select-Object -First 1
   if($matchedPkg){
    $pkgFilesJson=Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,"$apiBase/packages/$($matchedPkg.id)/package_files?per_page=100")
    if($pkgFilesJson){
     ($pkgFilesJson|ConvertFrom-Json)|ForEach-Object {
      if($_.file_name -and $_.file_sha256){$uploadedHashes[$_.file_name]=[string]$_.file_sha256.ToLowerInvariant()}
     }
    }
   }
  }
 } catch {}

 foreach($asset in $uploadList){
  $sourcePath=if($asset -eq 'latest.json'){$gitlabLatestPath}elseif($asset -eq 'SHA256SUMS.txt'){$gitlabSumsPath}else{Join-Path $folder $asset}
  $expectedSha=(Get-FileHash -LiteralPath $sourcePath -Algorithm SHA256).Hash.ToLowerInvariant()
  if($uploadedHashes.ContainsKey($asset) -and $uploadedHashes[$asset] -eq $expectedSha){
   Write-Output "Skipping already uploaded GitLab Generic Package asset (SHA-256 verified): $asset"
   continue
  }
  $sizeMB=[Math]::Round((Get-Item -LiteralPath $sourcePath).Length/1MB,2)
  Write-Output "Uploading to GitLab Generic Package: $asset ($sizeMB MB)..."
  Invoke-GitLabCurl -MaxAttempts 4 -Arguments @('-sS','--fail-with-body','--max-time','1800','-K',$curlCfg,'-X','PUT','--upload-file',$sourcePath,"$pkgBase/$asset")|Out-Null
 }

 # 4b. Ensure git tag v$Version exists on GitLab pointing to $SourceCommit
 $tagPath=Join-Path $tempDir 'existing-tag.json'
 $tagCode=Invoke-GitLabCurl -ReturnStatusCode -Arguments @('-sS','-o',$tagPath,'-w','%{http_code}','-K',$curlCfg,"$apiBase/repository/tags/v$Version")
 if($tagCode -eq '404'){
  Write-Output "Creating GitLab tag v$Version at $SourceCommit..."
  $tagPayload=[ordered]@{tag_name="v$Version";ref=$SourceCommit}
  $tagPayloadPath=Join-Path $tempDir 'tag-payload.json'
  [IO.File]::WriteAllText($tagPayloadPath,($tagPayload|ConvertTo-Json -Depth 3),$utf8NoBom)
  Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,'-X','POST','-H','Content-Type: application/json','--data-binary',"@$tagPayloadPath","$apiBase/repository/tags")|Out-Null
 }elseif($tagCode -eq '200'){
  $existingTag=[IO.File]::ReadAllText($tagPath,$utf8NoBom)|ConvertFrom-Json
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
  Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,'-X','PUT','-H','Content-Type: application/json','--data-binary',"@$updatePath","$apiBase/releases/v$Version")|Out-Null
  foreach($link in $links){
   if($existingLinksByName.ContainsKey($link.name) -and $existingLinksByName[$link.name] -eq $link.url){
    Write-Output "Skipping already attached GitLab release link: $($link.name)"
    continue
   }
   $linkPath=Join-Path $tempDir 'release-link.json'
   [IO.File]::WriteAllText($linkPath,($link|ConvertTo-Json -Depth 4),$utf8NoBom)
   Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,'-X','POST','-H','Content-Type: application/json','--data-binary',"@$linkPath","$apiBase/releases/v$Version/assets/links")|Out-Null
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
  Invoke-GitLabCurl -Arguments @('-sS','--fail-with-body','-K',$curlCfg,'-X','POST','-H','Content-Type: application/json','--data-binary',"@$payloadPath","$apiBase/releases")|Out-Null
 }
 Write-Output "Published GitLab release v$Version -> $hostBase/$GitLabProject/-/releases/v$Version"
} finally {
 $token=$null
 if(Test-Path -LiteralPath $tempDir){Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue}
}
