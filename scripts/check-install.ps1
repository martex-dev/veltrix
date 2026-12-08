# Installs release/installer/Veltrix-Setup.exe silently and checks that every file and both shortcuts arrived.
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot '..\release\installer'
$app = Join-Path $env:LOCALAPPDATA 'Programs\veltrix'
$p = Start-Process (Join-Path $out 'Veltrix-Setup.exe') -ArgumentList '/S' -PassThru
if (-not $p.WaitForExit(240000)) { throw 'the installer did not finish' }
if ($p.ExitCode -ne 0) { throw "the installer ended with code $($p.ExitCode)" }

$bad = @()
$from = (Resolve-Path (Join-Path $out 'win-unpacked')).Path
foreach ($f in Get-ChildItem $from -Recurse -File) {
  $to = Join-Path $app $f.FullName.Substring($from.Length + 1)
  if (-not (Test-Path $to)) { $bad += "missing: $to" }
  elseif ((Get-Item $to).Length -ne $f.Length) { $bad += "different size: $to" }
}
foreach ($l in @((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Veltrix.lnk'), (Join-Path ([Environment]::GetFolderPath('Programs')) 'Veltrix.lnk'))) {
  if (-not (Test-Path $l)) { $bad += "missing shortcut: $l" }
}
if ($bad) { $bad | Write-Host; throw "$($bad.Count) problems" }
Write-Host 'every file and both shortcuts are there'
