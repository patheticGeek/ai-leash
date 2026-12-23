#!/usr/bin/env bash
# Assembles ai-leash-bin.tar.gz: the prebuilt binary, the bundled ACP
# adapters (Tauri resources), desktop file, icons, license, version, and PKGBUILD,
# all sitting flat next to each other so `makepkg` needs no network access.
# Run from the repo root after `pnpm --filter @ai-leash/desktop tauri build
# --bundles deb`; writes ai-leash-bin.tar.gz to $PWD.
set -euo pipefail

deb=$(ls apps/desktop/src-tauri/target/release/bundle/deb/*.deb)

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT

bsdtar -C "$workdir" -xf "$deb" control.tar.gz data.tar.gz
mkdir "$workdir/extracted"
bsdtar -C "$workdir/extracted" -xf "$workdir/data.tar.gz" ./usr

out="$workdir/ai-leash-bin"
mkdir "$out"
install -Dm755 "$workdir/extracted/usr/bin/ai-leash" "$out/ai-leash"
for adapter in acp-claude.js acp-copilot.js; do
  install -Dm644 "$workdir/extracted/usr/lib/AI Leash/adapters/$adapter" "$out/$adapter"
done
install -Dm644 packaging/arch-bin/ai-leash.desktop "$out/ai-leash.desktop"
install -Dm644 packaging/arch-bin/ai-leash-bin.install "$out/ai-leash-bin.install"
install -Dm644 "$workdir/extracted/usr/share/icons/hicolor/32x32/apps/ai-leash.png" "$out/ai-leash-32.png"
install -Dm644 "$workdir/extracted/usr/share/icons/hicolor/64x64/apps/ai-leash.png" "$out/ai-leash-64.png"
install -Dm644 "$workdir/extracted/usr/share/icons/hicolor/128x128/apps/ai-leash.png" "$out/ai-leash-128.png"
install -Dm644 "$workdir/extracted/usr/share/icons/hicolor/256x256@2/apps/ai-leash.png" "$out/ai-leash-256.png"
install -Dm644 LICENSE "$out/LICENSE"
install -Dm644 packaging/arch-bin/PKGBUILD "$out/PKGBUILD"

# What the PKGBUILD's pkgver() prints: the deb's own version.
version=$(bsdtar -xOf "$workdir/control.tar.gz" '*control' | sed -n 's/^Version: //p')
[ -n "$version" ] || { echo "No Version in $deb" >&2; exit 1; }
echo "$version" > "$out/VERSION"

tar -C "$workdir" -czf ai-leash-bin.tar.gz ai-leash-bin
