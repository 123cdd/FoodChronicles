# Build a portable Windows bundle: dist/ShiJi-<version>-portable-win-x64.zip
# Contents: ShiJi.exe (C# wrapper), node.exe (current runtime), launcher.mjs, server/, public/, package.json, README.md
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-portable.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $pkg.version
$dist = Join-Path $root 'dist'
$zip = Join-Path $dist ("ShiJi-{0}-portable-win-x64.zip" -f $version)

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'csc.exe (.NET Framework 4.x) not found' }

$node = (Get-Command node).Source
if (-not (Test-Path $node)) { throw 'node.exe not found on PATH' }

New-Item -ItemType Directory -Force -Path $dist | Out-Null

$staging = Join-Path ([System.IO.Path]::GetTempPath()) ("shiji-portable-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $staging | Out-Null
try {
  foreach ($item in @('launcher.mjs', 'server', 'public', 'package.json', 'README.md')) {
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) { throw "missing package input: $item" }
    Copy-Item $src (Join-Path $staging $item) -Recurse
  }

  & $csc /nologo /target:winexe /platform:anycpu /optimize+ /codepage:65001 `
    "/out:$staging\ShiJi.exe" `
    /r:System.Windows.Forms.dll /r:System.Drawing.dll `
    (Join-Path $root 'scripts\launcher.cs')
  if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }

  Copy-Item $node (Join-Path $staging 'node.exe')

  Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $zip -Force

  # Self-check: unpack and verify both the raw launcher and the exe wrapper.
  $check = Join-Path ([System.IO.Path]::GetTempPath()) ("shiji-portable-check-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $check | Out-Null
  try {
    Expand-Archive -Path $zip -DestinationPath $check -Force

    $probe = & (Join-Path $check 'node.exe') (Join-Path $check 'launcher.mjs') --dry-run 2>&1
    if ($LASTEXITCODE -ne 0 -or -not ($probe -match '"ok"\s*:\s*true')) {
      Remove-Item $zip -Force
      throw "portable self-check failed (node dry-run): $probe"
    }

    $exeProbe = Start-Process -FilePath (Join-Path $check 'ShiJi.exe') -ArgumentList '--dry-run' -PassThru -Wait -WindowStyle Hidden
    if ($exeProbe.ExitCode -ne 0) {
      Remove-Item $zip -Force
      throw "portable self-check failed (ShiJi.exe exit $($exeProbe.ExitCode))"
    }
  }
  finally {
    Remove-Item $check -Recurse -Force -ErrorAction SilentlyContinue
  }
}
finally {
  Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue
}

$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Output ("built {0} ({1} MB)" -f $zip, $size)
