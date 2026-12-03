import uuid
from datetime import datetime

from sqlalchemy import DateTime
from sqlmodel import Field, SQLModel


class BrowserSession(SQLModel, table=True):
    __tablename__ = "browser_sessions"

    id: uuid.UUID = Field(default_factory=uuid.uuid4, primary_key=True)
    credential_digest: str = Field(nullable=False, unique=True)
    expires_at: datetime = Field(
        sa_type=DateTime(timezone=True), nullable=False, index=True
    )
