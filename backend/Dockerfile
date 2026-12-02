# syntax=docker/dockerfile:1.7
FROM python:3.12-slim-trixie

COPY --from=ghcr.io/astral-sh/uv:0.13.7 /uv /usr/local/bin/uv

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_PYTHON_DOWNLOADS=never \
    PATH="/app/.venv/bin:$PATH" \
    DATABASE_URL=sqlite+aiosqlite:////data/webhook-inspector.db \
    CLEANUP_INTERVAL_SECONDS=86400

WORKDIR /app
RUN useradd --system --user-group --no-create-home --uid 10001 localuser \
    && if ! command -v setpriv >/dev/null; then \
        apt-get update \
        && apt-get install -y --no-install-recommends util-linux \
        && rm -rf /var/lib/apt/lists/*; \
    fi

COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-install-project --no-dev --no-cache \
    && python -c "import sqlite3; sqlite3.connect(':memory:').execute(\"SELECT jsonb('{}')\")"

COPY app/ app/
COPY docker-entrypoint.sh /usr/local/bin/webhook-inspector-start
ENTRYPOINT ["/bin/sh", "/usr/local/bin/webhook-inspector-start"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--workers", "1", "--no-access-log"]
