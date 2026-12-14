from __future__ import annotations

from pathlib import Path
from typing import Any

import joblib
import pandas as pd

REQUIRED_BATCH_COLUMNS = {"Age", "Department", "JobRole", "MonthlyIncome", "OverTime"}


def classify_risk_tier(probability: float) -> str:
    if probability < 0.35:
        return "Low"
    if probability < 0.65:
        return "Medium"
    return "High"


class AttritionPredictor:
    """Loads the trained attrition pipeline and serves single/batch predictions with explanations."""

    def __init__(self, artifacts_dir: str | Path) -> None:
        bundle = joblib.load(Path(artifacts_dir) / "model.joblib")
        self.pipeline = bundle["pipeline"]
        self.best_model_name: str = bundle["best_model_name"]
        self.feature_columns: list[str] = bundle["feature_columns"]
        self.baseline_record: dict[str, Any] = bundle["baseline_record"]

    def _prepare_record(self, features: dict[str, Any]) -> dict[str, Any]:
        record = self.baseline_record.copy()
        for col in self.feature_columns:
            if col in features and features[col] is not None:
                record[col] = features[col]
        return record

    def predict_single(self, features: dict[str, Any]) -> dict[str, Any]:
        record = self._prepare_record(features)
        input_df = pd.DataFrame([record], columns=self.feature_columns)
        prob = float(self.pipeline.predict_proba(input_df)[0, 1])

        perturbed_rows: list[dict[str, Any]] = []
        perturbed_cols: list[str] = []
        for col in self.feature_columns:
            if record[col] != self.baseline_record[col]:
                alt = record.copy()
                alt[col] = self.baseline_record[col]
                perturbed_rows.append(alt)
                perturbed_cols.append(col)

        top_factors: list[dict[str, Any]] = []
        if perturbed_rows:
            alt_df = pd.DataFrame(perturbed_rows, columns=self.feature_columns)
            alt_probs = self.pipeline.predict_proba(alt_df)[:, 1]
            for col, alt_prob in zip(perturbed_cols, alt_probs):
                delta = round(float(prob - alt_prob), 4)
                if abs(delta) >= 0.001:
                    top_factors.append({
                        "feature": col,
                        "value": record[col],
                        "impact": delta,
                    })
            top_factors.sort(key=lambda x: abs(x["impact"]), reverse=True)

        if not top_factors:
            top_factors = [
                {"feature": "OverTime", "value": record["OverTime"], "impact": 0.0},
                {"feature": "MonthlyIncome", "value": record["MonthlyIncome"], "impact": 0.0},
                {"feature": "JobSatisfaction", "value": record["JobSatisfaction"], "impact": 0.0},
            ]

        return {
            "probability": round(prob, 4),
            "risk_tier": classify_risk_tier(prob),
            "top_factors": top_factors[:6],
        }

    def _identify_row_driver(self, row: pd.Series) -> str:
        if str(row.get("OverTime", "")) == "Yes":
            return "OverTime"
        if float(row.get("MonthlyIncome", 99999)) < float(self.baseline_record.get("MonthlyIncome", 5000)) * 0.7:
            return "MonthlyIncome"
        if int(row.get("JobSatisfaction", 3)) <= 2:
            return "JobSatisfaction"
        if int(row.get("WorkLifeBalance", 3)) <= 2:
            return "WorkLifeBalance"
        if int(row.get("YearsSinceLastPromotion", 0)) >= 4:
            return "YearsSinceLastPromotion"
        if int(row.get("DistanceFromHome", 0)) >= 15:
            return "DistanceFromHome"
        return "YearsAtCompany"

    def predict_batch(self, df: pd.DataFrame) -> dict[str, Any]:
        if df.empty:
            raise ValueError("Uploaded CSV contains no rows.")

        missing = sorted(REQUIRED_BATCH_COLUMNS - set(df.columns))
        if missing:
            raise ValueError(f"Missing required columns: {', '.join(missing)}")

        work_df = df.copy()
        for col in self.feature_columns:
            if col not in work_df.columns:
                work_df[col] = self.baseline_record[col]
            else:
                work_df[col] = work_df[col].fillna(self.baseline_record[col])

        probs = self.pipeline.predict_proba(work_df[self.feature_columns])[:, 1]

        rows: list[dict[str, Any]] = []
        counts = {"High": 0, "Medium": 0, "Low": 0}
        for idx, (_, row) in enumerate(work_df.iterrows()):
            prob = round(float(probs[idx]), 4)
            tier = classify_risk_tier(prob)
            counts[tier] += 1
            emp_id = int(row["EmployeeNumber"]) if "EmployeeNumber" in work_df.columns and pd.notna(row["EmployeeNumber"]) else idx + 1
            rows.append({
                "employee_number": emp_id,
                "age": int(row["Age"]),
                "department": str(row["Department"]),
                "job_role": str(row["JobRole"]),
                "monthly_income": int(row["MonthlyIncome"]),
                "over_time": str(row["OverTime"]),
                "distance_from_home": int(row["DistanceFromHome"]),
                "job_satisfaction": int(row["JobSatisfaction"]),
                "work_life_balance": int(row["WorkLifeBalance"]),
                "environment_satisfaction": int(row["EnvironmentSatisfaction"]),
                "stock_option_level": int(row["StockOptionLevel"]),
                "years_at_company": int(row["YearsAtCompany"]),
                "years_since_last_promotion": int(row["YearsSinceLastPromotion"]),
                "percent_salary_hike": int(row["PercentSalaryHike"]),
                "business_travel": str(row["BusinessTravel"]),
                "marital_status": str(row["MaritalStatus"]),
                "probability": prob,
                "risk_tier": tier,
                "top_driver": self._identify_row_driver(row),
            })

        rows.sort(key=lambda r: r["probability"], reverse=True)
        return {
            "summary": {
                "total": len(rows),
                "high": counts["High"],
                "medium": counts["Medium"],
                "low": counts["Low"],
            },
            "rows": rows,
        }
