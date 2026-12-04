#!/usr/bin/env bash
# build.sh for Linux inside Debian 11, as Cua builds its Linux releases: the library then needs glibc 2.31 at most
# (Debian 11+, Ubuntu 20.04+, RHEL 8+), like the npm one. Needs Docker. Cargo's downloads and the build stay in
# native/cua-driver/.build, so a CI cache of that folder makes the next build quick.
#
#   native/cua-driver/build-linux.sh [out]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
out=$(mkdir -p "${1:-$here/.build/out}" && cd "${1:-$here/.build/out}" && pwd)
mkdir -p "$here/.build/cargo" "$here/.build/rustup"
docker run --rm -v "$repo:$repo" -v "$out:$out" -w "$repo" \
  -e CARGO_HOME="$here/.build/cargo" -e RUSTUP_HOME="$here/.build/rustup" -e PATH="$here/.build/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
  -e EXTRA_PATCH_SCRIPT="${EXTRA_PATCH_SCRIPT:-}" -e OUT="$out" -e HOST_ID="$(id -u):$(id -g)" \
  debian:11 bash -euo pipefail -c '
    # the same frozen Debian snapshot as the release build of Cua
    cat > /etc/apt/sources.list <<EOF
deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] http://snapshot.debian.org/archive/debian/20260901T000000Z/ bullseye main
deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] http://snapshot.debian.org/archive/debian/20260901T000000Z/ bullseye-updates main
deb [check-valid-until=no signed-by=/usr/share/keyrings/debian-archive-keyring.gpg] http://snapshot.debian.org/archive/debian-security/20260901T000000Z/ bullseye-security main
EOF
    apt-get -o Dir::Etc::sourceparts=- -o Acquire::Retries=5 -qq update
    apt-get -o Dir::Etc::sourceparts=- -o Acquire::Retries=5 -qq install -y --no-install-recommends \
      git ca-certificates curl perl build-essential pkg-config \
      libx11-dev libxi-dev libxtst-dev libxext-dev libwayland-dev libxkbcommon-dev >/dev/null
    git config --global --add safe.directory "*"
    status=0
    native/cua-driver/build.sh "$OUT" || status=$?
    chown -R "$HOST_ID" native/cua-driver/.build "$OUT"
    exit $status'
