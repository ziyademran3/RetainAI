from __future__ import annotations

import csv
import io
import json
import os
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import pandas as pd
from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError, model_validator

from src.auth import (
    TIER_ROW_LIMITS,
    create_session,
    delete_session,
    ensure_active_workspace,
    ensure_tier,
    get_session_context,
    hash_password,
    verify_password,
)
from src.db import (
    create_user,
    create_workspace,
    get_connection,
    get_db_path,
    get_user_by_email,
    get_user_by_id,
    get_workspace,
    get_workspace_by_slug,
    init_db_and_seed,
    list_workspace_employees,
    list_workspaces,
    seed_default_courses,
    update_user_password,
    update_workspace,
)
from src.predictor import AttritionPredictor
from src.train import inspect_csv_columns, train_and_save

ROOT_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT_DIR / "static"
SESSION_COOKIE = "retainai_session"
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
DEMO_RESET_ALLOWED_EMAILS = {"oury@nilefoods.example", "oury.emp@nilefoods.example"}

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

_predictors: dict[str, AttritionPredictor] = {}
_seeded_db_path: str | None = None


def _models_dir() -> Path:
    return Path(os.environ.get("RETAINAI_MODELS_DIR") or (ROOT_DIR / "models"))


def _reports_dir() -> Path:
    return Path(os.environ.get("RETAINAI_REPORTS_DIR") or (ROOT_DIR / "reports"))


def _storage_dir() -> Path:
    return Path(os.environ.get("RETAINAI_STORAGE_DIR") or (ROOT_DIR / "storage"))


def reset_runtime_state() -> None:
    global _seeded_db_path
    _predictors.clear()
    _seeded_db_path = None


def _ensure_initialized() -> None:
    global _seeded_db_path
    db_path = str(get_db_path())
    if _seeded_db_path != db_path:
        init_db_and_seed(models_dir=_models_dir(), reports_dir=_reports_dir())
        _seeded_db_path = db_path


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _ensure_initialized()
    yield


app = FastAPI(title="RetainAI — AI Employee Attrition Prediction", version="2.0.0", lifespan=lifespan)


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


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)


class DemoLoginRequest(BaseModel):
    role: Literal["hr", "employee", "admin"] = "hr"


class DemoResetRequest(BaseModel):
    email: str = Field(..., min_length=3)
    new_password: str = Field(..., min_length=6)


class OnboardingWorkspaceRequest(BaseModel):
    company_name: str = Field(..., min_length=2, max_length=100)
    company_size: str = Field("100-500", min_length=1)
    plan: Literal["starter", "pro", "enterprise"] = "pro"
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=6)
    full_name: str = Field("HR Admin", min_length=2, max_length=100)


class OnboardingTrainRequest(BaseModel):
    target_col: str = Field(..., min_length=1)
    positive_value: str = Field(..., min_length=1)
    id_col: str | None = None
    column_mapping: dict[str, str] = Field(default_factory=dict)


class CreateEmployeeRequest(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=6)
    full_name: str = Field(..., min_length=2, max_length=100)
    department: str = Field("General", max_length=80)
    job_role: str = Field("Staff", max_length=80)
    employee_number: int | None = None


class ResetEmployeePasswordRequest(BaseModel):
    new_password: str = Field(..., min_length=6)


class CreateSurveyRequest(BaseModel):
    title_en: str = Field(..., min_length=2, max_length=150)
    title_ar: str = Field("", max_length=150)
    question_en: str = Field(..., min_length=4, max_length=400)
    question_ar: str = Field("", max_length=400)
    metric_key: Literal[
        "job_satisfaction",
        "work_life_balance",
        "environment_satisfaction",
        "career_growth",
        "general",
    ] = "general"


class SurveyRespondRequest(BaseModel):
    score: int = Field(..., ge=1, le=5)
    comment: str = Field("", max_length=500)


class CreateEmployeePortalRequest(BaseModel):
    category: Literal["one_on_one", "flex_hours", "training", "compensation", "other"] = "other"
    title: str = Field(..., min_length=2, max_length=150)
    details: str = Field("", max_length=800)


class UpdateHrRequestStatus(BaseModel):
    status: Literal["pending", "in_review", "approved", "declined"]
    hr_note: str = Field("", max_length=400)


class CreateCourseRequest(BaseModel):
    title_en: str = Field(..., min_length=2, max_length=150)
    title_ar: str = Field("", max_length=150)
    category: str = Field("Skills", max_length=50)
    duration_hours: int = Field(2, ge=1, le=100)
    description_en: str = Field("", max_length=400)
    description_ar: str = Field("", max_length=400)


class CourseProgressRequest(BaseModel):
    status: Literal["not_started", "in_progress", "completed"]


class AdminCompanyPatch(BaseModel):
    plan: Literal["starter", "pro", "enterprise"] | None = None
    status: Literal["active", "suspended"] | None = None


