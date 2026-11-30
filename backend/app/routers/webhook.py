"""Holds /webhook/{token} paths - receive webhooks."""

import hashlib
import json
import logging

from fastapi import APIRouter, HTTPException, Request, status
from sqlmodel import select

from app.db import SessionDep
from app.models.endpoints import Endpoint
from app.models.requests import Request as RequestModel

logger = logging.getLogger(__name__)
MAX_WEBHOOK_BYTES = 1024 * 1024

router = APIRouter(prefix="/webhook", tags=["webhook"])


def reject_json_constant(value: str) -> None:
    raise ValueError(f"Invalid JSON constant: {value}")


@router.post("/{token}", status_code=status.HTTP_200_OK)
async def receive_webhook(
    token: str, request: Request, session: SessionDep
) -> dict[str, str]:

    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    result = await session.execute(
        select(Endpoint).where(
            Endpoint.token_hash == token_hash, Endpoint.is_active.is_(True)
        )
    )
    endpoint = result.scalar_one_or_none()
    if endpoint is None:
        raise HTTPException(status_code=404, detail="Endpoint not found")

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_WEBHOOK_BYTES:
            raise HTTPException(status_code=413, detail="Webhook body exceeds 1 MiB")
        body.extend(chunk)

    headers = dict(request.headers)
    content_type = headers.get("content-type", "")
    media_type = content_type.partition(";")[0].strip().lower()
    if media_type != "application/json":
        raise HTTPException(status_code=415, detail="Expected application/json")

    try:
        json.loads(body.decode("utf-8"), parse_constant=reject_json_constant)
    except (ValueError, RecursionError):
        raise HTTPException(status_code=400, detail="Malformed JSON body") from None

    for name in ("authorization", "proxy-authorization", "cookie"):
        headers.pop(name, None)

    capture = RequestModel(
        endpoint_id=endpoint.id,
        method=request.method,
        headers=headers,
        query_params=dict(request.query_params),
        content_type=content_type,
        body=bytes(body),
    )
    session.add(capture)
    try:
        await session.commit()
    except Exception:
        await session.rollback()
        logger.exception("Could not store webhook capture")
        raise HTTPException(status_code=500, detail="Could not store webhook") from None
    return {"status": "received"}
