"""Requests and Replays models - incoming webhooks requests and their replay attempts"""

import uuid
from datetime import UTC, datetime
from enum import Enum
from typing import TYPE_CHECKING

from sqlalchemy import JSON, Column, DateTime
from sqlmodel import Field, Relationship, SQLModel

if TYPE_CHECKING:
    from .endpoints import Endpoint


class ReplayStatus(Enum):
    PENDING = "pending"
    SUCCESS = "success"
    FAILURE = "failure"


class Request(SQLModel, table=True):
    __tablename__ = "requests"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)

    endpoint_id: uuid.UUID = Field(
        foreign_key="endpoints.id", nullable=False, index=True, ondelete="CASCADE"
    )
    endpoint: "Endpoint" = Relationship(back_populates="requests")

    # HTTP method used to send the request
    method: str = Field(nullable=False)

    # HTTP headers sent with the request, with sensitive data redacted
    headers: dict = Field(sa_column=Column(JSON, nullable=False))

    # Query parameters sent with the request
    query_params: dict = Field(sa_column=Column(JSON, nullable=False))

    # Original Content type of the request body
    content_type: str = Field(nullable=False)

    # Lossless Raw request body
    body: bytes = Field(nullable=False)

    received_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC),
        sa_type=DateTime(timezone=True),
        nullable=False,
    )

    replays: list["Replay"] = Relationship(back_populates="request")


class Replay(SQLModel, table=True):
    __tablename__ = "replays"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)

    request_id: uuid.UUID = Field(
        foreign_key="requests.id", nullable=False, index=True, ondelete="CASCADE"
    )
    request: "Request" = Relationship(back_populates="replays")

    # URL of the destination to send the replay to
    destination_url: str = Field(nullable=False)

    # Status of the replay response: pending, success, failure
    status: ReplayStatus = Field(nullable=False)

    # HTTP status returned by the destination
    response_status: int = Field(nullable=True)

    # Duration of the replay in milliseconds
    duration_ms: int = Field(nullable=True)

    # Category of error if the replay failed (e.g. timeout, connection error, rejected destination, etc.)
    error_category: str = Field(nullable=True)

    # Replay attempt time
    sent_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC), sa_type=DateTime(timezone=True)
    )
