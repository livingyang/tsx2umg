# Makes the repo-root plugin visible to the Host project without copying source.
#
# UE only scans <ProjectDir>/Plugins, but the plugin lives at the repository root (shared by any
# consuming project). A junction on Windows / symlink on Unix bridges the two. Re-run after a
# fresh clone; the junction itself is gitignored.

param(
	[string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$plugin = Join-Path $RepoRoot 'Plugins\TSX2UMG'
$link = Join-Path $RepoRoot 'Host\Plugins\TSX2UMG'

if (-not (Test-Path $plugin)) { throw "plugin not found: $plugin" }
New-Item -ItemType Directory -Force (Split-Path $link) | Out-Null

if (Test-Path $link) {
	Write-Host "already linked: $link"
	exit 0
}

New-Item -ItemType Junction -Path $link -Target $plugin | Out-Null
Write-Host "linked: $link -> $plugin"
