from __future__ import annotations

import json
import os
import shutil
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = ROOT_DIR / "storage" / "retainai.db"
DEMO_PASSWORD_DEFAULT = "RetainDemo123!"

DEFAULT_COURSES = [
    {
        "title_en": "Workload & Time Prioritization",
        "title_ar": "إدارة العبء العملي وترتيب الأولويات",
        "category": "Wellbeing",
        "duration_hours": 3,
        "description_en": "Practical frameworks to prevent burnout, manage overtime, and negotiate realistic sprint scope.",
        "description_ar": "أدوات عملية للوقاية من الإرهاق وتقليل العمل الإضافي وتنظيم أولويات المهام.",
    },
    {
        "title_en": "Career Growth & Promotion Readiness",
        "title_ar": "التطور الوظيفي والاستعداد للترقية",
        "category": "Career",
        "duration_hours": 5,
        "description_en": "Build a measurable impact portfolio and prepare for your next role milestone.",
        "description_ar": "بناء سجل إنجازات قابل للقياس والاستعداد للخطوة الوظيفية التالية.",
    },
    {
        "title_en": "Effective 1:1 Communication with Managers",
        "title_ar": "التواصل الفعّال في اجتماعات المتابعة الفردية",
        "category": "Leadership",
        "duration_hours": 2,
        "description_en": "Turn check-ins into structured alignment on expectations, feedback, and support.",
        "description_ar": "تحويل الاجتماعات الدورية إلى حوار مثمر حول التوقعات والتطور والدعم.",
    },
    {
        "title_en": "Cross-Team Collaboration & Mobility",
        "title_ar": "التعاون بين الفرق والتنقل الداخلي",
        "category": "Skills",
        "duration_hours": 4,
        "description_en": "Explore internal project rotations and develop adjacent technical or business skills.",
        "description_ar": "استكشاف المسارات الداخلية وتطوير مهارات متكاملة عبر الأقسام.",
    },
]


def get_db_path() -> Path:
    env_path = os.environ.get("RETAINAI_DB_PATH")
    return Path(env_path) if env_path else DEFAULT_DB_PATH


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    if "column_mapping_json" in d and d["column_mapping_json"]:
        try:
            d["column_mapping"] = json.loads(d["column_mapping_json"])
        except Exception:
            d["column_mapping"] = {}
    elif "column_mapping_json" in d:
        d["column_mapping"] = {}
    return d


