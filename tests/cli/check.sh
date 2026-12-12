#!/bin/sh
# Run from the checkout after both locked installs. Use a fresh release directory.
set -eu
mkdir -p output
run=$(mktemp -d "$PWD/output/cli-check.XXXXXX")
mkdir "$run/home" "$run/tmp"
export TMPDIR="$run/tmp" npm_config_offline=true npm_config_audit=false npm_config_fund=false

env -i PATH="$PATH" HOME="$run/home" PASEO_HOME="$run/home/paseo" TMPDIR="$TMPDIR" \
  tests/cli/node_modules/.bin/paseo --version > "$run/version"
grep -Fx '0.21.1' "$run/version"
npm ls --all > "$run/project-tree"
npm ls --prefix tests/cli --all > "$run/cli-tree"

# prepack runs the build, legacy SDK type check and reader tests.
npm pack --pack-destination "$run"
node --import tsx tests/paseo.mjs
tar -xzf "$run"/paseo-office-preview-*.tgz -C "$run"
release="$run/package"
{
  git ls-files -- LICENSE README.md OVERVIEW.md package.json npm-shrinkwrap.json \
    paseo-plugin.json index.client.tsx index.server.ts scripts/build.mjs client server shared
  printf '%s\n' server/generated/reader-source.ts server/generated/THIRD_PARTY_NOTICES.txt
} | sort > "$run/expected"
(cd "$release" && find . ! -type d -print) | sed 's|^./||' | sort > "$run/files"
diff -u "$run/expected" "$run/files"
for file in server/generated/reader-source.ts server/generated/THIRD_PARTY_NOTICES.txt; do
  cmp "$file" "$release/$file"
done
(
  cd "$release"
  npm ci --omit=dev --ignore-scripts
  npm run build
)
for file in server/generated/reader-source.ts server/generated/THIRD_PARTY_NOTICES.txt; do
  cmp "$file" "$release/$file"
done
node --import tsx tests/paseo.mjs "$release"
echo "Verified source and rebuilt archive in $run"
