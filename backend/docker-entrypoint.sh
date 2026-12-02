#!/bin/sh
set -eu

data_dir=/data
if [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ] && [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "$data_dir" ]; then
    echo "Mount the Railway SQLite volume at $data_dir." >&2
    exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
    mkdir -p "$data_dir"
    chown localuser:localuser "$data_dir"
    exec setpriv --reuid=localuser --regid=localuser --init-groups --no-new-privs \
        "$@" --port "${PORT:-8000}"
fi

exec "$@" --port "${PORT:-8000}"
