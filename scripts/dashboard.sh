#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root=${1:-/opt/yahux}
case "$root" in /opt/yahux|/opt/yahux-070) ;; *) exit 1;; esac
test "$(id -u)" = 0
test -d "$root/jobs"
umask 022
if ! id yahux-web >/dev/null 2>&1; then useradd -r -M -s /usr/sbin/nologin -U yahux-web; fi
install -d -m 755 "$root/dashboard"
install -d -m 700 "$root/jobs/dashboard" "$root/jobs/dashboard/projects" "$root/jobs/dashboard/history"
for f in dashboard/*.cjs dashboard/*.js dashboard/*.css dashboard/*.html;do
 install -m 644 "$f" "$root/dashboard/"
done
install -m 644 snapshot.js "$root/snapshot.js"
install -m 644 remote.cjs "$root/remote.cjs"
if ! test -f "$root/jobs/dashboard/token";then
 (umask 077; /usr/bin/node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" >"$root/jobs/dashboard/token")
fi
cat >/etc/systemd/system/yahux-bridge.service <<UNIT
[Unit]
Description=YahuX local job bridge
[Service]
Group=yahux-web
RuntimeDirectory=yahux-bridge
RuntimeDirectoryMode=0750
ExecStart=/usr/bin/node $root/dashboard/bridge.cjs
LimitCORE=0
MemorySwapMax=0
Restart=on-failure
UMask=0007
[Install]
WantedBy=multi-user.target
UNIT
cat >/etc/systemd/system/yahux-web.service <<UNIT
[Unit]
Description=YahuX Cloud Dashboard on loopback
After=yahux-bridge.service
Requires=yahux-bridge.service
[Service]
User=yahux-web
Group=yahux-web
LoadCredential=token:$root/jobs/dashboard/token
ExecStart=/usr/bin/node $root/dashboard/server.cjs
Restart=on-failure
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
PrivateDevices=yes
ProtectProc=invisible
CapabilityBoundingSet=
RestrictAddressFamilies=AF_UNIX AF_INET
IPAddressDeny=any
IPAddressAllow=localhost
LimitCORE=0
MemorySwapMax=0
MemoryMax=256M
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable yahux-bridge yahux-web
systemctl restart yahux-bridge yahux-web
