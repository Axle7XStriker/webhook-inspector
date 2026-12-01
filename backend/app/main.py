from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.db import create_db_and_tables
from app.routers import endpoints, health, requests, webhook


@asynccontextmanager
async def lifespan(app: FastAPI):
    await create_db_and_tables()
    yield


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
