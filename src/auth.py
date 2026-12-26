from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException

from src.db import get_user_by_id, get_workspace

TIER_ORDER: dict[str, int] = {
    "starter": 0,
    "pro": 1,
    "enterprise": 2,
}

TIER_ROW_LIMITS: dict[str, int | None] = {
    "starter": 100,
    "pro": 5000,
    "enterprise": None,
}

SESSION_DAYS = 7


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256$120000${salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_str, salt, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
    except ValueError:
        return False
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iterations)
    return hmac.compare_digest(dk.hex(), expected_hex)


def create_session(conn, user: dict[str, Any]) -> str:
    token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_DAYS)
    conn.execute(
        """
        INSERT INTO sessions (token, user_id, workspace_id, role, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            token,
            user["id"],
            user.get("workspace_id"),
            user["role"],
            now.isoformat(),
            expires.isoformat(),
        ),
    )
    conn.commit()
    return token


def get_session_context(conn, token: str | None) -> dict[str, Any] | None:
    if not token:
        return None
    row = conn.execute("SELECT * FROM sessions WHERE token = ?", (token,)).fetchone()
    if row is None:
        return None
    expires_at = datetime.fromisoformat(row["expires_at"])
    if expires_at < datetime.now(timezone.utc):
        conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
        conn.commit()
        return None
    user = get_user_by_id(conn, row["user_id"])
    if user is None:
        return None
    workspace = get_workspace(conn, user["workspace_id"]) if user.get("workspace_id") else None
    return {
        "token": token,
        "user": user,
        "workspace": workspace,
    }


def delete_session(conn, token: str) -> None:
    conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    conn.commit()


def ensure_tier(workspace: dict[str, Any], min_plan: str) -> None:
    current_plan = (workspace or {}).get("plan", "starter")
    if TIER_ORDER.get(current_plan, 0) < TIER_ORDER.get(min_plan, 0):
        raise HTTPException(
            status_code=403,
            detail=f"This feature requires the {min_plan.title()} plan or higher (current plan: {current_plan}).",
        )


def ensure_active_workspace(workspace: dict[str, Any] | None) -> dict[str, Any]:
    if workspace is None:
        raise HTTPException(status_code=404, detail="Workspace not found.")
    if workspace.get("status") == "suspended":
        raise HTTPException(status_code=403, detail="This workspace is suspended. Contact platform support.")
    return workspace
