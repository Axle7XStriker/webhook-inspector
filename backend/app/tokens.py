from base64 import urlsafe_b64decode, urlsafe_b64encode
from secrets import token_bytes
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException

from app.settings import Settings


def token_cipher(settings: Settings, key_id: str) -> AESGCM:
    try:
        encoded = settings.webhook_token_keys[key_id].get_secret_value()
        key = urlsafe_b64decode(encoded)
        if len(key) != 32 or not key_id or "." in key_id:
            raise ValueError
        return AESGCM(key)
    except (KeyError, ValueError):
        raise HTTPException(
            status_code=503, detail="Webhook URL key unavailable"
        ) from None


def encrypt_token(settings: Settings, endpoint_id: UUID, token: str) -> str:
    key_id = settings.webhook_token_key_id
    nonce = token_bytes(12)
    ciphertext = token_cipher(settings, key_id).encrypt(
        nonce, token.encode(), endpoint_id.bytes
    )
    return f"{key_id}.{urlsafe_b64encode(nonce + ciphertext).decode()}"


def decrypt_token(settings: Settings, endpoint_id: UUID, encrypted: str) -> str:
    try:
        key_id, encoded = encrypted.split(".", 1)
        payload = urlsafe_b64decode(encoded)
        return (
            token_cipher(settings, key_id)
            .decrypt(payload[:12], payload[12:], endpoint_id.bytes)
            .decode()
        )
    except (InvalidTag, ValueError):
        raise HTTPException(status_code=503, detail="Webhook URL unavailable") from None