@contextmanager
def get_connection(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    path = Path(db_path) if db_path else get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
    finally:
        conn.close()


def _create_tables(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS workspaces (
            id TEXT PRIMARY KEY,
            slug TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            company_size TEXT NOT NULL DEFAULT '100-500',
            plan TEXT NOT NULL DEFAULT 'pro',
            status TEXT NOT NULL DEFAULT 'active',
            target_col TEXT NOT NULL DEFAULT 'Attrition',
            positive_value TEXT NOT NULL DEFAULT 'Yes',
            id_col TEXT,
            column_mapping_json TEXT NOT NULL DEFAULT '{}',
            uses_demo_model INTEGER NOT NULL DEFAULT 1,
            is_demo INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL,
            full_name TEXT NOT NULL,
            department TEXT NOT NULL DEFAULT '',
            job_role TEXT NOT NULL DEFAULT '',
            employee_number INTEGER,
            is_demo INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            workspace_id TEXT,
            role TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS pulse_surveys (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
            title_en TEXT NOT NULL,
            title_ar TEXT NOT NULL,
            question_en TEXT NOT NULL,
            question_ar TEXT NOT NULL,
            metric_key TEXT NOT NULL DEFAULT 'general',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS survey_responses (
            id TEXT PRIMARY KEY,
            survey_id TEXT NOT NULL REFERENCES pulse_surveys(id) ON DELETE CASCADE,
            workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            score INTEGER NOT NULL,
            comment TEXT NOT NULL DEFAULT '',
            submitted_at TEXT NOT NULL,
            UNIQUE(survey_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS employee_requests (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            details TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            hr_note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS growth_courses (
            id TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
            title_en TEXT NOT NULL,
            title_ar TEXT NOT NULL,
            category TEXT NOT NULL,
            duration_hours INTEGER NOT NULL DEFAULT 2,
            description_en TEXT NOT NULL DEFAULT '',
            description_ar TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS user_course_progress (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            course_id TEXT NOT NULL REFERENCES growth_courses(id) ON DELETE CASCADE,
            status TEXT NOT NULL DEFAULT 'not_started',
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, course_id)
        );
        """
    )
    existing_sv_cols = {
        r["name"] for r in conn.execute("PRAGMA table_info(pulse_surveys)").fetchall()
    }
    if "metric_key" not in existing_sv_cols:
        conn.execute(
            "ALTER TABLE pulse_surveys ADD COLUMN metric_key TEXT NOT NULL DEFAULT 'general'"
        )
    conn.commit()


def seed_default_courses(conn: sqlite3.Connection, workspace_id: str) -> None:
    existing = conn.execute(
        "SELECT COUNT(*) FROM growth_courses WHERE workspace_id = ?", (workspace_id,)
    ).fetchone()[0]
    if existing > 0:
        return
    for item in DEFAULT_COURSES:
        conn.execute(
            """
            INSERT INTO growth_courses (id, workspace_id, title_en, title_ar, category, duration_hours, description_en, description_ar)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                workspace_id,
                item["title_en"],
                item["title_ar"],
                item["category"],
                item["duration_hours"],
                item["description_en"],
                item["description_ar"],
            ),
        )
    existing_sv_cols = {
        r["name"] for r in conn.execute("PRAGMA table_info(pulse_surveys)").fetchall()
    }
    if "metric_key" not in existing_sv_cols:
        conn.execute(
            "ALTER TABLE pulse_surveys ADD COLUMN metric_key TEXT NOT NULL DEFAULT 'general'"
        )
    conn.commit()


def _copy_demo_artifacts(workspace_id: str, models_dir: Path, reports_dir: Path) -> None:
    ws_models = models_dir / "workspaces" / workspace_id
    ws_reports = reports_dir / "workspaces" / workspace_id
    ws_models.mkdir(parents=True, exist_ok=True)
    ws_reports.mkdir(parents=True, exist_ok=True)

    src_model = models_dir / "model.joblib"
    dst_model = ws_models / "model.joblib"
    if src_model.exists() and not dst_model.exists():
        shutil.copy2(src_model, dst_model)

    for fname in ("metrics.json", "dashboard_summary.json", "active_employees.json"):
        src_r = reports_dir / fname
        dst_r = ws_reports / fname
        if src_r.exists() and not dst_r.exists():
            shutil.copy2(src_r, dst_r)


def init_db_and_seed(
    db_path: Path | None = None,
    models_dir: Path | None = None,
    reports_dir: Path | None = None,
) -> None:
    from src.auth import hash_password

    m_dir = Path(models_dir) if models_dir else ROOT_DIR / "models"
    r_dir = Path(reports_dir) if reports_dir else ROOT_DIR / "reports"
    _copy_demo_artifacts("demo-nile-foods", m_dir, r_dir)

    with get_connection(db_path) as conn:
        _create_tables(conn)

        demo_ws = get_workspace(conn, "demo-nile-foods")
        if demo_ws is None:
            ibm_mapping = {
                "department": "Department",
                "job_role": "JobRole",
                "monthly_income": "MonthlyIncome",
                "over_time": "OverTime",
                "job_satisfaction": "JobSatisfaction",
                "work_life_balance": "WorkLifeBalance",
                "years_at_company": "YearsAtCompany",
                "years_since_last_promotion": "YearsSinceLastPromotion",
            }
            create_workspace(
                conn,
                workspace_id="demo-nile-foods",
                slug="nile-foods",
                name="Nile Foods",
                company_size="500-2,000",
                plan="pro",
                target_col="Attrition",
                positive_value="Yes",
                id_col="EmployeeNumber",
                column_mapping=ibm_mapping,
                uses_demo_model=1,
                is_demo=1,
            )

        if get_workspace(conn, "delta-tech") is None:
            create_workspace(
                conn,
                workspace_id="delta-tech",
                slug="delta-tech",
                name="Delta Tech",
                company_size="100-500",
                plan="starter",
                target_col="Attrition",
                positive_value="Yes",
                id_col="EmployeeNumber",
                column_mapping={},
                uses_demo_model=1,
                is_demo=0,
            )

        demo_hash = hash_password(DEMO_PASSWORD_DEFAULT)
        legacy_hr = get_user_by_email(conn, "mona@nilefoods.example")
        if legacy_hr is not None and get_user_by_email(conn, "oury@nilefoods.example") is None:
            conn.execute(
                "UPDATE users SET email = 'oury@nilefoods.example', full_name = 'Oury' WHERE id = ?",
                (legacy_hr["id"],),
            )
            conn.commit()
        elif get_user_by_email(conn, "oury@nilefoods.example") is None:
            create_user(
                conn,
                workspace_id="demo-nile-foods",
                email="oury@nilefoods.example",
                password_hash=demo_hash,
                role="hr",
                full_name="Oury",
                department="Human Resources",
                job_role="HR Director",
                is_demo=1,
            )

        legacy_emp = get_user_by_email(conn, "ahmed@nilefoods.example")
        if legacy_emp is not None and get_user_by_email(conn, "oury.emp@nilefoods.example") is None:
            conn.execute(
                "UPDATE users SET email = 'oury.emp@nilefoods.example', full_name = 'Oury' WHERE id = ?",
                (legacy_emp["id"],),
            )
            conn.commit()
        emp_user = get_user_by_email(conn, "oury.emp@nilefoods.example")
        if emp_user is None:
            emp_user = create_user(
                conn,
                workspace_id="demo-nile-foods",
                email="oury.emp@nilefoods.example",
                password_hash=demo_hash,
                role="employee",
                full_name="Oury",
                department="Sales",
                job_role="Sales Representative",
                employee_number=2021,
                is_demo=1,
            )

        if get_user_by_email(conn, "admin@retainai.example") is None:
            create_user(
                conn,
                workspace_id=None,
                email="admin@retainai.example",
                password_hash=demo_hash,
                role="admin",
                full_name="Platform Admin",
                is_demo=1,
            )

        if get_user_by_email(conn, "hr@deltatech.example") is None:
            create_user(
                conn,
                workspace_id="delta-tech",
                email="hr@deltatech.example",
                password_hash=demo_hash,
                role="hr",
                full_name="Salma Adel",
                department="Human Resources",
                job_role="People Ops",
                is_demo=0,
            )

        seed_default_courses(conn, "demo-nile-foods")
        seed_default_courses(conn, "delta-tech")

        # Seed demo surveys and requests idempotently
        survey_cnt = conn.execute(
            "SELECT COUNT(*) FROM pulse_surveys WHERE workspace_id = ?", ("demo-nile-foods",)
        ).fetchone()[0]
        if survey_cnt == 0:
            now = _now_iso()
            s1_id = "survey-demo-wlb"
            s2_id = "survey-demo-growth"
            conn.execute(
                """
                INSERT INTO pulse_surveys (id, workspace_id, title_en, title_ar, question_en, question_ar, metric_key, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    s1_id,
                    "demo-nile-foods",
                    "Q4 Workload & Balance Check",
                    "استبيان عبء العمل والتوازن — الربع الرابع",
                    "How manageable is your current weekly workload and overtime?",
                    "ما مدى ملاءمة عبء العمل الأسبوعي وساعات العمل الإضافي حالياً؟",
                    "work_life_balance",
                    now,
                ),
            )
            conn.execute(
                """
                INSERT INTO pulse_surveys (id, workspace_id, title_en, title_ar, question_en, question_ar, metric_key, is_active, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    s2_id,
                    "demo-nile-foods",
                    "Career Growth & Manager Support",
                    "التطور الوظيفي ودعم المدير المباشر",
                    "How clear is your promotion and skill-growth path for the next 12 months?",
                    "ما مدى وضوح مسار الترقية وتطوير المهارات لديك خلال الـ 12 شهراً القادمة؟",
                    "career_growth",
                    now,
                ),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO survey_responses (id, survey_id, workspace_id, user_id, score, comment, submitted_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    s2_id,
                    "demo-nile-foods",
                    emp_user["id"],
                    4,
                    "Clear goals from my manager, would appreciate more technical training.",
                    now,
                ),
            )
        else:
            conn.execute(
                "UPDATE pulse_surveys SET metric_key = 'work_life_balance' WHERE id = 'survey-demo-wlb' AND metric_key = 'general'"
            )
            conn.execute(
                "UPDATE pulse_surveys SET metric_key = 'career_growth' WHERE id = 'survey-demo-growth' AND metric_key = 'general'"
            )

        req_cnt = conn.execute(
            "SELECT COUNT(*) FROM employee_requests WHERE workspace_id = ?", ("demo-nile-foods",)
        ).fetchone()[0]
        if req_cnt == 0:
            now = _now_iso()
            sample_reqs = [
                ("flex_hours", "Hybrid Friday Schedule", "Requesting 2 remote days per week to cut commute time.", "approved", "Approved for Q1 trial."),
                ("one_on_one", "Career Path 1:1 Review", "Discuss progression criteria for Senior Sales Executive.", "in_review", "Scheduled for Thursday."),
                ("training", "Advanced Negotiation Workshop", "2-day external workshop covered by L&D budget.", "pending", ""),
            ]
            for cat, title, details, status, note in sample_reqs:
                conn.execute(
                    """
                    INSERT INTO employee_requests (id, workspace_id, user_id, category, title, details, status, hr_note, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (str(uuid.uuid4()), "demo-nile-foods", emp_user["id"], cat, title, details, status, note, now, now),
                )
        conn.commit()


def get_workspace(conn: sqlite3.Connection, workspace_id: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM workspaces WHERE id = ?", (workspace_id,)).fetchone()
    return _row_to_dict(row)


def get_workspace_by_slug(conn: sqlite3.Connection, slug: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM workspaces WHERE slug = ?", (slug,)).fetchone()
    return _row_to_dict(row)


def list_workspaces(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM workspaces ORDER BY is_demo DESC, created_at DESC").fetchall()
    return [_row_to_dict(r) for r in rows if r is not None]


def create_workspace(
    conn: sqlite3.Connection,
    *,
    workspace_id: str,
    slug: str,
    name: str,
    company_size: str,
    plan: str,
    target_col: str = "Attrition",
    positive_value: str = "Yes",
    id_col: str | None = "EmployeeNumber",
    column_mapping: dict[str, Any] | None = None,
    uses_demo_model: int = 1,
    is_demo: int = 0,
) -> dict[str, Any]:
    now = _now_iso()
    mapping_json = json.dumps(column_mapping or {})
    conn.execute(
        """
        INSERT INTO workspaces (
            id, slug, name, company_size, plan, status,
            target_col, positive_value, id_col, column_mapping_json,
            uses_demo_model, is_demo, created_at
        )
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            workspace_id,
            slug,
            name,
            company_size,
            plan,
            target_col,
            positive_value,
            id_col,
            mapping_json,
            uses_demo_model,
            is_demo,
            now,
        ),
    )
    existing_sv_cols = {
        r["name"] for r in conn.execute("PRAGMA table_info(pulse_surveys)").fetchall()
    }
    if "metric_key" not in existing_sv_cols:
        conn.execute(
            "ALTER TABLE pulse_surveys ADD COLUMN metric_key TEXT NOT NULL DEFAULT 'general'"
        )
    conn.commit()
    return get_workspace(conn, workspace_id)  # type: ignore[return-value]


def update_workspace(conn: sqlite3.Connection, workspace_id: str, **fields: Any) -> dict[str, Any] | None:
    allowed = {
        "name",
        "company_size",
        "plan",
        "status",
        "target_col",
        "positive_value",
        "id_col",
        "column_mapping",
        "uses_demo_model",
    }
    updates: list[str] = []
    values: list[Any] = []
    for k, v in fields.items():
        if k not in allowed:
            continue
        if k == "column_mapping":
            updates.append("column_mapping_json = ?")
            values.append(json.dumps(v or {}))
        else:
            updates.append(f"{k} = ?")
            values.append(v)
    if not updates:
        return get_workspace(conn, workspace_id)
    values.append(workspace_id)
    conn.execute(f"UPDATE workspaces SET {', '.join(updates)} WHERE id = ?", values)
    conn.commit()
    return get_workspace(conn, workspace_id)


def get_user_by_email(conn: sqlite3.Connection, email: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM users WHERE lower(email) = lower(?)", (email.strip(),)).fetchone()
    return dict(row) if row is not None else None


def get_user_by_id(conn: sqlite3.Connection, user_id: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return dict(row) if row is not None else None


def create_user(
    conn: sqlite3.Connection,
    *,
    workspace_id: str | None,
    email: str,
    password_hash: str,
    role: str,
    full_name: str,
    department: str = "",
    job_role: str = "",
    employee_number: int | None = None,
    is_demo: int = 0,
) -> dict[str, Any]:
    uid = str(uuid.uuid4())
    now = _now_iso()
    conn.execute(
        """
        INSERT INTO users (
            id, workspace_id, email, password_hash, role, full_name,
            department, job_role, employee_number, is_demo, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            uid,
            workspace_id,
            email.strip().lower(),
            password_hash,
            role,
            full_name,
            department,
            job_role,
            employee_number,
            is_demo,
            now,
        ),
    )
    existing_sv_cols = {
        r["name"] for r in conn.execute("PRAGMA table_info(pulse_surveys)").fetchall()
    }
    if "metric_key" not in existing_sv_cols:
        conn.execute(
            "ALTER TABLE pulse_surveys ADD COLUMN metric_key TEXT NOT NULL DEFAULT 'general'"
        )
    conn.commit()
    return get_user_by_id(conn, uid)  # type: ignore[return-value]


def list_workspace_employees(conn: sqlite3.Connection, workspace_id: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT id, workspace_id, email, role, full_name, department, job_role, employee_number, is_demo, created_at
        FROM users
        WHERE workspace_id = ? AND role = 'employee'
        ORDER BY created_at DESC
        """,
        (workspace_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def update_user_password(conn: sqlite3.Connection, user_id: str, password_hash: str) -> None:
    conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (password_hash, user_id))
    conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    conn.commit()
