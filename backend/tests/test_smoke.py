def test_app_imports() -> None:
    from app.main import app

    assert app.title == "Webhook Inspector"


def test_engine_accepts_neon_connection_string(monkeypatch):
    from app.db import get_engine

    monkeypatch.setenv(
        "DATABASE_URL",
        "postgresql://role:password@db.example.com/app"
        "?sslmode=require&channel_binding=require",
    )
    get_engine.cache_clear()
    try:
        url = get_engine().url
        assert url.drivername == "postgresql+psycopg"
        assert url.host == "db.example.com"
        assert url.query == {"sslmode": "require", "channel_binding": "require"}
    finally:
        get_engine.cache_clear()
