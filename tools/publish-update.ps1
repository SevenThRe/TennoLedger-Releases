param(
 [Parameter(Mandatory=$true)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
 [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{40}$')][string]$SourceCommit,
 [string]$Directory,
 [switch]$Publish,
 [switch]$SkipGitLab,
 [switch]$ForceVerify,
 [ValidatePattern('^https?://')][string]$GitHubUploadHost='https://uploads.github.com'
)
$ErrorActionPreference='Stop'
$psExe=if(Get-Command pwsh -ErrorAction SilentlyContinue){'pwsh'}else{'powershell'}
. (Join-Path $PSScriptRoot 'import-msvc.ps1')
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$folder=if($Directory){(Resolve-Path -LiteralPath $Directory).Path}else{Join-Path $root "builds/updates/$Version"}
$utf8=[Text.UTF8Encoding]::new($false)
$manifest=Join-Path $folder 'latest.json';$value=[IO.File]::ReadAllText($manifest,$utf8)|ConvertFrom-Json
$repo='SevenThRe/TennoLedger-Releases';$name="TennoLedger_${Version}_x64-setup.exe";$portable="TennoLedger_${Version}_x64-portable.zip"
$expected="https://github.com/$repo/releases/download/v$Version/$name"
if($value.version -ne $Version -or $value.platforms.'windows-x86_64'.url -ne $expected){throw 'Manifest version/destination mismatch'}
$sig=(Get-Content -LiteralPath (Join-Path $folder "$name.sig") -Raw).Trim()
if($sig -ne $value.platforms.'windows-x86_64'.signature){throw 'Manifest and signature sidecar differ'}
$allowed=@($name,"$name.sig",$portable,'latest.json','incremental.json','incremental.json.sig','incremental.bin',"TennoLedger_${Version}_build-resources.zip")
$sumsPath=Join-Path $folder 'SHA256SUMS.txt'
$files=@();foreach($line in Get-Content -LiteralPath $sumsPath){
 if($line -notmatch '^([a-f0-9]{64})  ([A-Za-z0-9_.-]+)$'){throw 'Invalid checksum entry'}
 $hash=$matches[1];$file=$matches[2]
 if($file -notin $allowed -or $file -in $files){throw 'Unexpected or duplicate release asset'}
 if((Get-FileHash -LiteralPath (Join-Path $folder $file) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $hash){throw "Candidate changed: $file"};$files+=$file
}
foreach($required in @($name,"$name.sig",$portable,'latest.json','incremental.json','incremental.json.sig','incremental.bin')){if($required -notin $files){throw "Missing release asset: $required"}}

# Reuse tamper-evident verification receipt written by verify-update.ps1 when SHA256SUMS.txt and embedded pubkey match.
$skipVerify=$false
$receiptPath=Join-Path $folder '.verified.sha256'
if(-not $ForceVerify -and (Test-Path -LiteralPath $receiptPath)){
 try {
  $receipt=[IO.File]::ReadAllText($receiptPath,$utf8)|ConvertFrom-Json
  $tauriConf=Get-Content -LiteralPath (Join-Path $root 'desktop/src-tauri/tauri.conf.json') -Raw -Encoding UTF8|ConvertFrom-Json
  $pubkey=[string]$tauriConf.plugins.updater.pubkey
  $sha256=[Security.Cryptography.SHA256]::Create()
  try {
   $pubkeyHash=([BitConverter]::ToString($sha256.ComputeHash($utf8.GetBytes($pubkey)))).Replace('-','').ToLowerInvariant()
  } finally {$sha256.Dispose()}
  $sumsHash=(Get-FileHash -LiteralPath $sumsPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if($receipt.version -eq $Version -and $receipt.sha256sums -eq $sumsHash -and $receipt.pubkey_sha256 -eq $pubkeyHash){
   $skipVerify=$true
   Write-Output 'Reusing verified receipt (.verified.sha256 matches SHA256SUMS.txt and embedded pubkey).'
  }
 } catch {$skipVerify=$false}
}
if(-not $skipVerify){
 & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'verify-update.ps1') -Manifest $manifest
 if($LASTEXITCODE -ne 0){throw 'Candidate signature verification failed'}
}

function Invoke-Gh {
 param([Parameter(Mandatory=$true)][string[]]$Arguments)
 $prevEap=$ErrorActionPreference
 $ErrorActionPreference='Continue'
 try {
  $raw=& gh @Arguments 2>&1
  $code=$LASTEXITCODE
 } finally {
  $ErrorActionPreference=$prevEap
 }
 $lines=@($raw | ForEach-Object { if($_ -is [Management.Automation.ErrorRecord]){ $_.ToString() } else { [string]$_ } })
 return [pscustomobject]@{ ExitCode=$code; Output=($lines -join "`n").Trim() }
}

function ConvertFrom-PaginatedJson {
 param([string]$JsonText)
 if(-not $JsonText){ return ,@() }
 $parsed=$JsonText | ConvertFrom-Json
 $items=@()
 foreach($entry in @($parsed)){
  if($null -eq $entry){ continue }
  if($entry -is [System.Array]){
   foreach($sub in $entry){ if($null -ne $sub){ $items+=$sub } }
  } else {
   $items+=$entry
  }
 }
 return ,$items
}

function Test-RemoteAssetMatchesLocal {
 param($RemoteAsset, [long]$ExpectedSize, [string]$ExpectedSha256)
 if(-not $RemoteAsset -or $RemoteAsset.state -ne 'uploaded'){ return $false }
 if([long]$RemoteAsset.size -ne $ExpectedSize){ return $false }
 $digestProp=$RemoteAsset.PSObject.Properties['digest']
 if(-not $digestProp -or -not $digestProp.Value){ return $false }
 return (([string]$digestProp.Value).Trim().ToLowerInvariant() -eq "sha256:$ExpectedSha256")
}

$commitRes=Invoke-Gh @('api',"repos/$repo/commits/$SourceCommit",'--jq','.sha')
if($commitRes.ExitCode -ne 0 -or $commitRes.Output -ne $SourceCommit){throw 'Push the reviewed source commit before creating its release'}
$notes=Join-Path $folder 'release-notes.md';[IO.File]::WriteAllText($notes,[string]$value.notes,$utf8)

# Check published release directly by tag so >30 releases never bypass the immutability guard.
$tagRes=Invoke-Gh @('api',"repos/$repo/releases/tags/v$Version")
if($tagRes.ExitCode -eq 0){
 $published=$tagRes.Output|ConvertFrom-Json
 if($published -and -not $published.draft){throw "Release v$Version is already published on GitHub. Assets are never overwritten."}
}elseif($tagRes.Output -notmatch 'HTTP 404|"status"\s*:\s*"404"|"message"\s*:\s*"Not Found"'){
 throw "Failed to inspect GitHub release tag v$Version`: $($tagRes.Output)"
}

function Find-GitHubReleaseByTag {
 param([Parameter(Mandatory=$true)][string]$RepoName,[Parameter(Mandatory=$true)][string]$TagName)
 $releasesRes=Invoke-Gh @('api','--paginate','--slurp',"repos/$RepoName/releases?per_page=100")
 if($releasesRes.ExitCode -ne 0){throw "Failed to list GitHub releases: $($releasesRes.Output)"}
 $existingReleases=ConvertFrom-PaginatedJson $releasesRes.Output
 $found=$existingReleases|Where-Object {$_.tag_name -eq $TagName}|Select-Object -First 1
 if($found){ return $found }
 # GitHub REST /releases can omit or delay draft releases; fall back to GraphQL `gh release view` -> REST `/releases/{id}`.
 $viewRes=Invoke-Gh @('release','view',$TagName,'--repo',$RepoName,'--json','databaseId,isDraft,targetCommitish')
 if($viewRes.ExitCode -eq 0 -and $viewRes.Output){
  $viewed=$viewRes.Output|ConvertFrom-Json
  if($viewed -and $viewed.databaseId){
   $byIdRes=Invoke-Gh @('api',"repos/$RepoName/releases/$($viewed.databaseId)")
   if($byIdRes.ExitCode -eq 0 -and $byIdRes.Output){
    return ($byIdRes.Output|ConvertFrom-Json)
   }
  }
 }
 return $null
}

# Create or resume an unpublished draft release; never modify or overwrite a published release.
$existing=Find-GitHubReleaseByTag -RepoName $repo -TagName "v$Version"
if($existing -and -not $existing.draft){throw "Release v$Version is already published on GitHub. Assets are never overwritten."}
if($existing){
 if($existing.target_commitish -ne $SourceCommit){
  throw "Existing GitHub draft v$Version targets commit '$($existing.target_commitish)', expected '$SourceCommit'. Delete the stale draft before retrying."
 }
 $patchRes=Invoke-Gh @('api','-X','PATCH',"repos/$repo/releases/$($existing.id)",'-f',"name=TennoLedger $Version",'-F',"body=@$notes")
 if($patchRes.ExitCode -ne 0){throw "Failed to update resumed GitHub draft v$Version notes: $($patchRes.Output)"}
}else{
 $createRes=Invoke-Gh @('release','create',"v$Version",'--repo',$repo,'--target',$SourceCommit,'--draft','--title',"TennoLedger $Version",'--notes-file',$notes)
 if($createRes.ExitCode -ne 0){throw "Draft creation failed; inspect existing tag/draft before retrying. Assets are never overwritten. $($createRes.Output)"}
 $existing=Find-GitHubReleaseByTag -RepoName $repo -TagName "v$Version"
 if(-not $existing -or -not $existing.draft){throw "Created draft v$Version could not be located via GitHub API"}
 if($existing.target_commitish -ne $SourceCommit){
  throw "Created GitHub draft v$Version targets commit '$($existing.target_commitish)', expected '$SourceCommit'."
 }
}
$releaseId=$existing.id
$uploadBase=$GitHubUploadHost.TrimEnd('/')

# Upload assets individually via curl HTTP/1.1 with retry + starter-state/digest cleanup for proxy stability.
$uploadNames=@($files)+'SHA256SUMS.txt'
$localHashes=@{}
foreach($assetName in $uploadNames){
 $localHashes[$assetName]=(Get-FileHash -LiteralPath (Join-Path $folder $assetName) -Algorithm SHA256).Hash.ToLowerInvariant()
}
$tokenRes=Invoke-Gh @('auth','token')
if($tokenRes.ExitCode -ne 0 -or -not $tokenRes.Output){throw 'Unable to read GitHub CLI auth token'}
$ghToken=$tokenRes.Output
$curlCfg=Join-Path ([IO.Path]::GetTempPath()) ("gh-release-"+[Guid]::NewGuid().ToString('N')+".cfg")
try {
 [IO.File]::WriteAllText($curlCfg,"header = `"Authorization: Bearer $ghToken`"`n",$utf8)
 foreach($assetName in $uploadNames){
  $assetPath=Join-Path $folder $assetName
  $expectedSize=(Get-Item -LiteralPath $assetPath).Length
  $expectedSha=$localHashes[$assetName]
  $contentType=if($assetName -match '\.zip$'){'application/zip'}elseif($assetName -match '\.json$'){'application/json'}elseif($assetName -match '\.(txt|sig)$'){'text/plain'}else{'application/octet-stream'}
  $uploaded=$false
  for($attempt=1;$attempt -le 4;$attempt++){
   $draftRes=Invoke-Gh @('api',"repos/$repo/releases/$releaseId")
   if($draftRes.ExitCode -ne 0){throw "Failed to inspect GitHub draft release $releaseId`: $($draftRes.Output)"}
   $draftState=$draftRes.Output|ConvertFrom-Json
   foreach($remoteAsset in ($draftState.assets|Where-Object {$_.name -eq $assetName})){
    if(Test-RemoteAssetMatchesLocal -RemoteAsset $remoteAsset -ExpectedSize $expectedSize -ExpectedSha256 $expectedSha){$uploaded=$true;break}
    Write-Output "Removing stale or incomplete draft asset $assetName (id=$($remoteAsset.id), state=$($remoteAsset.state))..."
    $delRes=Invoke-Gh @('api','-X','DELETE',"repos/$repo/releases/assets/$($remoteAsset.id)")
    if($delRes.ExitCode -ne 0){throw "Failed to delete stale draft asset $assetName (id=$($remoteAsset.id)): $($delRes.Output)"}
   }
   if($uploaded){Write-Output "Skipping already uploaded GitHub draft asset (SHA-256 verified): $assetName";break}
   $sizeMB=[Math]::Round($expectedSize/1MB,2)
   Write-Output "Uploading GitHub draft asset: $assetName ($sizeMB MB, attempt $attempt)..."
   & curl.exe --http1.1 -sS --fail-with-body --max-time 1800 -K $curlCfg -H "Content-Type: $contentType" -H "Accept: application/vnd.github+json" --data-binary "@$assetPath" "$uploadBase/repos/$repo/releases/$releaseId/assets?name=$([Uri]::EscapeDataString($assetName))"|Out-Null
   if($LASTEXITCODE -eq 0){$uploaded=$true;break}
   if($attempt -lt 4){Start-Sleep -Seconds (3*$attempt)}
  }
  if(-not $uploaded){throw "Failed to upload GitHub release asset $assetName after 4 attempts; validated draft retained"}
 }
} finally {
 $ghToken=$null
 Remove-Item -LiteralPath $curlCfg -Force -ErrorAction SilentlyContinue
}

# Verify every expected asset is uploaded with exact byte size (and matching digest when reported) before publishing.
$finalRes=Invoke-Gh @('api',"repos/$repo/releases/$releaseId")
if($finalRes.ExitCode -ne 0){throw "Failed to verify GitHub draft release $releaseId`: $($finalRes.Output)"}
$finalDraft=$finalRes.Output|ConvertFrom-Json
foreach($assetName in $uploadNames){
 $expectedSize=(Get-Item -LiteralPath (Join-Path $folder $assetName)).Length
 $expectedSha=$localHashes[$assetName]
 $matched=$finalDraft.assets|Where-Object {$_.name -eq $assetName}|Select-Object -First 1
 if(-not $matched -or $matched.state -ne 'uploaded' -or [long]$matched.size -ne [long]$expectedSize){
  throw "GitHub draft asset verification failed for $assetName"
 }
 $digestProp=$matched.PSObject.Properties['digest']
 if($digestProp -and $digestProp.Value -and (([string]$digestProp.Value).Trim().ToLowerInvariant() -ne "sha256:$expectedSha")){
  throw "GitHub draft asset digest mismatch for $assetName"
 }
}

if($Publish){
 $pubRes=Invoke-Gh @('release','edit',"v$Version",'--repo',$repo,'--draft=false','--latest')
 if($pubRes.ExitCode -ne 0){throw "Publish failed; validated draft retained. $($pubRes.Output)"}
 if(-not $SkipGitLab){
  & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'publish-gitlab-release.ps1') -Version $Version -SourceCommit $SourceCommit -Directory $folder -SkipVerify
  if($LASTEXITCODE -ne 0){throw 'GitHub release published, but GitLab mirror publish failed; retry tools/publish-gitlab-release.ps1 directly.'}
 }
}else{Write-Output 'Verified draft uploaded; updater endpoint is unchanged until publication.'}
