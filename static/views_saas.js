window.RetainSaasViews = (function () {
  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showBanner(id, msg) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.style.display = "none";
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.style.display = "block";
  }

  let landingMm = null;
  let gsapRegistered = false;

  function cleanupLandingAnimations() {
    if (landingMm) {
      landingMm.revert();
      landingMm = null;
    }
  }

  function initLandingAnimations(lang) {
    if (!window.gsap || !window.ScrollTrigger) return;
    if (!gsapRegistered) {
      window.gsap.registerPlugin(window.ScrollTrigger);
      gsapRegistered = true;
    }
    cleanupLandingAnimations();

    const gsap = window.gsap;
    const ScrollTrigger = window.ScrollTrigger;
    const isAr = lang === "ar";
    landingMm = gsap.matchMedia();

    landingMm.add(
      {
        reduceMotion: "(prefers-reduced-motion: reduce)",
      },
      (context) => {
        if (context.conditions.reduceMotion) {
          gsap.set(".lp-hero-stack > *, .lp-preview-tray, .lp-step-col, .lp-price-card", {
            autoAlpha: 1,
            y: 0,
            clearProps: "transform,opacity,visibility",
          });
          return;
        }

        // 1. Calm sequential Hero reveal
        const heroTl = gsap.timeline({ defaults: { duration: 0.55, ease: "power3.out" } });
        heroTl.from(".lp-hero-stack > *", {
          y: 18,
          autoAlpha: 0,
          stagger: 0.08,
          clearProps: "transform,opacity,visibility",
        });

        // 2. Preview tray entrance, counter, and RTL/LTR bar fill
        gsap.set(".lp-preview-tray", { autoAlpha: 0, y: 22 });
        ScrollTrigger.create({
          trigger: ".lp-preview-tray",
          start: "top 90%",
          once: true,
          onEnter: () => {
            gsap.to(".lp-preview-tray", {
              autoAlpha: 1,
              y: 0,
              duration: 0.6,
              ease: "power2.out",
              clearProps: "transform,opacity,visibility",
            });

            const countEl = document.getElementById("lpPreviewRiskCount");
            if (countEl) {
              const targetVal = parseInt(
                String(countEl.dataset.targetCount || countEl.textContent).replace(/[^\d]/g, ""),
                10
              ) || 146;
              countEl.dataset.animating = "1";
              const counter = { val: 0 };
              gsap.to(counter, {
                val: targetVal,
                duration: 0.85,
                ease: "power2.out",
                onUpdate: () => {
                  countEl.textContent = Math.round(counter.val).toLocaleString();
                },
                onComplete: () => {
                  const latest = parseInt(
                    String(countEl.dataset.targetCount || targetVal).replace(/[^\d]/g, ""),
                    10
                  );
                  countEl.textContent = Number.isFinite(latest) ? latest.toLocaleString() : String(targetVal);
                  delete countEl.dataset.animating;
                },
              });
            }

            gsap.from(".lp-driver-bar > div", {
              scaleX: 0,
              transformOrigin: isAr ? "right center" : "left center",
              duration: 0.7,
              stagger: 0.1,
              ease: "power2.out",
              clearProps: "transform",
            });
          },
        });

        // 3. Staggered reveal for How It Works steps and Pricing cards
        gsap.set(".lp-step-col", { autoAlpha: 0, y: 20 });
        ScrollTrigger.batch(".lp-step-col", {
          start: "top 88%",
          once: true,
          onEnter: (batch) =>
            gsap.to(batch, {
              autoAlpha: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.12,
              ease: "power2.out",
              clearProps: "transform,opacity,visibility",
            }),
        });

        gsap.set(".lp-price-card", { autoAlpha: 0, y: 22 });
        ScrollTrigger.batch(".lp-price-card", {
          start: "top 88%",
          once: true,
          onEnter: (batch) =>
            gsap.to(batch, {
              autoAlpha: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.12,
              ease: "power2.out",
              clearProps: "transform,opacity,visibility",
            }),
        });

        requestAnimationFrame(() => ScrollTrigger.refresh());
      }
    );
  }

  function refreshLandingScrollTriggers() {
    if (window.ScrollTrigger) {
      requestAnimationFrame(() => window.ScrollTrigger.refresh());
    }
  }

  async function hydrateLandingPreview(lang) {
    try {
      const resp = await fetch("/api/public/landing-preview");
      if (!resp.ok) return;
      const data = await resp.json();
      const k = data.kpis || {};
      const cntEl = document.getElementById("lpPreviewRiskCount");
      const pctEl = document.getElementById("lpPreviewPct");
      if (cntEl && k.high_risk_active_count != null) {
        cntEl.dataset.targetCount = String(k.high_risk_active_count);
        if (cntEl.dataset.animating !== "1") {
          cntEl.textContent = Number(k.high_risk_active_count).toLocaleString();
        }
      }
      if (pctEl && k.attrition_rate != null) {
        pctEl.textContent = lang === "ar"
          ? `${k.attrition_rate}% معدل الترك من ${Number(k.total_employees || 0).toLocaleString()} موظف`
          : `${k.attrition_rate}% attrition across ${Number(k.total_employees || 0).toLocaleString()} employees`;
      }
      const topEmp = (data.top_at_risk_employees || [])[0];
      if (topEmp) {
        const idEl = document.getElementById("lpPreviewEmpId");
        const scEl = document.getElementById("lpPreviewEmpScore");
        if (idEl) idEl.textContent = `E-${topEmp.employee_number} · ${topEmp.job_role}`;
        if (scEl) scEl.textContent = `${Math.round((topEmp.probability || 0) * 100)}%`;
      }
    } catch (_e) {
      // keep fallback preview numbers
    }
  }

  function openModal(title, htmlBody) {
    const modal = document.getElementById("appModal");
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = htmlBody;
    modal.hidden = false;
  }

  function closeModal() {
    document.getElementById("appModal").hidden = true;
  }

  function openLegalModal(kind, lang) {
    const isAr = lang === "ar";
    if (kind === "privacy") {
      openModal(
        isAr ? "سياسة الخصوصية" : "Privacy Policy",
        isAr
          ? "<p>تخزن RetainAI بيانات كل شركة في مساحة معزولة. إجابات استطلاعات النبض تظهر لفريق الموارد البشرية كمؤشرات مجمعة ومجهولة الهوية دون ربط التعليقات باسم الموظف.</p>"
          : "<p>RetainAI isolates each company workspace in its own database scope and model storage. Employee pulse survey responses are surfaced to HR only as aggregated scores and anonymized comments.</p>"
      );
      return;
    }
    openModal(
      isAr ? "شروط الاستخدام" : "Terms of Service",
      isAr
        ? "<p>تُستخدم مؤشرات التنبؤ كأداة مساعدة لفرق الموارد البشرية لدعم الاحتفاظ بالكفاءات وتحسين بيئة العمل، ولا تُستخدم كقرار آلي منفرد ضد الموظفين.</p>"
        : "<p>Attrition predictions are decision-support signals designed to help HR teams improve retention, workload balance, and career growth—never as sole automated employment decisions.</p>"
    );
  }

  function openDemoResetModal(lang) {
    const isAr = lang === "ar";
    openModal(
      isAr ? "إعادة تعيين كلمة مرور حساب الديمو" : "Reset Demo Account Password",
      `<p class="mut" style="margin-top:0">${
        isAr
          ? "متاح لحسابات الديمو فقط (مثل oury@nilefoods.example أو oury.emp@nilefoods.example). لحسابات الشركات الحقيقية، يغيّر مدير الـ HR كلمة المرور من لوحته."
          : "Available for seeded demo accounts only (e.g. oury@nilefoods.example or oury.emp@nilefoods.example). For company accounts, your HR admin resets passwords from the Employees tab."
      }</p>
      <form id="demoResetForm" class="auth-form" style="margin-top:12px">
        <label class="fld-block">
          <span class="fl-lbl">${isAr ? "البريد الإلكتروني" : "Demo Email"}</span>
          <input class="in full" type="email" id="resetEmailIn" required value="oury@nilefoods.example" />
        </label>
        <label class="fld-block">
          <span class="fl-lbl">${isAr ? "كلمة المرور الجديدة" : "New Password"}</span>
          <input class="in full" type="password" id="resetPassIn" required minlength="6" value="RetainDemo123!" />
        </label>
        <div class="error-banner" id="resetErr"></div>
        <div id="resetOk" class="success-banner" style="display:none"></div>
        <button type="submit" class="btn p full">${isAr ? "تحديث كلمة المرور" : "Update Password"}</button>
      </form>`
    );

    document.getElementById("demoResetForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      showBanner("resetErr", "");
      const okEl = document.getElementById("resetOk");
      okEl.style.display = "none";
      const email = document.getElementById("resetEmailIn").value.trim();
      const new_password = document.getElementById("resetPassIn").value;
      const resp = await fetch("/api/auth/reset-demo-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, new_password }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showBanner("resetErr", data.detail || "Reset failed");
        return;
      }
      okEl.textContent = isAr ? "تم تحديث كلمة المرور بنجاح." : "Demo password updated.";
      okEl.style.display = "block";
    });
  }

  function configureAuthView(mode, lang) {
    const isAr = lang === "ar";
    const isPortal = mode === "portal";
    document.getElementById("authHeading").textContent = isPortal
      ? (isAr ? "بوابة الموظفين" : "Employee Portal")
      : (isAr ? "تسجيل الدخول" : "Sign in to RetainAI");
    document.getElementById("authSub").textContent = isPortal
      ? (isAr ? "سجّل الدخول ببريد العمل لمتابعة الاستطلاعات والطلبات والدورات" : "Sign in with your company email to answer pulse surveys and manage requests.")
      : (isAr ? "ادخل إلى مساحة الموارد البشرية أو لوحة الإدارة" : "Sign in to your HR workspace or platform admin console.");
    document.getElementById("authEmailInput").value = isPortal ? "oury.emp@nilefoods.example" : "oury@nilefoods.example";
    document.getElementById("authPassInput").value = "RetainDemo123!";
    const badgeEl = document.getElementById("authAsideBadge");
    if (badgeEl) {
      badgeEl.textContent = isPortal
        ? (isAr ? "خصوصية مضمونة للموظفين" : "Private Employee Feedback")
        : (isAr ? "منصة RetainAI" : "RetainAI Platform");
    }
    const bodyEl = document.getElementById("authAsideBody");
    if (bodyEl) {
      bodyEl.textContent = isPortal
        ? (isAr ? "إجاباتك في الاستطلاعات سرية؛ يرى المديرون المتوسط العام للفريق فقط." : "Your answers are private. Managers only see team averages.")
        : (isAr ? "توقّع المغادرة مبكراً واحسب عائد الاحتفاظ بالموظفين في منصة واحدة." : "Identify turnover drivers early and simulate retention ROI in one platform.");
    }
    showBanner("authError", "");
  }

  // Onboarding state
  let onbStep = 1;
  let onbUploadMeta = null;
  let onbWorkspaceCreated = false;

  function setOnboardingStep(step) {
    onbStep = step;
    [1, 2, 3, 4].forEach((n) => {
      const pane = document.getElementById(`onbPane${n}`);
      if (pane) pane.style.display = n === step ? "block" : "none";
      const pill = document.querySelector(`.onb-step[data-step="${n}"]`);
      if (pill) {
        pill.classList.toggle("active", n === step);
        pill.classList.toggle("done", n < step);
      }
    });
  }

  function syncPositiveOptions(col) {
    const posIn = document.getElementById("mapPositiveVal");
    const dl = document.getElementById("mapPositiveOptions");
    const vals = (onbUploadMeta && onbUploadMeta.column_values && onbUploadMeta.column_values[col]) || [];
    if (dl) {
      dl.innerHTML = vals.map((v) => `<option value="${esc(v)}"></option>`).join("");
    }
    if (vals.length > 0) {
      const pref = vals.find((v) => ["yes", "1", "true", "left"].includes(String(v).toLowerCase()));
      posIn.value = pref || vals[0];
    }
  }

  function populateColumnMapping(meta) {
    onbUploadMeta = meta;
    const cols = meta.columns || [];
    const targetSel = document.getElementById("mapTargetCol");
    targetSel.innerHTML = cols.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    if (meta.suggested_target) targetSel.value = meta.suggested_target;

    syncPositiveOptions(targetSel.value);
    if (meta.suggested_positive) {
      document.getElementById("mapPositiveVal").value = meta.suggested_positive;
    }

    const idSel = document.getElementById("mapIdCol");
    idSel.innerHTML = `<option value="">— None —</option>` + cols.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    if (meta.suggested_id) idSel.value = meta.suggested_id;

    const suggested = meta.suggested_mapping || {};
    document.querySelectorAll(".map-sem").forEach((sel) => {
      const role = sel.getAttribute("data-role");
      sel.innerHTML = `<option value="">— Optional / Unmapped —</option>` + cols.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
      if (suggested[role]) sel.value = suggested[role];
    });
  }

  function renderOnboardingPreview(meta, lang) {
    const isAr = lang === "ar";
    document.getElementById("onbPreviewBox").style.display = "block";
    document.getElementById("onbPreviewSummary").textContent = isAr
      ? `تم قراءة ${meta.row_count} صف و ${meta.columns.length} عمود بنجاح.`
      : `Loaded ${meta.row_count} rows across ${meta.columns.length} columns.`;

    const cols = (meta.columns || []).slice(0, 6);
    const rows = meta.preview_rows || [];
    const tbl = document.getElementById("onbPreviewTable");
    tbl.innerHTML =
      `<thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>` +
      `<tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c] || "")}</td>`).join("")}</tr>`).join("")}</tbody>`;
  }

  function initOnboardingHandlers(appCtx) {
    const planSel = document.getElementById("onbPlan");
    document.getElementById("mapTargetCol").addEventListener("change", (e) => {
      syncPositiveOptions(e.target.value);
    });
    document.getElementById("onbForm1").addEventListener("submit", async (e) => {
      e.preventDefault();
      showBanner("onbErr1", "");
      if (onbWorkspaceCreated) {
        setOnboardingStep(2);
        return;
      }
      const payload = {
        company_name: document.getElementById("onbCompany").value.trim(),
        company_size: document.getElementById("onbSize").value,
        plan: planSel.value,
        full_name: document.getElementById("onbFullName").value.trim(),
        email: document.getElementById("onbEmail").value.trim(),
        password: document.getElementById("onbPassword").value,
      };
      const resp = await fetch("/api/onboarding/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        showBanner("onbErr1", data.detail || "Could not create workspace");
        return;
      }
      onbWorkspaceCreated = true;
      appCtx.clearWorkspaceState();
      await appCtx.refreshSession();
      setOnboardingStep(2);
    });

    const dz = document.getElementById("onbDropzone");
    const fileIn = document.getElementById("onbCsvInput");

    async function handleOnbFile(file) {
      showBanner("onbErr2", "");
      document.getElementById("onbFileInfo").textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
      const fd = new FormData();
      fd.append("file", file);
      const resp = await fetch("/api/onboarding/upload", { method: "POST", body: fd });
      const data = await resp.json();
      if (!resp.ok) {
        showBanner("onbErr2", data.detail || "Upload failed");
        document.getElementById("onbNext2").disabled = true;
        return;
      }
      populateColumnMapping(data);
      renderOnboardingPreview(data, appCtx.getLang());
      document.getElementById("onbNext2").disabled = false;
    }

    document.getElementById("onbBrowseBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      fileIn.click();
    });
    dz.addEventListener("click", (e) => {
      if (e.target.tagName !== "A" && e.target.tagName !== "BUTTON") fileIn.click();
    });
    dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      if (e.dataTransfer.files[0]) handleOnbFile(e.dataTransfer.files[0]);
    });
    fileIn.addEventListener("change", () => {
      if (fileIn.files[0]) handleOnbFile(fileIn.files[0]);
    });

    document.getElementById("onbBack2").addEventListener("click", () => setOnboardingStep(1));
    document.getElementById("onbNext2").addEventListener("click", () => setOnboardingStep(3));
    document.getElementById("onbBack3").addEventListener("click", () => setOnboardingStep(2));

    document.getElementById("onbNext3").addEventListener("click", async () => {
      showBanner("onbErr3", "");
      showBanner("onbErr4", "");
      const column_mapping = {};
      document.querySelectorAll(".map-sem").forEach((sel) => {
        if (sel.value) column_mapping[sel.getAttribute("data-role")] = sel.value;
      });
      const payload = {
        target_col: document.getElementById("mapTargetCol").value,
        positive_value: document.getElementById("mapPositiveVal").value.trim(),
        id_col: document.getElementById("mapIdCol").value || null,
        column_mapping,
      };
      setOnboardingStep(4);
      document.getElementById("onbDoneActions").style.display = "flex";
      document.getElementById("onbLaunchBtn").style.display = "none";
      const resp = await fetch("/api/onboarding/train", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        statusBox.innerHTML = "";
        showBanner("onbErr4", data.detail || "Training failed");
        return;
      }
      appCtx.clearWorkspaceState();
      await appCtx.refreshSession();
      if (data.uses_demo_model === 1) {
        statusBox.innerHTML = `<div class="success-banner">${
          isAr
            ? "تم تفعيل مساحة Starter بنجاح باستخدام نموذج الديمو الجاهز. يمكنك الترقية لباقة Pro من لوحة Admin لتدريب نموذج مخصص."
            : "Starter workspace ready using the pre-trained Demo model. Upgrade to Pro in Admin anytime for custom training."
        }</div>`;
      } else {
        const best = data.metrics && data.metrics.models ? data.metrics.models[0] : null;
        statusBox.innerHTML = `<div class="success-banner">${
          isAr
            ? `تم تدريب النموذج بنجاح! الأفضل: ${esc(best ? best.name : "")} (ROC-AUC: ${best ? best.roc_auc.toFixed(2) : "—"})`
            : `Custom model trained successfully! Selected: ${esc(best ? best.name : "")} (ROC-AUC: ${best ? best.roc_auc.toFixed(2) : "—"})`
        }</div>`;
      }
      document.getElementById("onbLaunchBtn").style.display = "inline-flex";
    });

    document.getElementById("onbBack4").addEventListener("click", () => setOnboardingStep(3));
    document.getElementById("onbLaunchBtn").addEventListener("click", () => {
      window.location.hash = "#/dashboard";
    });
  }

  function enterOnboarding(queryPlan) {
    onbWorkspaceCreated = false;
    setOnboardingStep(1);
    document.getElementById("onbNext2").disabled = true;
    document.getElementById("onbPreviewBox").style.display = "none";
    document.getElementById("onbFileInfo").textContent = "";
    showBanner("onbErr1", "");
    showBanner("onbErr2", "");
    showBanner("onbErr3", "");
    showBanner("onbErr4", "");
    if (queryPlan && ["starter", "pro", "enterprise"].includes(queryPlan)) {
      document.getElementById("onbPlan").value = queryPlan;
    }
  }

  async function renderPortal(appCtx) {
    const el = document.getElementById("view-portal");
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const resp = await fetch("/api/portal/home");

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      el.innerHTML = `
        <header class="onb-topbar">
          <a href="#/" class="brand-link"><span class="brand-text">RetainAI · ${isAr ? "بوابة الموظفين" : "Employee Portal"}</span></a>
          <div class="top-actions">
            <button type="button" class="theme-toggle-btn" aria-label="Toggle dark mode"></button>
            <button type="button" class="btn sm" id="portalLogoutBtn">${isAr ? "خروج" : "Sign out"}</button>
          </div>
        </header>
        <div class="portal-wrap">
          <div class="c">
            <span class="bd" style="background:var(--warn-bg);color:var(--warn-ink)">${isAr ? "مقفول على باقة Starter" : "Pro Plan Required"}</span>
            <h2 class="h" style="margin-top:10px">${isAr ? "بوابة الموظفين غير مفعلة لهذه الباقة" : "Employee Portal Unavailable"}</h2>
            <p class="mut">${esc(err.detail || "Upgrade this workspace to Pro or Enterprise to access Pulse Surveys, Requests, and Career Growth.")}</p>
          </div>
        </div>`;
      document.getElementById("portalLogoutBtn").addEventListener("click", async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        await appCtx.refreshSession();
        window.location.hash = "#/";
      });
      if (appCtx.syncThemeButtons) appCtx.syncThemeButtons();
      return;
    }

    const data = await resp.json();
    const user = data.user;
    const ws = data.workspace;
    const surveys = data.surveys || [];
    const requests = data.requests || [];
    const courses = data.courses || [];

    function empInitials(name) {
      const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return "EM";
      if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }

    function reqStatusLabel(st) {
      if (!isAr) return st.replace("_", " ");
      const map = { pending: "قيد الانتظار", in_review: "قيد المراجعة", approved: "مقبول", declined: "مرفوض" };
      return map[st] || st;
    }

    function courseCategoryLabel(cat) {
      if (!isAr) return cat;
      const map = { Wellbeing: "التوازن والرفاهية", Career: "التطور الوظيفي", Leadership: "القيادة", Skills: "المهارات" };
      return map[cat] || cat;
    }

    const completedCourses = courses.filter((c) => c.my_status === "completed").length;
    const coursePct = courses.length > 0 ? Math.round((completedCourses / courses.length) * 100) : 0;

    el.innerHTML = `
      <header class="onb-topbar">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <a href="#/" class="brand-link">
            <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="10" fill="#5B63D3"></rect>
              <path d="M16 6.5 24 9.8v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" fill="rgba(255,255,255,0.16)"></path>
              <polyline points="7.5,17 11.5,17 14,11.5 17.5,20.5 20.2,15 24.5,15" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></polyline>
              <circle cx="24.5" cy="15" r="2" fill="#34D399"></circle>
            </svg>
            <span class="brand-text">${esc(ws.name)}</span>
          </a>
        </div>
        <div class="top-actions">
          <button type="button" class="theme-toggle-btn" aria-label="Toggle dark mode"></button>
          <div class="seg seg-sm lp-lang-seg" role="group">
            <button type="button" class="p-lang-en ${lang === "en" ? "on" : ""}">EN</button>
            <button type="button" class="p-lang-ar ${lang === "ar" ? "on" : ""}">AR</button>
          </div>
          <div class="top-user-chip" style="cursor:default">
            <span class="top-user-avatar">${esc(empInitials(user.full_name))}</span>
            <span class="top-user-meta">
              <span class="top-user-name" dir="auto">${esc(user.full_name)}</span>
              <span class="top-user-ws" dir="auto">${esc(ws.name)}</span>
            </span>
          </div>
          <button type="button" class="btn ghost sm top-quiet-btn" id="portalLogoutBtn">${isAr ? "تسجيل الخروج" : "Sign out"}</button>
        </div>
      </header>

      <div class="portal-wrap">
        <div class="c portal-hero-card">
          <h1 style="margin:0 0 6px;font-size:24px">${isAr ? `أهلاً، ${esc(user.full_name)}` : `Welcome, ${esc(user.full_name)}`}</h1>
          <p>${
            isAr
              ? "إجاباتك في استطلاعات النبض سرية ومجهولة الهوية؛ يرى مديرو الموارد البشرية المتوسط العام فقط."
              : "Your pulse survey answers are private. HR and managers only see aggregated scores and anonymized feedback."
          }</p>
        </div>

        <section class="c">
          <h2 class="h">${isAr ? "استطلاعات النبض النشطة" : "Active Pulse Surveys"}</h2>
          <div style="display:grid;gap:16px">
            ${surveys.map((s) => {
              const curScore = s.my_response ? s.my_response.score : 0;
              const curComment = s.my_response ? s.my_response.comment : "";
              return `
                <div class="c" style="background:var(--surface)" data-survey-id="${esc(s.id)}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong>${esc(isAr ? s.title_ar : s.title_en)}</strong>
                    ${s.my_response ? `<span class="bd" style="background:var(--ok-bg);color:var(--ok-ink)">${isAr ? `تم الإرسال (${curScore}/5)` : `Submitted (${curScore}/5)`}</span>` : ""}
                  </div>
                  <p class="mut" style="margin:6px 0">${esc(isAr ? s.question_ar : s.question_en)}</p>
                  <div class="rating-row">
                    ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="rating-btn ${curScore === n ? "selected" : ""}" data-sv="${esc(s.id)}" data-score="${n}">${n}</button>`).join("")}
                  </div>
                  <div class="error-banner sv-err" data-sv-err="${esc(s.id)}" style="margin-bottom:8px"></div>
                  <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">
                    <input class="in sv-comment" dir="auto" data-sv="${esc(s.id)}" value="${esc(curComment)}" placeholder="${isAr ? "تعليق اختياري مجهول الهوية..." : "Optional anonymous comment..."}" style="flex:1;min-width:200px" />
                    <button type="button" class="btn p sm sv-submit-btn" data-sv="${esc(s.id)}">${isAr ? "إرسال التقييم" : "Submit"}</button>
                  </div>
                </div>`;
            }).join("") || `<p class="mut">${isAr ? "لا توجد استطلاعات نشطة حالياً." : "No active surveys right now."}</p>`}
          </div>
        </section>

        <div class="split">
          <section class="c">
            <h2 class="h">${isAr ? "إرسال طلب جديد" : "Submit a Request"}</h2>
            <form id="portalReqForm" class="auth-form" style="margin-top:0">
              <label class="fld-block">
                <span class="fl-lbl">${isAr ? "النوع" : "Category"}</span>
                <select class="sel" id="pReqCat" style="margin-bottom:0">
                  <option value="one_on_one">${isAr ? "جلسة 1:1 مهنية" : "Career 1:1"}</option>
                  <option value="flex_hours">${isAr ? "ساعات مرنة / عن بُعد" : "Flexible / Hybrid Hours"}</option>
                  <option value="training">${isAr ? "تدريب أو شهادة" : "Training / L&D"}</option>
                  <option value="compensation">${isAr ? "مراجعة تعويضات" : "Compensation Review"}</option>
                  <option value="other">${isAr ? "أخرى" : "Other"}</option>
                </select>
              </label>
              <label class="fld-block"><span class="fl-lbl">${isAr ? "العنوان" : "Title"}</span><input class="in full" dir="auto" id="pReqTitle" required /></label>
              <label class="fld-block"><span class="fl-lbl">${isAr ? "التفاصيل" : "Details"}</span><input class="in full" dir="auto" id="pReqDetails" /></label>
              <button type="submit" class="btn p full">${isAr ? "إرسال الطلب" : "Submit Request"}</button>
            </form>

            <div style="margin-top:18px;display:flex;flex-direction:column;gap:10px">
              <h3 class="h" style="margin-bottom:4px">${isAr ? "طلباتي السابقة" : "My Requests"}</h3>
              ${requests.map((r) => `
                <div style="padding:10px 12px;border:1px solid var(--border);border-radius:8px">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                    <b dir="auto">${esc(r.title)}</b>
                    <span class="bd" style="background:${r.status === "approved" ? "var(--ok-bg);color:var(--ok-ink)" : (r.status === "declined" ? "var(--danger-bg);color:var(--danger-ink)" : "var(--warn-bg);color:var(--warn-ink)")}">${esc(reqStatusLabel(r.status))}</span>
                  </div>
                  ${r.hr_note ? `<div class="mut" style="margin-top:4px">${isAr ? "رد الموارد البشرية:" : "HR:"} <span dir="auto">${esc(r.hr_note)}</span></div>` : ""}
                </div>`).join("") || `<p class="mut">${isAr ? "لم ترسل أي طلبات بعد." : "No requests yet."}</p>`}
            </div>
          </section>

          <section class="c">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
              <h2 class="h" style="margin:0">${isAr ? "التطوير الوظيفي والدورات" : "Career Growth & Courses"}</h2>
              <span class="bd num-tabular" style="background:var(--brand-soft);color:var(--brand-ink)">${isAr ? `${completedCourses} من ${courses.length} مكتمل` : `${completedCourses} / ${courses.length} completed`}</span>
            </div>
            <div class="sv-progress-track sv-progress-sm" style="margin:0 0 14px">
              <div class="sv-progress-fill" style="width:${coursePct}%"></div>
            </div>
            <div style="display:flex;flex-direction:column;gap:12px">
              ${courses.map((c) => `
                <div style="padding:14px;border:1px solid var(--border);border-radius:10px">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                    <strong>${esc(isAr ? c.title_ar : c.title_en)}</strong>
                    <span class="bd" style="background:var(--surface-3);color:var(--ink-soft)">${esc(courseCategoryLabel(c.category))} · ${isAr ? `${c.duration_hours} س` : `${c.duration_hours}h`}</span>
                  </div>
                  <p class="mut" style="margin:6px 0 10px">${esc(isAr ? c.description_ar : c.description_en)}</p>
                  <div style="display:flex;gap:6px;flex-wrap:wrap">
                    ${["not_started", "in_progress", "completed"].map((st) => `
                      <button type="button" class="btn sm ${c.my_status === st ? "p" : ""} p-course-btn" data-cid="${esc(c.id)}" data-st="${st}">
                        ${st === "completed" ? (isAr ? "مكتمل" : "Completed") : (st === "in_progress" ? (isAr ? "قيد التعلم" : "In Progress") : (isAr ? "لم يبدأ" : "Not Started"))}
                      </button>`).join("")}
                  </div>
                </div>`).join("")}
            </div>
          </section>
        </div>
      </div>`;

    el.querySelector(".p-lang-en").addEventListener("click", () => appCtx.setLang("en"));
    el.querySelector(".p-lang-ar").addEventListener("click", () => appCtx.setLang("ar"));
    document.getElementById("portalLogoutBtn").addEventListener("click", async () => {
      await fetch("/api/auth/logout", { method: "POST" });
      await appCtx.refreshSession();
      window.location.hash = "#/";
    });

    el.querySelectorAll(".rating-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sv = btn.getAttribute("data-sv");
        el.querySelectorAll(`.rating-btn[data-sv="${sv}"]`).forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");
        const errBox = el.querySelector(`[data-sv-err="${sv}"]`);
        if (errBox) errBox.style.display = "none";
      });
    });

    el.querySelectorAll(".sv-submit-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sv = btn.getAttribute("data-sv");
        const selBtn = el.querySelector(`.rating-btn[data-sv="${sv}"].selected`);
        if (!selBtn) {
          const errBox = el.querySelector(`[data-sv-err="${sv}"]`);
          if (errBox) {
            errBox.textContent = isAr ? "يرجى اختيار تقييم من 1 إلى 5 أولاً." : "Please select a rating from 1 to 5 first.";
            errBox.style.display = "block";
          }
          return;
        }
        const score = Number(selBtn.getAttribute("data-score"));
        const comment = el.querySelector(`.sv-comment[data-sv="${sv}"]`).value.trim();
        await fetch(`/api/portal/surveys/${sv}/respond`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ score, comment }),
        });
        renderPortal(appCtx);
      });
    });

    document.getElementById("portalReqForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      await fetch("/api/portal/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: document.getElementById("pReqCat").value,
          title: document.getElementById("pReqTitle").value.trim(),
          details: document.getElementById("pReqDetails").value.trim(),
        }),
      });
      renderPortal(appCtx);
    });

    el.querySelectorAll(".p-course-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const cid = btn.getAttribute("data-cid");
        const status = btn.getAttribute("data-st");
        await fetch(`/api/portal/growth/${cid}/progress`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        renderPortal(appCtx);
      });
    });

    if (appCtx.syncThemeButtons) appCtx.syncThemeButtons();
  }

  let adminSearchQuery = "";
  let adminStatusFilter = "all";

  async function renderAdmin(appCtx) {
    const el = document.getElementById("view-admin");
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const [ovRes, compRes] = await Promise.all([
      fetch("/api/admin/overview"),
      fetch("/api/admin/companies"),
    ]);
    if (!ovRes.ok || !compRes.ok) {
      el.innerHTML = `<div class="portal-wrap"><div class="c"><p class="mut">${isAr ? "يتطلب صلاحية مدير المنصة." : "Platform Admin access required."}</p><a href="#/login" class="btn p sm">${isAr ? "تسجيل الدخول" : "Sign in"}</a></div></div>`;
      return;
    }
    const ov = await ovRes.json();
    const companies = await compRes.json();
    const plans = ov.plan_breakdown || { starter: 0, pro: 0, enterprise: 0 };

    function fmtDate(iso) {
      if (!iso) return "—";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
      return d.toLocaleDateString(isAr ? "ar-EG" : "en-US", { year: "numeric", month: "short", day: "numeric" });
    }

    el.innerHTML = `
      <header class="onb-topbar">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <a href="#/" class="brand-link">
            <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="10" fill="#5B63D3"></rect>
              <path d="M16 6.5 24 9.8v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z" fill="rgba(255,255,255,0.16)"></path>
              <polyline points="7.5,17 11.5,17 14,11.5 17.5,20.5 20.2,15 24.5,15" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></polyline>
              <circle cx="24.5" cy="15" r="2" fill="#34D399"></circle>
            </svg>
            <span class="brand-text">RetainAI</span>
          </a>
          <span class="bd" style="background:var(--brand-soft);color:var(--brand-ink)">${isAr ? "مدير المنصة" : "Platform Admin"}</span>
        </div>
        <div class="top-actions">
          <button type="button" class="theme-toggle-btn" aria-label="Toggle dark mode"></button>
          <div class="seg seg-sm lp-lang-seg" role="group" aria-label="Language">
            <button type="button" class="a-lang-en ${lang === "en" ? "on" : ""}">EN</button>
            <button type="button" class="a-lang-ar ${lang === "ar" ? "on" : ""}">AR</button>
          </div>
          <button type="button" class="btn ghost sm top-quiet-btn" id="adminLogoutBtn">${isAr ? "تسجيل الخروج" : "Sign out"}</button>
        </div>
      </header>

      <div class="portal-wrap">
        <div class="grid">
          <div class="c"><div class="mut">${isAr ? "إجمالي الشركات" : "Total Companies"}</div><div class="kpi-val num-tabular">${ov.total_companies}</div></div>
          <div class="c"><div class="mut">${isAr ? "شركات نشطة" : "Active Workspaces"}</div><div class="kpi-val num-tabular" style="color:var(--ok-ink)">${ov.active_companies}</div></div>
          <div class="c"><div class="mut">${isAr ? "شركات موقوفة" : "Suspended"}</div><div class="kpi-val num-tabular" style="color:var(--danger-ink)">${ov.suspended_companies}</div></div>
          <div class="c"><div class="mut">${isAr ? "إجمالي المستخدمين" : "Total Users"}</div><div class="kpi-val num-tabular">${ov.total_users}</div></div>
        </div>

        <div class="c" style="padding:0">
          <div style="padding:18px 20px 14px;display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;border-bottom:1px solid var(--border-subtle)">
            <div>
              <h2 class="h" style="margin:0 0 6px">${isAr ? "إدارة الشركات والباقات" : "Companies & Subscription Management"}</h2>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <span class="bd num-tabular" style="background:var(--surface-3);color:var(--ink-muted)">Starter: ${plans.starter || 0}</span>
                <span class="bd num-tabular" style="background:var(--brand-soft);color:var(--brand-ink)">Pro: ${plans.pro || 0}</span>
                <span class="bd num-tabular" style="background:var(--ok-bg);color:var(--ok-ink)">Enterprise: ${plans.enterprise || 0}</span>
              </div>
            </div>
            <div class="emp-toolbar-end">
              <div class="pill-filters" role="group">
                <button type="button" class="adm-filter-btn ${adminStatusFilter === "all" ? "on" : ""}" data-status="all">${isAr ? "الكل" : "All"}</button>
                <button type="button" class="adm-filter-btn ${adminStatusFilter === "active" ? "on" : ""}" data-status="active">${isAr ? "نشط" : "Active"}</button>
                <button type="button" class="adm-filter-btn ${adminStatusFilter === "suspended" ? "on" : ""}" data-status="suspended">${isAr ? "موقوف" : "Suspended"}</button>
              </div>
              <div class="pill-search-wrap">
                <svg class="pill-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                <input type="search" class="in pill-search" id="admSearchInput" value="${esc(adminSearchQuery)}" placeholder="${isAr ? "ابحث بالشركة أو البريد..." : "Search company or email..."}" />
              </div>
            </div>
          </div>

          <div style="overflow-x:auto">
            <table class="t">
              <thead>
                <tr>
                  <th>${isAr ? "الشركة" : "Company"}</th>
                  <th>${isAr ? "بريد HR" : "HR Contact"}</th>
                  <th>${isAr ? "الحجم" : "Size"}</th>
                  <th>${isAr ? "حسابات البوابة" : "Portal Accounts"}</th>
                  <th>${isAr ? "تاريخ الإنشاء" : "Created"}</th>
                  <th>${isAr ? "النموذج" : "Model"}</th>
                  <th>${isAr ? "الباقة" : "Plan"}</th>
                  <th>${isAr ? "الحالة" : "Status"}</th>
                </tr>
              </thead>
              <tbody id="admCompaniesTbody"></tbody>
            </table>
          </div>
        </div>
      </div>`;

    function renderRows() {
      const tbody = document.getElementById("admCompaniesTbody");
      if (!tbody) return;
      const q = adminSearchQuery.trim().toLowerCase();
      const filtered = companies.filter((c) => {
        if (adminStatusFilter !== "all" && c.status !== adminStatusFilter) return false;
        if (!q) return true;
        return (
          String(c.name || "").toLowerCase().includes(q) ||
          String(c.id || "").toLowerCase().includes(q) ||
          String(c.hr_email || "").toLowerCase().includes(q)
        );
      });

      if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" class="mut" style="text-align:center;padding:24px">${isAr ? "لا توجد شركات مطابقة للبحث." : "No matching companies found."}</td></tr>`;
        return;
      }

      tbody.innerHTML = filtered.map((c) => `
        <tr>
          <td><b dir="auto">${esc(c.name)}</b><div class="mut" dir="ltr" style="text-align:start">${esc(c.id)}</div></td>
          <td dir="ltr" style="text-align:start">${esc(c.hr_email)}</td>
          <td class="num-tabular" dir="ltr" style="text-align:start">${esc(c.company_size)}</td>
          <td class="num-tabular">${Number(c.employee_accounts || 0)}</td>
          <td class="mut num-tabular">${esc(fmtDate(c.created_at))}</td>
          <td><span class="bd" style="background:${c.uses_demo_model ? "var(--surface-3);color:var(--ink-soft)" : "var(--brand-soft);color:var(--brand-ink)"}">${c.uses_demo_model ? (isAr ? "تجريبي" : "Demo") : (isAr ? "مخصص" : "Custom")}</span></td>
          <td>
            <select class="sel adm-plan-sel" data-id="${esc(c.id)}" style="margin-bottom:0;min-width:125px">
              <option value="starter" ${c.plan === "starter" ? "selected" : ""}>Starter</option>
              <option value="pro" ${c.plan === "pro" ? "selected" : ""}>Pro</option>
              <option value="enterprise" ${c.plan === "enterprise" ? "selected" : ""}>Enterprise</option>
            </select>
          </td>
          <td>
            <select class="sel adm-status-sel" data-id="${esc(c.id)}" data-name="${esc(c.name)}" data-prev="${esc(c.status)}" style="margin-bottom:0;min-width:120px">
              <option value="active" ${c.status === "active" ? "selected" : ""}>${isAr ? "نشط" : "Active"}</option>
              <option value="suspended" ${c.status === "suspended" ? "selected" : ""}>${isAr ? "موقوف" : "Suspended"}</option>
            </select>
          </td>
        </tr>`).join("");

      tbody.querySelectorAll(".adm-plan-sel").forEach((sel) => {
        sel.addEventListener("change", async () => {
          await fetch(`/api/admin/companies/${sel.getAttribute("data-id")}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ plan: sel.value }),
          });
          renderAdmin(appCtx);
        });
      });

      tbody.querySelectorAll(".adm-status-sel").forEach((sel) => {
        sel.addEventListener("change", async () => {
          const wsId = sel.getAttribute("data-id");
          const wsName = sel.getAttribute("data-name") || wsId;
          const prevStatus = sel.getAttribute("data-prev") || "active";
          const nextStatus = sel.value;

          const applyStatusChange = async () => {
            await fetch(`/api/admin/companies/${wsId}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ status: nextStatus }),
            });
            renderAdmin(appCtx);
          };

          if (nextStatus === "suspended" && prevStatus !== "suspended") {
            openModal(
              isAr ? `إيقاف مساحة العمل — ${wsName}` : `Suspend Workspace — ${wsName}`,
              `<p style="margin:0 0 16px">${
                isAr
                  ? `هل تريد إيقاف شركة <b>${esc(wsName)}</b>؟ سيتم منع دخول مديري الموارد البشرية والموظفين التابعين لها فوراً.`
                  : `Suspend <b>${esc(wsName)}</b>? HR and employee logins for this workspace will be blocked immediately.`
              }</p>
              <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
                <button type="button" class="btn soft sm" id="admCancelSuspendBtn">${isAr ? "إلغاء" : "Cancel"}</button>
                <button type="button" class="btn sm" id="admConfirmSuspendBtn" style="background:#B91C1C;color:#FFFFFF;border-color:#B91C1C">${isAr ? "تأكيد الإيقاف" : "Confirm Suspend"}</button>
              </div>`
            );
            const cancelBtn = document.getElementById("admCancelSuspendBtn");
            const confirmBtn = document.getElementById("admConfirmSuspendBtn");
            const closeBtn = document.getElementById("modalCloseBtn");
            const cleanupAndRevert = () => {
              sel.value = prevStatus;
              if (closeBtn) closeBtn.removeEventListener("click", cleanupAndRevert);
              closeModal();
            };
            if (cancelBtn) cancelBtn.onclick = cleanupAndRevert;
            if (closeBtn) closeBtn.addEventListener("click", cleanupAndRevert);
            if (confirmBtn) {
              confirmBtn.onclick = async () => {
                if (closeBtn) closeBtn.removeEventListener("click", cleanupAndRevert);
                closeModal();
                await applyStatusChange();
              };
            }
            return;
          }

          await applyStatusChange();
        });
      });
    }

    renderRows();

    el.querySelector(".a-lang-en").addEventListener("click", () => appCtx.setLang("en"));
    el.querySelector(".a-lang-ar").addEventListener("click", () => appCtx.setLang("ar"));
    document.getElementById("adminLogoutBtn").addEventListener("click", async () => {
      await fetch("/api/auth/logout", { method: "POST" });
      await appCtx.refreshSession();
      window.location.hash = "#/";
    });

    const searchEl = document.getElementById("admSearchInput");
    if (searchEl) {
      searchEl.addEventListener("input", () => {
        adminSearchQuery = searchEl.value;
        renderRows();
      });
    }

    el.querySelectorAll(".adm-filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        adminStatusFilter = btn.getAttribute("data-status") || "all";
        el.querySelectorAll(".adm-filter-btn").forEach((b) => {
          b.classList.toggle("on", b === btn);
        });
        renderRows();
      });
    });

    if (appCtx.syncThemeButtons) appCtx.syncThemeButtons();
  }

  return {
    esc,
    showBanner,
    hydrateLandingPreview,
    initLandingAnimations,
    cleanupLandingAnimations,
    refreshLandingScrollTriggers,
    openModal,
    closeModal,
    openLegalModal,
    openDemoResetModal,
    configureAuthView,
    initOnboardingHandlers,
    enterOnboarding,
    renderPortal,
    renderAdmin,
  };
})();
