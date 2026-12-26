# RetainAI — AI Employee Attrition Prediction & Retention Platform

A bilingual (**Arabic / English**, RTL/LTR) multi-tenant HR SaaS platform with **Light / Dark mode**, powered by **FastAPI**, **scikit-learn**, and **SQLite**, built to predict employee attrition risk, explain key drivers, simulate retention actions, and connect HR teams with an anonymous Employee Portal.

## Features

- **Marketing Landing & 4-Step Onboarding (`#/`, `#/onboarding`)**:
  - Live demo preview, pricing tiers (**Starter**, **Pro**, **Enterprise**), and interactive setup wizard.
  - Upload a company HR CSV (`30+` rows for custom training), map the target attrition column and semantic HR attributes, and train a workspace-isolated model.
- **HR Workspace (`#/dashboard`)**:
  - **Overview Dashboard**: Active-employee risk distribution (`Low` / `Medium` / `High`), top risk drivers, and highest-risk employees with one-click inspection.
  - **Employees & On-Demand Risk Scoring**: Full active employee directory (`#/employees`), batch CSV scoring and export, and a unified single-employee predictor (`#/predictor`) that calculates risk when clicking **Score employee / حساب التقييم**, complete with feature impact explanations, an automated retention playbook, and a **What-If Retention & ROI Simulator**.
  - **Accounts, Pulse Surveys & Requests**: Provision Employee Portal accounts, publish anonymous pulse surveys linked to risk indicators, manage employee requests (`1:1`, flexible hours, training, compensation), and publish career growth courses.
  - **Executive Reports**: Generate company, department, or single-employee executive summaries with CSV export and print-ready PDF output.
  - **Model Performance & Retraining (`#/insights`)**: Compare `Logistic Regression`, `Random Forest`, and `Gradient Boosting` with stratified evaluation, inspect the confusion matrix and role/department/overtime breakdowns, and retrain on updated CSVs.
- **Employee Portal (`#/portal`)**:
  - Submit anonymous pulse survey scores/comments, send HR requests and track HR notes, and update progress on career growth courses.
- **Platform Admin Console (`#/admin`)**:
  - Monitor workspace counts and plan distribution, filter/search companies, upgrade or downgrade plans (`starter`, `pro`, `enterprise`), and activate or suspend workspaces.
- **Theming & Localization**:
  - Full Arabic (`RTL`) and English (`LTR`) UI toggle (`retainai_lang`), plus Light (default) / Dark mode toggle (`retainai_theme`) across all views while keeping printed reports light.

## Project Structure

```text
RetainAI-main/
├── data/
│   └── WA_Fn-UseC_-HR-Employee-Attrition.csv
├── models/
│   ├── model.joblib
│   └── workspaces/<workspace_id>/model.joblib
├── reports/
│   ├── active_employees.json
│   ├── dashboard_summary.json
│   ├── metrics.json
│   └── workspaces/<workspace_id>/
├── src/
│   ├── __init__.py
│   ├── auth.py          # Password hashing, session tokens, tier/workspace guards
│   ├── db.py            # SQLite schema, workspace isolation, demo seeding
│   ├── main.py          # FastAPI routes, onboarding, HR/Portal/Admin APIs
│   ├── predictor.py     # Model loading, single/batch prediction, explanations
│   └── train.py         # Training pipeline (IBM + custom CSV schemas)
├── static/
│   ├── index.html       # SPA views (Landing, Auth, Onboarding, HR, Portal, Admin)
│   ├── styles.css       # Responsive RTL/LTR + Light/Dark theme tokens
│   ├── i18n.js          # Arabic & English translations
│   ├── views_saas.js    # Onboarding, Employee Portal, Platform Admin views
│   ├── views_hr.js      # HR Accounts, Pulse Surveys, Requests, Reports, Retrain
│   └── app.js           # Routing, theme/language state, predictor & dashboard logic
├── storage/
│   └── retainai.db      # Auto-initialized SQLite database
├── tests/
│   ├── test_api.py
│   ├── test_custom_ml.py
│   ├── test_db_auth.py
│   ├── test_fixes_regression.py
│   ├── test_predictor.py
│   ├── test_saas_flows.py
│   └── test_train.py
├── README.md
└── requirements.txt
```

## Getting Started

1. **Install dependencies**

   ```bash
   pip install -r requirements.txt
   ```

2. **Train the default model (optional if `models/` and `reports/` already exist)**

   ```bash
   python -m src.train
   ```

3. **Run the web server**

   ```bash
   uvicorn src.main:app --reload
   ```

   Then open `http://127.0.0.1:8000` in your browser.

4. **Run tests**

   ```bash
   python -m pytest -v
   ```

## Demo Accounts

The sign-in page (`#/login`) includes one-click demo buttons for all three roles (default demo password: `RetainDemo123!`):

| Role | Workspace | Email |
| :--- | :--- | :--- |
| HR Manager | Nile Foods (`pro`) | `oury@nilefoods.example` |
| Employee Portal | Nile Foods (`pro`) | `oury.emp@nilefoods.example` |
| Platform Admin | Global | `admin@retainai.example` |
