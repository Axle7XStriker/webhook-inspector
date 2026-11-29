"""Holds /api/endpoints paths - create, list, detail."""

from datetime import datetime
import hashlib
import secrets
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.settings import SettingsDep
from app.db import get_session
from app.models.endpoints import Endpoint
from app.models.requests import Request as RequestModel

router = APIRouter(prefix="/api/endpoints", tags=["endpoints"])


class RequestResponse(BaseModel):
    id: uuid.UUID
    method: str
    received_at: datetime


class ListRequestsResponse(BaseModel):
    requests: list[RequestResponse]


class ListEndpointsResponse(BaseModel):
    total_webhook_urls: int


class CreateEndpointResponse(BaseModel):
    id: uuid.UUID
    webhook_url: str
    created_at: datetime
    is_active: bool


@router.get("/", status_code=status.HTTP_200_OK)
async def list_endpoints(session: AsyncSession = Depends(get_session)) -> ListEndpointsResponse:
    result = await session.execute(select(Endpoint))
    endpoints = result.scalars().all()
    return ListEndpointsResponse(total_webhook_urls=len(endpoints))


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_endpoint(session: AsyncSession = Depends(get_session)) -> CreateEndpointResponse:
    endpoint_token = f"wi_{secrets.token_hex(32)}"
    token_hash = hashlib.sha256(endpoint_token.encode("utf-8")).hexdigest()
    
    endpoint = Endpoint(token_hash=token_hash)
    session.add(endpoint)
    try:
        await session.commit()
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    return CreateEndpointResponse(
        id=endpoint.id,
        webhook_url=f"/webhook/{endpoint_token}",
        created_at=endpoint.created_at,
        is_active=endpoint.is_active,
    )


@router.get("/{id}/requests", status_code=status.HTTP_200_OK)
async def list_endpoint_requests(id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> ListRequestsResponse:
    result = await session.execute(select(RequestModel).where(RequestModel.endpoint_id == id))
    requests = result.scalars().all()
    return ListRequestsResponse(
        requests=[
            RequestResponse(id=request.id, method=request.method, received_at=request.received_at) for request in requests])
