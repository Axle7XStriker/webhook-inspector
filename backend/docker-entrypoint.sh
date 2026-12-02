#!/bin/sh
set -eu

data_dir=/data
if [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ] && [ "${RAILWAY_VOLUME_MOUNT_PATH:-}" != "$data_dir" ]; then
    echo "Mount the Railway SQLite volume at $data_dir." >&2
    exit 1
fi

if [ -n "${RAILWAY_ENVIRONMENT_ID:-}" ]; then
    python - "$data_dir" <<'PYTHON'
import sys
from pathlib import Path

from sqlalchemy.engine import make_url

from app.settings import get_settings

mount = Path(sys.argv[1]).resolve()
url = make_url(get_settings().database_url)
database = Path(url.database or "")
if (
    url.drivername != "sqlite+aiosqlite"
    or url.query
    or not database.is_absolute()
    or mount not in database.resolve().parents
):
    sys.exit("Set DATABASE_URL to an absolute SQLite file inside the Railway volume.")
PYTHON
fi

if [ "$(id -u)" -eq 0 ]; then
    mkdir -p "$data_dir"
    chown localuser:localuser "$data_dir"
    exec setpriv --reuid=localuser --regid=localuser --init-groups --no-new-privs \
        "$@" --port "${PORT:-8000}"
fi

exec "$@" --port "${PORT:-8000}"
