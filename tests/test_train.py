from pathlib import Path
import json
import joblib
from src.train import train_and_save


def test_train_and_save_creates_artifacts_without_leakage(tmp_path: Path):
    summary = train_and_save(
        csv_path=Path("data/WA_Fn-UseC_-HR-Employee-Attrition.csv"),
        artifacts_dir=tmp_path,
    )
    assert summary["kpis"]["total_employees"] == 1470
    assert (tmp_path / "model.joblib").exists()
    assert (tmp_path / "metrics.json").exists()
    assert (tmp_path / "dashboard_summary.json").exists()

    bundle = joblib.load(tmp_path / "model.joblib")
    excluded = {"Attrition", "EmployeeCount", "Over18", "StandardHours", "EmployeeNumber"}
    assert excluded.isdisjoint(set(bundle["feature_columns"]))

    metrics = json.loads((tmp_path / "metrics.json").read_text(encoding="utf-8"))
    assert len(metrics["models"]) == 3
    for m in metrics["models"]:
        assert 0.0 <= m["cv_roc_auc"] <= 1.0
        assert 0.0 <= m["cv_f1"] <= 1.0
        assert 0.0 <= m["roc_auc"] <= 1.0
        assert 0.0 <= m["f1"] <= 1.0


def test_dashboard_summary_includes_exact_risk_distribution(tmp_path: Path):
    summary = train_and_save(
        csv_path=Path("data/WA_Fn-UseC_-HR-Employee-Attrition.csv"),
        artifacts_dir=tmp_path,
    )
    kpis = summary["kpis"]
    dist = kpis["risk_distribution"]
    assert dist["active_total"] == kpis["total_employees"] - kpis["attrition_count"]
    assert dist["low"] + dist["medium"] + dist["high"] == dist["active_total"]
    assert dist["high"] == kpis["high_risk_active_count"]
    assert dist["low"] >= 0 and dist["medium"] >= 0 and dist["high"] >= 0


def test_compute_dashboard_summary_handles_zero_active_rows():
    import numpy as np
    import pandas as pd
    from src.train import _compute_dashboard_summary

    df = pd.DataFrame({"Department": ["Sales", "Sales"], "MonthlyIncome": [3000, 4000]})
    y = pd.Series([1, 1])
    probs = np.array([0.8, 0.9])
    summary = _compute_dashboard_summary(df, y, probs, [{"feature": "Department", "importance": 1.0}])
    assert summary["kpis"]["risk_distribution"] == {
        "active_total": 0,
        "low": 0,
        "medium": 0,
        "high": 0,
    }
