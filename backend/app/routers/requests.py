"""Holds /api/requests paths - list, detail."""

from datetime import datetime
import hashlib
import httpx
import logging
import secrets
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.settings import SettingsDep
from app.db import get_session
from app.models.endpoints import Endpoint
from app.models.requests import Request as RequestModel, Replay as ReplayModel, ReplayStatus

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/requests", tags=["requests"])


class GetRequestResponse(BaseModel):
    id: uuid.UUID
    endpoint_id: uuid.UUID
    method: str
    headers: dict
    query_params: dict
    content_type: str
    body: bytes
    received_at: datetime


class ReplayRequestResponse(BaseModel):
    id: uuid.UUID
    original_request_id: uuid.UUID
    status: str
    response_status: int
    duration_ms: int
    sent_at: datetime


@router.get("/{id}", status_code=status.HTTP_200_OK)
async def get_request(id: uuid.UUID, session: AsyncSession = Depends(get_session)) -> GetRequestResponse:
    result = await session.execute(select(RequestModel).where(RequestModel.id == id))
    request = result.scalar_one_or_none()
    if not request:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    return GetRequestResponse(
        id=request.id,
        endpoint_id=request.endpoint_id,
        method=request.method,
        headers=request.headers,
        query_params=request.query_params,
        content_type=request.content_type,
        body=request.body,
        received_at=request.received_at,
    )


async def replay_request_async(replay_id: uuid.UUID, request: RequestModel, destination_url: str, session: AsyncSession) -> ReplayModel:
    async with httpx.AsyncClient() as client:
        response = await client.request(
            request.method,
            destination_url,
            headers=request.headers,
            params=request.query_params,
            content=request.body,
        )
    duration_ms = (datetime.now() - sent_at).total_seconds() * 1000
    replay = session.query(ReplayModel).filter(ReplayModel.id == replay_id).first()
    if not replay:
        logger.error(f"Replay not found: {replay_id}")
        return
    replay.status = ReplayStatus.SUCCESS if response.status_code < 400 else ReplayStatus.FAILURE
    replay.response_status = response.status_code
    replay.duration_ms = duration_ms
    replay.error_category = "timeout" if response.status_code == 408 else \
        "connection_error" if response.status_code == 500 else \
        "rejected_destination" if response.status_code == 403 else \
        "other"
    try:
        await session.commit()
    except Exception as e:
        session.rollback()
        logger.error(f"Error updating replay: {e}")


@router.post("/{id}/replay", status_code=status.HTTP_200_OK)
async def replay_request(
    id: uuid.UUID,
    request: Request,
    background_tasks: BackgroundTasks,
    session: AsyncSession = Depends(get_session)
) -> ReplayRequestResponse:
    result = await session.execute(select(RequestModel).where(RequestModel.id == id))
    request = result.scalar_one_or_none()
    if not request:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")

    destination_url = request.get("destination_url", "")
    if not destination_url:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Destination URL is required")

    sent_at = datetime.now()
    replay = ReplayModel(
        request_id=request.id,
        destination_url=destination_url,
        status=ReplayStatus.PENDING,
        sent_at=sent_at,
    )
    session.add(replay)
    try:
        await session.commit()
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))
    background_tasks.add_task(replay_request_async, request, destination_url, session)
    
    return ReplayRequestResponse(
        id=replay.id,
        original_request_id=request.id,
        status=replay.status,
        response_status=replay.response_status,
        duration_ms=replay.duration_ms,
        sent_at=sent_at,
    )