def _extract_token(request: Request) -> str | None:
    cookie_tok = request.cookies.get(SESSION_COOKIE)
    if cookie_tok:
        return cookie_tok
    auth_hdr = request.headers.get("Authorization", "")
    if auth_hdr.lower().startswith("bearer "):
        return auth_hdr[7:].strip()
    return None


def _public_user(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": user["id"],
        "workspace_id": user.get("workspace_id"),
        "email": user["email"],
        "role": user["role"],
        "full_name": user["full_name"],
        "department": user.get("department", ""),
        "job_role": user.get("job_role", ""),
        "employee_number": user.get("employee_number"),
        "is_demo": user.get("is_demo", 0),
    }


def _public_workspace(ws: dict[str, Any] | None) -> dict[str, Any] | None:
    if ws is None:
        return None
    return {
        "id": ws["id"],
        "slug": ws["slug"],
        "name": ws["name"],
        "company_size": ws["company_size"],
        "plan": ws["plan"],
        "status": ws["status"],
        "target_col": ws["target_col"],
        "positive_value": ws["positive_value"],
        "id_col": ws["id_col"],
        "column_mapping": ws.get("column_mapping", {}),
        "uses_demo_model": ws.get("uses_demo_model", 1),
        "is_demo": ws.get("is_demo", 0),
    }


def _require_context(request: Request, allowed_roles: set[str] | None = None) -> dict[str, Any]:
    _ensure_initialized()
    token = _extract_token(request)
    with get_connection() as conn:
        ctx = get_session_context(conn, token)
    if ctx is None:
        raise HTTPException(status_code=401, detail="Authentication required.")
    user = ctx["user"]
    if allowed_roles and user["role"] not in allowed_roles:
        raise HTTPException(status_code=403, detail="You do not have permission to access this resource.")
    if user["role"] != "admin":
        ensure_active_workspace(ctx["workspace"])
    return ctx


def _resolve_hr_or_demo_workspace(request: Request) -> dict[str, Any]:
    _ensure_initialized()
    token = _extract_token(request)
    with get_connection() as conn:
        if token:
            ctx = get_session_context(conn, token)
            if ctx is None:
                raise HTTPException(status_code=401, detail="Session expired or invalid. Please sign in again.")
            role = ctx["user"]["role"]
            if role == "employee":
                raise HTTPException(status_code=403, detail="Employees cannot access HR analytics endpoints.")
            if role == "hr":
                return ensure_active_workspace(ctx["workspace"])
        demo_ws = get_workspace(conn, "demo-nile-foods")
    if demo_ws is None:
        raise HTTPException(status_code=404, detail="Demo workspace not found.")
    return demo_ws


def _workspace_artifacts_dirs(workspace: dict[str, Any]) -> tuple[Path, Path]:
    if workspace.get("uses_demo_model", 1) == 1:
        demo_models = _models_dir() / "workspaces" / "demo-nile-foods"
        demo_reports = _reports_dir() / "workspaces" / "demo-nile-foods"
        if (demo_models / "model.joblib").exists():
            return demo_models, demo_reports
        return _models_dir(), _reports_dir()
    ws_id = workspace["id"]
    return _models_dir() / "workspaces" / ws_id, _reports_dir() / "workspaces" / ws_id


def get_predictor(workspace: dict[str, Any] | None = None) -> AttritionPredictor:
    _ensure_initialized()
    if workspace is None:
        with get_connection() as conn:
            workspace = get_workspace(conn, "demo-nile-foods")
    if workspace is None:
        return AttritionPredictor(_models_dir())

    models_path, _ = _workspace_artifacts_dirs(workspace)
    cache_key = str(models_path.resolve())
    if cache_key not in _predictors:
        _predictors[cache_key] = AttritionPredictor(models_path)
    return _predictors[cache_key]


async def _read_upload_bounded(file: UploadFile) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Uploaded file exceeds 10 MB size limit.")
        chunks.append(chunk)
    return b"".join(chunks)


def _parse_csv_bytes(raw: bytes) -> pd.DataFrame:
    if not raw or not raw.strip():
        raise HTTPException(status_code=400, detail="Uploaded CSV file is empty.")
    for encoding in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            return pd.read_csv(io.BytesIO(raw), encoding=encoding)
        except Exception:
            continue
    raise HTTPException(status_code=400, detail="Could not parse uploaded file as valid CSV.")


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        max_age=7 * 24 * 3600,
    )


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "company"
    return f"{base[:30]}-{uuid.uuid4().hex[:6]}"


# ---------------- AUTH ENDPOINTS ----------------

