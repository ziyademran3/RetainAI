from pathlib import Path
import io
import pandas as pd
import pytest
from fastapi.testclient import TestClient


@pytest.fixture()
def saas_client(tmp_path: Path, monkeypatch):
    db_path = tmp_path / "saas.db"
    storage_dir = tmp_path / "storage"
    models_dir = tmp_path / "models"
    reports_dir = tmp_path / "reports"
    models_dir.mkdir()
    reports_dir.mkdir()

    # Copy baseline demo model & reports into tmp models/reports so seed picks them up
    import shutil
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


def _custom_csv_bytes(n: int = 40) -> bytes:
    rows = []
    for i in range(n):
        left = "1" if i % 4 == 0 else "0"
        rows.append({
            "emp_id": 100 + i,
            "team": "Engineering" if i % 2 == 0 else "Support",
            "salary": 2500 + (i % 5) * 800,
            "extra_hours": "Yes" if left == "1" else "No",
            "tenure_years": (i % 6) + 1,
            "left_company": left,
        })
    buf = io.StringIO()
    pd.DataFrame(rows).to_csv(buf, index=False)
    return buf.getvalue().encode("utf-8")


def test_demo_login_and_demo_immutability(saas_client: TestClient):
    res = saas_client.post("/api/auth/demo", json={"role": "hr"})
    assert res.status_code == 200
    body = res.json()
    assert body["user"]["email"] == "oury@nilefoods.example"
    assert body["workspace"]["id"] == "demo-nile-foods"
    assert body["workspace"]["plan"] == "pro"

    retrain = saas_client.post(
        "/api/workspace/retrain",
        data={"target_col": "left_company", "positive_value": "1"},
        files={"file": ("custom.csv", _custom_csv_bytes(40), "text/csv")},
    )
    assert retrain.status_code == 403


def test_starter_tier_gating_and_admin_upgrade_unlocks(saas_client: TestClient):
    # Step 1: create starter workspace
    r1 = saas_client.post(
        "/api/onboarding/workspace",
        json={
            "company_name": "Starter Co",
            "company_size": "Under 100",
            "plan": "starter",
            "email": "hr@starter.co",
            "password": "Password123!",
            "full_name": "Sara Ali",
        },
    )
    assert r1.status_code == 200
    ws_id = r1.json()["workspace"]["id"]

    # Starter cannot run simulate mode, surveys, or >100 row batch
    sim_res = saas_client.post(
        "/api/predict?mode=simulate",
        json={
            "Age": 30,
            "Department": "Sales",
            "JobRole": "Sales Executive",
            "MonthlyIncome": 4000,
            "OverTime": "No",
        },
    )
    assert sim_res.status_code == 403

    assert saas_client.get("/api/hr/surveys").status_code == 403

    big_csv = _custom_csv_bytes(101)
    up_big = saas_client.post("/api/onboarding/upload", files={"file": ("big.csv", big_csv, "text/csv")})
    assert up_big.status_code == 403

    # Step 2-4 with 40 rows on starter binds to Demo model
    up_ok = saas_client.post(
        "/api/onboarding/upload",
        files={"file": ("ok.csv", _custom_csv_bytes(40), "text/csv")},
    )
    assert up_ok.status_code == 200
    tr_res = saas_client.post(
        "/api/onboarding/train",
        json={"target_col": "left_company", "positive_value": "1", "id_col": "emp_id", "column_mapping": {}},
    )
    assert tr_res.status_code == 200
    assert tr_res.json()["uses_demo_model"] == 1

    # Admin upgrades Starter Co to Pro
    adm = saas_client.post("/api/auth/demo", json={"role": "admin"})
    assert adm.status_code == 200
    patch = saas_client.patch(f"/api/admin/companies/{ws_id}", json={"plan": "pro"})
    assert patch.status_code == 200
    assert patch.json()["plan"] == "pro"

    # Log back in as Starter Co HR -> now Pro features work
    login = saas_client.post("/api/auth/login", json={"email": "hr@starter.co", "password": "Password123!"})
    assert login.status_code == 200
    assert saas_client.get("/api/hr/surveys").status_code == 200


