@echo off
setlocal
cd /d "%~dp0"
echo Use your dedicated Cloudinary staging account. Product photos are public catalogue images.
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; foreach($name in @('CLOUDINARY_CLOUD_NAME','CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET')) { if (-not [Environment]::GetEnvironmentVariable($name,'Process')) { $v=Read-Host $name -AsSecureString; try { [Environment]::SetEnvironmentVariable($name,([System.Net.NetworkCredential]::new('',$v)).Password,'Process') } finally { $v.Dispose() } } }; $env:LOOP_PREVIEW_CLOUDINARY='1'; npm.cmd run preview:staging; exit $LASTEXITCODE"
if errorlevel 1 pause
