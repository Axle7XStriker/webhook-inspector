"""Endpoints model - created by developers"""

import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlmodel import Field, Relationship, SQLModel

if TYPE_CHECKING:
    from .requests import Request


class Endpoint(SQLModel, table=True):
    __tablename__ = "endpoints"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)

    # Hash of the endpoint token used to resolve incoming requests
    token_hash: str = Field(nullable=False, unique=True)

    created_at: datetime = Field(
        default_factory=lambda: datetime.now(UTC), nullable=False
    )

    # Whether the endpoint accepts requests
    is_active: bool = Field(default=True)

    requests: list["Request"] = Relationship(back_populates="endpoint")
