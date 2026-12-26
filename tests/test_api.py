from pathlib import Path
from fastapi.testclient import TestClient
from src.main import app

client = TestClient(app)


def test_dashboard_and_model_insights():
    r_dash = client.get("/api/dashboard")
    assert r_dash.status_code == 200
    assert r_dash.json()["kpis"]["total_employees"] == 1470

    r_model = client.get("/api/model-insights")
    assert r_model.status_code == 200
    assert len(r_model.json()["models"]) == 3


def test_predict_validation_and_success():
    bad = client.post("/api/predict", json={"Age": -5})
    assert bad.status_code == 422

    ok = client.post(
        "/api/predict",
        json={
            "Age": 29,
            "Department": "Sales",
            "JobRole": "Sales Representative",
            "MonthlyIncome": 2500,
            "OverTime": "Yes",
            "JobSatisfaction": 1,
            "WorkLifeBalance": 2,
            "DistanceFromHome": 18,
            "YearsAtCompany": 1,
            "YearsSinceLastPromotion": 0,
            "StockOptionLevel": 0,
            "PercentSalaryHike": 11,
        },
    )
    assert ok.status_code == 200
    data = ok.json()
    assert 0.0 <= data["probability"] <= 1.0
    assert data["risk_tier"] in {"Low", "Medium", "High"}
    assert len(data["top_factors"]) > 0


def test_batch_rejects_empty_or_invalid_csv():
    res_empty = client.post("/api/predict/batch", files={"file": ("empty.csv", b"", "text/csv")})
    assert res_empty.status_code == 400

    res_missing = client.post("/api/predict/batch", files={"file": ("bad.csv", b"Age,Foo\n30,bar\n", "text/csv")})
    assert res_missing.status_code == 400


def test_predict_rejects_inconsistent_department_or_tenure():
    bad_role = client.post(
        "/api/predict",
        json={
            "Age": 30,
            "Department": "Sales",
            "JobRole": "Research Scientist",
            "MonthlyIncome": 4000,
            "OverTime": "No",
        },
    )
    assert bad_role.status_code == 422

    bad_promo = client.post(
        "/api/predict",
        json={
            "Age": 30,
            "Department": "Sales",
            "JobRole": "Sales Executive",
            "MonthlyIncome": 4000,
            "OverTime": "No",
            "YearsAtCompany": 2,
            "YearsSinceLastPromotion": 5,
        },
    )
    assert bad_promo.status_code == 422


def test_batch_template_download():
    res = client.get("/api/batch/template")
    assert res.status_code == 200
    assert "EmployeeNumber" in res.text
    assert "OverTime" in res.text


def test_dashboard_risk_distribution_and_ui_hooks():
    r_dash = client.get("/api/dashboard")
    assert r_dash.status_code == 200
    kpis = r_dash.json()["kpis"]
    dist = kpis["risk_distribution"]
    assert dist["low"] + dist["medium"] + dist["high"] == dist["active_total"]
    assert dist["high"] == kpis["high_risk_active_count"]

    html = Path("static/index.html").read_text(encoding="utf-8")
    for hook in ("distLowCount", "distMedCount", "distHighCount"):
        assert hook in html


def test_employees_directory_returns_all_active_employees():
    res = client.get("/api/employees/directory")
    assert res.status_code == 200
    payload = res.json()
    assert payload["summary"]["total"] == 1233
    assert len(payload["rows"]) == 1233
    assert payload["summary"]["high"] == 146
