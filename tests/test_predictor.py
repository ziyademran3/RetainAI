from pathlib import Path
import pandas as pd
import pytest
from src.predictor import AttritionPredictor


def test_predict_single_and_what_if_overtime():
    predictor = AttritionPredictor(Path("models"))
    base = predictor.baseline_record.copy()
    base["OverTime"] = "No"
    res_no = predictor.predict_single(base)

    high_ot = base.copy()
    high_ot["OverTime"] = "Yes"
    res_yes = predictor.predict_single(high_ot)

    assert 0.0 <= res_no["probability"] <= 1.0
    assert res_yes["risk_tier"] in {"Low", "Medium", "High"}
    assert len(res_yes["top_factors"]) > 0
    assert res_yes["probability"] != res_no["probability"]


def test_predict_batch_rejects_missing_columns():
    predictor = AttritionPredictor(Path("models"))
    bad_df = pd.DataFrame([{"Age": 30}])
    with pytest.raises(ValueError, match="Missing required columns"):
        predictor.predict_batch(bad_df)
