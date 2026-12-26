from pathlib import Path
import pandas as pd
import pytest
from src.train import train_and_save, inspect_csv_columns
from src.predictor import AttritionPredictor


def _make_custom_df(n: int = 40) -> pd.DataFrame:
    rows = []
    for i in range(n):
        left = "1" if i % 4 == 0 else "0"
        rows.append({
            "emp_id": 100 + i,
            "team": "Engineering" if i % 2 == 0 else "Support",
            "salary": 2500 + (i % 5) * 900,
            "extra_hours": "Yes" if left == "1" else "No",
            "tenure_years": (i % 7) + 1,
            "left_company": left,
        })
    return pd.DataFrame(rows)


def test_custom_csv_training_and_dynamic_prediction(tmp_path: Path):
    csv_path = tmp_path / "custom.csv"
    df = _make_custom_df(40)
    df.to_csv(csv_path, index=False)

    suggestion = inspect_csv_columns(df)
    assert "left_company" in suggestion["columns"]

    summary = train_and_save(
        csv_path=csv_path,
        models_dir=tmp_path / "m",
        reports_dir=tmp_path / "r",
        target_col="left_company",
        positive_value="1",
        id_col="emp_id",
        column_mapping={
            "department": "team",
            "monthly_income": "salary",
            "over_time": "extra_hours",
            "years_at_company": "tenure_years",
        },
    )
    assert summary["kpis"]["total_employees"] == 40

    predictor = AttritionPredictor(tmp_path / "m")
    schema = predictor.get_schema()
    assert schema["column_mapping"]["monthly_income"] == "salary"
    res = predictor.predict_single({"team": "Support", "salary": 2600, "extra_hours": "Yes", "tenure_years": 1})
    assert 0.0 <= res["probability"] <= 1.0
    assert res["risk_tier"] in {"Low", "Medium", "High"}

    batch = predictor.predict_batch(df.drop(columns=["left_company"]).head(5))
    assert batch["summary"]["total"] == 5
    assert len(batch["rows"]) == 5


def test_custom_training_rejects_too_few_rows_or_single_class(tmp_path: Path):
    small_csv = tmp_path / "small.csv"
    _make_custom_df(15).to_csv(small_csv, index=False)
    with pytest.raises(ValueError, match="at least 30"):
        train_and_save(small_csv, artifacts_dir=tmp_path / "s", target_col="left_company", positive_value="1")

    one_class_csv = tmp_path / "one.csv"
    df = _make_custom_df(35)
    df["left_company"] = "0"
    df.to_csv(one_class_csv, index=False)
    with pytest.raises(ValueError, match="both positive and negative"):
        train_and_save(one_class_csv, artifacts_dir=tmp_path / "o", target_col="left_company", positive_value="1")
