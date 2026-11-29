"""Endpoints model - created by developers"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, String, UUID
from sqlmodel import Field, SQLModel, Relationship


class Endpoint(SQLModel, table=True):
    __tablename__ = "endpoints"

    id: uuid.UUID = Field(
        default_factory=uuid.uuid4, primary_key=True)
    
    # Hash of the endpoint token used to resolve incoming requests
    token_hash: str = Field(nullable=False, unique=True)
    
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc), nullable=False)
    
    # Whether the endpoint accepts requests
    is_active: bool = Field(default=True)

    requests: list["Request"] = Relationship(back_populates="endpoint")
    