from pathlib import Path
import pytest
from fastapi import HTTPException
from src.db import (
    init_db_and_seed,
    get_connection,
    list_workspaces,
    get_user_by_email,
    update_workspace,
)
from src.auth import (
    hash_password,
    verify_password,
    create_session,
    get_session_context,
    delete_session,
    ensure_tier,
)


def test_seed_idempotency_and_demo_users(tmp_path: Path):
    db_file = tmp_path / "test.db"
    init_db_and_seed(db_path=db_file, models_dir=Path("models"), reports_dir=Path("reports"))
    init_db_and_seed(db_path=db_file, models_dir=Path("models"), reports_dir=Path("reports"))

    with get_connection(db_file) as conn:
        workspaces = list_workspaces(conn)
        assert len(workspaces) == 2
        ids = {w["id"] for w in workspaces}
        assert {"demo-nile-foods", "delta-tech"} == ids
        hr = get_user_by_email(conn, "oury@nilefoods.example")
        emp = get_user_by_email(conn, "oury.emp@nilefoods.example")
        adm = get_user_by_email(conn, "admin@retainai.example")
        assert hr and hr["role"] == "hr" and hr["is_demo"] == 1
        assert emp and emp["role"] == "employee" and emp["is_demo"] == 1
        assert adm and adm["role"] == "admin" and adm["is_demo"] == 1


def test_password_hashing_sessions_and_tier_enforcement(tmp_path: Path):
    db_file = tmp_path / "test.db"
    init_db_and_seed(db_path=db_file, models_dir=Path("models"), reports_dir=Path("reports"))
    digest = hash_password("Secret123!")
    assert verify_password("Secret123!", digest) is True
    assert verify_password("Wrong!", digest) is False

    with get_connection(db_file) as conn:
        hr = get_user_by_email(conn, "oury@nilefoods.example")
        token = create_session(conn, hr)
        ctx = get_session_context(conn, token)
        assert ctx is not None
        assert ctx["user"]["email"] == "oury@nilefoods.example"
        assert ctx["workspace"]["plan"] == "pro"

        ensure_tier({"plan": "pro"}, "pro")
        with pytest.raises(HTTPException) as exc:
            ensure_tier({"plan": "starter"}, "pro")
        assert exc.value.status_code == 403

        delete_session(conn, token)
        assert get_session_context(conn, token) is None


def test_suspended_workspace_session_is_blocked(tmp_path: Path):
    db_file = tmp_path / "test.db"
    init_db_and_seed(db_path=db_file, models_dir=Path("models"), reports_dir=Path("reports"))
    with get_connection(db_file) as conn:
        hr = get_user_by_email(conn, "oury@nilefoods.example")
        token = create_session(conn, hr)
        update_workspace(conn, "demo-nile-foods", status="suspended")
        ctx = get_session_context(conn, token)
        assert ctx is not None
        assert ctx["workspace"]["status"] == "suspended"
