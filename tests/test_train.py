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