@app.post("/api/auth/login")
def auth_login(payload: LoginRequest, response: Response):
    _ensure_initialized()
    with get_connection() as conn:
        user = get_user_by_email(conn, payload.email)
        if user is None or not verify_password(payload.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        workspace = get_workspace(conn, user["workspace_id"]) if user.get("workspace_id") else None
        if user["role"] != "admin":
            ensure_active_workspace(workspace)
        token = create_session(conn, user)
    _set_session_cookie(response, token)
    return {"user": _public_user(user), "workspace": _public_workspace(workspace)}


@app.post("/api/auth/demo")
def auth_demo(payload: DemoLoginRequest, response: Response):
    _ensure_initialized()
    demo_emails = {
        "hr": "oury@nilefoods.example",
        "employee": "oury.emp@nilefoods.example",
        "admin": "admin@retainai.example",
    }
    email = demo_emails[payload.role]
    with get_connection() as conn:
        user = get_user_by_email(conn, email)
        if user is None:
            raise HTTPException(status_code=404, detail="Demo account not found.")
        workspace = get_workspace(conn, user["workspace_id"]) if user.get("workspace_id") else None
        if user["role"] != "admin":
            ensure_active_workspace(workspace)
        token = create_session(conn, user)
    _set_session_cookie(response, token)
    return {"user": _public_user(user), "workspace": _public_workspace(workspace)}


@app.post("/api/auth/logout")
def auth_logout(request: Request, response: Response):
    _ensure_initialized()
    token = _extract_token(request)
    if token:
        with get_connection() as conn:
            delete_session(conn, token)
    response.delete_cookie(SESSION_COOKIE)
    return {"ok": True}


@app.get("/api/auth/me")
def auth_me(request: Request):
    _ensure_initialized()
    token = _extract_token(request)
    with get_connection() as conn:
        ctx = get_session_context(conn, token)
    if ctx is None:
        return {"authenticated": False, "user": None, "workspace": None}
    ws = ctx["workspace"]
    if ctx["user"]["role"] != "admin" and ws and ws.get("status") == "suspended":
        raise HTTPException(status_code=403, detail="This workspace is suspended.")
    return {
        "authenticated": True,
        "user": _public_user(ctx["user"]),
        "workspace": _public_workspace(ws),
    }


@app.post("/api/auth/reset-demo-password")
def auth_reset_demo_password(payload: DemoResetRequest):
    _ensure_initialized()
    email_norm = payload.email.strip().lower()
    if email_norm not in DEMO_RESET_ALLOWED_EMAILS:
        raise HTTPException(
            status_code=403,
            detail="Self-service password reset is only enabled for Demo HR and Demo Employee accounts.",
        )
    with get_connection() as conn:
        user = get_user_by_email(conn, email_norm)
        if user is None or user.get("is_demo") != 1:
            raise HTTPException(
                status_code=403,
                detail="Self-service password reset is only enabled for demo accounts.",
            )
        update_user_password(conn, user["id"], hash_password(payload.new_password))
    return {"ok": True, "message": "Demo account password updated."}


@app.get("/api/public/landing-preview")
def public_landing_preview():
    _ensure_initialized()
    with get_connection() as conn:
        demo_ws = get_workspace(conn, "demo-nile-foods")
    if demo_ws is None:
        raise HTTPException(status_code=404, detail="Demo workspace not found.")
    _, reports_path = _workspace_artifacts_dirs(demo_ws)
    path = reports_path / "dashboard_summary.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Demo dashboard summary not found.")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {
        "kpis": data.get("kpis", {}),
        "top_at_risk_employees": (data.get("top_at_risk_employees") or [])[:1],
    }


# ---------------- ONBOARDING ENDPOINTS ----------------

@app.post("/api/onboarding/workspace")
def onboarding_create_workspace(payload: OnboardingWorkspaceRequest, response: Response):
    _ensure_initialized()
    with get_connection() as conn:
        if get_user_by_email(conn, payload.email) is not None:
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        ws_id = f"ws-{uuid.uuid4().hex[:10]}"
        slug = _slugify(payload.company_name)
        while get_workspace_by_slug(conn, slug) is not None:
            slug = _slugify(payload.company_name)

        ws = create_workspace(
            conn,
            workspace_id=ws_id,
            slug=slug,
            name=payload.company_name.strip(),
            company_size=payload.company_size,
            plan=payload.plan,
            uses_demo_model=1,
            is_demo=0,
        )
        user = create_user(
            conn,
            workspace_id=ws_id,
            email=payload.email,
            password_hash=hash_password(payload.password),
            role="hr",
            full_name=payload.full_name.strip(),
            department="Human Resources",
            job_role="HR Owner",
            is_demo=0,
        )
        seed_default_courses(conn, ws_id)
        token = create_session(conn, user)
    _set_session_cookie(response, token)
    return {"user": _public_user(user), "workspace": _public_workspace(ws)}


