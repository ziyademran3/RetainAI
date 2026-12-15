from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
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

EXCLUDED_COLUMNS = {"Attrition", "EmployeeCount", "Over18", "StandardHours", "EmployeeNumber"}


def _build_preprocessor(numeric_features: list[str], categorical_features: list[str]) -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), numeric_features),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), categorical_features),
        ]
    )


def _compute_baseline_record(df_features: pd.DataFrame, numeric_features: list[str], categorical_features: list[str]) -> dict[str, Any]:
    baseline: dict[str, Any] = {}
    for col in numeric_features:
        baseline[col] = int(round(float(df_features[col].median())))
    for col in categorical_features:
        baseline[col] = str(df_features[col].mode().iloc[0])
    return baseline


def _compute_dashboard_summary(
    df: pd.DataFrame,
    oof_probs: np.ndarray,
    global_importance: list[dict[str, Any]],
) -> dict[str, Any]:
    df_scored = df.copy()
    df_scored["predicted_prob"] = oof_probs

    active = df_scored[df_scored["Attrition"] == "No"].copy()
    high_risk_active = active[active["predicted_prob"] >= 0.65]

    total_employees = int(len(df))
    attrition_count = int((df["Attrition"] == "Yes").sum())
    attrition_rate = round(attrition_count / total_employees * 100, 1)
    avg_income = round(float(df["MonthlyIncome"].mean()), 0)

    by_department = []
    for dept, grp in df.groupby("Department"):
        cnt = int((grp["Attrition"] == "Yes").sum())
        tot = int(len(grp))
        by_department.append({
            "department": str(dept),
            "total": tot,
            "attrition_count": cnt,
            "attrition_rate": round(cnt / tot * 100, 1),
        })
    by_department.sort(key=lambda x: x["attrition_rate"], reverse=True)

    by_overtime = []
    for ot, grp in df.groupby("OverTime"):
        cnt = int((grp["Attrition"] == "Yes").sum())
        tot = int(len(grp))
        by_overtime.append({
            "overtime": str(ot),
            "total": tot,
            "attrition_count": cnt,
            "attrition_rate": round(cnt / tot * 100, 1),
        })

    by_job_role = []
    for role, grp in df.groupby("JobRole"):
        cnt = int((grp["Attrition"] == "Yes").sum())
        tot = int(len(grp))
        by_job_role.append({
            "job_role": str(role),
            "total": tot,
            "attrition_count": cnt,
            "attrition_rate": round(cnt / tot * 100, 1),
        })
    by_job_role.sort(key=lambda x: x["attrition_rate"], reverse=True)

    top_risk_df = active.sort_values("predicted_prob", ascending=False).head(10)
    top_at_risk_employees = [
        {
            "employee_number": int(row["EmployeeNumber"]),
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
            "probability": round(float(row["predicted_prob"]), 4),
        }
        for _, row in top_risk_df.iterrows()
    ]

    return {
        "kpis": {
            "total_employees": total_employees,
            "attrition_count": attrition_count,
            "attrition_rate": attrition_rate,
            "high_risk_active_count": int(len(high_risk_active)),
            "avg_monthly_income": int(avg_income),
        },
        "by_department": by_department,
        "by_overtime": by_overtime,
        "by_job_role": by_job_role,
        "top_drivers": global_importance[:8],
        "top_at_risk_employees": top_at_risk_employees,
    }


def train_and_save(
    csv_path: str | Path,
    artifacts_dir: str | Path | None = None,
    *,
    models_dir: str | Path | None = None,
    reports_dir: str | Path | None = None,
) -> dict[str, Any]:
    csv_path = Path(csv_path)
    out_models = Path(models_dir or artifacts_dir or "models")
    out_reports = Path(reports_dir or artifacts_dir or "reports")
    out_models.mkdir(parents=True, exist_ok=True)
    out_reports.mkdir(parents=True, exist_ok=True)

    df = pd.read_csv(csv_path)
    y = (df["Attrition"] == "Yes").astype(int)
    feature_columns = [c for c in df.columns if c not in EXCLUDED_COLUMNS]
    X = df[feature_columns].copy()

    numeric_features = X.select_dtypes(include=[np.number]).columns.tolist()
    categorical_features = [c for c in feature_columns if c not in numeric_features]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    candidates = {
        "Logistic Regression": LogisticRegression(class_weight="balanced", max_iter=1000, random_state=42),
        "Random Forest": RandomForestClassifier(class_weight="balanced", n_estimators=200, random_state=42),
        "Gradient Boosting": GradientBoostingClassifier(random_state=42),
    }

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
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

    # Out-of-sample probabilities for dashboard summary: OOF on train, held-out on test.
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

    dashboard_summary = _compute_dashboard_summary(df, oof_probs, global_importance)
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
