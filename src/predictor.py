from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import joblib
import pandas as pd

REQUIRED_BATCH_COLUMNS = {"Age", "Department", "JobRole", "MonthlyIncome", "OverTime"}
IBM_CORE_COLUMNS = {"Age", "Department", "JobRole", "MonthlyIncome", "OverTime", "YearsAtCompany"}


def classify_risk_tier(probability: float) -> str:
    if probability < 0.35:
        return "Low"
    if probability < 0.65:
        return "Medium"
    return "High"


class AttritionPredictor:
    """Loads a trained attrition pipeline and serves single/batch predictions with explanations."""

    def __init__(self, artifacts_dir: str | Path) -> None:
        bundle = joblib.load(Path(artifacts_dir) / "model.joblib")
        self.pipeline = bundle["pipeline"]
        self.best_model_name: str = bundle["best_model_name"]
        self.feature_columns: list[str] = bundle["feature_columns"]
        self.numeric_features: list[str] = bundle.get("numeric_features", [])
        self.categorical_features: list[str] = bundle.get("categorical_features", [])
        self.baseline_record: dict[str, Any] = bundle["baseline_record"]
        self.column_mapping: dict[str, str] = bundle.get("column_mapping") or {}
        self.id_col: str | None = bundle.get("id_col", "EmployeeNumber")
        self.is_ibm_compatible: bool = IBM_CORE_COLUMNS.issubset(set(self.feature_columns))
        if not self.column_mapping and self.is_ibm_compatible:
            self.column_mapping = {
                "department": "Department",
                "job_role": "JobRole",
                "monthly_income": "MonthlyIncome",
                "over_time": "OverTime",
                "job_satisfaction": "JobSatisfaction",
                "work_life_balance": "WorkLifeBalance",
                "years_at_company": "YearsAtCompany",
                "years_since_last_promotion": "YearsSinceLastPromotion",
            }
        self.feature_schema: list[dict[str, Any]] = bundle.get("feature_schema") or self._synthesize_schema()

    def _synthesize_schema(self) -> list[dict[str, Any]]:
        rev = {v: k for k, v in self.column_mapping.items() if v}
        schema = []
        for col in self.feature_columns:
            val = self.baseline_record.get(col)
            if col in self.numeric_features or isinstance(val, (int, float)):
                num_v = float(val or 0)
                schema.append({
                    "name": col,
                    "kind": "numeric",
                    "min": 0,
                    "max": max(100, int(num_v * 3)),
                    "step": 1,
                    "default": val,
                    "semantic_role": rev.get(col),
                })
            else:
                schema.append({
                    "name": col,
                    "kind": "categorical",
                    "options": [str(val)] if val is not None else [],
                    "default": str(val or ""),
                    "semantic_role": rev.get(col),
                })
        return schema

    def get_schema(self) -> dict[str, Any]:
        return {
            "best_model_name": self.best_model_name,
            "is_ibm_compatible": self.is_ibm_compatible,
            "column_mapping": self.column_mapping,
            "feature_schema": self.feature_schema,
            "baseline_record": self.baseline_record,
        }

    def validate_dynamic_features(self, features: dict[str, Any]) -> dict[str, Any]:
        cleaned: dict[str, Any] = {}
        num_set = set(self.numeric_features) or {
            s["name"] for s in self.feature_schema if s.get("kind") == "numeric"
        }
        for col in self.feature_columns:
            if col not in features or features[col] is None or features[col] == "":
                continue
            val = features[col]
            if col in num_set:
                try:
                    num = float(val)
                except (TypeError, ValueError) as exc:
                    raise ValueError(f"Feature '{col}' must be numeric.") from exc
                if not math.isfinite(num):
                    raise ValueError(f"Feature '{col}' must be a finite number.")
                cleaned[col] = num
            else:
                cleaned[col] = str(val)
        return cleaned

    def _prepare_record(self, features: dict[str, Any]) -> dict[str, Any]:
        record = self.baseline_record.copy()
        num_set = set(self.numeric_features)
        for col in self.feature_columns:
            if col in features and features[col] is not None:
                val = features[col]
                if isinstance(val, bool):
                    val = int(val)
                if col in num_set:
                    num = float(val)
                    if not math.isfinite(num):
                        raise ValueError(f"Feature '{col}' must be a finite number.")
                    record[col] = num
                else:
                    record[col] = str(val) if self.categorical_features and col in self.categorical_features else val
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
            fallback_cols = self.feature_columns[:3]
            top_factors = [
                {"feature": col, "value": record[col], "impact": 0.0}
                for col in fallback_cols
            ]

        return {
            "probability": round(prob, 4),
            "risk_tier": classify_risk_tier(prob),
            "top_factors": top_factors[:6],
        }

    def _identify_row_driver(self, row: pd.Series) -> str:
        cmap = self.column_mapping
        ot_col = cmap.get("over_time", "OverTime")
        inc_col = cmap.get("monthly_income", "MonthlyIncome")
        js_col = cmap.get("job_satisfaction", "JobSatisfaction")
        wlb_col = cmap.get("work_life_balance", "WorkLifeBalance")
        yp_col = cmap.get("years_since_last_promotion", "YearsSinceLastPromotion")

        if ot_col in row.index and str(row.get(ot_col, "")).lower() in {"yes", "true", "1"}:
            return ot_col
        if inc_col in row.index and inc_col in self.baseline_record:
            try:
                if float(row[inc_col]) < float(self.baseline_record[inc_col]) * 0.7:
                    return inc_col
            except (TypeError, ValueError):
                pass
        if js_col in row.index:
            try:
                if int(float(row[js_col])) <= 2:
                    return js_col
            except (TypeError, ValueError):
                pass
        if wlb_col in row.index:
            try:
                if int(float(row[wlb_col])) <= 2:
                    return wlb_col
            except (TypeError, ValueError):
                pass
        if yp_col in row.index:
            try:
                if int(float(row[yp_col])) >= 4:
                    return yp_col
            except (TypeError, ValueError):
                pass
        if "DistanceFromHome" in row.index:
            try:
                if int(float(row["DistanceFromHome"])) >= 15:
                    return "DistanceFromHome"
            except (TypeError, ValueError):
                pass
        return cmap.get("years_at_company") or self.feature_columns[0]

    def predict_batch(self, df: pd.DataFrame) -> dict[str, Any]:
        if df.empty:
            raise ValueError("Uploaded CSV contains no rows.")

        if self.is_ibm_compatible:
            missing = sorted(REQUIRED_BATCH_COLUMNS - set(df.columns))
            if missing:
                raise ValueError(f"Missing required columns: {', '.join(missing)}")
        else:
            overlap = set(self.feature_columns) & set(df.columns)
            min_required = max(1, math.ceil(len(self.feature_columns) * 0.5))
            if len(overlap) < min_required:
                raise ValueError(
                    f"Uploaded CSV must include at least {min_required} trained feature columns (matched {len(overlap)} of {len(self.feature_columns)})."
                )

        work_df = df.copy()
        num_set = set(self.numeric_features)
        cat_set = set(self.categorical_features)
        for col in self.feature_columns:
            if col not in work_df.columns:
                work_df[col] = self.baseline_record[col]
            else:
                work_df[col] = work_df[col].fillna(self.baseline_record[col])
            if col in num_set:
                work_df[col] = pd.to_numeric(work_df[col], errors="coerce").fillna(self.baseline_record[col])
            elif col in cat_set:
                work_df[col] = work_df[col].astype(str)

        probs = self.pipeline.predict_proba(work_df[self.feature_columns])[:, 1]

        cmap = self.column_mapping
        dept_col = cmap.get("department", "Department")
        role_col = cmap.get("job_role", "JobRole")
        inc_col = cmap.get("monthly_income", "MonthlyIncome")
        ot_col = cmap.get("over_time", "OverTime")
        id_col = self.id_col if self.id_col else None

        rows: list[dict[str, Any]] = []
        counts = {"High": 0, "Medium": 0, "Low": 0}
        for idx, (_, row) in enumerate(work_df.iterrows()):
            prob = round(float(probs[idx]), 4)
            tier = classify_risk_tier(prob)
            counts[tier] += 1

            if id_col and id_col in work_df.columns and pd.notna(row[id_col]):
                try:
                    emp_id: int | str = int(row[id_col])
                except (TypeError, ValueError):
                    emp_id = str(row[id_col])
            else:
                emp_id = idx + 1

            def _int_val(col_name: str, default: int = 0) -> int:
                if col_name not in row.index or pd.isna(row[col_name]):
                    return default
                try:
                    return int(round(float(row[col_name])))
                except (TypeError, ValueError):
                    return default

            def _str_val(col_name: str, default: str = "—") -> str:
                if col_name not in row.index or pd.isna(row[col_name]):
                    return default
                return str(row[col_name])

            item: dict[str, Any] = {
                "employee_number": emp_id,
                "department": _str_val(dept_col, "General"),
                "job_role": _str_val(role_col, "Staff"),
                "monthly_income": _int_val(inc_col, 0),
                "over_time": _str_val(ot_col, "No"),
                "probability": prob,
                "risk_tier": tier,
                "top_driver": self._identify_row_driver(row),
                "raw_features": {
                    col: (
                        int(row[col])
                        if isinstance(row[col], int)
                        else (round(float(row[col]), 2) if isinstance(row[col], float) else str(row[col]))
                    )
                    for col in self.feature_columns
                },
            }
            if self.is_ibm_compatible:
                item.update({
                    "age": _int_val("Age", 30),
                    "distance_from_home": _int_val("DistanceFromHome", 5),
                    "job_satisfaction": _int_val("JobSatisfaction", 3),
                    "work_life_balance": _int_val("WorkLifeBalance", 3),
                    "environment_satisfaction": _int_val("EnvironmentSatisfaction", 3),
                    "stock_option_level": _int_val("StockOptionLevel", 0),
                    "years_at_company": _int_val("YearsAtCompany", 3),
                    "years_since_last_promotion": _int_val("YearsSinceLastPromotion", 1),
                    "percent_salary_hike": _int_val("PercentSalaryHike", 12),
                    "business_travel": _str_val("BusinessTravel", "Travel_Rarely"),
                    "marital_status": _str_val("MaritalStatus", "Married"),
                })
            rows.append(item)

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
