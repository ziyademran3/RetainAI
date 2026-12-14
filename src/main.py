from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Literal

import pandas as pd
from fastapi import FastAPI, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, model_validator

from src.predictor import AttritionPredictor

ROOT_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT_DIR / "models"
REPORTS_DIR = ROOT_DIR / "reports"
STATIC_DIR = ROOT_DIR / "static"

app = FastAPI(title="RetainAI — AI Employee Attrition Prediction", version="1.0.0")

_predictor: AttritionPredictor | None = None


def get_predictor() -> AttritionPredictor:
    global _predictor
    if _predictor is None:
        _predictor = AttritionPredictor(MODELS_DIR)
    return _predictor


DEPARTMENT_ROLES: dict[str, set[str]] = {
    "Sales": {"Sales Executive", "Sales Representative", "Manager"},
    "Research & Development": {
        "Research Scientist",
        "Laboratory Technician",
        "Manufacturing Director",
        "Healthcare Representative",
        "Research Director",
        "Manager",
    },
    "Human Resources": {"Human Resources", "Manager"},
}


class EmployeeInput(BaseModel):
    Age: int = Field(..., ge=18, le=75)
    Department: str = Field(..., min_length=1)
    JobRole: str = Field(..., min_length=1)
    MonthlyIncome: int = Field(..., gt=0, le=100000)
    OverTime: Literal["Yes", "No"]
    JobSatisfaction: int = Field(3, ge=1, le=4)
    WorkLifeBalance: int = Field(3, ge=1, le=4)
    EnvironmentSatisfaction: int = Field(3, ge=1, le=4)
    DistanceFromHome: int = Field(5, ge=0, le=100)
    YearsAtCompany: int = Field(5, ge=0, le=50)
    YearsSinceLastPromotion: int = Field(1, ge=0, le=50)
    StockOptionLevel: int = Field(1, ge=0, le=3)
    PercentSalaryHike: int = Field(14, ge=0, le=100)
    BusinessTravel: str = "Travel_Rarely"
    MaritalStatus: str = "Married"

    @model_validator(mode="after")
    def validate_consistency(self) -> "EmployeeInput":
        if self.YearsSinceLastPromotion > self.YearsAtCompany:
            raise ValueError("YearsSinceLastPromotion cannot exceed YearsAtCompany.")
        allowed_roles = DEPARTMENT_ROLES.get(self.Department)
        if allowed_roles is not None and self.JobRole not in allowed_roles:
            raise ValueError(f"JobRole '{self.JobRole}' is not valid for Department '{self.Department}'.")
        return self


@app.get("/api/health")
def health():
    return {"status": "ok", "model": get_predictor().best_model_name}


@app.get("/api/dashboard")
def get_dashboard():
    path = REPORTS_DIR / "dashboard_summary.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Dashboard summary not found. Run src/train.py first.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/model-insights")
def get_model_insights():
    path = REPORTS_DIR / "metrics.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Model metrics not found. Run src/train.py first.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.post("/api/predict")
def predict_employee(payload: EmployeeInput):
    predictor = get_predictor()
    return predictor.predict_single(payload.model_dump())


@app.post("/api/predict/batch")
async def predict_batch(file: UploadFile = File(...)):
    raw = await file.read()
    if not raw or not raw.strip():
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")

    df: pd.DataFrame | None = None
    for encoding in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            df = pd.read_csv(io.BytesIO(raw), encoding=encoding)
            break
        except Exception:
            continue

    if df is None:
        raise HTTPException(status_code=400, detail="Could not parse uploaded file as valid CSV.")

    try:
        return get_predictor().predict_batch(df)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/batch/template", response_class=PlainTextResponse)
def get_batch_template():
    sample_csv = (
        "EmployeeNumber,Age,Department,JobRole,MonthlyIncome,OverTime,"
        "JobSatisfaction,WorkLifeBalance,DistanceFromHome,YearsAtCompany,YearsSinceLastPromotion,StockOptionLevel,PercentSalaryHike\n"
        "2001,28,Sales,Sales Representative,2400,Yes,1,2,22,1,0,0,11\n"
        "2002,39,Research & Development,Research Scientist,6800,No,4,3,4,8,1,1,15\n"
        "2003,34,Human Resources,Human Resources,4200,Yes,2,2,14,3,3,0,12\n"
    )
    return PlainTextResponse(
        content=sample_csv,
        headers={"Content-Disposition": "attachment; filename=retainai_batch_template.csv"},
    )


if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return Response(status_code=204)


@app.get("/")
def serve_index():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        return {"message": "RetainAI API is running. Frontend static/index.html not built yet."}
    return FileResponse(index_path)