@app.post("/api/onboarding/upload")
async def onboarding_upload_csv(request: Request, file: UploadFile = File(...)):
    ctx = _require_context(request, {"hr"})
    ws = ctx["workspace"]
    if ws.get("is_demo") == 1:
        raise HTTPException(status_code=403, detail="Demo workspace CSV cannot be overwritten.")
    raw = await _read_upload_bounded(file)
    df = _parse_csv_bytes(raw)
    if df.empty:
        raise HTTPException(status_code=400, detail="Uploaded CSV contains no rows.")

    limit = TIER_ROW_LIMITS.get(ws["plan"])
    if limit is not None and len(df) > limit:
        raise HTTPException(
            status_code=403,
            detail=f"Uploaded dataset has {len(df)} rows, exceeding the {ws['plan'].title()} plan limit of {limit} rows.",
        )

    uploads_dir = _storage_dir() / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    csv_dest = uploads_dir / f"{ws['id']}.csv"
    df.to_csv(csv_dest, index=False)
    return inspect_csv_columns(df)


@app.post("/api/onboarding/train")
def onboarding_train_model(request: Request, payload: OnboardingTrainRequest):
    ctx = _require_context(request, {"hr"})
    ws = ctx["workspace"]
    if ws.get("is_demo") == 1:
        raise HTTPException(status_code=403, detail="Demo workspace model cannot be overwritten.")

    if ws["plan"] == "starter":
        with get_connection() as conn:
            updated = update_workspace(
                conn,
                ws["id"],
                target_col=payload.target_col,
                positive_value=payload.positive_value,
                id_col=payload.id_col,
                column_mapping=payload.column_mapping,
                uses_demo_model=1,
            )
        return {
            "uses_demo_model": 1,
            "workspace": _public_workspace(updated),
            "message": "Starter plan uses the pre-trained demo model. Upgrade to Pro for custom company training.",
        }

    csv_path = _storage_dir() / "uploads" / f"{ws['id']}.csv"
    if not csv_path.exists():
        raise HTTPException(status_code=400, detail="No uploaded CSV found for this workspace. Upload data in Step 2 first.")

    ws_models = _models_dir() / "workspaces" / ws["id"]
    ws_reports = _reports_dir() / "workspaces" / ws["id"]
    try:
        summary = train_and_save(
            csv_path=csv_path,
            models_dir=ws_models,
            reports_dir=ws_reports,
            target_col=payload.target_col,
            positive_value=payload.positive_value,
            id_col=payload.id_col,
            column_mapping=payload.column_mapping,
            min_rows=30,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    _predictors.pop(str(ws_models.resolve()), None)
    with get_connection() as conn:
        updated = update_workspace(
            conn,
            ws["id"],
            target_col=payload.target_col,
            positive_value=payload.positive_value,
            id_col=payload.id_col,
            column_mapping=payload.column_mapping,
            uses_demo_model=0,
        )
    metrics = json.loads((ws_reports / "metrics.json").read_text(encoding="utf-8"))
    return {
        "uses_demo_model": 0,
        "workspace": _public_workspace(updated),
        "summary": summary,
        "metrics": metrics,
    }


# ---------------- HR & ML ENDPOINTS ----------------

@app.get("/api/health")
def health(request: Request):
    ws = _resolve_hr_or_demo_workspace(request)
    return {"status": "ok", "model": get_predictor(ws).best_model_name, "workspace": ws["id"]}


@app.get("/api/dashboard")
def get_dashboard(request: Request):
    ws = _resolve_hr_or_demo_workspace(request)
    _, reports_path = _workspace_artifacts_dirs(ws)
    path = reports_path / "dashboard_summary.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Dashboard summary not found. Train a model first.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/employees/directory")
def get_employees_directory(request: Request):
    ws = _resolve_hr_or_demo_workspace(request)
    _, reports_path = _workspace_artifacts_dirs(ws)
    dir_path = reports_path / "active_employees.json"
    rows: list[dict[str, Any]]
    if dir_path.exists():
        rows = json.loads(dir_path.read_text(encoding="utf-8"))
    else:
        dash_path = reports_path / "dashboard_summary.json"
        if not dash_path.exists():
            raise HTTPException(status_code=404, detail="Employee directory not found. Train a model first.")
        dash = json.loads(dash_path.read_text(encoding="utf-8"))
        rows = []
        for e in dash.get("top_at_risk_employees", []):
            prob = float(e.get("probability", 0.0))
            tier = "High" if prob >= 0.65 else ("Medium" if prob >= 0.35 else "Low")
            driver = "OverTime" if e.get("over_time") == "Yes" else (
                "JobSatisfaction" if (e.get("job_satisfaction") is not None and e.get("job_satisfaction") <= 2) else "MonthlyIncome"
            )
            rows.append({**e, "risk_tier": tier, "top_driver": driver})
    high = sum(1 for r in rows if r.get("risk_tier") == "High")
    medium = sum(1 for r in rows if r.get("risk_tier") == "Medium")
    low = sum(1 for r in rows if r.get("risk_tier") == "Low")
    return {
        "summary": {"total": len(rows), "high": high, "medium": medium, "low": low},
        "rows": rows,
    }


