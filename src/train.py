from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold, cross_val_predict, cross_validate, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

DEFAULT_EXCLUDED_COLUMNS = {"Attrition", "EmployeeCount", "Over18", "StandardHours", "EmployeeNumber"}

SEMANTIC_HINTS: dict[str, tuple[str, ...]] = {
    "department": ("department", "dept", "team", "division", "unit"),
    "job_role": ("jobrole", "job_role", "role", "title", "position"),
    "monthly_income": ("monthlyincome", "monthly_income", "income", "salary", "pay", "compensation"),
    "over_time": ("overtime", "over_time", "extra_hours", "ot"),
    "job_satisfaction": ("jobsatisfaction", "job_satisfaction", "satisfaction"),
    "work_life_balance": ("worklifebalance", "work_life_balance", "balance"),
    "years_at_company": ("yearsatcompany", "years_at_company", "tenure", "tenure_years"),
    "years_since_last_promotion": ("yearssincelastpromotion", "years_since_last_promotion", "last_promotion"),
}


def inspect_csv_columns(df: pd.DataFrame) -> dict[str, Any]:
    columns = [str(c) for c in df.columns]
    lower_map = {c.lower().replace(" ", "_"): c for c in columns}

    suggested_target = None
    for candidate in ("attrition", "left", "left_company", "turnover", "churn", "resigned", "status"):
        if candidate in lower_map:
            suggested_target = lower_map[candidate]
            break
    if suggested_target is None and columns:
        for col in columns:
            if df[col].dropna().nunique() == 2:
                suggested_target = col
                break

    column_values: dict[str, list[str]] = {}
    for col in columns:
        uniq = df[col].dropna().astype(str).unique().tolist()
        if 1 <= len(uniq) <= 15:
            column_values[col] = uniq

    suggested_positive = "Yes"
    if suggested_target and suggested_target in column_values:
        vals = column_values[suggested_target]
        for pref in ("Yes", "yes", "1", "True", "true", "Left", "left"):
            if pref in vals:
                suggested_positive = pref
                break
        else:
            suggested_positive = vals[0]

    suggested_id = None
    for candidate in ("employeenumber", "employee_number", "emp_id", "employee_id", "id"):
        if candidate in lower_map:
            suggested_id = lower_map[candidate]
            break

    suggested_mapping: dict[str, str] = {}
    for role, aliases in SEMANTIC_HINTS.items():
        for alias in aliases:
            if alias in lower_map and lower_map[alias] not in {suggested_target, suggested_id}:
                suggested_mapping[role] = lower_map[alias]
                break

    preview_df = df.head(5).fillna("")
    preview_rows = preview_df.astype(str).to_dict(orient="records")

    return {
        "row_count": int(len(df)),
        "columns": columns,
        "column_values": column_values,
        "preview_rows": preview_rows,
        "suggested_target": suggested_target,
        "suggested_positive": suggested_positive,
        "suggested_id": suggested_id,
        "suggested_mapping": suggested_mapping,
    }


