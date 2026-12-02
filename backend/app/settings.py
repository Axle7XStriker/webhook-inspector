from typing import Annotated

from fastapi import Depends
from pydantic import AnyHttpUrl, NonNegativeInt, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
    )

    webhook_public_origin: AnyHttpUrl = AnyHttpUrl("http://127.0.0.1:8000")
    dashboard_origin: AnyHttpUrl = AnyHttpUrl("http://127.0.0.1:3000")
    webhook_token_key_id: str = "v1"
    webhook_token_keys: dict[str, SecretStr] = {}
    git_sha: str = "dev"
    app_env: str = "local"
    cleanup_interval_seconds: NonNegativeInt = 0
    sqlite_file_name: str = "database.db"
    database_url: str = f"sqlite+aiosqlite:///{sqlite_file_name}"


def get_settings() -> Settings:
    return Settings()


SettingsDep = Annotated[Settings, Depends(get_settings)]
