from typing import Annotated

from fastapi import Depends
from pydantic import AnyHttpUrl
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
    )

    webhook_public_origin: AnyHttpUrl = AnyHttpUrl("http://127.0.0.1:8000")
    git_sha: str = "dev"
    app_env: str = "local"
    sqlite_file_name: str = "database.db"
    database_url: str = f"sqlite+aiosqlite:///{sqlite_file_name}"


def get_settings() -> Settings:
    return Settings()


SettingsDep = Annotated[Settings, Depends(get_settings)]
