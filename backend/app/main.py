from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.db import create_db_and_tables
from app.routers import (health, endpoints, requests, webhook)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await create_db_and_tables()
    yield


app = FastAPI(title="Webhook Inspector", version="0.1.0", lifespan=lifespan)


app.include_router(endpoints.router)
app.include_router(health.router)
app.include_router(requests.router)
app.include_router(webhook.router)