def test_pro_onboarding_custom_training_and_dynamic_prediction(saas_client: TestClient):
    r1 = saas_client.post(
        "/api/onboarding/workspace",
        json={
            "company_name": "Nova Corp",
            "company_size": "100-500",
            "plan": "pro",
            "email": "hr@nova.corp",
            "password": "Password123!",
            "full_name": "Kareem Nour",
        },
    )
    assert r1.status_code == 200

    up = saas_client.post(
        "/api/onboarding/upload",
        files={"file": ("custom.csv", _custom_csv_bytes(45), "text/csv")},
    )
    assert up.status_code == 200
    assert up.json()["row_count"] == 45

    tr = saas_client.post(
        "/api/onboarding/train",
        json={
            "target_col": "left_company",
            "positive_value": "1",
            "id_col": "emp_id",
            "column_mapping": {
                "department": "team",
                "monthly_income": "salary",
                "over_time": "extra_hours",
                "years_at_company": "tenure_years",
            },
        },
    )
    assert tr.status_code == 200
    assert tr.json()["uses_demo_model"] == 0

    schema_res = saas_client.get("/api/predictor-schema")
    assert schema_res.status_code == 200
    assert schema_res.json()["is_ibm_compatible"] is False

    pred = saas_client.post(
        "/api/predict",
        json={"team": "Support", "salary": 2600, "extra_hours": "Yes", "tenure_years": 1},
    )
    assert pred.status_code == 200
    assert 0.0 <= pred.json()["probability"] <= 1.0


def test_hr_creates_employee_and_portal_loop_and_security(saas_client: TestClient):
    # Create Pro workspace
    saas_client.post(
        "/api/onboarding/workspace",
        json={
            "company_name": "Atlas Labs",
            "company_size": "100-500",
            "plan": "pro",
            "email": "hr@atlas.labs",
            "password": "Password123!",
            "full_name": "Hana HR",
        },
    )
    ws_id = saas_client.get("/api/auth/me").json()["workspace"]["id"]

    # HR creates pulse survey & employee
    sv = saas_client.post(
        "/api/hr/surveys",
        json={
            "title_en": "Weekly Check",
            "title_ar": "فحص أسبوعي",
            "question_en": "How is your workload?",
            "question_ar": "كيف عبء العمل؟",
            "metric_key": "work_life_balance",
        },
    )
    assert sv.status_code == 200
    assert sv.json()["metric_key"] == "work_life_balance"
    survey_id = sv.json()["id"]

    emp = saas_client.post(
        "/api/hr/employees",
        json={
            "email": "omar@atlas.labs",
            "password": "EmpPass123!",
            "full_name": "Omar Tarek",
            "department": "Engineering",
            "job_role": "Backend Engineer",
        },
    )
    assert emp.status_code == 200

    # Non-demo reset blocked
    assert saas_client.post(
        "/api/auth/reset-demo-password",
        json={"email": "omar@atlas.labs", "new_password": "Hacked123!"},
    ).status_code == 403

    # Employee logs in
    assert saas_client.post("/api/auth/login", json={"email": "omar@atlas.labs", "password": "EmpPass123!"}).status_code == 200
    # Blocked from HR/Admin
    assert saas_client.get("/api/dashboard").status_code == 403
    assert saas_client.get("/api/admin/companies").status_code == 403

    home = saas_client.get("/api/portal/home")
    assert home.status_code == 200
    assert len(home.json()["courses"]) == 4  # auto-seeded default courses
    course_id = home.json()["courses"][0]["id"]

    # Respond to survey, create request, update course progress
    assert saas_client.post(f"/api/portal/surveys/{survey_id}/respond", json={"score": 4, "comment": "Going well"}).status_code == 200
    req_res = saas_client.post(
        "/api/portal/requests",
        json={"category": "training", "title": "PyTorch Course", "details": "Requesting L&D budget"},
    )
    assert req_res.status_code == 200
    req_id = req_res.json()["id"]
    assert saas_client.post(f"/api/portal/growth/{course_id}/progress", json={"status": "completed"}).status_code == 200

    # HR views anonymized survey & approves request
    saas_client.post("/api/auth/login", json={"email": "hr@atlas.labs", "password": "Password123!"})
    hr_surveys = saas_client.get("/api/hr/surveys").json()
    assert hr_surveys[0]["response_count"] == 1
    assert hr_surveys[0]["avg_score"] == 4.0
    assert hr_surveys[0]["positive_pct"] == 100
    assert hr_surveys[0]["unique_respondent_count"] == 1
    assert hr_surveys[0]["metric_key"] == "work_life_balance"
    assert "user_id" not in hr_surveys[0]["comments"][0]

    upd = saas_client.patch(f"/api/hr/requests/{req_id}", json={"status": "approved", "hr_note": "Approved"})
    assert upd.status_code == 200
    assert upd.json()["status"] == "approved"

    # Admin suspends workspace -> blocks HR login and existing sessions
    saas_client.post("/api/auth/login", json={"email": "hr@atlas.labs", "password": "Password123!"})
    hr_cookies = dict(saas_client.cookies)
    saas_client.post("/api/auth/demo", json={"role": "admin"})
    saas_client.patch(f"/api/admin/companies/{ws_id}", json={"status": "suspended"})

    # Re-use suspended HR cookie
    saas_client.cookies.clear()
    saas_client.cookies.update(hr_cookies)
    assert saas_client.get("/api/dashboard").status_code == 403
    assert saas_client.post("/api/auth/login", json={"email": "hr@atlas.labs", "password": "Password123!"}).status_code == 403
