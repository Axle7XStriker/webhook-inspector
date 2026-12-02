#!/bin/sh
set -eu

exec "$@" --port "${PORT:-8000}"
