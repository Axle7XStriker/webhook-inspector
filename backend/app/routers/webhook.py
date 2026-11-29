"""Holds /webhook/{token} paths - receive webhooks."""

from datetime import datetime
import hashlib
import secrets
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel
from sqlmodel import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.settings import SettingsDep
from app.db import get_session
from app.models.endpoints import Endpoint
from app.models.requests import Request as RequestModel

router = APIRouter(prefix="/webhook", tags=["webhook"])


@router.post("/{token}", status_code=status.HTTP_200_OK)
async def receive_webhook(
    token: str,
    request: Request,
    session: AsyncSession = Depends(get_session)) -> dict[str, str]:

    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    headers = dict(request.headers)
    raw_body = await request.body()
    
    result = await session.execute(select(Endpoint).where(Endpoint.token_hash == token_hash))
    endpoint = result.scalar_one_or_none()
    if not endpoint:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Endpoint not found")
    
    request = RequestModel(
        endpoint_id=endpoint.id,
        method=request.method,
        headers=headers,
        query_params=request.query_params or {},
        content_type=headers.get("content-type"),
        body=raw_body,
    )
    session.add(request)
    try:
        await session.commit()
    except Exception as e:
        session.rollback()
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(e))
    return {"status": "received"}
