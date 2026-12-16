#!/bin/bash
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
tools="$(realpath "${1:?Provide the directory with fnpack and official Node Linux archives}")"
output="$(realpath -m "${2:?Provide an output directory}")"
dist="$(realpath "${FNOS_DIST_DIR:-$repo/dist}")"
appname="$(sed -n 's/^appname=//p' "$repo/packaging/fnos/manifest")"
version="$(sed -n 's/^version=//p' "$repo/packaging/fnos/manifest")"
gateway="/app/${appname//./-}"
if ! grep -Fq "src=\"$gateway/assets/" "$dist/index.html"; then
    echo "Build the frontend with npm run build -- --base $gateway/ first." >&2
    exit 1
fi
mkdir -p "$output"
node_version=v24.24.0
fnpack="$tools/fnpack-1.3.4"

cd "$tools"
grep -E "node-$node_version-linux-(x64|arm64)\.tar\.xz$" SHASUMS256.txt | sha256sum -c -
stage="$(mktemp -d /tmp/xun-fpk.XXXXXX)"
trap 'rm -rf -- "$stage"' EXIT

tar -xJf "$tools/node-$node_version-linux-x64.tar.xz" -C "$stage"
linux_node="$stage/node-$node_version-linux-x64"
export PATH="$linux_node/bin:$PATH"
mkdir "$stage/dependencies"
cp "$repo/server/package.json" "$repo/server/package-lock.json" "$stage/dependencies/"
(cd "$stage/dependencies" && npm ci --omit=dev --ignore-scripts)
if find "$stage/dependencies/node_modules" -name '*.node' -print -quit | grep -q .; then
    echo 'Architecture-specific npm modules need to be built per architecture.' >&2
    exit 1
fi

signing=(--nosign)
suffix=unsigned
if [ -n "${FNOS_SIGN_KEY:-}" ] || [ -n "${FNOS_SIGN_CERT:-}" ]; then
    signing=(--key "$(realpath "${FNOS_SIGN_KEY:?}")" --cert "$(realpath "${FNOS_SIGN_CERT:?}")")
    suffix=signed
fi

tar -xJf "$tools/node-$node_version-linux-arm64.tar.xz" -C "$stage" \
    "node-$node_version-linux-arm64/bin/node" "node-$node_version-linux-arm64/LICENSE"

for arch in x86 arm; do
    node_arch=x64
    if [ "$arch" = arm ]; then node_arch=arm64; fi
    cd "$stage"
    mkdir "$arch"
    cd "$arch"
    "$fnpack" create "$appname"
    cd "$appname"
    sed "s/^platform=.*/platform=$arch/" "$repo/packaging/fnos/manifest" > manifest
    printf '{}\n' > config/resource
    find app -name .DS_Store -delete
    cp "$repo/packaging/fnos/ui-config" app/ui/config
    cp "$repo/packaging/fnos/ICON.PNG" ICON.PNG
    cp "$repo/public/site-icon.png" ICON_256.PNG
    cp ICON.PNG app/ui/images/icon_64.png
    cp ICON_256.PNG app/ui/images/icon_256.png
    install -m 755 "$repo/packaging/fnos/main" cmd/main
    install -m 755 "$repo/packaging/fnos/uninstall_callback" cmd/uninstall_callback
    install -m 644 "$repo/packaging/fnos/wizard/uninstall" wizard/uninstall
    for hook in upgrade_init uninstall_init; do
        printf '%s\n' '#!/bin/bash' 'exec "$(dirname "$0")/main" stop' > "cmd/$hook"
    done
    chmod 755 cmd/*

    mkdir -p app/server app/runtime
    cp -R "$dist" app/dist
    cp "$repo/server/index.js" "$repo/server/pe.js" "$repo/server/package.json" app/server/
    cp -a "$stage/dependencies/node_modules" app/server/
    install -m 755 "$stage/node-$node_version-linux-$node_arch/bin/node" app/runtime/node
    cp "$stage/node-$node_version-linux-$node_arch/LICENSE" app/runtime/LICENSE

    "$fnpack" build "${signing[@]}"
    cp "$appname.fpk" "$output/qinmo-market-$version-$arch-$suffix.fpk"
done
