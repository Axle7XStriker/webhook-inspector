.PHONY: help install lint format test dev

help:
	@echo "Available targets:"
	@echo "  install   uv sync — install/update dependencies from pyproject.toml + uv.lock"
	@echo "  lint      ruff check + ruff format --check (read-only)"
	@echo "  format    ruff format + ruff check --fix (mutates files)"
	@echo "  test      pytest -q"
	@echo "  dev       uvicorn app.main:app --reload on http://localhost:8000"

install:
	uv sync

lint:
	uv run ruff check .
	uv run ruff format --check .

format:
	uv run ruff format .
	uv run ruff check --fix .

test:
	uv run pytest -q

dev:
	uv run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
