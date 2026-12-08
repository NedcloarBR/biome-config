#!/usr/bin/env bash
# Loads every published config with the pinned Biome, so an unknown or moved
# rule fails here instead of in the projects that extend it. Also checks that
# each $schema matches the installed Biome version.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
biome="$root/node_modules/.bin/biome"
version="$("$biome" --version | awk '{print $2}')"
configs=$(node -e 'console.log(require("./package.json").files.filter((f) => f.endsWith(".json")).join(" "))')
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cp "$root"/*.json "$work/"
echo 'export const ok = true;' > "$work/probe.ts"

failed=0
for config in $configs; do
	if ! grep -q "schemas/$version/schema.json" "$work/$config"; then
		echo "::error file=$config::\$schema does not point to Biome $version"
		failed=1
	fi
	if ! (cd "$work" && "$biome" check --config-path="$config" probe.ts > /dev/null 2>"$work/err"); then
		echo "::error file=$config::Biome $version rejects $config"
		cat "$work/err"
		failed=1
	fi
done

[ "$failed" -eq 0 ] && echo "All configs load with Biome $version"
exit "$failed"