@app.get("/api/model-insights")
def get_model_insights(request: Request):
    ws = _resolve_hr_or_demo_workspace(request)
    _, reports_path = _workspace_artifacts_dirs(ws)
    path = reports_path / "metrics.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Model metrics not found. Train a model first.")
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/predictor-schema")
def get_predictor_schema(request: Request):
    ws = _resolve_hr_or_demo_workspace(request)
    schema = get_predictor(ws).get_schema()
    schema["workspace_plan"] = ws["plan"]
    schema["uses_demo_model"] = ws.get("uses_demo_model", 1)
    return schema


@app.post("/api/predict")
def predict_employee(
    request: Request,
    payload: dict[str, Any],
    mode: Literal["predict", "simulate"] = "predict",
):
    ws = _resolve_hr_or_demo_workspace(request)
    if mode == "simulate":
        ensure_tier(ws, "pro")
    predictor = get_predictor(ws)

    if predictor.is_ibm_compatible:
        try:
            validated = EmployeeInput(**payload).model_dump()
        except ValidationError as exc:
            safe_errors = [
                {"loc": err.get("loc"), "msg": err.get("msg"), "type": err.get("type")}
                for err in exc.errors()
            ]
            raise HTTPException(status_code=422, detail=safe_errors) from exc
        return predictor.predict_single(validated)

    try:
        cleaned = predictor.validate_dynamic_features(payload)
        return predictor.predict_single(cleaned)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/predict/batch")
async def predict_batch(request: Request, file: UploadFile = File(...)):
    ws = _resolve_hr_or_demo_workspace(request)
    raw = await _read_upload_bounded(file)
    df = _parse_csv_bytes(raw)
    if df.empty:
        raise HTTPException(status_code=400, detail="Uploaded CSV contains no rows.")

    limit = TIER_ROW_LIMITS.get(ws["plan"])
    if limit is not None and len(df) > limit:
        raise HTTPException(
            status_code=403,
            detail=f"Batch CSV has {len(df)} rows, exceeding the {ws['plan'].title()} plan limit of {limit} rows.",
        )

    try:
        return get_predictor(ws).predict_batch(df)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/batch/template", response_class=PlainTextResponse)
def get_batch_template(request: Request):
    ws = _resolve_hr_or_demo_workspace(request)
    predictor = get_predictor(ws)
    if predictor.is_ibm_compatible:
        sample_csv = (
            "EmployeeNumber,Age,Department,JobRole,MonthlyIncome,OverTime,"
            "JobSatisfaction,WorkLifeBalance,DistanceFromHome,YearsAtCompany,YearsSinceLastPromotion,StockOptionLevel,PercentSalaryHike\n"
            "2001,28,Sales,Sales Representative,2400,Yes,1,2,22,1,0,0,11\n"
            "2002,39,Research & Development,Research Scientist,6800,No,4,3,4,8,1,1,15\n"
            "2003,34,Human Resources,Human Resources,4200,Yes,2,2,14,3,3,0,12\n"
        )
    else:
        cols = ([predictor.id_col] if predictor.id_col else []) + predictor.feature_columns
        row_vals = (["1001"] if predictor.id_col else []) + [str(predictor.baseline_record[c]) for c in predictor.feature_columns]
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(cols)
        writer.writerow(row_vals)
        sample_csv = buf.getvalue()
    return PlainTextResponse(
        content=sample_csv,
        headers={"Content-Disposition": "attachment; filename=retainai_batch_template.csv"},
    )