def _build_preprocessor(numeric_features: list[str], categorical_features: list[str]) -> ColumnTransformer:
    transformers = []
    if numeric_features:
        transformers.append(
            (
                "num",
                Pipeline([("imputer", SimpleImputer(strategy="median")), ("scaler", StandardScaler())]),
                numeric_features,
            )
        )
    if categorical_features:
        transformers.append(
            (
                "cat",
                Pipeline([
                    ("imputer", SimpleImputer(strategy="most_frequent")),
                    ("encoder", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
                ]),
                categorical_features,
            )
        )
    return ColumnTransformer(transformers=transformers)


def _compute_baseline_record(
    df_features: pd.DataFrame, numeric_features: list[str], categorical_features: list[str]
) -> dict[str, Any]:
    baseline: dict[str, Any] = {}
    for col in numeric_features:
        series = pd.to_numeric(df_features[col], errors="coerce").dropna()
        med = float(series.median()) if not series.empty else 0.0
        baseline[col] = int(round(med)) if pd.api.types.is_integer_dtype(df_features[col]) else round(med, 2)
    for col in categorical_features:
        mode = df_features[col].dropna().mode()
        baseline[col] = str(mode.iloc[0]) if not mode.empty else ""
    return baseline


def _build_feature_schema(
    df_features: pd.DataFrame,
    numeric_features: list[str],
    categorical_features: list[str],
    baseline_record: dict[str, Any],
    column_mapping: dict[str, str],
) -> list[dict[str, Any]]:
    reverse_map = {v: k for k, v in (column_mapping or {}).items() if v}
    schema: list[dict[str, Any]] = []
    for col in df_features.columns:
        if col in numeric_features:
            series = pd.to_numeric(df_features[col], errors="coerce").dropna()
            min_v = float(series.min()) if not series.empty else 0.0
            max_v = float(series.max()) if not series.empty else 100.0
            if min_v == max_v:
                max_v = min_v + 1.0
            is_int = bool(pd.api.types.is_integer_dtype(df_features[col]))
            schema.append({
                "name": str(col),
                "kind": "numeric",
                "min": int(min_v) if is_int else round(min_v, 2),
                "max": int(max_v) if is_int else round(max_v, 2),
                "step": 1 if is_int or (max_v - min_v) >= 10 else 0.1,
                "default": baseline_record[col],
                "semantic_role": reverse_map.get(col),
            })
        elif col in categorical_features:
            opts = sorted(df_features[col].dropna().astype(str).unique().tolist())[:50]
            schema.append({
                "name": str(col),
                "kind": "categorical",
                "options": opts,
                "default": baseline_record[col],
                "semantic_role": reverse_map.get(col),
            })
    return schema


def _group_rate_list(df: pd.DataFrame, y: pd.Series, col: str, out_key: str) -> list[dict[str, Any]]:
    if not col or col not in df.columns:
        return []
    items = []
    tmp = pd.DataFrame({"grp": df[col].fillna("Unknown").astype(str), "y": y})
    for val, sub in tmp.groupby("grp"):
        cnt = int(sub["y"].sum())
        tot = int(len(sub))
        items.append({
            out_key: str(val),
            "total": tot,
            "attrition_count": cnt,
            "attrition_rate": round(cnt / tot * 100, 1) if tot else 0.0,
        })
    items.sort(key=lambda x: x["attrition_rate"], reverse=True)
    return items


def _compute_dashboard_summary(
    df: pd.DataFrame,
    y: pd.Series,
    oof_probs: np.ndarray,
    global_importance: list[dict[str, Any]],
    *,
    id_col: str | None = "EmployeeNumber",
    column_mapping: dict[str, str] | None = None,
) -> dict[str, Any]:
    cmap = column_mapping or {}
    dept_col = cmap.get("department") or ("Department" if "Department" in df.columns else "")
    role_col = cmap.get("job_role") or ("JobRole" if "JobRole" in df.columns else "")
    income_col = cmap.get("monthly_income") or ("MonthlyIncome" if "MonthlyIncome" in df.columns else "")
    ot_col = cmap.get("over_time") or ("OverTime" if "OverTime" in df.columns else "")
    js_col = cmap.get("job_satisfaction") or ("JobSatisfaction" if "JobSatisfaction" in df.columns else "")
    wlb_col = cmap.get("work_life_balance") or ("WorkLifeBalance" if "WorkLifeBalance" in df.columns else "")
    yc_col = cmap.get("years_at_company") or ("YearsAtCompany" if "YearsAtCompany" in df.columns else "")
    yp_col = cmap.get("years_since_last_promotion") or (
        "YearsSinceLastPromotion" if "YearsSinceLastPromotion" in df.columns else ""
    )

    df_scored = df.copy()
    df_scored["_y"] = y.values
    df_scored["predicted_prob"] = oof_probs

    active = df_scored[df_scored["_y"] == 0].copy()
    low_risk_active = active[active["predicted_prob"] < 0.35]
    medium_risk_active = active[(active["predicted_prob"] >= 0.35) & (active["predicted_prob"] < 0.65)]
    high_risk_active = active[active["predicted_prob"] >= 0.65]

    total_employees = int(len(df))
    attrition_count = int(y.sum())
    attrition_rate = round(attrition_count / total_employees * 100, 1) if total_employees else 0.0

    avg_income = 0
    if income_col and income_col in df.columns:
        inc_series = pd.to_numeric(df[income_col], errors="coerce").dropna()
        if not inc_series.empty:
            avg_income = int(round(float(inc_series.mean()), 0))

    by_department = _group_rate_list(df, y, dept_col, "department")
    by_overtime = _group_rate_list(df, y, ot_col, "overtime")
    by_job_role = _group_rate_list(df, y, role_col, "job_role")

    def _safe_int(row: pd.Series, col_name: str, default: int = 0) -> int:
        if not col_name or col_name not in row.index or pd.isna(row[col_name]):
            return default
        try:
            return int(round(float(row[col_name])))
        except Exception:
            return default

    def _safe_str(row: pd.Series, col_name: str, default: str = "—") -> str:
        if not col_name or col_name not in row.index or pd.isna(row[col_name]):
            return default
        return str(row[col_name])

    def _build_employee_entry(
        row: pd.Series,
        idx: int,
        *,
        include_raw: bool,
    ) -> dict[str, Any]:
        emp_num = _safe_int(row, id_col or "", idx + 1) if (id_col and id_col in df.columns) else idx + 1
        prob = round(float(row["predicted_prob"]), 4)
        ot_val = _safe_str(row, ot_col, "No")
        js_val = _safe_int(row, js_col, 3) if js_col else None
        if prob >= 0.65:
            tier = "High"
        elif prob >= 0.35:
            tier = "Medium"
        else:
            tier = "Low"
        if ot_val == "Yes":
            top_driver = "OverTime"
        elif js_val is not None and js_val <= 2:
            top_driver = "JobSatisfaction"
        else:
            top_driver = "MonthlyIncome"

        entry: dict[str, Any] = {
            "employee_number": emp_num,
            "department": _safe_str(row, dept_col, "General"),
            "job_role": _safe_str(row, role_col, "Staff"),
            "monthly_income": _safe_int(row, income_col, 0),
            "over_time": ot_val,
            "probability": prob,
            "risk_tier": tier,
            "top_driver": top_driver,
        }
        if include_raw:
            entry["raw_features"] = {
                str(c): (None if pd.isna(row[c]) else (int(row[c]) if isinstance(row[c], (int, np.integer)) else (round(float(row[c]), 2) if isinstance(row[c], (float, np.floating)) else str(row[c]))))
                for c in df.columns
                if c not in {"_y", "predicted_prob"}
            }
        # Include standard IBM fields when present for direct predictor hydration
        for std_col, key, default in (
            ("Age", "age", 30),
            ("DistanceFromHome", "distance_from_home", 5),
            ("EnvironmentSatisfaction", "environment_satisfaction", 3),
            ("StockOptionLevel", "stock_option_level", 0),
            ("PercentSalaryHike", "percent_salary_hike", 12),
        ):
            if std_col in df.columns:
                entry[key] = _safe_int(row, std_col, default)
        if js_col:
            entry["job_satisfaction"] = js_val
        if wlb_col:
            entry["work_life_balance"] = _safe_int(row, wlb_col, 3)
        if yc_col:
            entry["years_at_company"] = _safe_int(row, yc_col, 3)
        if yp_col:
            entry["years_since_last_promotion"] = _safe_int(row, yp_col, 1)
        if "BusinessTravel" in df.columns:
            entry["business_travel"] = _safe_str(row, "BusinessTravel", "Travel_Rarely")
        if "MaritalStatus" in df.columns:
            entry["marital_status"] = _safe_str(row, "MaritalStatus", "Married")
        return entry

    sorted_active = active.sort_values("predicted_prob", ascending=False)
    is_ibm_df = {"Age", "Department", "JobRole", "MonthlyIncome", "OverTime"}.issubset(set(df.columns))
    top_at_risk_employees = [
        _build_employee_entry(row, idx, include_raw=True)
        for idx, (_, row) in enumerate(sorted_active.head(10).iterrows())
    ]
    active_directory = [
        _build_employee_entry(row, idx, include_raw=not is_ibm_df)
        for idx, (_, row) in enumerate(sorted_active.iterrows())
    ]

    return {
        "kpis": {
            "total_employees": total_employees,
            "attrition_count": attrition_count,
            "attrition_rate": attrition_rate,
            "high_risk_active_count": int(len(high_risk_active)),
            "avg_monthly_income": avg_income,
            "risk_distribution": {
                "active_total": int(len(active)),
                "low": int(len(low_risk_active)),
                "medium": int(len(medium_risk_active)),
                "high": int(len(high_risk_active)),
            },
        },
        "by_department": by_department,
        "by_overtime": by_overtime,
        "by_job_role": by_job_role,
        "top_drivers": global_importance[:8],
        "top_at_risk_employees": top_at_risk_employees,
        "_active_directory": active_directory,
    }


def train_and_save(
    csv_path: str | Path,
    artifacts_dir: str | Path | None = None,
    *,
    models_dir: str | Path | None = None,
    reports_dir: str | Path | None = None,
    target_col: str = "Attrition",
    positive_value: str = "Yes",
    id_col: str | None = "EmployeeNumber",
    excluded_cols: set[str] | None = None,
    column_mapping: dict[str, str] | None = None,
    min_rows: int = 30,
) -> dict[str, Any]:
    csv_path = Path(csv_path)
    out_models = Path(models_dir or artifacts_dir or "models")
    out_reports = Path(reports_dir or artifacts_dir or "reports")
    out_models.mkdir(parents=True, exist_ok=True)
    out_reports.mkdir(parents=True, exist_ok=True)

    df = pd.read_csv(csv_path)
    if target_col not in df.columns:
        raise ValueError(f"Target column '{target_col}' not found in uploaded CSV.")

    # Drop blank/NaN target rows instead of silently mislabeling them as negative
    target_raw = df[target_col]
    valid_mask = target_raw.notna() & (target_raw.astype(str).str.strip() != "")
    df = df.loc[valid_mask].reset_index(drop=True)

    if len(df) < min_rows:
        raise ValueError(f"Dataset must contain at least {min_rows} valid rows for training (got {len(df)}).")

    y = (df[target_col].astype(str).str.strip() == str(positive_value).strip()).astype(int)
    if y.nunique() < 2:
        raise ValueError("Target column must contain both positive and negative classes for the chosen positive value.")
    min_class_count = int(y.value_counts().min())
    if min_class_count < 4:
        raise ValueError("Each class in the target column must have at least 4 records for stratified evaluation.")

    base_excluded = set(excluded_cols) if excluded_cols is not None else set(DEFAULT_EXCLUDED_COLUMNS)
    base_excluded.add(target_col)
    if id_col:
        base_excluded.add(id_col)

    feature_columns = [
        c for c in df.columns if c not in base_excluded and df[c].dropna().nunique() > 1
    ]
    if not feature_columns:
        raise ValueError("No valid predictive feature columns remain after exclusions.")

    X = df[feature_columns].copy()
    for col in feature_columns:
        if pd.api.types.is_bool_dtype(X[col]):
            X[col] = X[col].astype(int)

    numeric_features = X.select_dtypes(include=[np.number]).columns.tolist()
    categorical_features = [c for c in feature_columns if c not in numeric_features]
    for col in categorical_features:
        X[col] = X[col].where(X[col].notna(), np.nan)
        non_na = X[col].notna()
        X.loc[non_na, col] = X.loc[non_na, col].astype(str)

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    candidates = {
        "Logistic Regression": LogisticRegression(class_weight="balanced", max_iter=1000, random_state=42),
        "Random Forest": RandomForestClassifier(class_weight="balanced", n_estimators=200, random_state=42),
        "Gradient Boosting": GradientBoostingClassifier(random_state=42),
    }

    min_train_class = int(y_train.value_counts().min())
    n_splits = max(2, min(5, min_train_class))
    cv = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=42)

    model_results: list[dict[str, Any]] = []
    trained_pipelines: dict[str, Pipeline] = {}

    for name, clf in candidates.items():
        pipe = Pipeline([
            ("preprocessor", _build_preprocessor(numeric_features, categorical_features)),
            ("classifier", clf),
        ])
        cv_scores = cross_validate(
            pipe, X_train, y_train, cv=cv, scoring={"roc_auc": "roc_auc", "f1": "f1"}
        )
        cv_roc_auc = float(np.mean(cv_scores["test_roc_auc"]))
        cv_f1 = float(np.mean(cv_scores["test_f1"]))

        pipe.fit(X_train, y_train)
        y_pred = pipe.predict(X_test)
        y_prob = pipe.predict_proba(X_test)[:, 1]
        cm = confusion_matrix(y_test, y_pred).tolist()

        model_results.append({
            "name": name,
            "cv_roc_auc": round(cv_roc_auc, 4),
            "cv_f1": round(cv_f1, 4),
            "roc_auc": round(float(roc_auc_score(y_test, y_prob)), 4),
            "f1": round(float(f1_score(y_test, y_pred, zero_division=0)), 4),
            "recall": round(float(recall_score(y_test, y_pred, zero_division=0)), 4),
            "precision": round(float(precision_score(y_test, y_pred, zero_division=0)), 4),
            "accuracy": round(float(accuracy_score(y_test, y_pred)), 4),
            "confusion_matrix": cm,
        })
        trained_pipelines[name] = pipe

    model_results.sort(key=lambda m: (m["cv_f1"], m["cv_roc_auc"]), reverse=True)
    best_model_info = model_results[0]
    best_name = best_model_info["name"]
    best_pipeline = trained_pipelines[best_name]

    perm = permutation_importance(
        best_pipeline, X_test, y_test, n_repeats=10, random_state=42, scoring="roc_auc"
    )
    raw_imp = np.maximum(perm.importances_mean, 0.0)
    total_imp = float(raw_imp.sum()) or 1.0
    global_importance = [
        {"feature": col, "importance": round(float(val / total_imp), 4)}
        for col, val in zip(feature_columns, raw_imp)
    ]
    global_importance.sort(key=lambda x: x["importance"], reverse=True)

    baseline_record = _compute_baseline_record(X_train, numeric_features, categorical_features)
    resolved_mapping = dict(column_mapping or {})
    if not resolved_mapping and target_col == "Attrition" and "Department" in feature_columns:
        resolved_mapping = {
            "department": "Department",
            "job_role": "JobRole",
            "monthly_income": "MonthlyIncome",
            "over_time": "OverTime",
            "job_satisfaction": "JobSatisfaction",
            "work_life_balance": "WorkLifeBalance",
            "years_at_company": "YearsAtCompany",
            "years_since_last_promotion": "YearsSinceLastPromotion",
        }
    feature_schema = _build_feature_schema(
        X_train, numeric_features, categorical_features, baseline_record, resolved_mapping
    )

    oof_probs = np.zeros(len(df), dtype=float)
    train_oof = cross_val_predict(
        Pipeline([
            ("preprocessor", _build_preprocessor(numeric_features, categorical_features)),
            ("classifier", candidates[best_name]),
        ]),
        X_train,
        y_train,
        cv=cv,
        method="predict_proba",
    )[:, 1]
    oof_probs[X_train.index] = train_oof
    oof_probs[X_test.index] = best_pipeline.predict_proba(X_test)[:, 1]

    bundle = {
        "pipeline": best_pipeline,
        "best_model_name": best_name,
        "feature_columns": feature_columns,
        "numeric_features": numeric_features,
        "categorical_features": categorical_features,
        "baseline_record": baseline_record,
        "feature_schema": feature_schema,
        "column_mapping": resolved_mapping,
        "target_col": target_col,
        "positive_value": positive_value,
        "id_col": id_col,
    }
    joblib.dump(bundle, out_models / "model.joblib")

    metrics_payload = {
        "best_model": best_name,
        "dataset_size": int(len(df)),
        "train_size": int(len(X_train)),
        "test_size": int(len(X_test)),
        "models": model_results,
        "best_confusion_matrix": best_model_info["confusion_matrix"],
        "global_feature_importance": global_importance[:12],
    }
    (out_reports / "metrics.json").write_text(json.dumps(metrics_payload, indent=2), encoding="utf-8")

    dashboard_summary = _compute_dashboard_summary(
        df, y, oof_probs, global_importance, id_col=id_col, column_mapping=resolved_mapping
    )
    active_directory = dashboard_summary.pop("_active_directory", [])
    (out_reports / "active_employees.json").write_text(
        json.dumps(active_directory), encoding="utf-8"
    )
    (out_reports / "dashboard_summary.json").write_text(
        json.dumps(dashboard_summary, indent=2), encoding="utf-8"
    )
    return dashboard_summary


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    train_and_save(
        root / "data" / "WA_Fn-UseC_-HR-Employee-Attrition.csv",
        models_dir=root / "models",
        reports_dir=root / "reports",
    )
    print("Training complete. Model saved to", root / "models", "and reports to", root / "reports")
