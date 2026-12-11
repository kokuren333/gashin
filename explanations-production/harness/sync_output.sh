#!/bin/sh
# Template: sync explanation output from your generation host.
# Set GASHIN_REMOTE (user@host) and adapt paths; no credentials are stored here.
set -eu
: "${GASHIN_REMOTE:?set GASHIN_REMOTE=user@host}"
scp "$GASHIN_REMOTE:/tmp/gashin-explain-output.tgz" /tmp/
