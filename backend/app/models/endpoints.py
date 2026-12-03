"""Endpoints model - created by developers"""

import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, Index
from sqlmodel import Field, Relationship, SQLModel

if TYPE_CHECKING:
    from .requests import Request


class Endpoint(SQLModel, table=True):
    __tablename__ = "endpoints"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)

    __table_args__ = (
        Index("ix_endpoints_owner_expiry", "owner_session_id", "expires_at"),
    )

    owner_session_id: uuid.UUID = Field(
        foreign_key="browser_sessions.id", nullable=False, ondelete="CASCADE"
    )
    name: str = Field(nullable=False, max_length=100)
    expires_at: datetime = Field(
        sa_type=DateTime(timezone=True), nullable=False, index=True
    )
    token_ciphertext: str = Field(nullable=False)

    # Hash of the endpoint token used to resolve incoming requests
    token_hash: str = Field(nullable=False, unique=True)

    created_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC),
        sa_type=DateTime(timezone=True),
        nullable=False,
    )

    # Whether the endpoint accepts requests
    is_active: bool = Field(default=True)

    requests: list["Request"] = Relationship(back_populates="endpoint")
