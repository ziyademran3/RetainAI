window.RetainHrViews = (function () {
  const esc = (s) => window.RetainSaasViews.esc(s);

  function starterLockCard(lang, featureEn, featureAr) {
    const isAr = lang === "ar";
    return `
      <div class="c">
        <span class="bd" style="background:var(--warn-bg);color:var(--warn-ink)">${isAr ? "يتطلب باقة Pro" : "Pro Plan Required"}</span>
        <h2 class="h" style="margin-top:10px">${isAr ? featureAr : featureEn}</h2>
        <p class="mut">${
          isAr
            ? "هذه الميزة مقفولة على باقة Starter المجانية. قم بترقية الشركة إلى باقة Pro أو Enterprise من لوحة Admin لتفعيلها فوراً."
            : "This capability is locked on the free Starter plan. Upgrade this workspace to Pro or Enterprise in Platform Admin to unlock it immediately."
        }</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
          <a href="#/admin" class="btn p sm">${isAr ? "فتح لوحة Admin" : "Open Admin Console"}</a>
        </div>
      </div>`;
  }

  async function loadSchemaAndRenderPredictor(appCtx) {
    const schema = appCtx.getSchema();
    if (!schema) return;

    const ibmWrap = document.getElementById("ibmPredictorFields");
    const dynWrap = document.getElementById("dynamicPredictorFields");
    const cmap = schema.column_mapping || {};

    if (schema.is_ibm_compatible) {
      ibmWrap.style.display = "block";
      dynWrap.style.display = "none";
      dynWrap.innerHTML = "";
    } else {
      ibmWrap.style.display = "none";
      dynWrap.style.display = "grid";
      const fields = schema.feature_schema || [];
      dynWrap.innerHTML = fields
        .map((f) => {
          if (f.kind === "numeric") {
            return `
              <label class="fld">
                <span class="fl"><span>${esc(f.name)}</span><b class="num-tabular" id="dynVal_${esc(f.name)}">${esc(f.default)}</b></span>
                <input type="range" data-dyn-field="${esc(f.name)}" data-kind="numeric"
                  min="${esc(f.min)}" max="${esc(f.max)}" step="${esc(f.step || 1)}" value="${esc(f.default)}" />
              </label>`;
          }
          const opts = (f.options || []).map((o) => `<option value="${esc(o)}" ${o === f.default ? "selected" : ""}>${esc(o)}</option>`).join("");
          return `
            <label class="fld">
              <span class="fl"><span>${esc(f.name)}</span></span>
              <select class="sel" data-dyn-field="${esc(f.name)}" data-kind="categorical" style="margin-bottom:0">${opts}</select>
            </label>`;
        })
        .join("");

      dynWrap.querySelectorAll("[data-dyn-field]").forEach((el) => {
        el.addEventListener("input", () => {
          const lbl = document.getElementById(`dynVal_${el.getAttribute("data-dyn-field")}`);
          if (lbl) lbl.textContent = el.value;
          appCtx.onPredictorInputChange();
        });
        el.addEventListener("change", () => appCtx.onPredictorInputChange());
      });
    }

    // Conditionally show What-If rows based on mapped columns
    const simOt = document.getElementById("simOtRow");
    const simPromo = document.getElementById("simPromoRow");
    const simHike = document.getElementById("simHikeRow");
    const simSat = document.getElementById("simSatRow");
    const roiBox = document.getElementById("roiBox");
    if (schema.is_ibm_compatible) {
      [simOt, simPromo, simHike, simSat, roiBox].forEach((x) => { if (x) x.style.display = ""; });
    } else {
      if (simOt) simOt.style.display = cmap.over_time ? "flex" : "none";
      if (simPromo) simPromo.style.display = cmap.years_since_last_promotion ? "flex" : "none";
      if (simHike) simHike.style.display = cmap.monthly_income ? "block" : "none";
      if (simSat) simSat.style.display = cmap.job_satisfaction ? "block" : "none";
      if (roiBox) roiBox.style.display = cmap.monthly_income ? "grid" : "none";
    }
  }

  async function renderEmployeesTab(appCtx) {
    const container = document.getElementById("screen-3");
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const session = appCtx.getSession();
    const ws = session.workspace;

    if (!session.authenticated || session.user.role !== "hr") {
      container.innerHTML = `<div class="c"><p class="mut">${isAr ? "سجّل الدخول كمدير HR لإدارة حسابات الموظفين." : "Sign in as an HR user to manage employee accounts."}</p><a href="#/login" class="btn p sm">${isAr ? "تسجيل الدخول" : "Sign in"}</a></div>`;
      return;
    }
    if (ws && ws.plan === "starter") {
      container.innerHTML = starterLockCard(lang, "Employee Portal Provisioning", "إدارة حسابات بوابة الموظفين");
      return;
    }

    const resp = await fetch("/api/hr/employees");
    const employees = resp.ok ? await resp.json() : [];

    container.innerHTML = `
      <div class="split">
        <div class="c">
          <h2 class="h">${isAr ? "إضافة موظف لبوابة الموظفين" : "Add Employee Portal Account"}</h2>
          <form id="hrAddEmpForm" class="auth-form" style="margin-top:0">
            <label class="fld-block"><span class="fl-lbl">${isAr ? "الاسم الكامل" : "Full name"}</span><input class="in full" id="hrEmpName" required /></label>
            <label class="fld-block"><span class="fl-lbl">${isAr ? "البريد الإلكتروني" : "Work email"}</span><input class="in full" type="email" id="hrEmpEmail" required /></label>
            <label class="fld-block"><span class="fl-lbl">${isAr ? "كلمة المرور المبدئية" : "Initial password (min 6)"}</span><input class="in full" type="password" id="hrEmpPass" minlength="6" required /></label>
            <div class="fld-grid">
              <label class="fld-block"><span class="fl-lbl">${isAr ? "القسم" : "Department"}</span><input class="in full" id="hrEmpDept" value="Sales" /></label>
              <label class="fld-block"><span class="fl-lbl">${isAr ? "المسمى الوظيفي" : "Job role"}</span><input class="in full" id="hrEmpRole" value="Sales Representative" /></label>
            </div>
            <div class="error-banner" id="hrEmpErr"></div>
            <button type="submit" class="btn p full">${isAr ? "إنشاء حساب الموظف" : "Create Employee Account"}</button>
          </form>
        </div>

        <div class="c" style="padding:0">
          <div style="padding:18px 20px 10px"><h2 class="h" style="margin:0">${isAr ? "حسابات الموظفين المسجلة" : "Provisioned Employees"} (${employees.length})</h2></div>
          <div style="overflow-x:auto">
            <table class="t">
              <thead><tr><th>${isAr ? "الاسم" : "Name"}</th><th>${isAr ? "البريد" : "Email"}</th><th>${isAr ? "القسم" : "Department"}</th><th>${isAr ? "إجراء" : "Action"}</th></tr></thead>
              <tbody>
                ${employees.map((e) => `
                  <tr>
                    <td><b>${esc(e.full_name)}</b><div class="mut">${esc(e.job_role)}</div></td>
                    <td>${esc(e.email)}</td>
                    <td>${esc(e.department)}</td>
                    <td><button type="button" class="btn sm hr-reset-emp-btn" data-uid="${esc(e.id)}" data-email="${esc(e.email)}">${isAr ? "تغيير كلمة المرور" : "Reset password"}</button></td>
                  </tr>`).join("") || `<tr><td colspan="4" class="mut">${isAr ? "لا يوجد موظفون مضافون بعد." : "No employees added yet."}</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      </div>`;

    document.getElementById("hrAddEmpForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      window.RetainSaasViews.showBanner("hrEmpErr", "");
      const payload = {
        full_name: document.getElementById("hrEmpName").value.trim(),
        email: document.getElementById("hrEmpEmail").value.trim(),
        password: document.getElementById("hrEmpPass").value,
        department: document.getElementById("hrEmpDept").value.trim(),
        job_role: document.getElementById("hrEmpRole").value.trim(),
      };
      const res = await fetch("/api/hr/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        window.RetainSaasViews.showBanner("hrEmpErr", data.detail || "Could not create employee");
        return;
      }
      renderEmployeesTab(appCtx);
    });

    container.querySelectorAll(".hr-reset-emp-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.getAttribute("data-uid");
        const email = btn.getAttribute("data-email");
        window.RetainSaasViews.openModal(
          isAr ? `تغيير كلمة المرور — ${email}` : `Reset Password — ${email}`,
          `<form id="hrEmpPwForm" class="auth-form" style="margin-top:0">
            <label class="fld-block"><span class="fl-lbl">${isAr ? "كلمة المرور الجديدة" : "New password"}</span><input class="in full" type="password" id="hrNewEmpPw" minlength="6" required /></label>
            <div class="error-banner" id="hrPwErr"></div>
            <button type="submit" class="btn p full">${isAr ? "حفظ" : "Save"}</button>
          </form>`
        );
        document.getElementById("hrEmpPwForm").addEventListener("submit", async (ev) => {
          ev.preventDefault();
          const r = await fetch(`/api/hr/employees/${uid}/reset-password`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ new_password: document.getElementById("hrNewEmpPw").value }),
          });
          if (!r.ok) {
            const d = await r.json();
            window.RetainSaasViews.showBanner("hrPwErr", d.detail || "Failed");
            return;
          }
          window.RetainSaasViews.closeModal();
        });
      });
    });
  }

  function surveyMetricLabel(metricKey, isAr) {
    const labels = {
      job_satisfaction: isAr ? "الرضا الوظيفي" : "job satisfaction",
      work_life_balance: isAr ? "توازن العمل والحياة" : "work-life balance",
      environment_satisfaction: isAr ? "بيئة العمل" : "work environment",
      career_growth: isAr ? "التطور الوظيفي" : "career growth",
      general: isAr ? "المزاج العام للفريق" : "team sentiment",
    };
    return labels[metricKey] || labels.general;
  }

  function openNewSurveyModal(appCtx) {
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    window.RetainSaasViews.openModal(
      isAr ? "إنشاء استطلاع نبض جديد" : "Create Pulse Survey",
      `<form id="hrCreateSurveyForm" class="auth-form" style="margin-top:0">
        <label class="fld-block"><span class="fl-lbl">${isAr ? "عنوان الاستطلاع (EN)" : "Survey title (EN)"}</span><input class="in full" id="svTitleEn" required placeholder="Monthly Balance Check" /></label>
        <label class="fld-block"><span class="fl-lbl">${isAr ? "عنوان الاستطلاع (AR)" : "Survey title (AR)"}</span><input class="in full" id="svTitleAr" placeholder="فحص التوازن الشهري" /></label>
        <label class="fld-block"><span class="fl-lbl">${isAr ? "السؤال (EN)" : "Question (EN)"}</span><input class="in full" id="svQEn" required placeholder="How supported do you feel this month?" /></label>
        <label class="fld-block"><span class="fl-lbl">${isAr ? "السؤال (AR)" : "Question (AR)"}</span><input class="in full" id="svQAr" placeholder="ما مدى الدعم الذي تشعر به هذا الشهر؟" /></label>
        <label class="fld-block">
          <span class="fl-lbl">${isAr ? "المؤشر المرتبط في نموذج المخاطر" : "Linked risk indicator"}</span>
          <select class="sel" id="svMetricKey" style="margin-bottom:0">
            <option value="job_satisfaction">${isAr ? "الرضا الوظيفي (Job Satisfaction)" : "Job satisfaction"}</option>
            <option value="work_life_balance">${isAr ? "توازن العمل والحياة (Work-Life Balance)" : "Work-life balance"}</option>
            <option value="environment_satisfaction">${isAr ? "رضا بيئة العمل (Work Environment)" : "Work environment"}</option>
            <option value="career_growth">${isAr ? "التطور الوظيفي والترقية (Career Growth)" : "Career growth"}</option>
            <option value="general">${isAr ? "المزاج العام للفريق (General Sentiment)" : "General sentiment"}</option>
          </select>
        </label>
        <div class="error-banner" id="hrSvErr"></div>
        <button type="submit" class="btn p full">${isAr ? "نشر للموظفين" : "Publish to Employee Portal"}</button>
      </form>`
    );

    const form = document.getElementById("hrCreateSurveyForm");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await fetch("/api/hr/surveys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title_en: document.getElementById("svTitleEn").value.trim(),
          title_ar: document.getElementById("svTitleAr").value.trim(),
          question_en: document.getElementById("svQEn").value.trim(),
          question_ar: document.getElementById("svQAr").value.trim(),
          metric_key: document.getElementById("svMetricKey").value,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        window.RetainSaasViews.showBanner("hrSvErr", d.detail || "Failed");
        return;
      }
      window.RetainSaasViews.closeModal();
      renderSurveysTab(appCtx);
    });
  }

  async function renderSurveysTab(appCtx) {
    const container = document.getElementById("screen-4");
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const session = appCtx.getSession();
    const ws = session.workspace;
    const svBtns = document.getElementById("surveysTopActions");
    const newSvBtn = document.getElementById("openNewSurveyModalBtn");

    const canManage = Boolean(session.authenticated && session.user.role === "hr" && (!ws || ws.plan !== "starter"));
    if (svBtns) svBtns.style.display = canManage ? "flex" : "none";
    if (newSvBtn) newSvBtn.onclick = () => openNewSurveyModal(appCtx);

    if (!session.authenticated || session.user.role !== "hr") {
      container.innerHTML = `<div class="c"><p class="mut">${isAr ? "سجّل الدخول كمدير HR لإدارة استطلاعات النبض." : "Sign in as HR to manage pulse surveys."}</p><a href="#/login" class="btn p sm">${isAr ? "تسجيل الدخول" : "Sign in"}</a></div>`;
      return;
    }
    if (ws && ws.plan === "starter") {
      container.innerHTML = starterLockCard(lang, "Anonymous Pulse Surveys", "استطلاعات نبض الفريق");
      return;
    }

    const resp = await fetch("/api/hr/surveys");
    const surveys = resp.ok ? await resp.json() : [];

    const totalDenom = surveys.length > 0 ? Number(surveys[0].total_employees || surveys[0].portal_employee_count || 0) : 0;
    const uniqueAnswered = surveys.length > 0 ? Number(surveys[0].unique_respondent_count || 0) : 0;
    const overallPct = totalDenom > 0 ? Math.min(100, Math.round((uniqueAnswered / totalDenom) * 100)) : 0;
    const hasOpen = surveys.some((s) => s.is_active !== 0);

    container.innerHTML = `
      <div class="sv-tray">
        <div class="sv-tray-head">
          <div>
            <div class="sv-tray-title-row">
              <h2 class="sv-tray-title">${isAr ? "متابعة النبض الشهرية" : "Monthly pulse check"}</h2>
              ${hasOpen ? `<span class="bd sv-open-badge">${isAr ? "نشط" : "Open"}</span>` : ""}
            </div>
            <div class="mut">${isAr
              ? "مجهول الهوية للمديرين · الإجابات تتابع مؤشرات الرضا وعوامل الخطر"
              : "Anonymous to managers · answers track satisfaction & risk drivers"}</div>
          </div>
          <div class="sv-tray-stat">
            <div class="sv-tray-pct num-tabular">${overallPct}%</div>
            <div class="mut num-tabular">${isAr
              ? `${uniqueAnswered.toLocaleString()} من ${totalDenom.toLocaleString()} أجابوا`
              : `${uniqueAnswered.toLocaleString()} of ${totalDenom.toLocaleString()} answered`}</div>
          </div>
        </div>

        <div class="sv-progress-track">
          <div class="sv-progress-fill" style="width:${overallPct}%"></div>
        </div>

        <div class="sv-metrics-grid">
          ${surveys.map((s) => {
            const metricLbl = surveyMetricLabel(s.metric_key, isAr);
            const posPct = Number(s.positive_pct || 0);
            return `
              <div class="sv-metric-item">
                <div class="sv-metric-q">${esc(isAr ? s.question_ar : s.question_en)}</div>
                <div class="sv-metric-val-row">
                  <span class="sv-metric-score num-tabular">${Number(s.avg_score || 0).toFixed(1)}</span>
                  <span class="mut num-tabular">/ 5</span>
                  <span class="sv-pos-tag ${posPct > 0 ? "is-pos" : ""}">${posPct}% ${isAr ? "إيجابي" : "positive"}</span>
                </div>
                <div class="mut sv-metric-feeds">${isAr ? `يغذي ${metricLbl}` : `Feeds ${metricLbl}`}</div>
              </div>`;
          }).join("") || `<div class="mut">${isAr ? "أنشئ أول استطلاع نبض من زر «استطلاع جديد»." : "Create your first pulse survey using the New survey button."}</div>`}
        </div>
      </div>

      <div class="sv-section-head">
        <h3 class="h" style="margin:0">${isAr ? "الاستطلاعات والتعليقات المجهولة" : "Surveys & Anonymized Comments"}</h3>
      </div>

      <div class="sv-cards-stack">
        ${surveys.map((s) => {
          const metricLbl = surveyMetricLabel(s.metric_key, isAr);
          const posPct = Number(s.positive_pct || 0);
          const svPct = totalDenom > 0 ? Math.min(100, Math.round((Number(s.response_count || 0) / totalDenom) * 100)) : 0;
          return `
            <div class="c">
              <div class="sv-card-top">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <h3 style="margin:0;font-size:16px">${esc(isAr ? s.title_ar : s.title_en)}</h3>
                    <span class="bd sv-feeds-badge">${isAr ? `يغذي: ${metricLbl}` : `Feeds ${metricLbl}`}</span>
                  </div>
                  <p class="mut" style="margin:6px 0 0">${esc(isAr ? s.question_ar : s.question_en)}</p>
                </div>
                <div class="sv-card-badges">
                  <span class="bd num-tabular" style="background:var(--brand-soft);color:var(--brand-ink)">${isAr ? "المتوسط:" : "Avg:"} ${Number(s.avg_score || 0).toFixed(1)} / 5 (${s.response_count})</span>
                  <span class="bd num-tabular ${posPct > 0 ? "sv-open-badge" : ""}" style="${posPct > 0 ? "" : "background:var(--surface-3);color:var(--muted)"}">${posPct}% ${isAr ? "إيجابي" : "positive"}</span>
                </div>
              </div>
              <div class="sv-progress-track sv-progress-sm">
                <div class="sv-progress-fill" style="width:${svPct}%"></div>
              </div>
              <div style="display:flex;flex-direction:column;gap:8px">
                ${(s.comments || []).map((c) => `
                  <div class="sv-comment-row">
                    <b>${c.score}/5</b> · ${esc(c.comment)}
                  </div>`).join("") || `<div class="mut">${isAr ? "لا توجد تعليقات بعد (التعليقات تظهر مجهولة الهوية)." : "No comments yet (comments are anonymized)."}</div>`}
              </div>
            </div>`;
        }).join("") || `<div class="c"><p class="mut">${isAr ? "لا توجد استطلاعات نشطة." : "No pulse surveys yet."}</p></div>`}
      </div>

      <div class="sv-footer-note">
        <strong>${isAr ? "بوابة الموظفين" : "Live in Employee Portal"}</strong>
        <div class="mut">${isAr ? "تظهر الاستطلاعات المنشورة فوراً للموظفين في بوابة الموظفين (#/portal) وتُجمع الردود بشكل مجهول الهوية." : "Published surveys appear immediately for provisioned employees in the Employee Portal (#/portal) with anonymized responses."}</div>
      </div>`;
  }

  function reqCategoryLabel(cat, isAr) {
    const en = { one_on_one: "Career 1:1", flex_hours: "Flexible Hours", training: "Training / L&D", compensation: "Compensation", other: "Other" };
    const ar = { one_on_one: "جلسة 1:1", flex_hours: "ساعات مرنة", training: "تدريب وتطوير", compensation: "تعويضات", other: "أخرى" };
    return (isAr ? ar[cat] : en[cat]) || cat;
  }

  function reqStatusLabel(st, isAr) {
    const en = { pending: "Pending", in_review: "In review", approved: "Approved", declined: "Declined" };
    const ar = { pending: "قيد الانتظار", in_review: "قيد المراجعة", approved: "مقبول", declined: "مرفوض" };
    return (isAr ? ar[st] : en[st]) || st;
  }

  function courseCategoryLabel(cat, isAr) {
    if (!isAr) return cat;
    const ar = { Wellbeing: "التوازن والرفاهية", Career: "التطور الوظيفي", Leadership: "القيادة", Skills: "المهارات" };
    return ar[cat] || cat;
  }

  function openAddCourseModal(appCtx) {
    const isAr = appCtx.getLang() === "ar";
    window.RetainSaasViews.openModal(
      isAr ? "إضافة دورة تدريبية لبوابة الموظفين" : "Add Career Growth Course",
      `<form id="hrAddCourseForm" class="auth-form" style="margin-top:0">
        <div class="fld-grid">
          <label class="fld-block"><span class="fl-lbl">${isAr ? "اسم الدورة (EN)" : "Title (EN)"}</span><input class="in full" id="crsTitleEn" required placeholder="Time & Energy Management" /></label>
          <label class="fld-block"><span class="fl-lbl">${isAr ? "اسم الدورة (AR)" : "Title (AR)"}</span><input class="in full" id="crsTitleAr" placeholder="إدارة الوقت والطاقة" /></label>
        </div>
        <div class="fld-grid">
          <label class="fld-block">
            <span class="fl-lbl">${isAr ? "التصنيف" : "Category"}</span>
            <select class="sel" id="crsCategory" style="margin-bottom:0">
              <option value="Wellbeing">${isAr ? "التوازن والرفاهية (Wellbeing)" : "Wellbeing"}</option>
              <option value="Career">${isAr ? "التطور الوظيفي (Career)" : "Career"}</option>
              <option value="Leadership">${isAr ? "القيادة (Leadership)" : "Leadership"}</option>
              <option value="Skills">${isAr ? "المهارات (Skills)" : "Skills"}</option>
            </select>
          </label>
          <label class="fld-block"><span class="fl-lbl">${isAr ? "المدة (بالساعات)" : "Duration (hours)"}</span><input class="in full" type="number" id="crsHours" min="1" max="100" value="3" required /></label>
        </div>
        <label class="fld-block"><span class="fl-lbl">${isAr ? "الوصف (EN)" : "Description (EN)"}</span><input class="in full" id="crsDescEn" placeholder="Practical steps for sustainable performance." /></label>
        <label class="fld-block"><span class="fl-lbl">${isAr ? "الوصف (AR)" : "Description (AR)"}</span><input class="in full" id="crsDescAr" placeholder="خطوات عملية للحفاظ على الأداء وتجنب الإرهاق." /></label>
        <div class="error-banner" id="hrCrsErr"></div>
        <button type="submit" class="btn p full">${isAr ? "إضافة لبوابة الموظفين" : "Publish Course"}</button>
      </form>`
    );

    const form = document.getElementById("hrAddCourseForm");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await fetch("/api/hr/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title_en: document.getElementById("crsTitleEn").value.trim(),
          title_ar: document.getElementById("crsTitleAr").value.trim(),
          category: document.getElementById("crsCategory").value,
          duration_hours: Number(document.getElementById("crsHours").value) || 2,
          description_en: document.getElementById("crsDescEn").value.trim(),
          description_ar: document.getElementById("crsDescAr").value.trim(),
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        window.RetainSaasViews.showBanner("hrCrsErr", d.detail || "Failed");
        return;
      }
      window.RetainSaasViews.closeModal();
      renderRequestsTab(appCtx);
    });
  }

  async function renderRequestsTab(appCtx) {
    const container = document.getElementById("screen-5");
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const session = appCtx.getSession();
    const ws = session.workspace;

    if (!session.authenticated || session.user.role !== "hr") {
      container.innerHTML = `<div class="c"><p class="mut">${isAr ? "سجّل الدخول كمدير HR لمراجعة الطلبات." : "Sign in as HR to review employee requests."}</p><a href="#/login" class="btn p sm">${isAr ? "تسجيل الدخول" : "Sign in"}</a></div>`;
      return;
    }
    if (ws && ws.plan === "starter") {
      container.innerHTML = starterLockCard(lang, "Employee Requests & Growth Courses", "مراجعة طلبات الموظفين وإدارة الدورات");
      return;
    }

    const [reqResp, crsResp] = await Promise.all([
      fetch("/api/hr/requests"),
      fetch("/api/hr/courses"),
    ]);
    const reqs = reqResp.ok ? await reqResp.json() : [];
    const courses = crsResp.ok ? await crsResp.json() : [];

    container.innerHTML = `
      <div class="c" style="padding:0">
        <div style="padding:18px 20px 10px"><h2 class="h" style="margin:0">${isAr ? "طلبات الموظفين الواردة" : "Incoming Employee Requests"} (${reqs.length})</h2></div>
        <div style="overflow-x:auto">
          <table class="t">
            <thead><tr><th>${isAr ? "الموظف" : "Employee"}</th><th>${isAr ? "الطلب" : "Request"}</th><th>${isAr ? "الحالة" : "Status"}</th><th>${isAr ? "ملاحظة الموارد البشرية" : "HR Note"}</th><th></th></tr></thead>
            <tbody>
              ${reqs.map((r) => `
                <tr>
                  <td><b dir="auto">${esc(r.full_name)}</b><div class="mut" dir="auto">${esc(r.department)}</div></td>
                  <td>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                      <b dir="auto">${esc(r.title)}</b>
                      <span class="bd" style="background:var(--surface-3);color:var(--ink-muted)">${esc(reqCategoryLabel(r.category, isAr))}</span>
                    </div>
                    <div class="mut" dir="auto">${esc(r.details)}</div>
                  </td>
                  <td>
                    <select class="sel hr-req-status" data-id="${esc(r.id)}" style="margin-bottom:0;min-width:130px">
                      ${["pending", "in_review", "approved", "declined"].map((st) => `<option value="${st}" ${r.status === st ? "selected" : ""}>${esc(reqStatusLabel(st, isAr))}</option>`).join("")}
                    </select>
                  </td>
                  <td><input class="in hr-req-note" dir="auto" data-id="${esc(r.id)}" value="${esc(r.hr_note || "")}" placeholder="${isAr ? "أضف رداً..." : "Add note..."}" /></td>
                  <td><button type="button" class="btn p sm hr-req-save" data-id="${esc(r.id)}">${isAr ? "حفظ" : "Save"}</button></td>
                </tr>`).join("") || `<tr><td colspan="5" class="mut">${isAr ? "لا توجد طلبات حالياً." : "No requests yet."}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="c">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">
          <div>
            <h2 class="h" style="margin:0 0 4px">${isAr ? "دورات التطوير الوظيفي في بوابة الموظفين" : "Career Growth Courses in Employee Portal"} (${courses.length})</h2>
            <div class="mut">${isAr ? "أضف دورات تدريبية وتظهر فوراً للموظفين في مسارهم التطويري." : "Published courses appear immediately in the Employee Portal growth section."}</div>
          </div>
          <button type="button" class="btn soft sm" id="hrAddCourseBtn">${isAr ? "+ إضافة دورة" : "+ Add course"}</button>
        </div>
        <div class="rp-courses-grid">
          ${courses.map((c) => `
            <div class="rp-course-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <strong dir="auto">${esc(isAr ? c.title_ar : c.title_en)}</strong>
                <span class="bd" style="background:var(--brand-soft);color:var(--brand-ink)">${esc(courseCategoryLabel(c.category, isAr))} · ${isAr ? `${c.duration_hours} س` : `${c.duration_hours}h`}</span>
              </div>
              <p class="mut" style="margin:6px 0 0" dir="auto">${esc(isAr ? c.description_ar : c.description_en)}</p>
            </div>`).join("") || `<p class="mut">${isAr ? "لا توجد دورات مضافة بعد." : "No courses yet."}</p>`}
        </div>
      </div>`;

    const addCourseBtn = document.getElementById("hrAddCourseBtn");
    if (addCourseBtn) addCourseBtn.addEventListener("click", () => openAddCourseModal(appCtx));

    container.querySelectorAll(".hr-req-save").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rid = btn.getAttribute("data-id");
        const status = container.querySelector(`.hr-req-status[data-id="${rid}"]`).value;
        const hr_note = container.querySelector(`.hr-req-note[data-id="${rid}"]`).value;
        const res = await fetch(`/api/hr/requests/${rid}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status, hr_note }),
        });
        if (res.ok) {
          btn.textContent = isAr ? "تم الحفظ ✓" : "Saved ✓";
          setTimeout(() => renderRequestsTab(appCtx), 550);
        }
      });
    });
  }

  let reportState = {
    scope: "company",
    department: "",
    employeeNumber: "",
    recent: [],
  };

  function buildExecutiveReport(appCtx, scope, deptVal, empVal) {
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const dict = (window.RETAINAI_I18N && window.RETAINAI_I18N[lang]) || {};
    const session = appCtx.getSession();
    const ws = session.workspace || { name: "Nile Foods" };
    const dash = appCtx.getDashboardData() || {};
    const batch = appCtx.getBatchData() || {};
    const rows = Array.isArray(batch.rows) ? batch.rows : [];
    const kpis = dash.kpis || {};
    const featNames = dict.features || {};
    const deptNames = dict.departments || {};
    const roleNames = dict.jobRoles || {};
    const actionsMap = dict.playbookActions || {};

    const tFeat = (k) => featNames[k] || k;
    const tDeptName = (d) => (isAr && deptNames[d]) ? deptNames[d] : d;
    const tRoleName = (r) => (isAr && roleNames[r]) ? roleNames[r] : r;

    let scopedRows = rows;
    let scopeTag = isAr ? "تقرير الشركة" : "COMPANY REPORT";
    let title = isAr ? `${ws.name} — تقرير مخاطر ترك العمل` : `${ws.name} — Attrition Risk Report`;

    if (scope === "department" && deptVal) {
      scopedRows = rows.filter((r) => String(r.department || "") === deptVal);
      const dLbl = tDeptName(deptVal);
      scopeTag = isAr ? "تقرير القسم" : "DEPARTMENT REPORT";
      title = isAr ? `${dLbl} — مخاطر ترك العمل` : `${dLbl} — attrition risk`;
    } else if (scope === "employee" && empVal) {
      scopedRows = rows.filter((r) => String(r.employee_number) === String(empVal));
      const emp = scopedRows[0];
      scopeTag = isAr ? "تقرير موظف" : "EMPLOYEE REPORT";
      title = emp
        ? (isAr ? `الموظف #${emp.employee_number} — ${tRoleName(emp.job_role || "")}` : `Employee #${emp.employee_number} — ${emp.job_role || "Risk Profile"}`)
        : (isAr ? `الموظف #${empVal}` : `Employee #${empVal}`);
    }

    const dist = kpis.risk_distribution || {};
    const useDistFallback = scope === "company" && dist.active_total && scopedRows.length < dist.active_total;
    const totalCount = useDistFallback
      ? Number(dist.active_total)
      : (scopedRows.length || (scope === "company" ? Number(kpis.total_employees || 0) : 0));
    const highCount = useDistFallback
      ? Number(dist.high || 0)
      : scopedRows.filter((r) => r.risk_tier === "High").length;
    const medCount = useDistFallback
      ? Number(dist.medium || 0)
      : scopedRows.filter((r) => r.risk_tier === "Medium").length;
    const highPct = totalCount > 0 ? Math.round((highCount / totalCount) * 100) : 0;
    const avgProb = scopedRows.length > 0 && !useDistFallback
      ? Math.round((scopedRows.reduce((s, r) => s + Number(r.probability || 0), 0) / scopedRows.length) * 100)
      : Math.round(Number(kpis.attrition_rate || 0));

    const driverCounts = {};
    scopedRows.forEach((r) => {
      const key = r.top_driver || "OverTime";
      driverCounts[key] = (driverCounts[key] || 0) + 1;
    });
    const sortedDrivers = useDistFallback && Array.isArray(dash.top_drivers) && dash.top_drivers.length > 0
      ? dash.top_drivers.slice(0, 4).map((d) => [d.feature, Math.round((Number(d.importance || 0) / 100) * totalCount)])
      : Object.entries(driverCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);

    const topDriverKey = sortedDrivers[0] ? sortedDrivers[0][0] : (dash.top_drivers && dash.top_drivers[0] ? dash.top_drivers[0].feature : "OverTime");
    const topDriverLabel = tFeat(topDriverKey);

    let summaryText = "";
    if (scope === "employee" && scopedRows[0]) {
      const emp = scopedRows[0];
      const pct = Math.round(Number(emp.probability || 0) * 100);
      const tierLbl = emp.risk_tier === "High" ? (isAr ? "مرتفع" : "High") : (emp.risk_tier === "Medium" ? (isAr ? "متوسط" : "Medium") : (isAr ? "منخفض" : "Low"));
      const rec = actionsMap[emp.top_driver] || dict.playbookDefault || "";
      summaryText = isAr
        ? `تبلغ احتمالية مغادرة الموظف #${emp.employee_number} (${tRoleName(emp.job_role || "")} · ${tDeptName(emp.department || "")}) نسبة ${pct}% بمستوى خطر ${tierLbl}. أبرز عامل مؤثر هو «${tFeat(emp.top_driver)}». ${rec}`
        : `Employee #${emp.employee_number} (${emp.job_role || ""} · ${emp.department || ""}) carries a ${pct}% estimated leaving risk (${tierLbl}). Primary risk driver: ${tFeat(emp.top_driver)}. ${rec}`;
    } else if (scope === "department" && deptVal) {
      const dLbl = tDeptName(deptVal);
      summaryText = isAr
        ? `يوجد ${highCount} موظفاً عالي الخطورة من أصل ${totalCount} في قسم ${dLbl} (${highPct}%)، بمتوسط خطورة متوقع ${avgProb}%. العامل الأكثر تكراراً هو «${topDriverLabel}»، ويُنصح بالتركيز على الفئة عالية الخطورة أولاً لتقليل الاستقالات المحتملة.`
        : `${highCount} of ${totalCount} employees in ${dLbl} (${highPct}%) are at high attrition risk, with a ${avgProb}% average risk score. ${topDriverLabel} is the leading driver across this department; addressing it for high-risk roles will deliver the largest retention impact.`;
    } else {
      const rateStr = kpis.attrition_rate != null ? `${kpis.attrition_rate}%` : `${avgProb}%`;
      summaryText = isAr
        ? `تغطي البيانات الحالية ${totalCount.toLocaleString()} موظفاً في ${ws.name}، منهم ${highCount.toLocaleString()} موظفاً عالي الخطورة (${highPct}%) و${medCount.toLocaleString()} بمستوى خطر متوسط، مع معدل ترك تاريخي ${rateStr}. العامل الأبرز لارتفاع الخطر هو «${topDriverLabel}».`
        : `Across ${totalCount.toLocaleString()} active employees at ${ws.name}, ${highCount.toLocaleString()} (${highPct}%) are flagged as High Risk and ${medCount.toLocaleString()} as Medium Risk, against a ${rateStr} overall attrition rate. ${topDriverLabel} is the #1 shared risk driver.`;
    }

    const nowDate = new Date().toLocaleDateString(isAr ? "ar-EG" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

    const recommendations = sortedDrivers.map(([drv, cnt]) => ({
      feature: tFeat(drv),
      count: cnt,
      action: actionsMap[drv] || dict.playbookDefault || "",
    }));

    return {
      scope,
      deptVal,
      empVal,
      scopeTag,
      dateLabel: nowDate,
      title,
      summaryText,
      metrics: [
        { label: isAr ? "الموظفون" : "Employees", value: totalCount.toLocaleString() },
        { label: isAr ? "خطر مرتفع" : "High risk (≥65%)", value: highCount.toLocaleString(), tone: "var(--danger-ink)" },
        {
          label: scope === "company" ? (isAr ? "معدل المغادرة" : "Attrition rate") : (isAr ? "متوسط الخطر" : "Avg risk score"),
          value: scope === "company" && kpis.attrition_rate != null ? `${kpis.attrition_rate}%` : `${avgProb}%`,
        },
      ],
      recommendations,
      topRows: scopedRows.slice(0, 5),
    };
  }

  async function renderReportsTab(appCtx) {
    const container = document.getElementById("screen-7");
    if (!container) return;
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    let batch = appCtx.getBatchData() || {};
    let rows = Array.isArray(batch.rows) ? batch.rows : [];
    const dash = appCtx.getDashboardData() || {};
    const activeTotal = (dash.kpis && dash.kpis.risk_distribution && dash.kpis.risk_distribution.active_total) || 0;
    if (activeTotal > rows.length && rows.length <= 10) {
      try {
        const dirRes = await fetch("/api/employees/directory");
        if (dirRes.ok) {
          batch = await dirRes.json();
          rows = Array.isArray(batch.rows) ? batch.rows : [];
          if (appCtx.setBatchData) appCtx.setBatchData(batch);
        }
      } catch (_e) {
        // ignore and use existing data
      }
    }
    const dict = (window.RETAINAI_I18N && window.RETAINAI_I18N[lang]) || {};
    const deptNames = dict.departments || {};
    const tDeptName = (d) => (isAr && deptNames[d]) ? deptNames[d] : d;

    const deptSet = new Set();
    rows.forEach((r) => { if (r.department) deptSet.add(r.department); });
    (dash.by_department || []).forEach((d) => { if (d.department) deptSet.add(d.department); });
    const depts = Array.from(deptSet);

    if (!reportState.department || !depts.includes(reportState.department)) {
      reportState.department = depts[0] || "";
    }
    const hasEmp = rows.some((r) => String(r.employee_number) === String(reportState.employeeNumber));
    if ((!reportState.employeeNumber || !hasEmp) && rows.length > 0) {
      reportState.employeeNumber = String(rows[0].employee_number);
    }

    const activeReport = buildExecutiveReport(
      appCtx,
      reportState.scope,
      reportState.department,
      reportState.employeeNumber
    );

    const authorName = (appCtx.getSession().user && appCtx.getSession().user.full_name) || "HR";

    container.innerHTML = `
      <div class="rp-layout">
        <aside class="rp-sidebar no-print">
          <div class="c">
            <div class="mut" style="margin-bottom:10px;font-weight:600">${isAr ? "نطاق التقرير" : "Report for"}</div>
            <div class="rp-scope-list">
              <button type="button" class="rp-scope-btn ${reportState.scope === "company" ? "on" : ""}" data-scope="company">${isAr ? "الشركة بالكامل" : "Whole company"}</button>
              <button type="button" class="rp-scope-btn ${reportState.scope === "department" ? "on" : ""}" data-scope="department" ${depts.length === 0 ? "disabled" : ""}>${isAr ? "قسم محدد" : "Department"}</button>
              <button type="button" class="rp-scope-btn ${reportState.scope === "employee" ? "on" : ""}" data-scope="employee" ${rows.length === 0 ? "disabled" : ""}>${isAr ? "موظف واحد" : "One employee"}</button>
            </div>

            ${reportState.scope === "department" && depts.length > 0 ? `
              <label class="fld-block" style="margin-top:14px">
                <span class="fl-lbl">${isAr ? "القسم" : "Department"}</span>
                <select class="sel" id="rpDeptSelect" style="margin-bottom:0">
                  ${depts.map((d) => `<option value="${esc(d)}" ${reportState.department === d ? "selected" : ""}>${esc(tDeptName(d))}</option>`).join("")}
                </select>
              </label>` : ""}

            ${reportState.scope === "employee" && rows.length > 0 ? `
              <label class="fld-block" style="margin-top:14px">
                <span class="fl-lbl">${isAr ? `الموظف (${rows.length.toLocaleString()} موظف — الأعلى خطراً أولاً)` : `Employee (${rows.length.toLocaleString()} total — highest risk first)`}</span>
                <select class="sel" id="rpEmpSelect" style="margin-bottom:0">
                  ${rows.map((r) => `
                    <option value="${esc(r.employee_number)}" ${String(reportState.employeeNumber) === String(r.employee_number) ? "selected" : ""}>
                      #${esc(r.employee_number)} · ${esc(r.job_role || "")} (${Math.round(Number(r.probability || 0) * 100)}%)
                    </option>`).join("")}
                </select>
              </label>` : ""}

            <button type="button" class="btn p full" id="rpGenerateBtn" style="margin-top:16px">${isAr ? "إنشاء وحفظ التقرير" : "Generate report"}</button>

            ${reportState.recent.length > 0 ? `
              <div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--border-subtle)">
                <div class="mut" style="font-weight:600;margin-bottom:8px">${isAr ? "التقارير الأخيرة" : "Recent"}</div>
                <div class="rp-recent-list">
                  ${reportState.recent.map((item, idx) => `
                    <button type="button" class="rp-recent-item" data-idx="${idx}">
                      <b>${esc(item.title)}</b>
                      <span class="mut">${esc(item.dateLabel)} · ${esc(item.author)}</span>
                    </button>`).join("")}
                </div>
              </div>` : ""}
          </div>
        </aside>

        <div class="rp-preview-col">
          <div class="rp-toolbar no-print">
            <button type="button" class="btn soft sm" id="rpPrintBtn">${isAr ? "طباعة / تنزيل PDF" : "Download PDF"}</button>
            <button type="button" class="btn soft sm" id="rpCsvBtn">${isAr ? "تصدير جدول CSV" : "Export CSV"}</button>
          </div>

          <article class="c rp-sheet">
            <div class="rp-sheet-meta mut">${esc(activeReport.scopeTag)} · ${esc(activeReport.dateLabel)}</div>
            <h2 class="rp-sheet-title" dir="auto">${esc(activeReport.title)}</h2>

            <div class="rp-summary-head">
              <strong>${isAr ? "الملخص التنفيذي" : "Summary"}</strong>
              <span class="bd" style="background:var(--brand-soft);color:var(--brand-ink)">${isAr ? "تحليل مباشر للبيانات" : "Data-driven summary"}</span>
            </div>
            <p class="rp-summary-text">${esc(activeReport.summaryText)}</p>

            <div class="rp-kpi-strip">
              ${activeReport.metrics.map((m) => `
                <div class="rp-kpi-item">
                  <div class="mut">${esc(m.label)}</div>
                  <div class="rp-kpi-num num-tabular" style="${m.tone ? `color:${m.tone}` : ""}">${esc(m.value)}</div>
                </div>`).join("")}
            </div>

            ${activeReport.recommendations.length > 0 ? `
              <div class="rp-rec-block">
                <h3 class="h" style="margin-bottom:10px">${isAr ? "أبرز عوامل الخطر والإجراءات المقترحة" : "Top risk drivers & recommended actions"}</h3>
                <div class="rp-rec-list">
                  ${activeReport.recommendations.map((rec) => `
                    <div class="rp-rec-row">
                      <div>
                        <b>${esc(rec.feature)}</b>
                        <div class="mut">${esc(rec.action)}</div>
                      </div>
                      <span class="bd num-tabular" style="background:var(--surface-3);color:var(--ink-soft)">${rec.count} ${isAr ? "موظف" : "employees"}</span>
                    </div>`).join("")}
                </div>
              </div>` : ""}

            ${activeReport.topRows.length > 0 && activeReport.scope !== "employee" ? `
              <div class="rp-rec-block">
                <h3 class="h" style="margin-bottom:10px">${isAr ? "أعلى الموظفين خطورة في هذا النطاق" : "Highest-risk employees in scope"}</h3>
                <div style="overflow-x:auto">
                  <table class="t">
                    <thead><tr><th>${isAr ? "الموظف" : "Employee"}</th><th>${isAr ? "القسم" : "Department"}</th><th>${isAr ? "أهم سبب" : "Primary driver"}</th><th>${isAr ? "الخطر" : "Risk"}</th></tr></thead>
                    <tbody>
                      ${activeReport.topRows.map((r) => `
                        <tr>
                          <td><b class="num-tabular">#${esc(r.employee_number)}</b><div class="mut">${esc(r.job_role || "")}</div></td>
                          <td>${esc(tDeptName(r.department || ""))}</td>
                          <td>${esc((dict.features && dict.features[r.top_driver]) || r.top_driver || "")}</td>
                          <td><span class="bd num-tabular" style="${r.risk_tier === "High" ? "background:var(--danger-bg);color:var(--danger-ink)" : "background:var(--warn-bg);color:var(--warn-ink)"}">${Math.round(Number(r.probability || 0) * 100)}%</span></td>
                        </tr>`).join("")}
                    </tbody>
                  </table>
                </div>
              </div>` : ""}
          </article>
        </div>
      </div>`;

    container.querySelectorAll(".rp-scope-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        reportState.scope = btn.getAttribute("data-scope") || "company";
        renderReportsTab(appCtx);
      });
    });

    const deptSel = document.getElementById("rpDeptSelect");
    if (deptSel) {
      deptSel.addEventListener("change", () => {
        reportState.department = deptSel.value;
        renderReportsTab(appCtx);
      });
    }

    const empSel = document.getElementById("rpEmpSelect");
    if (empSel) {
      empSel.addEventListener("change", () => {
        reportState.employeeNumber = empSel.value;
        renderReportsTab(appCtx);
      });
    }

    const genBtn = document.getElementById("rpGenerateBtn");
    if (genBtn) {
      genBtn.addEventListener("click", () => {
        const snap = {
          scope: reportState.scope,
          department: reportState.department,
          employeeNumber: reportState.employeeNumber,
          title: activeReport.title,
          dateLabel: activeReport.dateLabel,
          author: authorName,
        };
        reportState.recent = [snap, ...reportState.recent.filter((x) => x.title !== snap.title)].slice(0, 5);
        renderReportsTab(appCtx);
      });
    }

    container.querySelectorAll(".rp-recent-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = reportState.recent[Number(btn.getAttribute("data-idx"))];
        if (!item) return;
        reportState.scope = item.scope;
        reportState.department = item.department;
        reportState.employeeNumber = item.employeeNumber;
        renderReportsTab(appCtx);
      });
    });

    const printBtn = document.getElementById("rpPrintBtn");
    if (printBtn) printBtn.addEventListener("click", () => window.print());
    const csvBtn = document.getElementById("rpCsvBtn");
    if (csvBtn) csvBtn.addEventListener("click", () => appCtx.exportBatchReport());
  }

  async function renderRetrainTab(appCtx) {
    const container = document.getElementById("modelRetrainSection");
    if (!container) return;
    const lang = appCtx.getLang();
    const isAr = lang === "ar";
    const session = appCtx.getSession();
    const ws = session.workspace;

    if (!session.authenticated || session.user.role !== "hr") {
      container.innerHTML = "";
      return;
    }
    if (ws && ws.is_demo === 1) {
      container.innerHTML = `
        <div class="c">
          <h2 class="h">${isAr ? "مساحة الديمو محمية" : "Demo Workspace Protected"}</h2>
          <p class="mut">${isAr ? "لا يمكن استبدال نموذج مساحة الديمو (Nile Foods). لإعادة تدريب نموذج على بياناتك الخاصة، أنشئ مساحة عمل مجانية في 4 خطوات." : "The shared Nile Foods demo model is read-only. Create your own company workspace via Onboarding to train on your CSV."}</p>
          <a href="#/onboarding?plan=pro" class="btn p sm">${isAr ? "إنشاء مساحة شركتك" : "Create Company Workspace"}</a>
        </div>`;
      return;
    }
    if (ws && ws.plan === "starter") {
      container.innerHTML = starterLockCard(lang, "Custom Model Retraining", "إعادة تدريب نموذج مخصص للشركة");
      return;
    }

    container.innerHTML = `
      <div class="c">
        <h2 class="h">${isAr ? "رفع بيانات جديدة وإعادة تدريب النموذج" : "Upload New HR CSV & Retrain Workspace Model"}</h2>
        <p class="mut">${isAr ? "ارفع ملف CSV يحتوي على 30 صفاً فأكثر وحدد عمود المغادرة لإعادة بناء نموذج التنبؤ." : "Upload an updated CSV (30+ rows) and specify your target column to retrain your company model in-place."}</p>
        <form id="hrRetrainForm" class="onb-form-grid">
          <label class="fld-block"><span class="fl-lbl">${isAr ? "ملف CSV" : "CSV file"}</span><input class="in full" type="file" id="rtFile" accept=".csv" required style="padding-top:8px" /></label>
          <label class="fld-block"><span class="fl-lbl">${isAr ? "عمود المغادرة" : "Target column"}</span><input class="in full" id="rtTarget" value="${esc(ws.target_col || "Attrition")}" required /></label>
          <label class="fld-block"><span class="fl-lbl">${isAr ? "قيمة المغادرة" : "Positive value"}</span><input class="in full" id="rtPos" value="${esc(ws.positive_value || "Yes")}" required /></label>
          <label class="fld-block"><span class="fl-lbl">${isAr ? "عمود رقم الموظف (اختياري)" : "ID column (optional)"}</span><input class="in full" id="rtId" value="${esc(ws.id_col || "")}" /></label>
          <div class="onb-span-full">
            <div class="error-banner" id="rtErr"></div>
            <div id="rtOk" class="success-banner" style="display:none"></div>
            <button type="submit" class="btn p" style="margin-top:10px">${isAr ? "إعادة التدريب الآن" : "Retrain Model"}</button>
          </div>
        </form>
      </div>`;

    document.getElementById("hrRetrainForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      window.RetainSaasViews.showBanner("rtErr", "");
      const okEl = document.getElementById("rtOk");
      okEl.style.display = "none";
      const f = document.getElementById("rtFile").files[0];
      if (!f) return;
      const fd = new FormData();
      fd.append("file", f);
      fd.append("target_col", document.getElementById("rtTarget").value.trim());
      fd.append("positive_value", document.getElementById("rtPos").value.trim());
      fd.append("id_col", document.getElementById("rtId").value.trim());
      fd.append("column_mapping_json", JSON.stringify(ws.column_mapping || {}));

      const res = await fetch("/api/workspace/retrain", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        window.RetainSaasViews.showBanner("rtErr", data.detail || "Retrain failed");
        return;
      }
      await appCtx.refreshSession();
      await appCtx.reloadWorkspaceData();
      okEl.textContent = isAr ? "تم إعادة تدريب نموذج الشركة وتحديث اللوحات بنجاح." : "Workspace model retrained and dashboards updated.";
      okEl.style.display = "block";
    });
  }

  return {
    loadSchemaAndRenderPredictor,
    renderEmployeesTab,
    renderSurveysTab,
    renderRequestsTab,
    renderRetrainTab,
    renderReportsTab,
  };
})();
