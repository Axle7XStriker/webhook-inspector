"""Holds /api/endpoints paths - create, list, detail."""

import hashlib
import logging
import secrets
import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel
from sqlmodel import select

from app.db import SessionDep
from app.models.endpoints import Endpoint
from app.models.requests import Request as RequestModel
from app.settings import SettingsDep

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/endpoints", tags=["endpoints"])


class RequestResponse(BaseModel):
    id: uuid.UUID
    method: str
    received_at: datetime


class ListRequestsResponse(BaseModel):
    requests: list[RequestResponse]


class EndpointSummary(BaseModel):
    id: uuid.UUID
    created_at: datetime
    is_active: bool


class CreateEndpointResponse(EndpointSummary):
    webhook_url: str


@router.get("/", status_code=status.HTTP_200_OK)
async def list_endpoints(session: SessionDep) -> list[EndpointSummary]:
    result = await session.execute(select(Endpoint))
    return [
        EndpointSummary(
            id=endpoint.id,
            created_at=(
                endpoint.created_at.replace(tzinfo=UTC)
                if endpoint.created_at.tzinfo is None
                else endpoint.created_at
            ),
            is_active=endpoint.is_active,
        )
        for endpoint in result.scalars()
    ]


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_endpoint(
    settings: SettingsDep, session: SessionDep
) -> CreateEndpointResponse:
    endpoint_token = f"wi_{secrets.token_hex(32)}"
    token_hash = hashlib.sha256(endpoint_token.encode("utf-8")).hexdigest()

    endpoint = Endpoint(token_hash=token_hash)
    session.add(endpoint)
    try:
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("Could not create webhook endpoint")
        raise HTTPException(
            status_code=500, detail="Could not create endpoint"
        ) from None
    return CreateEndpointResponse(
        id=endpoint.id,
        webhook_url=f"{str(settings.webhook_public_origin).rstrip('/')}/webhook/{endpoint_token}",
        created_at=endpoint.created_at,
        is_active=endpoint.is_active,
    )


@router.get("/{id}/requests", status_code=status.HTTP_200_OK)
async def list_endpoint_requests(
    id: uuid.UUID, session: SessionDep
) -> ListRequestsResponse:
    result = await session.execute(
        select(RequestModel).where(RequestModel.endpoint_id == id)
    )
    requests = result.scalars().all()
    return ListRequestsResponse(
        requests=[
            RequestResponse(
                id=request.id, method=request.method, received_at=request.received_at
            )
            for request in requests
        ]
    )
