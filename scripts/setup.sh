#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
case "${1:-}" in
  local)
    root="$HOME/.local/share/yahux/runtime"
    node_bin=$(command -v node)
    ;;
  server)
    test "$(id -u)" = 0 && test "$(uname -s)" = Linux || { echo "Linux root required" >&2; exit 1; }
    for tool in node npm tar systemd-run; do test -x "/usr/bin/$tool"; done
    systemd-run --quiet --wait --pipe --collect -p DynamicUser=yes -p PrivateNetwork=yes -p MemorySwapMax=0 /usr/bin/true
    root=/opt/yahux
    node_bin=/usr/bin/node
    ;;
  *) echo "Usage: sh scripts/setup.sh local|server" >&2; exit 2;;
esac
"$node_bin" -e 'const [major,minor,patch]=process.versions.node.split(".").map(Number);if(major!==24||minor<22||(minor===22&&patch<3))throw Error("Use Node 24.22.3 or newer 24.x")'
test ! -e "$root" || { echo "Existing installation at $root. Stop jobs and move it before installing." >&2; exit 1; }
umask 022
mkdir -p "$(dirname "$root")"
mkdir "$root"
mkdir "$root/bin"
ln -s "$node_bin" "$root/bin/node"
cp runtime-deps/package*.json "$root/"
(cd "$root" && npm ci --ignore-scripts --no-audit --no-fund)
if test "$1" = server; then
  mkdir -m 700 "$root/jobs"
  install -m 755 scripts/ssh-command.sh "$root/ssh-command.sh"
  for file in remote.cjs agent.js background.js runtime.js harness.cjs engine.js npm-cloud.js; do
    install -m 644 "$file" "$root/$file"
  done
fi
echo "Installed in $root"
