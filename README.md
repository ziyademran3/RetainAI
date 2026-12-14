# RetainAI — AI Employee Attrition Prediction

A bilingual (**Arabic / English**, RTL/LTR) web application powered by **FastAPI** and **scikit-learn** to predict employee attrition risk, explain key drivers, simulate retention actions, and score workforce CSV files in batches.

## Features

- **Overview Dashboard**: Workforce KPIs, attrition rate by department and overtime, top attrition drivers, and top at-risk employees with one-click inspection.
- **Employee Assessment**: Manual risk prediction (`Analyze & Predict Risk`) with cascading department/role validation, AI impact explanations, automated retention action playbook, and an interactive **What-If Retention Simulator** with replacement vs. salary-hike ROI estimates.
- **Batch Analysis**: Upload a CSV file (or download the sample template), preview selected file, run batch scoring (`Analyze CSV`), filter by risk tier or search in Arabic/English, inspect any row, and export filtered results to CSV.
- **Model Performance**: Model comparison table (`Logistic Regression`, `Random Forest`, `Gradient Boosting`), confusion matrix, and attrition rate by job role.

## Project Structure

```text
RetainAI/
├── data/
│   └── WA_Fn-UseC_-HR-Employee-Attrition.csv
├── models/
│   └── model.joblib
├── reports/
│   ├── dashboard_summary.json
│   ├── metrics.json
│   └── docs/
├── src/
│   ├── __init__.py
│   ├── main.py          # FastAPI routes and Pydantic validation
│   ├── predictor.py     # Model loading, single/batch prediction, explanations
│   └── train.py         # Training pipeline and artifact generation
├── static/
│   ├── index.html       # Single-page UI
│   ├── styles.css       # Responsive RTL/LTR styling
│   ├── i18n.js          # Arabic & English translations
│   └── app.js           # Frontend state and API integration
├── tests/
│   ├── test_api.py
│   ├── test_predictor.py
│   └── test_train.py
├── .gitattributes
├── .gitignore
├── README.md
└── requirements.txt
```

## Getting Started

1. **Install dependencies**

   ```bash
   pip install -r requirements.txt
   ```

2. **Train the model (optional if `models/` and `reports/` already exist)**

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
   python -m pytest -q
   ```
