import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI

from app.cleanup import purge_expired
from app.db import create_db_and_tables
from app.routers import endpoints, health, requests, webhook
from app.settings import get_settings

logger = logging.getLogger("uvicorn.error").getChild("cleanup")


async def run_periodic_cleanup(interval: int) -> None:
    while True:
        try:
            endpoints, sessions = await purge_expired()
            logger.info(
                "Cleanup removed %d sessions and %d remaining endpoints",
                sessions,
                endpoints,
            )
        except Exception:
            logger.exception("Expired webhook cleanup failed")
        await asyncio.sleep(interval)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await create_db_and_tables()
    interval = get_settings().cleanup_interval_seconds
    cleanup = asyncio.create_task(run_periodic_cleanup(interval)) if interval else None
    try:
        yield
    finally:
        if cleanup is not None:
            cleanup.cancel()
            with suppress(asyncio.CancelledError):
                await cleanup


app = FastAPI(title="Webhook Inspector", version="0.1.0", lifespan=lifespan)


app.include_router(endpoints.router)
app.include_router(health.router)
app.include_router(requests.router)
app.include_router(webhook.router)


@app.middleware("http")
async def prevent_dashboard_caching(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith(("/api/endpoints", "/api/requests")):
        response.headers["Cache-Control"] = "private, no-store"
    return response
