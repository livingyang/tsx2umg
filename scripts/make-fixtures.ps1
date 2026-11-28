# Generates local fixtures for trying the pipeline: a gradient PNG and a TTF copied from the
# system font directory. Nothing here is committed — real fonts have no redistribution right.
#
#   pwsh scripts/make-fixtures.ps1
#   $env:TSX2UMG_FONT = 'C:\path\to\your.ttf'   # optional, overrides the system Arial
#
# Output: build/art/bg.png, build/art/title.ttf, build/assets.json

param(
	[string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$art = Join-Path $RepoRoot 'build\art'
New-Item -ItemType Directory -Force $art | Out-Null

Add-Type -AssemblyName System.Drawing
$size = 256
$bitmap = New-Object System.Drawing.Bitmap $size, $size
for ($y = 0; $y -lt $size; $y++) {
	$t = $y / ($size - 1)
	$r = [int](0x2D + (0x0B - 0x2D) * $t)
	$g = [int](0x6C + (0x3A - 0x6C) * $t)
	$b = [int](0xDF + (0x8A - 0xDF) * $t)
	for ($x = 0; $x -lt $size; $x++) { $bitmap.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(255, $r, $g, $b)) }
}
$bitmap.Save((Join-Path $art 'bg.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()

# Nine-slice card: a white rounded rectangle on transparent, 64x64 with a 16px corner radius.
# White on purpose — the brush tints it, so one asset serves every colour (see examples/nine-slice).
$nsSize = 64
$nsRadius = 16
$nsBitmap = New-Object System.Drawing.Bitmap $nsSize, $nsSize
$nsGraphics = [System.Drawing.Graphics]::FromImage($nsBitmap)
$nsGraphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$nsGraphics.Clear([System.Drawing.Color]::Transparent)
$nsPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$diameter = 2 * $nsRadius
$nsPath.AddArc(0, 0, $diameter, $diameter, 180, 90)
$nsPath.AddArc($nsSize - $diameter, 0, $diameter, $diameter, 270, 90)
$nsPath.AddArc($nsSize - $diameter, $nsSize - $diameter, $diameter, $diameter, 0, 90)
$nsPath.AddArc(0, $nsSize - $diameter, $diameter, $diameter, 90, 90)
$nsPath.CloseFigure()
$nsGraphics.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)), $nsPath)
$nsBitmap.Save((Join-Path $art 'nine-slice.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$nsGraphics.Dispose()
$nsBitmap.Dispose()

$font = if ($env:TSX2UMG_FONT) { $env:TSX2UMG_FONT } else { Join-Path $env:WINDIR 'Fonts\arial.ttf' }
if (-not (Test-Path $font)) { throw "no font found; set TSX2UMG_FONT to a .ttf" }
Copy-Item $font (Join-Path $art 'title.ttf') -Force

@'
{
  "schema": "tsx2umg-assets/1",
  "assets": [
    { "name": "T_Bg", "type": "image", "src": "art/bg.png" },
    { "name": "T_Card", "type": "image", "src": "art/nine-slice.png" },
    { "name": "F_Title", "type": "font", "src": "art/title.ttf" }
  ]
}
'@ | Set-Content (Join-Path $RepoRoot 'build\assets.json') -Encoding utf8

Write-Host "fixtures ready: $art"