@app.post("/api/workspace/retrain")
async def workspace_retrain(
    request: Request,
    file: UploadFile = File(...),
    target_col: str = Form(...),
    positive_value: str = Form(...),
    id_col: str | None = Form(None),
    column_mapping_json: str = Form("{}"),
):
    ctx = _require_context(request, {"hr"})
    ws = ctx["workspace"]
    if ws.get("is_demo") == 1:
        raise HTTPException(status_code=403, detail="Demo workspace model cannot be overwritten.")
    ensure_tier(ws, "pro")

    raw = await _read_upload_bounded(file)
    df = _parse_csv_bytes(raw)
    limit = TIER_ROW_LIMITS.get(ws["plan"])
    if limit is not None and len(df) > limit:
        raise HTTPException(status_code=403, detail=f"CSV exceeds {ws['plan']} plan limit of {limit} rows.")

    try:
        mapping = json.loads(column_mapping_json or "{}")
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="Invalid column_mapping_json.") from exc
    if not isinstance(mapping, dict):
        raise HTTPException(status_code=400, detail="column_mapping_json must be a JSON object.")

    uploads_dir = _storage_dir() / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    csv_path = uploads_dir / f"{ws['id']}.csv"
    df.to_csv(csv_path, index=False)

    ws_models = _models_dir() / "workspaces" / ws["id"]
    ws_reports = _reports_dir() / "workspaces" / ws["id"]
    try:
        summary = train_and_save(
            csv_path=csv_path,
            models_dir=ws_models,
            reports_dir=ws_reports,
            target_col=target_col,
            positive_value=positive_value,
            id_col=id_col or None,
            column_mapping=mapping,
            min_rows=30,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    _predictors.pop(str(ws_models.resolve()), None)
    with get_connection() as conn:
        updated = update_workspace(
            conn,
            ws["id"],
            target_col=target_col,
            positive_value=positive_value,
            id_col=id_col or None,
            column_mapping=mapping,
            uses_demo_model=0,
        )
    return {"workspace": _public_workspace(updated), "summary": summary}


# ---------------- HR PORTAL MANAGEMENT ENDPOINTS ----------------

@app.get("/api/hr/employees")
def hr_list_employees(request: Request):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    with get_connection() as conn:
        return list_workspace_employees(conn, ctx["workspace"]["id"])


@app.post("/api/hr/employees")
def hr_create_employee(request: Request, payload: CreateEmployeeRequest):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    ws_id = ctx["workspace"]["id"]
    with get_connection() as conn:
        if get_user_by_email(conn, payload.email) is not None:
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        user = create_user(
            conn,
            workspace_id=ws_id,
            email=payload.email,
            password_hash=hash_password(payload.password),
            role="employee",
            full_name=payload.full_name.strip(),
            department=payload.department.strip(),
            job_role=payload.job_role.strip(),
            employee_number=payload.employee_number,
            is_demo=0,
        )
    return _public_user(user)


@app.patch("/api/hr/employees/{user_id}/reset-password")
def hr_reset_employee_password(request: Request, user_id: str, payload: ResetEmployeePasswordRequest):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    with get_connection() as conn:
        target = get_user_by_id(conn, user_id)
        if target is None or target.get("workspace_id") != ctx["workspace"]["id"] or target["role"] != "employee":
            raise HTTPException(status_code=404, detail="Employee not found in this workspace.")
        update_user_password(conn, user_id, hash_password(payload.new_password))
    return {"ok": True}


@app.get("/api/hr/surveys")
def hr_list_surveys(request: Request):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    ws_id = ctx["workspace"]["id"]
    _, reports_path = _workspace_artifacts_dirs(ctx["workspace"])
    total_employees = 0
    dash_path = reports_path / "dashboard_summary.json"
    if dash_path.exists():
        try:
            dash_json = json.loads(dash_path.read_text(encoding="utf-8"))
            kpis = dash_json.get("kpis") or {}
            dist = kpis.get("risk_distribution") or {}
            total_employees = int(dist.get("active_total") or kpis.get("total_employees") or 0)
        except Exception:
            total_employees = 0

    with get_connection() as conn:
        portal_employee_count = conn.execute(
            "SELECT COUNT(*) FROM users WHERE workspace_id = ? AND role = 'employee'",
            (ws_id,),
        ).fetchone()[0]
        unique_respondent_count = conn.execute(
            "SELECT COUNT(DISTINCT user_id) FROM survey_responses WHERE workspace_id = ?",
            (ws_id,),
        ).fetchone()[0]
        surveys = conn.execute(
            "SELECT * FROM pulse_surveys WHERE workspace_id = ? ORDER BY created_at DESC", (ws_id,)
        ).fetchall()
        results = []
        for s in surveys:
            resps = conn.execute(
                "SELECT score, comment, submitted_at FROM survey_responses WHERE survey_id = ? ORDER BY submitted_at DESC",
                (s["id"],),
            ).fetchall()
            scores = [r["score"] for r in resps]
            avg = round(sum(scores) / len(scores), 2) if scores else 0.0
            positive_pct = round((sum(1 for sc in scores if sc >= 4) / len(scores)) * 100) if scores else 0
            comments = [
                {"score": r["score"], "comment": r["comment"], "submitted_at": r["submitted_at"]}
                for r in resps
                if r["comment"]
            ]
            d = dict(s)
            d["response_count"] = len(scores)
            d["avg_score"] = avg
            d["positive_pct"] = positive_pct
            d["portal_employee_count"] = portal_employee_count
            d["total_employees"] = total_employees or portal_employee_count
            d["unique_respondent_count"] = unique_respondent_count
            d["comments"] = comments
            results.append(d)
    return results


@app.post("/api/hr/surveys")
def hr_create_survey(request: Request, payload: CreateSurveyRequest):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    ws_id = ctx["workspace"]["id"]
    sid = f"sv-{uuid.uuid4().hex[:10]}"
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO pulse_surveys (id, workspace_id, title_en, title_ar, question_en, question_ar, metric_key, is_active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                sid,
                ws_id,
                payload.title_en.strip(),
                (payload.title_ar or payload.title_en).strip(),
                payload.question_en.strip(),
                (payload.question_ar or payload.question_en).strip(),
                payload.metric_key,
                now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM pulse_surveys WHERE id = ?", (sid,)).fetchone()
    d = dict(row)
    d["response_count"] = 0
    d["avg_score"] = 0.0
    d["positive_pct"] = 0
    d["comments"] = []
    return d


@app.get("/api/hr/requests")
def hr_list_requests(request: Request):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    ws_id = ctx["workspace"]["id"]
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT r.*, u.full_name, u.department, u.job_role
            FROM employee_requests r
            JOIN users u ON u.id = r.user_id
            WHERE r.workspace_id = ?
            ORDER BY r.created_at DESC
            """,
            (ws_id,),
        ).fetchall()
    return [dict(r) for r in rows]


@app.patch("/api/hr/requests/{request_id}")
def hr_update_request(request: Request, request_id: str, payload: UpdateHrRequestStatus):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    ws_id = ctx["workspace"]["id"]
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        existing = conn.execute(
            "SELECT * FROM employee_requests WHERE id = ? AND workspace_id = ?", (request_id, ws_id)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Request not found.")
        conn.execute(
            "UPDATE employee_requests SET status = ?, hr_note = ?, updated_at = ? WHERE id = ?",
            (payload.status, payload.hr_note.strip(), now, request_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM employee_requests WHERE id = ?", (request_id,)).fetchone()
    return dict(updated)


@app.get("/api/hr/courses")
def hr_list_courses(request: Request):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM growth_courses WHERE workspace_id = ?", (ctx["workspace"]["id"],)
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/hr/courses")
def hr_create_course(request: Request, payload: CreateCourseRequest):
    ctx = _require_context(request, {"hr"})
    ensure_tier(ctx["workspace"], "pro")
    cid = f"crs-{uuid.uuid4().hex[:10]}"
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO growth_courses (id, workspace_id, title_en, title_ar, category, duration_hours, description_en, description_ar)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cid,
                ctx["workspace"]["id"],
                payload.title_en.strip(),
                (payload.title_ar or payload.title_en).strip(),
                payload.category.strip(),
                payload.duration_hours,
                payload.description_en.strip(),
                (payload.description_ar or payload.description_en).strip(),
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM growth_courses WHERE id = ?", (cid,)).fetchone()
    return dict(row)


# ---------------- EMPLOYEE PORTAL ENDPOINTS ----------------

@app.get("/api/portal/home")
def portal_home(request: Request):
    ctx = _require_context(request, {"employee", "hr"})
    ws = ctx["workspace"]
    ensure_tier(ws, "pro")
    user_id = ctx["user"]["id"]
    ws_id = ws["id"]

    with get_connection() as conn:
        surveys = conn.execute(
            "SELECT * FROM pulse_surveys WHERE workspace_id = ? AND is_active = 1 ORDER BY created_at DESC",
            (ws_id,),
        ).fetchall()
        survey_list = []
        for s in surveys:
            my_resp = conn.execute(
                "SELECT score, comment, submitted_at FROM survey_responses WHERE survey_id = ? AND user_id = ?",
                (s["id"], user_id),
            ).fetchone()
            sd = dict(s)
            sd["my_response"] = dict(my_resp) if my_resp else None
            survey_list.append(sd)

        reqs = conn.execute(
            "SELECT * FROM employee_requests WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC",
            (ws_id, user_id),
        ).fetchall()

        courses = conn.execute(
            "SELECT * FROM growth_courses WHERE workspace_id = ?", (ws_id,)
        ).fetchall()
        course_list = []
        for c in courses:
            prog = conn.execute(
                "SELECT status, updated_at FROM user_course_progress WHERE user_id = ? AND course_id = ?",
                (user_id, c["id"]),
            ).fetchone()
            cd = dict(c)
            cd["my_status"] = prog["status"] if prog else "not_started"
            course_list.append(cd)

    return {
        "user": _public_user(ctx["user"]),
        "workspace": _public_workspace(ws),
        "surveys": survey_list,
        "requests": [dict(r) for r in reqs],
        "courses": course_list,
    }


@app.post("/api/portal/surveys/{survey_id}/respond")
def portal_respond_survey(request: Request, survey_id: str, payload: SurveyRespondRequest):
    ctx = _require_context(request, {"employee", "hr"})
    ws = ctx["workspace"]
    ensure_tier(ws, "pro")
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        sv = conn.execute(
            "SELECT id FROM pulse_surveys WHERE id = ? AND workspace_id = ?", (survey_id, ws["id"])
        ).fetchone()
        if sv is None:
            raise HTTPException(status_code=404, detail="Survey not found.")
        conn.execute(
            """
            INSERT INTO survey_responses (id, survey_id, workspace_id, user_id, score, comment, submitted_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(survey_id, user_id) DO UPDATE SET
                score = excluded.score,
                comment = excluded.comment,
                submitted_at = excluded.submitted_at
            """,
            (str(uuid.uuid4()), survey_id, ws["id"], ctx["user"]["id"], payload.score, payload.comment.strip(), now),
        )
        conn.commit()
    return {"ok": True, "score": payload.score}


@app.get("/api/portal/requests")
def portal_list_requests(request: Request):
    ctx = _require_context(request, {"employee", "hr"})
    ensure_tier(ctx["workspace"], "pro")
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM employee_requests WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC",
            (ctx["workspace"]["id"], ctx["user"]["id"]),
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/portal/requests")
def portal_create_request(request: Request, payload: CreateEmployeePortalRequest):
    ctx = _require_context(request, {"employee", "hr"})
    ws = ctx["workspace"]
    ensure_tier(ws, "pro")
    rid = f"req-{uuid.uuid4().hex[:10]}"
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO employee_requests (id, workspace_id, user_id, category, title, details, status, hr_note, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)
            """,
            (rid, ws["id"], ctx["user"]["id"], payload.category, payload.title.strip(), payload.details.strip(), now, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM employee_requests WHERE id = ?", (rid,)).fetchone()
    return dict(row)


@app.get("/api/portal/growth")
def portal_list_growth(request: Request):
    ctx = _require_context(request, {"employee", "hr"})
    ensure_tier(ctx["workspace"], "pro")
    user_id = ctx["user"]["id"]
    with get_connection() as conn:
        courses = conn.execute(
            "SELECT * FROM growth_courses WHERE workspace_id = ?", (ctx["workspace"]["id"],)
        ).fetchall()
        out = []
        for c in courses:
            prog = conn.execute(
                "SELECT status FROM user_course_progress WHERE user_id = ? AND course_id = ?",
                (user_id, c["id"]),
            ).fetchone()
            cd = dict(c)
            cd["my_status"] = prog["status"] if prog else "not_started"
            out.append(cd)
    return out


@app.post("/api/portal/growth/{course_id}/progress")
def portal_update_course_progress(request: Request, course_id: str, payload: CourseProgressRequest):
    ctx = _require_context(request, {"employee", "hr"})
    ws = ctx["workspace"]
    ensure_tier(ws, "pro")
    now = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        course = conn.execute(
            "SELECT id FROM growth_courses WHERE id = ? AND workspace_id = ?", (course_id, ws["id"])
        ).fetchone()
        if course is None:
            raise HTTPException(status_code=404, detail="Course not found.")
        conn.execute(
            """
            INSERT INTO user_course_progress (user_id, course_id, status, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id, course_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
            """,
            (ctx["user"]["id"], course_id, payload.status, now),
        )
        conn.commit()
    return {"ok": True, "course_id": course_id, "status": payload.status}


# ---------------- PLATFORM ADMIN ENDPOINTS ----------------

@app.get("/api/admin/overview")
def admin_overview(request: Request):
    _require_context(request, {"admin"})
    with get_connection() as conn:
        workspaces = list_workspaces(conn)
        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    plan_counts = {"starter": 0, "pro": 0, "enterprise": 0}
    active_count = 0
    for w in workspaces:
        plan_counts[w["plan"]] = plan_counts.get(w["plan"], 0) + 1
        if w["status"] == "active":
            active_count += 1
    return {
        "total_companies": len(workspaces),
        "active_companies": active_count,
        "suspended_companies": len(workspaces) - active_count,
        "total_users": user_count,
        "plan_breakdown": plan_counts,
    }


@app.get("/api/admin/companies")
def admin_list_companies(request: Request):
    _require_context(request, {"admin"})
    with get_connection() as conn:
        workspaces = list_workspaces(conn)
        out = []
        for w in workspaces:
            hr_row = conn.execute(
                "SELECT email, full_name FROM users WHERE workspace_id = ? AND role = 'hr' ORDER BY created_at ASC LIMIT 1",
                (w["id"],),
            ).fetchone()
            emp_count = conn.execute(
                "SELECT COUNT(*) FROM users WHERE workspace_id = ? AND role = 'employee'", (w["id"],)
            ).fetchone()[0]
            item = _public_workspace(w) or {}
            item["hr_email"] = hr_row["email"] if hr_row else "—"
            item["employee_accounts"] = emp_count
            item["created_at"] = w["created_at"]
            out.append(item)
    return out


@app.patch("/api/admin/companies/{workspace_id}")
def admin_update_company(request: Request, workspace_id: str, payload: AdminCompanyPatch):
    _require_context(request, {"admin"})
    updates: dict[str, Any] = {}
    if payload.plan is not None:
        updates["plan"] = payload.plan
    if payload.status is not None:
        updates["status"] = payload.status
    with get_connection() as conn:
        if get_workspace(conn, workspace_id) is None:
            raise HTTPException(status_code=404, detail="Company workspace not found.")
        updated = update_workspace(conn, workspace_id, **updates)
    return _public_workspace(updated)


# ---------------- STATIC & SPA ----------------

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
