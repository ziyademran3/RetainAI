(function () {
  let currentLang = localStorage.getItem("retainai_lang") === "en" ? "en" : "ar";
  let activeView = 0;
  let otActive = true;
  let simOtOff = false;
  let simPromote = false;
  let batchDesc = true;
  let batchTierFilter = "all";

  const DEPARTMENT_ROLES = {
    "Sales": ["Sales Executive", "Sales Representative", "Manager"],
    "Research & Development": [
      "Research Scientist",
      "Laboratory Technician",
      "Manufacturing Director",
      "Healthcare Representative",
      "Research Director",
      "Manager",
    ],
    "Human Resources": ["Human Resources", "Manager"],
  };

  let dashboardData = null;
  let insightsData = null;
  let batchData = null;
  let pendingBatchFile = null;
  let basePrediction = null;
  let simPrediction = null;
  let predictTimer = null;

  const t = (key) => (window.RETAINAI_I18N[currentLang] && window.RETAINAI_I18N[currentLang][key]) || key;
  const tFeature = (name) => (window.RETAINAI_I18N[currentLang].features && window.RETAINAI_I18N[currentLang].features[name]) || name;
  const tDept = (name) => (window.RETAINAI_I18N[currentLang].departments && window.RETAINAI_I18N[currentLang].departments[name]) || name;
  const tRole = (name) => (window.RETAINAI_I18N[currentLang].jobRoles && window.RETAINAI_I18N[currentLang].jobRoles[name]) || name;
  const tTravel = (name) => (window.RETAINAI_I18N[currentLang].travelOptions && window.RETAINAI_I18N[currentLang].travelOptions[name]) || name;
  const tMarital = (name) => (window.RETAINAI_I18N[currentLang].maritalOptions && window.RETAINAI_I18N[currentLang].maritalOptions[name]) || name;

  function riskStyle(prob) {
    const pct = prob * 100;
    if (pct >= 65) return { color: "#EF4444", badge: "background:#FEE2E2;color:#B91C1C", label: t("riskHigh") };
    if (pct >= 35) return { color: "#F59E0B", badge: "background:#FEF3C7;color:#92400E", label: t("riskMedium") };
    return { color: "#10B981", badge: "background:#D1FAE5;color:#047857", label: t("riskLow") };
  }

  function applyTranslations() {
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === "ar" ? "rtl" : "ltr";

    const titles = t("titles");
    titles.forEach((pair, idx) => {
      document.getElementById(`navLbl${idx}`).textContent = pair[0];
      const navBtn = document.querySelector(`.nav[data-view="${idx}"]`);
      if (navBtn) navBtn.setAttribute("title", pair[0]);
    });
    document.getElementById("pageTitle").textContent = titles[activeView][0];
    document.getElementById("pageSub").textContent = titles[activeView][1];

    document.getElementById("btnEn").classList.toggle("on", currentLang === "en");
    document.getElementById("btnAr").classList.toggle("on", currentLang === "ar");
    document.getElementById("btnEn").setAttribute("aria-pressed", String(currentLang === "en"));
    document.getElementById("btnAr").setAttribute("aria-pressed", String(currentLang === "ar"));

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });

    document.querySelectorAll("#fDepartment option").forEach((opt) => {
      opt.textContent = tDept(opt.value);
    });
    document.querySelectorAll("#fJobRole option").forEach((opt) => {
      opt.textContent = tRole(opt.value);
    });
    document.querySelectorAll("#fTravel option").forEach((opt) => {
      opt.textContent = tTravel(opt.value);
    });
    document.querySelectorAll("#fMarital option").forEach((opt) => {
      opt.textContent = tMarital(opt.value);
    });
    document.title = currentLang === "ar" ? "RetainAI — التنبؤ بترك الموظفين بالذكاء الاصطناعي" : "RetainAI — AI Employee Attrition Prediction";

    updateOtButton();
    updateSimOtButton();
    updateSimPromoButton();
    if (dashboardData) renderDashboard();
    if (insightsData) renderInsights();
    if (batchData) renderBatchTable();
    if (basePrediction) renderBasePrediction(basePrediction);
    if (simPrediction) renderSimPrediction(simPrediction);
  }

  function switchView(idx) {
    activeView = idx;
    document.querySelectorAll(".nav[data-view]").forEach((btn) => {
      btn.classList.toggle("on", Number(btn.getAttribute("data-view")) === idx);
    });
    document.querySelectorAll(".pg").forEach((sec, i) => {
      sec.classList.toggle("active", i === idx);
    });
    const titles = t("titles");
    document.getElementById("pageTitle").textContent = titles[idx][0];
    document.getElementById("pageSub").textContent = titles[idx][1];
  }

  function renderBarRows(containerId, items, maxVal) {
    document.getElementById(containerId).innerHTML = items
      .map((item) => `
        <div class="row">
          <div class="rl"><span>${item.label}</span><b class="num-tabular">${item.display}</b></div>
          <div class="bar"><div class="fill" style="width:${Math.min(100, (item.value / maxVal) * 100).toFixed(1)}%;background:${item.color}"></div></div>
        </div>`)
      .join("");
  }

  function renderDashboard() {
    const { kpis, by_department, by_overtime, top_drivers, top_at_risk_employees } = dashboardData;
    document.getElementById("kpiTotal").textContent = kpis.total_employees.toLocaleString();
    document.getElementById("kpiRate").textContent = `${kpis.attrition_rate}%`;
    document.getElementById("kpiHighRisk").textContent = kpis.high_risk_active_count.toLocaleString();
    document.getElementById("kpiAvgIncome").textContent = `$${kpis.avg_monthly_income.toLocaleString()}`;

    const maxDept = Math.max(...by_department.map((d) => d.attrition_rate), 25);
    renderBarRows(
      "deptBars",
      by_department.map((d) => ({
        label: tDept(d.department),
        value: d.attrition_rate,
        display: `${d.attrition_rate}%`,
        color: "#4F46E5",
      })),
      maxDept
    );

    const maxOt = Math.max(...by_overtime.map((o) => o.attrition_rate), 35);
    renderBarRows(
      "otBars",
      by_overtime.map((o) => ({
        label: o.overtime === "Yes" ? t("withOT") : t("noOT"),
        value: o.attrition_rate,
        display: `${o.attrition_rate}%`,
        color: o.overtime === "Yes" ? "#EF4444" : "#10B981",
      })),
      maxOt
    );

    const top7 = top_drivers.slice(0, 7);
    const maxDrv = Math.max(...top7.map((d) => d.importance), 0.1);
    renderBarRows(
      "driverBars",
      top7.map((d) => ({
        label: tFeature(d.feature),
        value: d.importance,
        display: `${Math.round(d.importance * 100)}%`,
        color: "#4F46E5",
      })),
      maxDrv
    );

    const listEl = document.getElementById("topRiskList");
    listEl.innerHTML = top_at_risk_employees
      .slice(0, 5)
      .map((emp) => {
        const st = riskStyle(emp.probability);
        const pct = Math.round(emp.probability * 100);
        const ini = String(emp.employee_number).slice(-2);
        return `
          <div class="emp-row">
            <div class="emp-avatar num-tabular">${ini}</div>
            <div style="flex:1 1 160px">
              <div style="font-weight:600" class="num-tabular">E-${emp.employee_number}</div>
              <div class="mut">${tDept(emp.department)} · ${tRole(emp.job_role)}</div>
            </div>
            <div class="mut num-tabular" style="flex:1 1 160px">$${emp.monthly_income.toLocaleString()} · ${emp.over_time === "Yes" ? t("withOT") : t("noOT")}</div>
            <span class="bd num-tabular" style="${st.badge}">${pct}%</span>
            <button type="button" class="btn sm inspect-emp-btn" data-emp='${JSON.stringify(emp)}'>${t("btnInspect")}</button>
          </div>`;
      })
      .join("");

    listEl.querySelectorAll(".inspect-emp-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        inspectEmployee(JSON.parse(btn.getAttribute("data-emp")));
      });
    });
  }

  function syncJobRolesForDept() {
    const dept = document.getElementById("fDepartment").value;
    const allowed = DEPARTMENT_ROLES[dept] || [];
    const roleSel = document.getElementById("fJobRole");
    let firstAllowed = null;
    Array.from(roleSel.options).forEach((opt) => {
      const ok = allowed.length === 0 || allowed.includes(opt.value);
      opt.hidden = !ok;
      opt.disabled = !ok;
      if (ok && !firstAllowed) firstAllowed = opt.value;
    });
    if (allowed.length > 0 && !allowed.includes(roleSel.value) && firstAllowed) {
      roleSel.value = firstAllowed;
    }
  }

  function clampTenureFields() {
    const coEl = document.getElementById("fYearsCompany");
    const promoEl = document.getElementById("fYearsPromo");
    const coVal = Number(coEl.value);
    promoEl.max = String(coVal);
    if (Number(promoEl.value) > coVal) {
      promoEl.value = String(coVal);
    }
  }

  function inspectEmployee(emp) {
    if (emp.age != null) document.getElementById("fAge").value = emp.age;
    if (emp.department) document.getElementById("fDepartment").value = emp.department;
    syncJobRolesForDept();
    if (emp.job_role) document.getElementById("fJobRole").value = emp.job_role;
    if (emp.monthly_income != null) document.getElementById("fIncome").value = emp.monthly_income;
    if (emp.distance_from_home != null) document.getElementById("fDistance").value = emp.distance_from_home;
    if (emp.job_satisfaction != null) document.getElementById("fJobSat").value = emp.job_satisfaction;
    if (emp.work_life_balance != null) document.getElementById("fWorkLife").value = emp.work_life_balance;
    if (emp.environment_satisfaction != null) document.getElementById("fEnvSat").value = emp.environment_satisfaction;
    if (emp.stock_option_level != null) document.getElementById("fStock").value = emp.stock_option_level;
    if (emp.years_at_company != null) document.getElementById("fYearsCompany").value = emp.years_at_company;
    if (emp.years_since_last_promotion != null) document.getElementById("fYearsPromo").value = emp.years_since_last_promotion;
    if (emp.business_travel) document.getElementById("fTravel").value = emp.business_travel;
    if (emp.marital_status) document.getElementById("fMarital").value = emp.marital_status;
    clampTenureFields();
    otActive = emp.over_time === "Yes";
    updateOtButton();
    simOtOff = false;
    simPromote = false;
    document.getElementById("simHikeRange").value = 0;
    document.getElementById("simJobSatRange").value = 0;
    updateSimOtButton();
    updateSimPromoButton();
    syncSliderLabels();
    switchView(1);
    runPredictions();
  }

  function syncSliderLabels() {
    clampTenureFields();
    document.getElementById("valAge").textContent = document.getElementById("fAge").value;
    document.getElementById("valDist").textContent = document.getElementById("fDistance").value;
    document.getElementById("valIncome").textContent = Number(document.getElementById("fIncome").value).toLocaleString();
    document.getElementById("valStock").textContent = document.getElementById("fStock").value;
    document.getElementById("valJobSat").textContent = document.getElementById("fJobSat").value;
    document.getElementById("valWorkLife").textContent = document.getElementById("fWorkLife").value;
    document.getElementById("valEnvSat").textContent = document.getElementById("fEnvSat").value;
    document.getElementById("valYearsCo").textContent = document.getElementById("fYearsCompany").value;
    document.getElementById("valYearsPromo").textContent = document.getElementById("fYearsPromo").value;
    document.getElementById("valSimHike").textContent = `+${document.getElementById("simHikeRange").value}%`;
    document.getElementById("valSimJobSat").textContent = `+${document.getElementById("simJobSatRange").value}`;
  }

  function updateOtButton() {
    const btn = document.getElementById("otToggleBtn");
    btn.textContent = otActive ? t("yes") : t("no");
    btn.setAttribute("aria-pressed", String(otActive));
    btn.style.cssText = otActive ? "background:#FEE2E2;color:#B91C1C;border-color:#FECACA" : "";
  }

  function updateSimOtButton() {
    const btn = document.getElementById("simOtBtn");
    btn.textContent = simOtOff ? t("on") : t("off");
    btn.setAttribute("aria-pressed", String(simOtOff));
    btn.style.cssText = simOtOff ? "background:#D1FAE5;color:#047857;border-color:#A7F3D0" : "";
  }

  function updateSimPromoButton() {
    const btn = document.getElementById("simPromoBtn");
    btn.textContent = simPromote ? t("on") : t("off");
    btn.setAttribute("aria-pressed", String(simPromote));
    btn.style.cssText = simPromote ? "background:#D1FAE5;color:#047857;border-color:#A7F3D0" : "";
  }

  function getBasePayload() {
    return {
      Age: Number(document.getElementById("fAge").value),
      Department: document.getElementById("fDepartment").value,
      JobRole: document.getElementById("fJobRole").value,
      BusinessTravel: document.getElementById("fTravel").value,
      MaritalStatus: document.getElementById("fMarital").value,
      DistanceFromHome: Number(document.getElementById("fDistance").value),
      MonthlyIncome: Number(document.getElementById("fIncome").value),
      StockOptionLevel: Number(document.getElementById("fStock").value),
      OverTime: otActive ? "Yes" : "No",
      JobSatisfaction: Number(document.getElementById("fJobSat").value),
      WorkLifeBalance: Number(document.getElementById("fWorkLife").value),
      EnvironmentSatisfaction: Number(document.getElementById("fEnvSat").value),
      YearsAtCompany: Number(document.getElementById("fYearsCompany").value),
      YearsSinceLastPromotion: Number(document.getElementById("fYearsPromo").value),
      PercentSalaryHike: 11,
    };
  }

  function renderBasePrediction(res) {
    const pct = Math.round(res.probability * 100);
    const st = riskStyle(res.probability);
    document.getElementById("gaugeArc").setAttribute("stroke", st.color);
    document.getElementById("gaugeArc").setAttribute("stroke-dasharray", `${pct} 100`);
    document.getElementById("gaugeText").textContent = `${pct}%`;

    const badge = document.getElementById("gaugeBadge");
    badge.style.cssText = st.badge;
    badge.textContent = st.label;

    const maxAbs = Math.max(...res.top_factors.map((f) => Math.abs(f.impact)), 0.05);
    document.getElementById("shapList").innerHTML = res.top_factors
      .map((f) => {
        const pos = f.impact >= 0;
        const w = Math.min(48, (Math.abs(f.impact) / maxAbs) * 48).toFixed(1);
        const valStr = `${pos ? "+" : "−"}${Math.abs(f.impact * 100).toFixed(1)}%`;
        const fillStyle = `width:${w}%;${pos ? "left:50%;background:#EF4444" : "right:50%;background:#10B981"}`;
        return `
          <div class="shap-row">
            <span>${tFeature(f.feature)}</span>
            <div class="shap-track">
              <div class="shap-axis"></div>
              <div class="shap-fill" style="${fillStyle}"></div>
            </div>
            <b class="num-tabular" dir="ltr" style="color:${pos ? "#B91C1C" : "#047857"};text-align:end">${valStr}</b>
          </div>`;
      })
      .join("");

    const actionsMap = (window.RETAINAI_I18N[currentLang] && window.RETAINAI_I18N[currentLang].playbookActions) || {};
    const recs = res.top_factors
      .filter((f) => f.impact > 0 && actionsMap[f.feature])
      .slice(0, 3)
      .map((f) => `<li>${actionsMap[f.feature]}</li>`);
    document.getElementById("playbookList").innerHTML = recs.length ? recs.join("") : `<li>${t("playbookDefault")}</li>`;
  }

  function renderSimPrediction(res) {
    const simPct = Math.round(res.probability * 100);
    const basePct = basePrediction ? Math.round(basePrediction.probability * 100) : simPct;
    const st = riskStyle(res.probability);

    const simEl = document.getElementById("simScoreVal");
    simEl.textContent = `${simPct}%`;
    simEl.style.color = st.color;

    const diff = simPct - basePct;
    const deltaEl = document.getElementById("simDeltaBadge");
    deltaEl.textContent = `${diff > 0 ? "+" : ""}${diff}%`;
    deltaEl.style.cssText = diff <= 0 ? "background:#D1FAE5;color:#047857" : "background:#FEE2E2;color:#B91C1C";
    document.getElementById("simBaseVal").textContent = `${basePct}%`;

    const monthlyIncome = Number(document.getElementById("fIncome").value);
    const hike = Number(document.getElementById("simHikeRange").value);
    const estReplacement = Math.round(monthlyIncome * 6);
    const annualHikeCost = Math.round(monthlyIncome * (hike / 100) * 12);
    document.getElementById("roiReplaceVal").textContent = `$${estReplacement.toLocaleString()}`;
    document.getElementById("roiCostVal").textContent = `$${annualHikeCost.toLocaleString()}`;
  }

  async function fetchPrediction(payload) {
    const resp = await fetch("/api/predict", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) throw new Error("Prediction request failed");
    return resp.json();
  }

  async function runPredictions() {
    const errEl = document.getElementById("predictError");
    errEl.style.display = "none";
    const basePayload = getBasePayload();
    basePayload.PercentSalaryHike = 11;

    const hike = Number(document.getElementById("simHikeRange").value);
    const satBoost = Number(document.getElementById("simJobSatRange").value);
    const simPayload = {
      ...basePayload,
      OverTime: simOtOff ? "No" : basePayload.OverTime,
      MonthlyIncome: Math.round(basePayload.MonthlyIncome * (1 + hike / 100)),
      PercentSalaryHike: 11 + hike,
      JobSatisfaction: Math.min(4, basePayload.JobSatisfaction + satBoost),
      YearsSinceLastPromotion: simPromote ? 0 : basePayload.YearsSinceLastPromotion,
    };

    try {
      const [bRes, sRes] = await Promise.all([
        fetchPrediction(basePayload),
        fetchPrediction(simPayload),
      ]);
      basePrediction = bRes;
      simPrediction = sRes;
      renderBasePrediction(bRes);
      renderSimPrediction(sRes);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = "block";
    }
  }

  function schedulePredict() {
    syncSliderLabels();
    if (!basePrediction) return;
    clearTimeout(predictTimer);
    predictTimer = setTimeout(runPredictions, 120);
  }

  async function uploadBatchCsv(file) {
    const errEl = document.getElementById("batchError");
    errEl.style.display = "none";
    const fd = new FormData();
    fd.append("file", file);

    try {
      const resp = await fetch("/api/predict/batch", { method: "POST", body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Invalid CSV file");
      batchData = data;
      document.getElementById("batchResultsArea").style.display = "flex";
      document.getElementById("batchTotalVal").textContent = data.summary.total;
      document.getElementById("batchHighVal").textContent = data.summary.high;
      document.getElementById("batchMedVal").textContent = data.summary.medium;
      document.getElementById("batchLowVal").textContent = data.summary.low;
      document.getElementById("barHigh").style.flex = data.summary.high;
      document.getElementById("barMed").style.flex = data.summary.medium;
      document.getElementById("barLow").style.flex = data.summary.low;
      renderBatchTable();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = "block";
    }
  }

  function getFilteredBatchRows() {
    if (!batchData) return [];
    const q = document.getElementById("batchSearch").value.trim().toLowerCase();
    const sorted = [...batchData.rows].sort((a, b) => (batchDesc ? b.probability - a.probability : a.probability - b.probability));
    return sorted.filter((r) => {
      if (batchTierFilter !== "all" && r.risk_tier !== batchTierFilter) return false;
      if (!q) return true;
      const searchable = [
        `e-${r.employee_number}`,
        r.department,
        tDept(r.department),
        r.job_role,
        tRole(r.job_role),
        r.top_driver,
        tFeature(r.top_driver),
        r.over_time === "Yes" ? t("withOT") : t("noOT"),
      ]
        .join(" ")
        .toLowerCase();
      return searchable.includes(q);
    });
  }

  function renderBatchTable() {
    if (!batchData) return;
    const filtered = getFilteredBatchRows();

    document.getElementById("sortArrow").textContent = batchDesc ? "↓" : "↑";
    const tbody = document.getElementById("batchTableBody");
    tbody.innerHTML = filtered
      .map((r) => {
        const st = riskStyle(r.probability);
        const pct = Math.round(r.probability * 100);
        return `
          <tr>
            <td class="num-tabular"><b>E-${r.employee_number}</b></td>
            <td>${tDept(r.department)}</td>
            <td>${tRole(r.job_role)}</td>
            <td class="num-tabular">$${Number(r.monthly_income).toLocaleString()}</td>
            <td>${r.over_time === "Yes" ? t("yes") : t("no")}</td>
            <td><span class="bd num-tabular" style="${st.badge}">${pct}%</span></td>
            <td><span class="bd" style="background:#F1F5F9;color:#334155">${tFeature(r.top_driver)}</span></td>
            <td><button type="button" class="btn sm inspect-batch-btn" data-emp='${JSON.stringify(r)}'>${t("btnInspect")}</button></td>
          </tr>`;
      })
      .join("");

    tbody.querySelectorAll(".inspect-batch-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        inspectEmployee(JSON.parse(btn.getAttribute("data-emp")));
      });
    });
  }

  function exportBatchReport() {
    if (!batchData) return;
    const rows = getFilteredBatchRows();
    const header = "EmployeeNumber,Department,JobRole,MonthlyIncome,OverTime,Probability,RiskTier,PrimaryDriver\n";
    const lines = rows.map(
      (r) => `${r.employee_number},"${r.department}","${r.job_role}",${r.monthly_income},${r.over_time},${r.probability},${r.risk_tier},${r.top_driver}`
    );
    const blob = new Blob(["\uFEFF" + header + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "retainai_risk_report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderInsights() {
    const { best_model, dataset_size, train_size, test_size, models, best_confusion_matrix } = insightsData;
    document.getElementById("modelsTableBody").innerHTML = models
      .map((m) => {
        const isBest = m.name === best_model;
        const bg = isBest ? "background:#EEF2FF;font-weight:700" : "";
        return `
          <tr>
            <th scope="row" style="padding:12px 14px;text-align:start;border-bottom:1px solid #F1F5F9;${isBest ? "background:#EEF2FF" : "background:#fff"}">
              ${m.name}
              ${isBest ? `<span class="bd" style="background:#4F46E5;color:#fff;margin-inline-start:6px">${t("best")}</span>` : ""}
            </th>
            <td class="num-tabular" style="${bg}">${m.roc_auc.toFixed(2)}</td>
            <td class="num-tabular" style="${bg}">${m.f1.toFixed(2)}</td>
            <td class="num-tabular" style="${bg}">${m.recall.toFixed(2)}</td>
            <td class="num-tabular" style="${bg}">${m.precision.toFixed(2)}</td>
          </tr>`;
      })
      .join("");

    const noteEl = document.getElementById("modelNote");
    if (noteEl && dataset_size) {
      noteEl.textContent = currentLang === "ar"
        ? `تقييم على ${dataset_size.toLocaleString()} سجل (${train_size.toLocaleString()} تدريب / ${test_size.toLocaleString()} اختبار) — النموذج الأفضل: ${best_model}.`
        : `Stratified evaluation on ${dataset_size.toLocaleString()} records (${train_size.toLocaleString()} train / ${test_size.toLocaleString()} test) — Selected best: ${best_model}.`;
    }

    const [[tn, fp], [fn, tp]] = best_confusion_matrix;
    document.getElementById("confusionMatrixGrid").innerHTML = `
      <div></div>
      <div class="mut">${t("pStay")}</div>
      <div class="mut">${t("pLeft")}</div>
      <div class="mut" style="align-self:center">${t("aStay")}</div>
      <div class="cm-tile" style="background:#D1FAE5"><div class="cm-num num-tabular" style="color:#047857">${tn}</div><div class="mut" style="color:#047857">TN</div></div>
      <div class="cm-tile" style="background:#FEF3C7"><div class="cm-num num-tabular" style="color:#92400E">${fp}</div><div class="mut" style="color:#92400E">FP</div></div>
      <div class="mut" style="align-self:center">${t("aLeft")}</div>
      <div class="cm-tile" style="background:#FEE2E2"><div class="cm-num num-tabular" style="color:#B91C1C">${fn}</div><div class="mut" style="color:#B91C1C">FN</div></div>
      <div class="cm-tile" style="background:#EEF2FF"><div class="cm-num num-tabular" style="color:#4F46E5">${tp}</div><div class="mut" style="color:#4F46E5">TP</div></div>
    `;

    const roles = (dashboardData && dashboardData.by_job_role) || [];
    const maxRole = Math.max(...roles.map((r) => r.attrition_rate), 25);
    renderBarRows(
      "jobRoleBars",
      roles.map((r) => ({
        label: tRole(r.job_role),
        value: r.attrition_rate,
        display: `${r.attrition_rate}%`,
        color: r.attrition_rate >= 25 ? "#EF4444" : r.attrition_rate >= 15 ? "#F59E0B" : "#4F46E5",
      })),
      maxRole
    );
  }

  async function init() {
    document.querySelectorAll(".nav[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(Number(btn.getAttribute("data-view"))));
    });

    document.getElementById("collapseBtn").addEventListener("click", () => {
      document.getElementById("sidebar").classList.toggle("collapsed");
    });

    document.getElementById("btnEn").addEventListener("click", () => {
      currentLang = "en";
      localStorage.setItem("retainai_lang", currentLang);
      applyTranslations();
    });
    document.getElementById("btnAr").addEventListener("click", () => {
      currentLang = "ar";
      localStorage.setItem("retainai_lang", currentLang);
      applyTranslations();
    });

    document.getElementById("otToggleBtn").addEventListener("click", () => {
      otActive = !otActive;
      updateOtButton();
    });
    document.getElementById("simOtBtn").addEventListener("click", () => {
      simOtOff = !simOtOff;
      updateSimOtButton();
      schedulePredict();
    });
    document.getElementById("simPromoBtn").addEventListener("click", () => {
      simPromote = !simPromote;
      updateSimPromoButton();
      schedulePredict();
    });

    document.getElementById("fDepartment").addEventListener("change", () => {
      syncJobRolesForDept();
    });

    [
      "fAge", "fJobRole", "fTravel", "fMarital", "fDistance", "fIncome", "fStock",
      "fJobSat", "fWorkLife", "fEnvSat", "fYearsCompany", "fYearsPromo"
    ].forEach((id) => {
      document.getElementById(id).addEventListener("input", syncSliderLabels);
      document.getElementById(id).addEventListener("change", syncSliderLabels);
    });

    ["simHikeRange", "simJobSatRange"].forEach((id) => {
      document.getElementById(id).addEventListener("input", schedulePredict);
      document.getElementById(id).addEventListener("change", schedulePredict);
    });

    document.getElementById("runPredictBtn").addEventListener("click", () => {
      syncSliderLabels();
      runPredictions();
    });

    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("csvFileInput");
    const runBatchBtn = document.getElementById("runBatchBtn");
    const selectedCsvInfo = document.getElementById("selectedCsvInfo");

    function selectBatchFile(file) {
      pendingBatchFile = file;
      document.getElementById("batchError").style.display = "none";
      const kb = (file.size / 1024).toFixed(1);
      selectedCsvInfo.textContent = `${t("fileSelected")} ${file.name} (${kb} KB)`;
      runBatchBtn.disabled = false;
      runBatchBtn.style.opacity = "1";
      runBatchBtn.style.cursor = "pointer";
    }

    document.getElementById("browseCsvBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      fileInput.click();
    });
    runBatchBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pendingBatchFile) uploadBatchCsv(pendingBatchFile);
    });
    dropzone.addEventListener("click", (e) => {
      if (e.target.tagName !== "A" && e.target.tagName !== "BUTTON") fileInput.click();
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer.files[0]) selectBatchFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files[0]) selectBatchFile(fileInput.files[0]);
    });

    document.getElementById("batchSearch").addEventListener("input", renderBatchTable);
    document.querySelectorAll("#batchTierGroup button").forEach((btn) => {
      btn.addEventListener("click", () => {
        batchTierFilter = btn.getAttribute("data-tier");
        document.querySelectorAll("#batchTierGroup button").forEach((b) => b.classList.toggle("on", b === btn));
        renderBatchTable();
      });
    });
    document.getElementById("sortScoreBtn").addEventListener("click", () => {
      batchDesc = !batchDesc;
      renderBatchTable();
    });
    document.getElementById("exportBatchBtn").addEventListener("click", exportBatchReport);

    syncJobRolesForDept();
    syncSliderLabels();
    const [dashRes, insRes] = await Promise.all([
      fetch("/api/dashboard"),
      fetch("/api/model-insights"),
    ]);
    dashboardData = await dashRes.json();
    insightsData = await insRes.json();

    applyTranslations();
  }

  init();
})();
