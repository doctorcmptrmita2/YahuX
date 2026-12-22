#!/bin/sh
# Use only with an SSH authorized_keys restrict,command= rule.
set -eu
set -f
set -- ${SSH_ORIGINAL_COMMAND:-}
test "$#" = 4
test "$1" = /usr/bin/node
test "$2" = /opt/yahux/remote.cjs
case "$3" in submit|status|clean|mobile) ;; *) exit 1;; esac
case "$4" in *[!a-f0-9]*) exit 1;; esac
test "${#4}" = 32
exec /usr/bin/node /opt/yahux/remote.cjs "$3" "$4"
