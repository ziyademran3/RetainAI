from pathlib import Path
import io
import pandas as pd
import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def fix_client(tmp_path: Path, monkeypatch):
    import shutil
    db_path = tmp_path / "fix.db"
    storage_dir = tmp_path / "storage"
    models_dir = tmp_path / "models"
    reports_dir = tmp_path / "reports"
    models_dir.mkdir()
    reports_dir.mkdir()
    shutil.copy2("models/model.joblib", models_dir / "model.joblib")
    shutil.copy2("reports/metrics.json", reports_dir / "metrics.json")
    shutil.copy2("reports/dashboard_summary.json", reports_dir / "dashboard_summary.json")

    monkeypatch.setenv("RETAINAI_DB_PATH", str(db_path))
    monkeypatch.setenv("RETAINAI_STORAGE_DIR", str(storage_dir))
    monkeypatch.setenv("RETAINAI_MODELS_DIR", str(models_dir))
    monkeypatch.setenv("RETAINAI_REPORTS_DIR", str(reports_dir))

    import src.main as main_mod
    main_mod.reset_runtime_state()
    with TestClient(main_mod.app) as client:
        yield client
    main_mod.reset_runtime_state()


def test_demo_upload_blocked_and_admin_reset_blocked(fix_client: TestClient):
    assert fix_client.post("/api/auth/demo", json={"role": "hr"}).status_code == 200
    csv_bytes = b"a,b\n1,2\n"
    up = fix_client.post("/api/onboarding/upload", files={"file": ("x.csv", csv_bytes, "text/csv")})
    assert up.status_code == 403

    # Admin and delta-tech HR cannot be reset via unauthenticated demo reset
    assert fix_client.post(
        "/api/auth/reset-demo-password",
        json={"email": "admin@retainai.example", "new_password": "NewPass123!"},
    ).status_code == 403
    assert fix_client.post(
        "/api/auth/reset-demo-password",
        json={"email": "hr@deltatech.example", "new_password": "NewPass123!"},
    ).status_code == 403


def test_stale_cookie_does_not_fallback_to_demo_and_public_preview_works(fix_client: TestClient):
    # Employee session can still fetch public landing preview without 403
    assert fix_client.post("/api/auth/demo", json={"role": "employee"}).status_code == 200
    pub = fix_client.get("/api/public/landing-preview")
    assert pub.status_code == 200
    assert "kpis" in pub.json()

    # Forged/expired session cookie must return 401 on HR endpoints, not silently serve Nile Foods Demo
    fix_client.cookies.clear()
    fix_client.cookies.set("retainai_session", "expired-bogus-token")
    assert fix_client.get("/api/dashboard").status_code == 401


def test_custom_ml_handles_bool_mixed_types_nan_target_and_predict_nan(fix_client: TestClient):
    from src.train import train_and_save
    # Mixed types, bool column, and NaN in target should not crash with 500/TypeError
    rows = []
    for i in range(40):
        rows.append({
            "flag_remote": (i % 2 == 0),
            "mixed_band": 1 if i % 3 == 0 else ("B" if i % 3 == 1 else 2),
            "salary": 3000 + i * 50,
            "left": None if i < 2 else ("Yes" if i % 4 == 0 else "No"),
        })
    df = pd.DataFrame(rows)
    buf = io.StringIO()
    df.to_csv(buf, index=False)

    fix_client.post(
        "/api/onboarding/workspace",
        json={
            "company_name": "Edge Co",
            "company_size": "100-500",
            "plan": "pro",
            "email": "hr@edge.co",
            "password": "Password123!",
            "full_name": "Edge HR",
        },
    )
    up = fix_client.post(
        "/api/onboarding/upload",
        files={"file": ("edge.csv", buf.getvalue().encode("utf-8"), "text/csv")},
    )
    assert up.status_code == 200

    tr = fix_client.post(
        "/api/onboarding/train",
        json={"target_col": "left", "positive_value": "Yes", "column_mapping": {"monthly_income": "salary"}},
    )
    assert tr.status_code == 200

    # NaN in dynamic predict payload must return 422, not 500
    bad_nan = fix_client.post("/api/predict", content='{"salary": NaN}', headers={"Content-Type": "application/json"})
    assert bad_nan.status_code in {400, 422}

    # Batch CSV with < 50% feature overlap (1 of 3 features = 33%) must return 400
    low_overlap = b"salary,other\n4000,x\n"
    assert fix_client.post("/api/predict/batch", files={"file": ("low.csv", low_overlap, "text/csv")}).status_code == 400

    # Retrain with non-dict column_mapping_json must return 400, not 500
    bad_rt = fix_client.post(
        "/api/workspace/retrain",
        data={"target_col": "left", "positive_value": "Yes", "column_mapping_json": "[1,2]"},
        files={"file": ("edge.csv", buf.getvalue().encode("utf-8"), "text/csv")},
    )
    assert bad_rt.status_code == 400

    # Also verify blank target rows are dropped rather than treated as class 0
    nan_only = pd.DataFrame([{"x": i, "t": None if i < 20 else ("Yes" if i < 22 else "No")} for i in range(35)])
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        csv_p = Path(td) / "nan_t.csv"
        nan_only.to_csv(csv_p, index=False)
        with pytest.raises(ValueError, match="at least 30"):
            train_and_save(csv_p, artifacts_dir=Path(td) / "out", target_col="t", positive_value="Yes")
