(function () {
  let currentLang = localStorage.getItem("retainai_lang") === "en" ? "en" : "ar";
  let currentTheme = localStorage.getItem("retainai_theme") === "dark" ? "dark" : "light";
  let activeView = 0;
  let otActive = true;
  let simOtOff = false;
  let simPromote = false;
  let batchDesc = true;
  let batchTierFilter = "all";
  let batchVisibleLimit = 50;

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

  let sessionState = { authenticated: false, user: null, workspace: null };
  let dashboardData = null;
  let insightsData = null;
  let predictorSchema = null;
  let batchData = null;
  let pendingBatchFile = null;
  let basePrediction = null;
  let simPrediction = null;
  let predictTimer = null;
  let authMode = "hr";
  let currentRoute = "#/";

  const esc = (s) => (window.RetainSaasViews ? window.RetainSaasViews.esc(s) : String(s == null ? "" : s));
  const t = (key) => (window.RETAINAI_I18N[currentLang] && window.RETAINAI_I18N[currentLang][key]) || key;
  const tFeature = (name) => (window.RETAINAI_I18N[currentLang].features && window.RETAINAI_I18N[currentLang].features[name]) || name;
  const tDept = (name) => (window.RETAINAI_I18N[currentLang].departments && window.RETAINAI_I18N[currentLang].departments[name]) || name;
  const tRole = (name) => (window.RETAINAI_I18N[currentLang].jobRoles && window.RETAINAI_I18N[currentLang].jobRoles[name]) || name;
  const tTravel = (name) => (window.RETAINAI_I18N[currentLang].travelOptions && window.RETAINAI_I18N[currentLang].travelOptions[name]) || name;
  const tMarital = (name) => (window.RETAINAI_I18N[currentLang].maritalOptions && window.RETAINAI_I18N[currentLang].maritalOptions[name]) || name;

  function clearWorkspaceState() {
    activeView = 0;
    dashboardData = null;
    insightsData = null;
    predictorSchema = null;
    batchData = null;
    batchVisibleLimit = 50;
    pendingBatchFile = null;
    basePrediction = null;
    simPrediction = null;
    resetPredictionDisplay();
    const batchArea = document.getElementById("batchResultsArea");
    if (batchArea) batchArea.style.display = "flex";
    const drawer = document.getElementById("csvUploadDrawer");
    if (drawer) drawer.style.display = "none";
    const listEl = document.getElementById("empListMode");
    if (listEl) listEl.style.display = "flex";
    const scoreEl = document.getElementById("empScoreMode");
    if (scoreEl) scoreEl.style.display = "none";
    syncScoreModeHeader();
    const topBtns = document.getElementById("empTopActions");
    if (topBtns) topBtns.style.display = "none";
    const svBtns = document.getElementById("surveysTopActions");
    if (svBtns) svBtns.style.display = "none";
    const batchBody = document.getElementById("batchTableBody");
    if (batchBody) batchBody.innerHTML = "";
    const csvInfo = document.getElementById("selectedCsvInfo");
    if (csvInfo) csvInfo.textContent = "";
    const runBtn = document.getElementById("runBatchBtn");
    if (runBtn) {
      runBtn.disabled = true;
      runBtn.style.opacity = "0.55";
      runBtn.style.cursor = "not-allowed";
    }
  }

  const MOON_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
  const SUN_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path></svg>';

  function syncThemeButtons() {
    const isDark = currentTheme === "dark";
    const label = currentLang === "ar"
      ? (isDark ? "التبديل إلى الوضع الفاتح" : "التبديل إلى الوضع الداكن")
      : (isDark ? "Switch to light mode" : "Switch to dark mode");
    document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
      btn.innerHTML = isDark ? SUN_ICON : MOON_ICON;
      btn.setAttribute("aria-pressed", String(isDark));
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
    });
  }

  function applyTheme(theme) {
    currentTheme = theme === "dark" ? "dark" : "light";
    if (currentTheme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    localStorage.setItem("retainai_theme", currentTheme);
    syncThemeButtons();
  }

  function riskStyle(prob) {
    const pct = prob * 100;
    if (pct >= 65) return { color: "#EF4444", badge: "background:var(--danger-bg);color:var(--danger-ink)", label: t("riskHigh") };
    if (pct >= 35) return { color: "#F59E0B", badge: "background:var(--warn-bg);color:var(--warn-ink)", label: t("riskMedium") };
    return { color: "#10B981", badge: "background:var(--ok-bg);color:var(--ok-ink)", label: t("riskLow") };
  }

  async function refreshSession() {
    try {
      const resp = await fetch("/api/auth/me");
      if (resp.ok) {
        sessionState = await resp.json();
      } else if (resp.status === 403) {
        const err = await resp.json().catch(() => ({}));
        sessionState = { authenticated: false, suspended: true, detail: err.detail || "Workspace suspended", user: null, workspace: null };
      } else {
        sessionState = { authenticated: false, user: null, workspace: null };
      }
    } catch (_e) {
      sessionState = { authenticated: false, user: null, workspace: null };
    }
    updateWorkspaceHeader();
    return sessionState;
  }

  function initialsFromName(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "HR";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function updateWorkspaceHeader() {
    const badge = document.getElementById("hrWorkspaceBadge");
    const avatarEl = document.getElementById("hrUserAvatar");
    const userNameEl = document.getElementById("hrUserName");
    const userWsEl = document.getElementById("hrUserWs");
    const banner = document.getElementById("hrStarterNotice");
    const ws = sessionState.workspace;
    const user = sessionState.user;
    const planRaw = (ws && ws.plan ? ws.plan : "pro").toLowerCase();
    const planLabel = planRaw.charAt(0).toUpperCase() + planRaw.slice(1);
    if (badge) {
      badge.textContent = currentLang === "ar" ? `باقة ${planLabel}` : `${planLabel} plan`;
    }
    const fullName = user && user.full_name ? user.full_name : (currentLang === "ar" ? "فريق الموارد البشرية" : "HR Team");
    if (avatarEl) avatarEl.textContent = initialsFromName(fullName);
    if (userNameEl) userNameEl.textContent = fullName;
    if (userWsEl) userWsEl.textContent = ws ? ws.name : "Nile Foods";
    const isStarter = ws && ws.plan === "starter";
    if (banner) {
      banner.style.display = isStarter ? "block" : "none";
      banner.textContent = t("starterBanner");
    }
    const wfBody = document.getElementById("whatIfBody");
    const wfLocked = document.getElementById("whatIfLockedMsg");
    const wfBadge = document.getElementById("whatIfProBadge");
    if (wfBody && wfLocked && wfBadge) {
      wfBody.style.display = isStarter ? "none" : "block";
      wfLocked.style.display = isStarter ? "block" : "none";
      wfBadge.style.display = isStarter ? "inline-block" : "none";
    }
  }

  function openWorkspacePlanModal() {
    const isAr = currentLang === "ar";
    const ws = sessionState.workspace || { name: "Nile Foods", plan: "pro", company_size: "100-500" };
    const user = sessionState.user || { full_name: "HR Team", email: "hr@nilefoods.demo" };
    const planKey = (ws.plan || "pro").toLowerCase();
    const planTitle = planKey.charAt(0).toUpperCase() + planKey.slice(1);
    const k = dashboardData && dashboardData.kpis ? dashboardData.kpis : null;
    const dist = k && k.risk_distribution ? k.risk_distribution : null;
    const scoredCount = Number(
      (batchData && batchData.summary && batchData.summary.total) ||
      (dist && dist.active_total) ||
      (k && k.total_employees) ||
      0
    );

    const tierMeta = {
      starter: {
        limit: 100,
        rateLabel: isAr ? "مجاني (Starter)" : "Free · Starter",
        desc: isAr ? "لوحة المخاطر الأساسية والنموذج التجريبي حتى 100 موظف." : "Core risk dashboard & demo model up to 100 employees.",
      },
      pro: {
        limit: 5000,
        rateLabel: isAr ? "$10 / موظف / شهر" : "$10 / employee / month",
        desc: isAr ? "تدريب نموذج مخصص، محاكي الاحتفاظ، وبوابة الموظفين والاستطلاعات." : "Custom CSV model training, What-If simulator, Employee Portal & Surveys.",
      },
      enterprise: {
        limit: null,
        rateLabel: isAr ? "$20 / موظف / شهر" : "$20 / employee / month",
        desc: isAr ? "عدد غير محدود من الموظفين وإعادة التدريب والتحكم الكامل." : "Unlimited employees, custom retraining & full workspace scale.",
      },
    }[planKey] || { limit: 5000, rateLabel: "$10 / employee / month", desc: "" };

    const pct = tierMeta.limit ? Math.min(100, Math.round((scoredCount / tierMeta.limit) * 100)) : 100;
    const unitRate = planKey === "pro" ? 10 : (planKey === "enterprise" ? 20 : 0);
    const estCost = unitRate ? `$${(scoredCount * unitRate).toLocaleString()}` : null;

    window.RetainSaasViews.openModal(
      esc(ws.name),
      `<div class="ws-modal-stack">
        <div class="ws-modal-card">
          <div class="ws-modal-user">
            <span class="top-user-avatar">${esc(initialsFromName(user.full_name))}</span>
            <div>
              <strong>${esc(user.full_name)}</strong>
              <div class="mut">${esc(user.email || "")}</div>
            </div>
          </div>
          <span class="bd" style="background:var(--brand-soft);color:var(--brand-ink)">${isAr ? "مدير الموارد البشرية" : "HR Manager"}</span>
        </div>

        <div class="ws-modal-card ws-modal-plan">
          <div class="ws-modal-row">
            <div>
              <div class="mut">${isAr ? "الباقة الحالية" : "Current plan"}</div>
              <strong style="font-size:18px">${esc(planTitle)} · ${esc(tierMeta.rateLabel)}</strong>
            </div>
            <span class="bd sv-open-badge">${isAr ? "نشط" : "Active"}</span>
          </div>
          <p class="mut" style="margin:6px 0 10px">${esc(tierMeta.desc)}</p>
          <div class="ws-modal-row" style="font-size:13px;margin-bottom:6px">
            <span class="mut">${isAr ? "الموظفون المقيّمون" : "Employees scored"}</span>
            <b class="num-tabular">${scoredCount.toLocaleString()}${tierMeta.limit ? ` / ${tierMeta.limit.toLocaleString()}` : (isAr ? " (غير محدود)" : " (Unlimited)")}</b>
          </div>
          <div class="sv-progress-track sv-progress-sm" style="margin:0">
            <div class="sv-progress-fill" style="width:${pct}%"></div>
          </div>
          ${estCost ? `
            <div class="ws-modal-row" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);font-size:13.5px">
              <span class="mut">${isAr ? `التكلفة التقديرية على باقة ${planTitle}` : `Estimated ${planTitle} monthly total`}</span>
              <b class="num-tabular">${estCost} ${isAr ? "/ شهر" : "/ month"}</b>
            </div>` : ""}
        </div>

        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end">
          <button type="button" class="btn soft sm" id="wsModalAccountsBtn">${isAr ? "إدارة الحسابات" : "Manage Accounts"}</button>
          <button type="button" class="btn soft sm" id="wsModalDataBtn">${isAr ? "النموذج وإعادة التدريب" : "Model & Retrain"}</button>
          <button type="button" class="btn p sm" id="wsModalCloseAction">${isAr ? "إغلاق" : "Done"}</button>
        </div>
      </div>`
    );

    const accBtn = document.getElementById("wsModalAccountsBtn");
    if (accBtn) accBtn.onclick = () => { window.RetainSaasViews.closeModal(); switchView(3); };
    const dataBtn = document.getElementById("wsModalDataBtn");
    if (dataBtn) dataBtn.onclick = () => { window.RetainSaasViews.closeModal(); switchView(2); };
    const doneBtn = document.getElementById("wsModalCloseAction");
    if (doneBtn) doneBtn.onclick = () => window.RetainSaasViews.closeModal();
  }

  function updateDashboardGreeting() {
    if (activeView !== 0) return;
    const pt = document.getElementById("pageTitle");
    const ps = document.getElementById("pageSub");
    const user = sessionState.user;
    const firstName = user && user.full_name ? user.full_name.split(" ")[0] : "";
    const hour = new Date().getHours();
    const greetKey = hour < 12 ? "greetMorning" : (hour < 18 ? "greetAfternoon" : "greetEvening");
    if (pt) {
      pt.textContent = firstName
        ? (currentLang === "ar" ? `${t(greetKey)}، ${firstName}` : `${t(greetKey)}, ${firstName}`)
        : t("titles")[0][0];
    }
    if (ps && dashboardData && dashboardData.kpis) {
      const k = dashboardData.kpis;
      const dist = k.risk_distribution;
      const activeCount = dist && typeof dist.active_total === "number" ? dist.active_total : null;
      const incomePart = k.avg_monthly_income ? ` · $${k.avg_monthly_income.toLocaleString()}` : "";
      if (activeCount != null) {
        ps.textContent = currentLang === "ar"
          ? `درجات المخاطر من ${activeCount.toLocaleString()} موظف حالي · معدل المغادرة ${k.attrition_rate}%${incomePart ? ` · متوسط الراتب $${k.avg_monthly_income.toLocaleString()}` : ""}`
          : `Risk scores across ${activeCount.toLocaleString()} current employees · ${k.attrition_rate}% attrition${incomePart ? ` · $${k.avg_monthly_income.toLocaleString()} avg pay` : ""}`;
      } else {
        ps.textContent = currentLang === "ar"
          ? `مؤشرات المخاطر عبر ${k.total_employees.toLocaleString()} موظف · معدل المغادرة ${k.attrition_rate}%`
          : `Risk scores across ${k.total_employees.toLocaleString()} employees · ${k.attrition_rate}% overall attrition`;
      }
    }
  }

  function updateEmployeesSubtitle() {
    if (activeView !== 1) return;
    const ps = document.getElementById("pageSub");
    if (!ps || !batchData || !batchData.summary) return;
    const n = Number(batchData.summary.total || 0);
    ps.textContent = currentLang === "ar"
      ? `${n.toLocaleString()} موظف · الأعلى خطراً أولاً`
      : `${n.toLocaleString()} employees · highest risk first`;
    syncScoreModeHeader();
  }

  function syncScoreModeHeader() {
    const appRoot = document.getElementById("appRoot");
    const scoreVisible = activeView === 1 && document.getElementById("empScoreMode")?.style.display === "flex";
    if (appRoot) appRoot.classList.toggle("is-score-mode", scoreVisible);
    const pt = document.getElementById("pageTitle");
    const ps = document.getElementById("pageSub");
    const sTitle = document.getElementById("scoreModeTitle");
    const sSub = document.getElementById("scoreModeSub");
    if (sTitle && pt) sTitle.textContent = pt.textContent;
    if (sSub && ps) sSub.textContent = ps.textContent;
  }

  function applyTranslations() {
    document.documentElement.lang = currentLang;
    document.documentElement.dir = currentLang === "ar" ? "rtl" : "ltr";

    const titles = t("titles");
    const navTabs = t("navTabs");
    titles.forEach((pair, idx) => {
      const lbl = document.getElementById(`navLbl${idx}`);
      if (lbl) lbl.textContent = (Array.isArray(navTabs) && navTabs[idx]) ? navTabs[idx] : pair[0];
      const navBtn = document.querySelector(`.nav[data-view="${idx}"]`);
      if (navBtn) navBtn.setAttribute("title", pair[0]);
    });
    const pt = document.getElementById("pageTitle");
    const ps = document.getElementById("pageSub");
    if (pt && titles[activeView]) pt.textContent = titles[activeView][0];
    if (ps && titles[activeView]) ps.textContent = titles[activeView][1];
    updateDashboardGreeting();
    updateEmployeesSubtitle();
    syncScoreModeHeader();

    document.querySelectorAll(".lang-en-btn").forEach((b) => {
      b.classList.toggle("on", currentLang === "en");
      b.setAttribute("aria-pressed", String(currentLang === "en"));
    });
    document.querySelectorAll(".lang-ar-btn").forEach((b) => {
      b.classList.toggle("on", currentLang === "ar");
      b.setAttribute("aria-pressed", String(currentLang === "ar"));
    });

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });

    document.querySelectorAll("#fDepartment option").forEach((opt) => { opt.textContent = tDept(opt.value); });
    document.querySelectorAll("#fJobRole option").forEach((opt) => { opt.textContent = tRole(opt.value); });
    document.querySelectorAll("#fTravel option").forEach((opt) => { opt.textContent = tTravel(opt.value); });
    document.querySelectorAll("#fMarital option").forEach((opt) => { opt.textContent = tMarital(opt.value); });

    document.title = currentLang === "ar"
      ? "RetainAI — منصة التنبؤ بترك الموظفين بالذكاء الاصطناعي"
      : "RetainAI — Turnover risk, before it turns into a resignation";

    updateWorkspaceHeader();
    updateOtButton();
    updateSimOtButton();
    updateSimPromoButton();

    if (currentRoute === "#/") {
      window.RetainSaasViews.hydrateLandingPreview(currentLang);
      window.RetainSaasViews.refreshLandingScrollTriggers();
    }
    if (currentRoute === "#/login" || currentRoute === "#/portal/login") {
      window.RetainSaasViews.configureAuthView(authMode, currentLang);
    }
    if (currentRoute === "#/portal") window.RetainSaasViews.renderPortal(appCtx);
    if (currentRoute === "#/admin") window.RetainSaasViews.renderAdmin(appCtx);
    syncThemeButtons();
    if (document.getElementById("view-hr").classList.contains("active")) {
      if (activeView === 2) window.RetainHrViews.renderRetrainTab(appCtx);
      if (activeView === 3) window.RetainHrViews.renderEmployeesTab(appCtx);
      if (activeView === 4) window.RetainHrViews.renderSurveysTab(appCtx);
      if (activeView === 5) window.RetainHrViews.renderRequestsTab(appCtx);
      if (activeView === 7) window.RetainHrViews.renderReportsTab(appCtx);
    }

    if (dashboardData) renderDashboard();
    if (insightsData) renderInsights();
    if (batchData) renderBatchTable();
    if (basePrediction) renderBasePrediction(basePrediction);
    else resetPredictionDisplay();
    if (simPrediction) renderSimPrediction(simPrediction);
  }

  function showRouteView(viewId) {
    if (viewId !== "view-landing") {
      window.RetainSaasViews.cleanupLandingAnimations();
    }
    document.querySelectorAll(".route-view").forEach((v) => {
      v.classList.toggle("active", v.id === viewId);
    });
  }

  async function handleRoute() {
    const rawHash = window.location.hash || "#/";
    // Support in-page landing anchors without breaking hash route
    if (rawHash === "#how" || rawHash === "#pricing") {
      const wasLanding = currentRoute === "#/" && document.getElementById("view-landing").classList.contains("active");
      currentRoute = "#/";
      showRouteView("view-landing");
      if (!wasLanding) window.RetainSaasViews.initLandingAnimations(currentLang);
      const targetEl = document.getElementById(rawHash.slice(1));
      if (targetEl) targetEl.scrollIntoView({ behavior: "smooth" });
      window.RetainSaasViews.refreshLandingScrollTriggers();
      return;
    }

    const [pathPart, queryPart] = rawHash.split("?");
    const path = pathPart || "#/";
    const params = new URLSearchParams(queryPart || "");
    const prevRoute = currentRoute;
    currentRoute = path;

    if (path === "#/" || path === "#") {
      const wasActive = document.getElementById("view-landing").classList.contains("active");
      showRouteView("view-landing");
      if (!wasActive || prevRoute !== "#/") {
        window.RetainSaasViews.initLandingAnimations(currentLang);
      } else {
        window.RetainSaasViews.refreshLandingScrollTriggers();
      }
      window.RetainSaasViews.hydrateLandingPreview(currentLang);
      return;
    }

    if (path === "#/login" || path === "#/portal/login") {
      authMode = path === "#/portal/login" ? "portal" : "hr";
      showRouteView("view-auth");
      window.RetainSaasViews.configureAuthView(authMode, currentLang);
      return;
    }

    if (path === "#/portal/forgot") {
      authMode = "portal";
      showRouteView("view-auth");
      window.RetainSaasViews.configureAuthView("portal", currentLang);
      window.RetainSaasViews.openDemoResetModal(currentLang);
      return;
    }

    if (path === "#/onboarding") {
      showRouteView("view-onboarding");
      window.RetainSaasViews.enterOnboarding(params.get("plan"));
      return;
    }

    if (path === "#/portal") {
      await refreshSession();
      if (sessionState.suspended) {
        window.location.hash = "#/portal/login";
        window.RetainSaasViews.showBanner("authError", sessionState.detail);
        return;
      }
      if (!sessionState.authenticated || !["employee", "hr"].includes(sessionState.user.role)) {
        window.location.hash = "#/portal/login";
        return;
      }
      showRouteView("view-portal");
      await window.RetainSaasViews.renderPortal(appCtx);
      syncThemeButtons();
      return;
    }

    if (path === "#/admin") {
      await refreshSession();
      if (!sessionState.authenticated || sessionState.user.role !== "admin") {
        window.location.hash = "#/login";
        return;
      }
      showRouteView("view-admin");
      await window.RetainSaasViews.renderAdmin(appCtx);
      syncThemeButtons();
      return;
    }

    // Default HR workspace routes (#/dashboard, #/predictor, #/batch, #/insights)
    await refreshSession();
    if (sessionState.suspended) {
      window.location.hash = "#/login";
      window.RetainSaasViews.showBanner("authError", sessionState.detail);
      return;
    }
    if (sessionState.authenticated && sessionState.user.role === "employee") {
      window.location.hash = "#/portal";
      return;
    }
    if (sessionState.authenticated && sessionState.user.role === "admin") {
      window.location.hash = "#/admin";
      return;
    }
    showRouteView("view-hr");
    await loadHrWorkspaceData();
    if (path === "#/predictor") {
      switchView(1);
      setEmployeesSubMode("score");
    } else if (path === "#/batch" || path === "#/employees") {
      switchView(1);
      setEmployeesSubMode("list");
    } else if (path === "#/insights") {
      switchView(2);
    } else {
      switchView(activeView);
    }
  }

  async function loadHrWorkspaceData() {
    const [dashRes, insRes, schRes, dirRes] = await Promise.all([
      fetch("/api/dashboard"),
      fetch("/api/model-insights"),
      fetch("/api/predictor-schema"),
      fetch("/api/employees/directory"),
    ]);
    if (dashRes.ok) dashboardData = await dashRes.json();
    if (insRes.ok) insightsData = await insRes.json();
    if (schRes.ok) predictorSchema = await schRes.json();
    if (dirRes.ok) {
      batchData = await dirRes.json();
      batchVisibleLimit = 50;
      applyBatchSummaryUI(batchData.summary);
      renderBatchTable();
    }
    if (dashboardData) renderDashboard();
    if (insightsData) renderInsights();
    await window.RetainHrViews.loadSchemaAndRenderPredictor(appCtx);
  }

  function setEmployeesSubMode(mode) {
    const listEl = document.getElementById("empListMode");
    const scoreEl = document.getElementById("empScoreMode");
    const topBtns = document.getElementById("empTopActions");
    const isScore = mode === "score";
    if (listEl) listEl.style.display = isScore ? "none" : "flex";
    if (scoreEl) scoreEl.style.display = isScore ? "flex" : "none";
    if (topBtns) topBtns.style.display = (activeView === 1 && !isScore) ? "flex" : "none";
    if (isScore && !basePrediction) {
      syncSliderLabels();
      resetPredictionDisplay();
    }
    syncScoreModeHeader();
  }

  function switchView(idx) {
    activeView = idx;
    document.querySelectorAll(".nav[data-view]").forEach((btn) => {
      btn.classList.toggle("on", Number(btn.getAttribute("data-view")) === idx);
    });
    document.querySelectorAll(".pg").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `screen-${idx}`);
    });
    const titles = t("titles");
    if (titles[idx]) {
      document.getElementById("pageTitle").textContent = titles[idx][0];
      document.getElementById("pageSub").textContent = titles[idx][1];
    }
    updateDashboardGreeting();
    updateEmployeesSubtitle();
    syncScoreModeHeader();
    const dashBtns = document.getElementById("dashTopActions");
    if (dashBtns) dashBtns.style.display = idx === 0 ? "flex" : "none";
    const topBtns = document.getElementById("empTopActions");
    if (topBtns) {
      const scoreVisible = document.getElementById("empScoreMode")?.style.display === "flex";
      topBtns.style.display = (idx === 1 && !scoreVisible) ? "flex" : "none";
    }
    const svBtns = document.getElementById("surveysTopActions");
    if (svBtns && idx !== 4) svBtns.style.display = "none";
    if (idx === 2) window.RetainHrViews.renderRetrainTab(appCtx);
    if (idx === 3) window.RetainHrViews.renderEmployeesTab(appCtx);
    if (idx === 4) window.RetainHrViews.renderSurveysTab(appCtx);
    if (idx === 5) window.RetainHrViews.renderRequestsTab(appCtx);
    if (idx === 7) window.RetainHrViews.renderReportsTab(appCtx);
  }

  function renderBarRows(containerId, items, maxVal) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!items || items.length === 0) {
      el.innerHTML = `<div class="mut">—</div>`;
      return;
    }
    el.innerHTML = items
      .map((item) => `
        <div class="row">
          <div class="rl"><span>${esc(item.label)}</span><b class="num-tabular">${esc(item.display)}</b></div>
          <div class="bar"><div class="fill" style="width:${Math.min(100, (item.value / maxVal) * 100).toFixed(1)}%;background:${item.color}"></div></div>
        </div>`)
      .join("");
  }

  function renderDashboard() {
    const { kpis, by_department, by_overtime, top_drivers, top_at_risk_employees } = dashboardData;
    const totalEl = document.getElementById("kpiTotal");
    const rateEl = document.getElementById("kpiRate");
    const highKpiEl = document.getElementById("kpiHighRisk");
    const incomeEl = document.getElementById("kpiAvgIncome");
    if (totalEl) totalEl.textContent = kpis.total_employees.toLocaleString();
    if (rateEl) rateEl.textContent = `${kpis.attrition_rate}%`;
    if (highKpiEl) highKpiEl.textContent = kpis.high_risk_active_count.toLocaleString();
    if (incomeEl) incomeEl.textContent = kpis.avg_monthly_income ? `$${kpis.avg_monthly_income.toLocaleString()}` : "—";
    updateDashboardGreeting();

    const dist = kpis.risk_distribution;
    let lowEmp, medEmp, highEmp;
    if (dist && typeof dist.low === "number" && typeof dist.medium === "number" && typeof dist.high === "number") {
      lowEmp = dist.low;
      medEmp = dist.medium;
      highEmp = dist.high;
    } else {
      const totalEmp = Math.max(1, Number(kpis.total_employees || 1));
      highEmp = Math.min(totalEmp, Number(kpis.high_risk_active_count || 0));
      medEmp = Math.min(totalEmp - highEmp, Math.round(totalEmp * (Number(kpis.attrition_rate || 0) / 100)));
      lowEmp = Math.max(0, totalEmp - highEmp - medEmp);
    }

    const barLow = document.getElementById("dashBarLow");
    const barMed = document.getElementById("dashBarMed");
    const barHigh = document.getElementById("dashBarHigh");
    if (barLow) {
      barLow.style.flex = lowEmp;
      barLow.style.display = lowEmp > 0 ? "block" : "none";
    }
    if (barMed) {
      barMed.style.flex = medEmp;
      barMed.style.display = medEmp > 0 ? "block" : "none";
    }
    if (barHigh) {
      barHigh.style.flex = highEmp;
      barHigh.style.display = highEmp > 0 ? "block" : "none";
    }
    if (barLow && lowEmp === 0 && medEmp === 0 && highEmp === 0) {
      barLow.style.display = "block";
      barLow.style.flex = 1;
    }

    const lowEl = document.getElementById("distLowCount");
    const medEl = document.getElementById("distMedCount");
    const highEl = document.getElementById("distHighCount");
    if (lowEl) lowEl.textContent = lowEmp.toLocaleString();
    if (medEl) medEl.textContent = medEmp.toLocaleString();
    if (highEl) highEl.textContent = highEmp.toLocaleString();

    const maxDept = Math.max(...(by_department || []).map((d) => d.attrition_rate), 25);
    renderBarRows(
      "deptBars",
      (by_department || []).map((d) => ({
        label: tDept(d.department),
        value: d.attrition_rate,
        display: `${d.attrition_rate}%`,
        color: "#5B63D3",
      })),
      maxDept
    );

    const maxOt = Math.max(...(by_overtime || []).map((o) => o.attrition_rate), 35);
    renderBarRows(
      "otBars",
      (by_overtime || []).map((o) => ({
        label: o.overtime === "Yes" ? t("withOT") : (o.overtime === "No" ? t("noOT") : o.overtime),
        value: o.attrition_rate,
        display: `${o.attrition_rate}%`,
        color: o.overtime === "Yes" ? "#EF4444" : "#10B981",
      })),
      maxOt
    );

    const top5 = (top_drivers || []).slice(0, 5);
    const maxDrv = Math.max(...top5.map((d) => d.importance), 0.1);
    renderBarRows(
      "driverBars",
      top5.map((d) => ({
        label: tFeature(d.feature),
        value: d.importance,
        display: `${Math.round(d.importance * 100)}%`,
        color: "#5B63D3",
      })),
      maxDrv
    );

    const listEl = document.getElementById("topRiskList");
    const topEmployees = (top_at_risk_employees || []).slice(0, 5);
    listEl.innerHTML = topEmployees
      .map((emp, idx) => {
        const st = riskStyle(emp.probability);
        const pct = Math.round(emp.probability * 100);
        const reasonHint = emp.over_time === "Yes"
          ? t("withOT")
          : (emp.monthly_income ? `$${emp.monthly_income.toLocaleString()}` : t("noOT"));
        return `
          <div class="emp-row emp-row-clickable" data-emp-idx="${idx}" tabindex="0" role="button" aria-label="E-${esc(emp.employee_number)}">
            <div style="flex:1 1 180px">
              <div style="font-weight:600" class="num-tabular">E-${esc(emp.employee_number)}</div>
              <div class="emp-sub-role">${esc(tRole(emp.job_role))} · ${esc(tDept(emp.department))}</div>
            </div>
            <div class="mut num-tabular" style="flex:0 1 auto;font-size:13px">${esc(reasonHint)}</div>
            <span class="bd num-tabular" style="${st.badge}">${pct}%</span>
          </div>`;
      })
      .join("");

    listEl.querySelectorAll(".emp-row-clickable").forEach((rowEl) => {
      const openEmp = () => {
        const emp = topEmployees[Number(rowEl.getAttribute("data-emp-idx"))];
        if (emp) inspectEmployee(emp);
      };
      rowEl.addEventListener("click", openEmp);
      rowEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openEmp();
        }
      });
    });

    if (!batchData && top_at_risk_employees && top_at_risk_employees.length > 0) {
      const seedRows = top_at_risk_employees.map((e) => {
        const tier = e.probability >= 0.65 ? "High" : (e.probability >= 0.35 ? "Medium" : "Low");
        const driver = e.over_time === "Yes" ? "OverTime" : ((e.job_satisfaction != null && e.job_satisfaction <= 2) ? "JobSatisfaction" : "MonthlyIncome");
        return { ...e, risk_tier: tier, top_driver: driver };
      });
      const high = seedRows.filter((r) => r.risk_tier === "High").length;
      const medium = seedRows.filter((r) => r.risk_tier === "Medium").length;
      const low = seedRows.filter((r) => r.risk_tier === "Low").length;
      batchData = { summary: { total: seedRows.length, high, medium, low }, rows: seedRows };
      applyBatchSummaryUI(batchData.summary);
      renderBatchTable();
    }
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
    if (Number(promoEl.value) > coVal) promoEl.value = String(coVal);
  }

  function inspectEmployee(emp) {
    if (predictorSchema && !predictorSchema.is_ibm_compatible) {
      const raw = emp.raw_features || {};
      document.querySelectorAll("[data-dyn-field]").forEach((el) => {
        const fname = el.getAttribute("data-dyn-field");
        if (raw[fname] != null) {
          el.value = raw[fname];
          const lbl = document.getElementById(`dynVal_${fname}`);
          if (lbl) lbl.textContent = el.value;
        }
      });
      switchView(1);
      setEmployeesSubMode("score");
      runPredictions();
      return;
    }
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
    setEmployeesSubMode("score");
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
    if (!btn) return;
    btn.textContent = otActive ? t("yes") : t("no");
    btn.setAttribute("aria-pressed", String(otActive));
    btn.style.cssText = otActive ? "background:var(--danger-bg);color:var(--danger-ink);border-color:var(--danger-border)" : "";
  }

  function updateSimOtButton() {
    const btn = document.getElementById("simOtBtn");
    if (!btn) return;
    btn.textContent = simOtOff ? t("on") : t("off");
    btn.setAttribute("aria-pressed", String(simOtOff));
    btn.style.cssText = simOtOff ? "background:var(--ok-bg);color:var(--ok-ink);border-color:var(--ok-border)" : "";
  }

  function updateSimPromoButton() {
    const btn = document.getElementById("simPromoBtn");
    if (!btn) return;
    btn.textContent = simPromote ? t("on") : t("off");
    btn.setAttribute("aria-pressed", String(simPromote));
    btn.style.cssText = simPromote ? "background:var(--ok-bg);color:var(--ok-ink);border-color:var(--ok-border)" : "";
  }

  function getBasePayload() {
    if (predictorSchema && !predictorSchema.is_ibm_compatible) {
      const payload = {};
      document.querySelectorAll("[data-dyn-field]").forEach((el) => {
        const name = el.getAttribute("data-dyn-field");
        payload[name] = el.getAttribute("data-kind") === "numeric" ? Number(el.value) : el.value;
      });
      return payload;
    }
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
    const barEl = document.getElementById("riskBarFill");
    if (barEl) {
      barEl.style.width = `${pct}%`;
      barEl.style.backgroundColor = st.color === "#EF4444" ? "#EE6B8A" : st.color;
    }
    const arcEl = document.getElementById("gaugeArc");
    if (arcEl) {
      arcEl.setAttribute("stroke", st.color);
      arcEl.setAttribute("stroke-dasharray", `${pct} 100`);
    }
    document.getElementById("gaugeText").textContent = `${pct}%`;

    const badge = document.getElementById("gaugeBadge");
    badge.style.cssText = st.badge;
    badge.textContent = st.label;

    const maxAbs = Math.max(...res.top_factors.map((f) => Math.abs(f.impact)), 0.05);
    document.getElementById("shapList").innerHTML = res.top_factors
      .map((f) => {
        const pos = f.impact >= 0;
        const w = Math.max(8, Math.min(100, (Math.abs(f.impact) / maxAbs) * 100)).toFixed(1);
        const pts = Math.round(Math.abs(f.impact) * 100);
        const ptsStr = `${pos ? "+" : "−"}${pts} ${currentLang === "ar" ? "نقطة" : "pts"}`;
        const barColor = pos ? "#EE8AA3" : "#6EE7B7";
        return `
          <div class="why-row">
            <span class="why-label">${esc(tFeature(f.feature))}</span>
            <div class="why-track"><div class="why-fill" style="width:${w}%;background:${barColor}"></div></div>
            <b class="num-tabular" dir="ltr" style="color:${pos ? "var(--impact-pos)" : "var(--ok-ink)"};font-size:12px">${ptsStr}</b>
          </div>`;
      })
      .join("");

    const actionsMap = (window.RETAINAI_I18N[currentLang] && window.RETAINAI_I18N[currentLang].playbookActions) || {};
    const recs = res.top_factors
      .filter((f) => f.impact > 0 && actionsMap[f.feature])
      .slice(0, 3)
      .map((f) => {
        const dropPts = Math.max(1, Math.round(f.impact * 100));
        return `<li><span>${esc(actionsMap[f.feature])}</span><b class="num-tabular" dir="ltr" style="color:var(--ok-ink);white-space:nowrap">−${dropPts} ${currentLang === "ar" ? "نقطة" : "pts"}</b></li>`;
      });
    document.getElementById("playbookList").innerHTML = recs.length ? recs.join("") : `<li><span>${esc(t("playbookDefault"))}</span></li>`;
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
    deltaEl.style.cssText = diff <= 0 ? "background:var(--ok-bg);color:var(--ok-ink)" : "background:var(--danger-bg);color:var(--danger-ink)";
    document.getElementById("simBaseVal").textContent = `${basePct}%`;

    const cmap = (predictorSchema && predictorSchema.column_mapping) || {};
    const isIbm = !predictorSchema || predictorSchema.is_ibm_compatible;
    const incKey = cmap.monthly_income || (isIbm ? "MonthlyIncome" : "");
    const baseObj = getBasePayload();
    const monthlyIncome = incKey && incKey in baseObj ? Number(baseObj[incKey] || 0) : 0;
    const hike = Number(document.getElementById("simHikeRange").value);
    const estReplacement = Math.round(monthlyIncome * 6);
    const annualHikeCost = Math.round(monthlyIncome * (hike / 100) * 12);
    document.getElementById("roiReplaceVal").textContent = monthlyIncome ? `$${estReplacement.toLocaleString()}` : "—";
    document.getElementById("roiCostVal").textContent = monthlyIncome ? `$${annualHikeCost.toLocaleString()}` : "—";
  }

  async function fetchPrediction(payload, mode) {
    const resp = await fetch(`/api/predict?mode=${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || "Prediction request failed");
    return data;
  }

  function resetPredictionDisplay() {
    const isAr = currentLang === "ar";
    const errEl = document.getElementById("predictError");
    if (errEl) errEl.style.display = "none";
    const barEl = document.getElementById("riskBarFill");
    if (barEl) {
      barEl.style.width = "0%";
      barEl.style.backgroundColor = "var(--border-strong)";
    }
    const arcEl = document.getElementById("gaugeArc");
    if (arcEl) arcEl.setAttribute("stroke-dasharray", "0 100");
    const gaugeText = document.getElementById("gaugeText");
    if (gaugeText) gaugeText.textContent = "0%";
    const badge = document.getElementById("gaugeBadge");
    if (badge) {
      badge.style.cssText = "background:var(--surface-3);color:var(--muted)";
      badge.textContent = "—";
    }
    const shapList = document.getElementById("shapList");
    if (shapList) {
      shapList.innerHTML = `<div class="mut">${isAr ? "اضغط على «حساب التقييم» لعرض النتيجة والعوامل المؤثرة." : "Click «Score employee» to calculate risk and top factors."}</div>`;
    }
    const playbookList = document.getElementById("playbookList");
    if (playbookList) playbookList.innerHTML = "";
    const simScoreVal = document.getElementById("simScoreVal");
    if (simScoreVal) {
      simScoreVal.textContent = "0%";
      simScoreVal.style.color = "var(--ink)";
    }
    const simDeltaBadge = document.getElementById("simDeltaBadge");
    if (simDeltaBadge) {
      simDeltaBadge.textContent = "0%";
      simDeltaBadge.style.cssText = "background:var(--surface-3);color:var(--muted)";
    }
    const simBaseVal = document.getElementById("simBaseVal");
    if (simBaseVal) simBaseVal.textContent = "—";
    const roiReplaceVal = document.getElementById("roiReplaceVal");
    if (roiReplaceVal) roiReplaceVal.textContent = "—";
    const roiCostVal = document.getElementById("roiCostVal");
    if (roiCostVal) roiCostVal.textContent = "$0";
  }

  function buildSimPayload(basePayload) {
    const cmap = (predictorSchema && predictorSchema.column_mapping) || {};
    const fSchema = (predictorSchema && predictorSchema.feature_schema) || [];
    const isIbm = !predictorSchema || predictorSchema.is_ibm_compatible;
    const simPayload = { ...basePayload };
    const hike = Number(document.getElementById("simHikeRange").value);
    const satBoost = Number(document.getElementById("simJobSatRange").value);
    const otCol = cmap.over_time || (isIbm ? "OverTime" : "");
    const incCol = cmap.monthly_income || (isIbm ? "MonthlyIncome" : "");
    const jsCol = cmap.job_satisfaction || (isIbm ? "JobSatisfaction" : "");
    const ypCol = cmap.years_since_last_promotion || (isIbm ? "YearsSinceLastPromotion" : "");

    if (simOtOff && otCol && otCol in simPayload) {
      const otField = fSchema.find((f) => f.name === otCol);
      const negOpt = otField && otField.options
        ? (otField.options.find((o) => ["no", "false", "0"].includes(String(o).toLowerCase())) || otField.options[0])
        : "No";
      simPayload[otCol] = negOpt;
    }
    if (incCol && incCol in simPayload) simPayload[incCol] = Math.round(Number(simPayload[incCol]) * (1 + hike / 100));
    if ("PercentSalaryHike" in simPayload) simPayload.PercentSalaryHike = 11 + hike;
    if (jsCol && jsCol in simPayload) {
      const jsField = fSchema.find((f) => f.name === jsCol);
      const jsMax = jsField && jsField.max != null ? Number(jsField.max) : 4;
      simPayload[jsCol] = Math.min(jsMax, Number(simPayload[jsCol]) + satBoost);
    }
    if (simPromote && ypCol && ypCol in simPayload) simPayload[ypCol] = 0;
    return simPayload;
  }

  async function runPredictions() {
    const errEl = document.getElementById("predictError");
    errEl.style.display = "none";
    const basePayload = getBasePayload();
    const ws = sessionState.workspace;
    const isStarter = ws && ws.plan === "starter";

    try {
      const bRes = await fetchPrediction(basePayload, "predict");
      basePrediction = bRes;
      renderBasePrediction(bRes);

      if (!isStarter) {
        const sRes = await fetchPrediction(buildSimPayload(basePayload), "simulate");
        simPrediction = sRes;
        renderSimPrediction(sRes);
      }
    } catch (err) {
      errEl.textContent = typeof err.message === "string" ? err.message : "Prediction failed";
      errEl.style.display = "block";
    }
  }

  async function runSimOnly() {
    if (!basePrediction) return;
    const ws = sessionState.workspace;
    if (ws && ws.plan === "starter") return;
    const errEl = document.getElementById("predictError");
    errEl.style.display = "none";
    try {
      const sRes = await fetchPrediction(buildSimPayload(getBasePayload()), "simulate");
      simPrediction = sRes;
      renderSimPrediction(sRes);
    } catch (err) {
      errEl.textContent = typeof err.message === "string" ? err.message : "Prediction failed";
      errEl.style.display = "block";
    }
  }

  function scheduleSimOnly() {
    syncSliderLabels();
    if (!basePrediction) return;
    clearTimeout(predictTimer);
    predictTimer = setTimeout(runSimOnly, 120);
  }

  function onPredictorInputChange() {
    syncSliderLabels();
    if (basePrediction || simPrediction) {
      basePrediction = null;
      simPrediction = null;
      resetPredictionDisplay();
    }
  }

  function applyBatchSummaryUI(_summary) {
    document.getElementById("batchResultsArea").style.display = "flex";
    updateEmployeesSubtitle();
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
      batchVisibleLimit = 50;
      applyBatchSummaryUI(data.summary);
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
      return [
        `e-${r.employee_number}`,
        r.department,
        tDept(r.department),
        r.job_role,
        tRole(r.job_role),
        r.top_driver,
        tFeature(r.top_driver),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }

  function renderBatchTable() {
    if (!batchData) return;
    const filtered = getFilteredBatchRows();
    const visible = filtered.slice(0, batchVisibleLimit);
    document.getElementById("sortArrow").textContent = batchDesc ? "↓" : "↑";
    const tbody = document.getElementById("batchTableBody");
    tbody.innerHTML = visible
      .map((r, idx) => {
        const st = riskStyle(r.probability);
        const pct = Math.round(r.probability * 100);
        const tierWord = r.risk_tier === "High" ? t("distHigh") : (r.risk_tier === "Medium" ? t("distMedium") : t("distLow"));
        const reasonText = r.top_driver === "OverTime" && r.over_time === "Yes"
          ? t("withOT")
          : tFeature(r.top_driver);
        return `
          <tr class="emp-click-row" data-batch-idx="${idx}" tabindex="0">
            <td>
              <div class="num-tabular" style="font-weight:600;color:var(--ink)">E-${esc(r.employee_number)}</div>
              <div class="emp-sub-role">${esc(tRole(r.job_role))}</div>
            </td>
            <td>${esc(tDept(r.department))}</td>
            <td class="num-tabular">${r.monthly_income ? `$${Number(r.monthly_income).toLocaleString()}` : "—"}</td>
            <td style="color:var(--ink-2)">${esc(reasonText)}</td>
            <td style="text-align:end"><span class="bd num-tabular" style="${st.badge}">${pct}% · ${esc(tierWord)}</span></td>
          </tr>`;
      })
      .join("");

    const moreWrap = document.getElementById("batchLoadMoreWrap");
    const moreBtn = document.getElementById("batchLoadMoreBtn");
    if (moreWrap && moreBtn) {
      const remaining = filtered.length - visible.length;
      moreWrap.style.display = remaining > 0 ? "flex" : "none";
      if (remaining > 0) {
        moreBtn.textContent = `${t("showMoreRows")} (${remaining.toLocaleString()})`;
      }
    }

    tbody.querySelectorAll(".emp-click-row").forEach((rowEl) => {
      const openRow = () => {
        const r = visible[Number(rowEl.getAttribute("data-batch-idx"))];
        if (r) inspectEmployee(r);
      };
      rowEl.addEventListener("click", openRow);
      rowEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openRow();
        }
      });
    });
  }

  function csvCell(val) {
    let s = val == null ? "" : String(val);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }

  function exportBatchReport() {
    if (!batchData) return;
    const rows = getFilteredBatchRows();
    const isCustom = predictorSchema && !predictorSchema.is_ibm_compatible && rows.length > 0 && rows[0].raw_features;
    let headerCols;
    let lines;
    if (isCustom) {
      const featKeys = Object.keys(rows[0].raw_features);
      headerCols = ["EmployeeNumber", ...featKeys, "Probability", "RiskTier", "PrimaryDriver"];
      lines = rows.map((r) => [
        r.employee_number,
        ...featKeys.map((k) => (r.raw_features ? r.raw_features[k] : "")),
        r.probability,
        r.risk_tier,
        r.top_driver,
      ].map(csvCell).join(","));
    } else {
      headerCols = ["EmployeeNumber", "Department", "JobRole", "MonthlyIncome", "OverTime", "Probability", "RiskTier", "PrimaryDriver"];
      lines = rows.map((r) => [
        r.employee_number,
        r.department,
        r.job_role,
        r.monthly_income,
        r.over_time,
        r.probability,
        r.risk_tier,
        r.top_driver,
      ].map(csvCell).join(","));
    }
    const header = headerCols.map(csvCell).join(",") + "\n";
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
        const bg = isBest ? "background:var(--brand-soft);font-weight:700" : "";
        return `
          <tr>
            <th scope="row" style="padding:12px 14px;text-align:start;border-bottom:1px solid var(--border-subtle);${isBest ? "background:var(--brand-soft)" : "background:var(--card)"}">
              ${m.name}
              ${isBest ? `<span class="bd" style="background:var(--brand);color:var(--on-brand);margin-inline-start:6px">${t("best")}</span>` : ""}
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
      <div class="cm-tile" style="background:var(--ok-bg)"><div class="cm-num num-tabular" style="color:var(--ok-ink)">${tn}</div><div class="mut" style="color:var(--ok-ink)">TN</div></div>
      <div class="cm-tile" style="background:var(--warn-bg)"><div class="cm-num num-tabular" style="color:var(--warn-ink)">${fp}</div><div class="mut" style="color:var(--warn-ink)">FP</div></div>
      <div class="mut" style="align-self:center">${t("aLeft")}</div>
      <div class="cm-tile" style="background:var(--danger-bg)"><div class="cm-num num-tabular" style="color:var(--danger-ink)">${fn}</div><div class="mut" style="color:var(--danger-ink)">FN</div></div>
      <div class="cm-tile" style="background:var(--brand-soft)"><div class="cm-num num-tabular" style="color:var(--brand-ink)">${tp}</div><div class="mut" style="color:var(--brand-ink)">TP</div></div>
    `;

    const roles = (dashboardData && dashboardData.by_job_role) || [];
    const maxRole = Math.max(...roles.map((r) => r.attrition_rate), 25);
    renderBarRows(
      "jobRoleBars",
      roles.map((r) => ({
        label: tRole(r.job_role),
        value: r.attrition_rate,
        display: `${r.attrition_rate}%`,
        color: r.attrition_rate >= 25 ? "#EF4444" : r.attrition_rate >= 15 ? "#F59E0B" : "#5B63D3",
      })),
      maxRole
    );
  }

  async function doDemoSignIn(role) {
    const resp = await fetch("/api/auth/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      window.RetainSaasViews.showBanner("authError", data.detail || "Demo login failed");
      return;
    }
    clearWorkspaceState();
    await refreshSession();
    if (role === "employee") window.location.hash = "#/portal";
    else if (role === "admin") window.location.hash = "#/admin";
    else window.location.hash = "#/dashboard";
  }

  const appCtx = {
    getLang: () => currentLang,
    setLang: (lang) => {
      currentLang = lang;
      localStorage.setItem("retainai_lang", currentLang);
      applyTranslations();
    },
    getSession: () => sessionState,
    refreshSession,
    clearWorkspaceState,
    getSchema: () => predictorSchema,
    getDashboardData: () => dashboardData,
    getBatchData: () => batchData,
    setBatchData: (d) => {
      batchData = d;
      if (d && d.summary) {
        applyBatchSummaryUI(d.summary);
        renderBatchTable();
      }
    },
    getInsightsData: () => insightsData,
    exportBatchReport,
    switchView,
    reloadWorkspaceData: loadHrWorkspaceData,
    runPredictions,
    onPredictorInputChange,
    syncThemeButtons,
  };

  function init() {
    document.addEventListener("click", (e) => {
      if (e.target.closest(".theme-toggle-btn")) {
        applyTheme(currentTheme === "dark" ? "light" : "dark");
      }
    });
    applyTheme(currentTheme);

    // Language switchers
    document.querySelectorAll(".lang-en-btn").forEach((btn) => {
      btn.addEventListener("click", () => appCtx.setLang("en"));
    });
    document.querySelectorAll(".lang-ar-btn").forEach((btn) => {
      btn.addEventListener("click", () => appCtx.setLang("ar"));
    });

    // Landing anchors & Demo CTA & Modals
    document.querySelectorAll(".lp-anchor").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const targetId = a.getAttribute("data-anchor");
        if (currentRoute !== "#/") {
          window.location.hash = "#/";
          setTimeout(() => {
            const el = document.getElementById(targetId);
            if (el) el.scrollIntoView({ behavior: "smooth" });
          }, 80);
        } else {
          const el = document.getElementById(targetId);
          if (el) el.scrollIntoView({ behavior: "smooth" });
        }
      });
    });

    document.getElementById("heroDemoBtn").addEventListener("click", () => doDemoSignIn("hr"));
    document.getElementById("footerPrivacyBtn").addEventListener("click", () => window.RetainSaasViews.openLegalModal("privacy", currentLang));
    document.getElementById("footerTermsBtn").addEventListener("click", () => window.RetainSaasViews.openLegalModal("terms", currentLang));
    document.getElementById("modalCloseBtn").addEventListener("click", () => window.RetainSaasViews.closeModal());
    document.getElementById("appModal").addEventListener("click", (e) => {
      if (e.target.id === "appModal") window.RetainSaasViews.closeModal();
    });

    // Auth handlers
    document.getElementById("authForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      window.RetainSaasViews.showBanner("authError", "");
      const email = document.getElementById("authEmailInput").value.trim();
      const password = document.getElementById("authPassInput").value;
      const resp = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        window.RetainSaasViews.showBanner("authError", data.detail || "Invalid credentials");
        return;
      }
      clearWorkspaceState();
      await refreshSession();
      if (data.user.role === "admin") window.location.hash = "#/admin";
      else if (data.user.role === "employee") window.location.hash = "#/portal";
      else window.location.hash = "#/dashboard";
    });

    document.querySelectorAll("[data-demo-role]").forEach((btn) => {
      btn.addEventListener("click", () => doDemoSignIn(btn.getAttribute("data-demo-role")));
    });
    document.getElementById("authResetBtn").addEventListener("click", () => {
      window.RetainSaasViews.openDemoResetModal(currentLang);
    });

    // Onboarding handlers
    window.RetainSaasViews.initOnboardingHandlers(appCtx);

    // HR Workspace handlers
    document.querySelectorAll(".nav[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(Number(btn.getAttribute("data-view"))));
    });
    const collapseBtn = document.getElementById("collapseBtn");
    if (collapseBtn) {
      collapseBtn.addEventListener("click", () => {
        const sb = document.getElementById("sidebar");
        if (sb) sb.classList.toggle("collapsed");
      });
    }
    const wsBadge = document.getElementById("hrWorkspaceBadge");
    if (wsBadge) wsBadge.addEventListener("click", openWorkspacePlanModal);
    const userChip = document.getElementById("hrUserChip");
    if (userChip) userChip.addEventListener("click", openWorkspacePlanModal);
    document.getElementById("hrLogoutBtn").addEventListener("click", async () => {
      await fetch("/api/auth/logout", { method: "POST" });
      clearWorkspaceState();
      await refreshSession();
      window.location.hash = "#/";
    });

    document.getElementById("otToggleBtn").addEventListener("click", () => { otActive = !otActive; updateOtButton(); onPredictorInputChange(); });
    document.getElementById("simOtBtn").addEventListener("click", () => { simOtOff = !simOtOff; updateSimOtButton(); scheduleSimOnly(); });
    document.getElementById("simPromoBtn").addEventListener("click", () => { simPromote = !simPromote; updateSimPromoButton(); scheduleSimOnly(); });
    document.getElementById("fDepartment").addEventListener("change", () => { syncJobRolesForDept(); onPredictorInputChange(); });

    [
      "fAge", "fJobRole", "fTravel", "fMarital", "fDistance", "fIncome", "fStock",
      "fJobSat", "fWorkLife", "fEnvSat", "fYearsCompany", "fYearsPromo",
    ].forEach((id) => {
      document.getElementById(id).addEventListener("input", onPredictorInputChange);
      document.getElementById(id).addEventListener("change", onPredictorInputChange);
    });

    ["simHikeRange", "simJobSatRange"].forEach((id) => {
      document.getElementById(id).addEventListener("input", scheduleSimOnly);
      document.getElementById(id).addEventListener("change", scheduleSimOnly);
    });

    document.getElementById("runPredictBtn").addEventListener("click", () => {
      syncSliderLabels();
      runPredictions();
    });

    const dashReviewBtn = document.getElementById("dashReviewBtn");
    if (dashReviewBtn) dashReviewBtn.addEventListener("click", () => { switchView(1); setEmployeesSubMode("list"); });
    const dashSeeAllBtn = document.getElementById("dashSeeAllBtn");
    if (dashSeeAllBtn) dashSeeAllBtn.addEventListener("click", () => { switchView(1); setEmployeesSubMode("list"); });
    const dashInsightsBtn = document.getElementById("dashInsightsBtn");
    if (dashInsightsBtn) dashInsightsBtn.addEventListener("click", () => switchView(2));
    const dashReportBtn = document.getElementById("dashReportBtn");
    if (dashReportBtn) dashReportBtn.addEventListener("click", exportBatchReport);

    const dropzone = document.getElementById("csvUploadDrawer");
    const toggleDrawerBtn = document.getElementById("toggleCsvDrawerBtn");
    const openScoreBtn = document.getElementById("openScoreModeBtn");
    const backListBtn = document.getElementById("backToEmpListBtn");
    const fileInput = document.getElementById("csvFileInput");
    const runBatchBtn = document.getElementById("runBatchBtn");
    const selectedCsvInfo = document.getElementById("selectedCsvInfo");

    if (toggleDrawerBtn && dropzone) {
      toggleDrawerBtn.addEventListener("click", () => {
        const isHidden = dropzone.style.display === "none";
        dropzone.style.display = isHidden ? "block" : "none";
      });
    }
    if (openScoreBtn) {
      openScoreBtn.addEventListener("click", () => {
        basePrediction = null;
        simPrediction = null;
        setEmployeesSubMode("score");
      });
    }
    if (backListBtn) {
      backListBtn.addEventListener("click", () => setEmployeesSubMode("list"));
    }

    function selectBatchFile(file) {
      pendingBatchFile = file;
      document.getElementById("batchError").style.display = "none";
      const kb = (file.size / 1024).toFixed(1);
      selectedCsvInfo.textContent = `${t("fileSelected")} ${file.name} (${kb} KB)`;
      runBatchBtn.disabled = false;
      runBatchBtn.style.opacity = "1";
      runBatchBtn.style.cursor = "pointer";
    }

    document.getElementById("browseCsvBtn").addEventListener("click", (e) => { e.stopPropagation(); fileInput.click(); });
    runBatchBtn.addEventListener("click", (e) => { e.stopPropagation(); if (pendingBatchFile) uploadBatchCsv(pendingBatchFile); });
    dropzone.addEventListener("click", (e) => { if (e.target.tagName !== "A" && e.target.tagName !== "BUTTON") fileInput.click(); });
    dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("dragover"); });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer.files[0]) selectBatchFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener("change", () => { if (fileInput.files[0]) selectBatchFile(fileInput.files[0]); });

    document.getElementById("batchSearch").addEventListener("input", () => {
      batchVisibleLimit = 50;
      renderBatchTable();
    });
    document.querySelectorAll("#batchTierGroup button").forEach((btn) => {
      btn.addEventListener("click", () => {
        batchTierFilter = btn.getAttribute("data-tier");
        batchVisibleLimit = 50;
        document.querySelectorAll("#batchTierGroup button").forEach((b) => b.classList.toggle("on", b === btn));
        renderBatchTable();
      });
    });
    const moreBtn = document.getElementById("batchLoadMoreBtn");
    if (moreBtn) {
      moreBtn.addEventListener("click", () => {
        batchVisibleLimit += 50;
        renderBatchTable();
      });
    }
    document.getElementById("sortScoreBtn").addEventListener("click", () => {
      batchDesc = !batchDesc;
      batchVisibleLimit = 50;
      renderBatchTable();
    });
    document.getElementById("exportBatchBtn").addEventListener("click", exportBatchReport);

    syncJobRolesForDept();
    syncSliderLabels();
    applyTranslations();

    window.addEventListener("hashchange", handleRoute);
    handleRoute();
  }

  init();
})();
