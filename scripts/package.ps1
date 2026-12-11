# Build dist/ShiJi-<version>-win.zip from the minimal runnable file set.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\package.ps1
$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $pkg.version
$dist = Join-Path $root 'dist'
$zip = Join-Path $dist ("ShiJi-{0}-win.zip" -f $version)

New-Item -ItemType Directory -Force -Path $dist | Out-Null

$staging = Join-Path ([System.IO.Path]::GetTempPath()) ("shiji-pkg-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $staging | Out-Null
try {
  foreach ($item in @('launcher.mjs', 'server', 'public', 'package.json', 'README.md')) {
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) { throw "missing package input: $item" }
    Copy-Item $src (Join-Path $staging $item) -Recurse
  }
  Compress-Archive -Path (Join-Path $staging '*') -DestinationPath $zip -Force

  # Self-check: unpack to a temp dir and run the launcher dry-run.
  $check = Join-Path ([System.IO.Path]::GetTempPath()) ("shiji-check-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $check | Out-Null
  try {
    Expand-Archive -Path $zip -DestinationPath $check -Force
    $probe = & node (Join-Path $check 'launcher.mjs') --dry-run 2>&1
    if ($LASTEXITCODE -ne 0 -or -not ($probe -match '"ok"\s*:\s*true')) {
      Remove-Item $zip -Force
      throw "package self-check failed: $probe"
    }
  }
  finally {
    Remove-Item $check -Recurse -Force -ErrorAction SilentlyContinue
  }
}
finally {
  Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue
}

$size = [math]::Round((Get-Item $zip).Length / 1KB, 1)
Write-Output ("built {0} ({1} KB)" -f $zip, $size)
