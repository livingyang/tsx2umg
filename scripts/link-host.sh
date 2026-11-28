#!/usr/bin/env sh
# Makes the repo-root plugin visible to the Host project without copying source.
# UE only scans <ProjectDir>/Plugins; the plugin lives at the repository root.
set -eu

repo_root=$(cd "$(dirname "$0")/.." && pwd)
plugin="$repo_root/Plugins/TSX2UMG"
link="$repo_root/Host/Plugins/TSX2UMG"

[ -d "$plugin" ] || { echo "plugin not found: $plugin" >&2; exit 1; }
mkdir -p "$(dirname "$link")"

if [ -e "$link" ]; then
	echo "already linked: $link"
	exit 0
fi

ln -s "$plugin" "$link"
echo "linked: $link -> $plugin"
