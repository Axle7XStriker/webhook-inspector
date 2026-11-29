"""GET /health — liveness + build-info probe."""

from fastapi import APIRouter

from app.settings import SettingsDep

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(settings: SettingsDep) -> dict[str, str]:
    return {
        "status": "ok",
        "version": settings.git_sha,
        "env": settings.app_env,
    }
