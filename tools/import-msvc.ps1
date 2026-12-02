$ErrorActionPreference='Stop'
if(-not $env:VSCMD_VER){
 $pf86=${env:ProgramFiles(x86)}
 if(-not $pf86){throw 'Visual Studio Installer / C++ Build Tools is required'}
 $locator=Join-Path $pf86 'Microsoft Visual Studio/Installer/vswhere.exe'
 if(-not(Test-Path -LiteralPath $locator)){throw 'Visual Studio Installer / C++ Build Tools is required'}
 $installRaw=& $locator -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
 if($LASTEXITCODE -ne 0){throw 'Visual Studio Locator (vswhere.exe) failed.'}
 $install=([string]($installRaw -join "`n")).Trim()
 if(-not $install){throw 'Visual Studio C++ Build Tools not found.'}
 $vsdev=Join-Path $install 'Common7/Tools/VsDevCmd.bat'
 if(-not(Test-Path -LiteralPath $vsdev)){throw 'Visual Studio developer environment missing.'}
 $variables=& cmd.exe /d /c ('call "'+$vsdev+'" -arch=x64 -host_arch=x64 >nul && set')
 if($LASTEXITCODE -ne 0){throw 'Visual Studio developer environment failed.'}
 foreach($line in $variables){if($line -match '^([^=]+)=(.*)$'){[Environment]::SetEnvironmentVariable($matches[1],$matches[2],'Process')}}
}
