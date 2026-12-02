const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");

const portalRoot = path.resolve(__dirname, "..");
const supabaseOrigin = "https://xnrljkkszoimegfivlya.supabase.co";

function base64Url(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function createSession(role = "worker") {
  const now = Math.floor(Date.now() / 1000);
  const user = {
    id: "00000000-0000-4000-8000-000000000095",
    aud: "authenticated",
    role: "authenticated",
    email: role === "admin" ? "zeth@johngordonconstruction.com" : "schedule-style-test@johngordonconstruction.com",
    user_metadata: { display_name: role === "admin" ? "Zeth Hummel" : "Schedule Style Test" }
  };
  const token = [
    base64Url({ alg: "HS256", typ: "JWT" }),
    base64Url({ aud: "authenticated", exp: now + 3600, iat: now, role: "authenticated", sub: user.id, email: user.email }),
    "schedule-style-test-signature"
  ].join(".");
  return {
    user,
    auth: {
      access_token: token,
      refresh_token: "schedule-style-test-refresh",
      expires_at: now + 3600,
      expires_in: 3600,
      token_type: "bearer",
      user
    }
  };
}

function localDateValue(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

async function installState(page, role = "worker") {
  const state = createSession(role);
  const displayName = role === "admin" ? "Zeth Hummel" : "Schedule Style Test";
  const workerKey = displayName.toLowerCase();
  const profile = {
    id: state.user.id,
    email: state.user.email,
    display_name: displayName,
    worker_key: workerKey,
    role,
    approved: true,
    account_status: "approved"
  };
  const worker = {
    id: "schedule-worker",
    profile_id: state.user.id,
    display_name: displayName,
    worker_key: workerKey,
    approved: true
  };
  const eventDate = localDateValue();
  const event = {
    id: "schedule-event",
    event_type: "work",
    event_date: eventDate,
    start_time: "07:00:00",
    end_time: "15:30:00",
    title: "Cornwall Courthouse access panel installation",
    job_number: "26090",
    job_name: "Cornwall Courthouse",
    location: "Cornwall, Ontario",
    notes: "Meet at the site trailer.",
    employee_keys: [workerKey],
    employee_names: [displayName],
    employee_emails: [state.user.email],
    created_by: state.user.id,
    google_sync_status: "synced"
  };
  const vacation = {
    id: "schedule-vacation",
    worker_name: workerKey,
    worker_display_name: displayName,
    start_date: eventDate,
    end_date: eventDate,
    status: "approved",
    google_sync_status: "synced"
  };

  await page.addInitScript(({ state, ref, role, workerKey, displayName }) => {
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(state.auth));
    localStorage.setItem("currentWorker", workerKey);
    localStorage.setItem("currentWorkerDisplay", displayName);
    localStorage.setItem("currentUserEmail", state.user.email);
    localStorage.setItem("currentUserRole", role);
    localStorage.setItem("currentAccountStatus", "approved");
    localStorage.setItem("jgcStayLoggedIn", "true");
    sessionStorage.setItem("jgcActiveSession", "true");
  }, { state, ref: "xnrljkkszoimegfivlya", role, workerKey, displayName });

  await page.route(`${supabaseOrigin}/**`, async (route) => {
    const requestUrl = new URL(route.request().url());
    const accept = String(route.request().headers().accept || "");
    if (requestUrl.pathname.startsWith("/auth/v1/user")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state.user) });
      return;
    }
    if (requestUrl.pathname.startsWith("/auth/v1/token")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(state.auth) });
      return;
    }
    if (requestUrl.pathname.includes("/rest/v1/rpc/")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: requestUrl.pathname.includes("admin") ? "true" : "[]" });
      return;
    }

    const table = requestUrl.pathname.split("/rest/v1/")[1] || "";
    const rowsByTable = {
      schedule_events: [event],
      vacation_requests: [vacation],
      work_order_labour_workers: [worker],
      employee_feature_access: [{ worker_id: worker.id, feature_key: "schedule", enabled: true }],
      profiles: [profile],
      accounts: [profile],
      jobs: [{
        id: "job-26090",
        job_number: "26090",
        job_name: "Cornwall Courthouse",
        customer: "Elco Electric",
        address: "Cornwall, Ontario",
        project_manager: "Zeth Hummel",
        start_date: eventDate,
        target_end_date: eventDate,
        active: true
      }],
      equipment_vehicles: [{ id: "vehicle-1", name: "White F-150", identification_number: "BD48405", equipment_type: "Vehicle", operator_name: displayName, is_active: true }]
    };
    if (Object.prototype.hasOwnProperty.call(rowsByTable, table)) {
      const rows = rowsByTable[table];
      const body = accept.includes("vnd.pgrst.object") ? (rows[0] || null) : rows;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.route("https://script.google.com/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"success":true}' }));
  await page.route("https://script.googleusercontent.com/**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"success":true}' }));
}


test("a saved November 24 event can be extended, reopened from its middle day and shortened", async ({ page }) => {
  await installState(page, "admin");
  const user = createSession("admin").user;
  let saved = {
    id: "nov-24", event_type: "general", event_date: "2026-11-24", title: "Site coordination",
    start_time: "08:00:00", end_time: "16:00:00", created_by: user.id, notes: "Meet at the trailer",
    employee_keys: ["zeth hummel"], employee_names: ["Zeth Hummel"], employee_emails: [user.email]
  };
  const writes = [];
  await page.route(supabaseOrigin + "/rest/v1/schedule_events**", async (route) => {
    const request = route.request();
    if (request.method() === "PATCH") {
      expect(new URL(request.url()).searchParams.get("id")).toBe("eq.nov-24");
      const patch = request.postDataJSON();
      writes.push(patch);
      saved = { ...saved, ...patch };
    } else {
      expect(request.method()).toBe("GET");
    }
    await route.fulfill({ json: request.method() === "PATCH" ? saved : [saved] });
  });
  async function openNovember() {
    await page.goto("/admin.html?tab=summary");
    await page.waitForFunction(() => adminDataLoaded === true);
    await page.evaluate(() => {
      syncJgcScheduleEventToGoogle = async () => ({ ok: true });
      adminScheduleMonth = makeAdminScheduleDate("2026-11-01");
      renderAdminScheduleCalendar();
    });
  }
  const entries = page.locator("#adminScheduleCalendar .admin-schedule-event-button").filter({ hasText: "Site coordination" });
  await openNovember();
  await expect(entries).toHaveCount(1);
  await entries.first().click();
  await page.locator("#adminScheduleDetailsEdit").click();
  await expect(page.getByLabel("Start date", { exact: true })).toHaveValue("2026-11-24");
  const end = page.getByLabel("End date (optional)", { exact: true });
  await end.fill("2026-11-23");
  await page.locator("#adminScheduleSaveButton").click();
  await expect(page.locator("#adminScheduleStatus")).toContainText("on or after");
  expect(writes).toHaveLength(0);
  await end.fill("2026-11-26");
  await page.locator("#adminScheduleSaveButton").click();
  await expect(page.locator("#adminScheduleModal")).toBeHidden();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ event_date: "2026-11-24", end_date: "2026-11-26", employee_names: ["Zeth Hummel"], notes: "Meet at the trailer" });
  await openNovember();
  await expect(entries).toHaveCount(3);
  expect(await entries.evaluateAll((buttons) => buttons.map((button) => button.closest(".admin-schedule-day").querySelector(".admin-schedule-day-number").textContent))).toEqual(["24", "25", "26"]);
  await entries.nth(1).click();
  await expect(page.locator("#adminScheduleDetailsDate")).toContainText("November 26");
  await page.locator("#adminScheduleDetailsEdit").click();
  await expect(end).toHaveValue("2026-11-26");
  await end.fill("");
  await page.locator("#adminScheduleSaveButton").click();
  await expect(entries).toHaveCount(1);
  expect(writes).toHaveLength(2);
  expect(writes[1].end_date).toBeNull();
});

test("the employee calendar and home agenda include an ongoing event once across month and year boundaries", async ({ page }) => {
  await installState(page);
  const today = new Date();
  const offset = (days) => localDateValue(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days));
  const event = {
    id: "ongoing", title: "Tagged crew booking", event_type: "training", event_date: offset(-2), end_date: offset(2),
    employee_keys: ["schedule style test"], employee_names: ["Schedule Style Test"],
    employee_emails: [createSession().user.email], start_time: "08:00", end_time: "16:00"
  };
  const filters = [];
  await page.route(supabaseOrigin + "/rest/v1/schedule_events**", async (route) => {
    filters.push(new URL(route.request().url()).searchParams.get("or"));
    await route.fulfill({ json: [event] });
  });
  await page.goto("/schedule.html");
  await expect(page.locator("#scheduleAgenda")).toContainText(event.title);
  const agenda = await page.evaluate(() => buildScheduleAgendaItems().filter((item) => item.id === "ongoing"));
  expect(agenda).toHaveLength(1);
  expect(agenda[0].date).toBe(offset(0));
  expect(await page.evaluate(() => {
    const event = { event_date: "2026-12-31", end_date: "2027-01-02" };
    return ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"].map((date) => eventTouchesDate(event, date));
  })).toEqual([false, true, true, true, false]);
  await page.goto("/home.html");
  await expect.poll(() => filters.some((filter) => filter?.includes("end_date.gte." + offset(0)))).toBe(true);
  const home = await page.evaluate((event) => buildHomeAgendaItems([event], []).filter((item) => item.id === event.id), event);
  expect(home).toHaveLength(1);
  expect(home[0].date).toBe(offset(0));
});

for (const entry of ["employee schedule", "home"]) {
  test("a new multi-day booking saves once from " + entry + " on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installState(page);
    const writes = [];
    await page.route(supabaseOrigin + "/rest/v1/schedule_events**", async (route) => {
      if (route.request().method() === "POST") {
        const record = route.request().postDataJSON();
        writes.push(record);
        await route.fulfill({ status: 201, json: { ...record, id: "crew-training" } });
      } else {
        await route.fulfill({ json: [] });
      }
    });
    const home = entry === "home";
    await page.goto(home ? "/home.html" : "/schedule.html");
    await page.evaluate(() => { syncJgcScheduleEventToGoogle = async () => ({ ok: true }); });
    if (home) await page.evaluate(() => openHomeScheduleModal());
    else await page.getByRole("button", { name: "+ New event", exact: true }).click();
    const start = page.getByLabel("Start date", { exact: true });
    const end = page.getByLabel("End date (optional)", { exact: true });
    await expect(start).not.toHaveValue("");
    await start.fill("2026-12-31");
    await end.fill("2027-01-02");
    await expect(end).toHaveAttribute("min", "2026-12-31");
    await page.locator(home ? "#homeScheduleItemTitle" : "#eventTitle").fill("Holiday site access");
    await page.locator(home ? "#homeScheduleModal" : "#scheduleForm").getByRole("button", { name: home ? "Save Event" : "Save Schedule", exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0]).toMatchObject({ title: "Holiday site access", event_date: "2026-12-31", end_date: "2027-01-02" });
  });
}

for (const calendar of [
  { name: "Summary Calendar", role: "admin", url: "/admin.html?tab=summary", controls: ".admin-schedule-controls", title: "#adminScheduleTitle", grid: "#adminScheduleCalendar" },
  { name: "full calendar", role: "worker", url: "/schedule.html", controls: ".calendar-controls", title: "#calendarTitle", grid: "#scheduleCalendar" }
]) {
  test(`${calendar.name} Today returns from either direction and follows the local date across New Year`, async ({ page }) => {
    await installState(page, calendar.role);
    await page.goto(calendar.url);
    const title = page.locator(calendar.title);
    await expect(title).toHaveText(/\d{4}/);
    if (calendar.role === "admin") {
      await page.waitForFunction(() => adminDataLoaded === true);
    } else {
      await page.getByRole("button", { name: "+ New event", exact: true }).click();
      await page.locator("#eventTitle").fill("Unfinished site visit");
      await page.locator("#eventDate").fill("2026-12-14");
      await page.locator("#eventEndDate").fill("2026-12-16");
      await page.keyboard.press("Escape");
      await expect(page.locator("#scheduleForm")).toBeHidden();
    }

    const controls = page.locator(calendar.controls);
    const today = controls.getByRole("button", { name: "Today", exact: true });
    const currentDate = page.locator(calendar.grid).locator('[aria-current="date"]');
    await page.clock.setFixedTime(new Date(2026, 11, 31, 12));
    await today.click();
    await expect(title).toHaveText("December 2026");
    await expect(currentDate).toContainText("31");
    for (const [direction, expectedMonth] of [["Previous", "November 2026"], ["Next", "January 2027"]]) {
      await controls.getByRole("button", { name: direction, exact: true }).click();
      await expect(title).toHaveText(expectedMonth);
      await expect(currentDate).toHaveCount(0);
      await today.focus();
      await today.press("Enter");
      await expect(title).toHaveText("December 2026");
      await expect(today).toBeFocused();
    }

    await page.clock.setFixedTime(new Date(2027, 0, 1, 12));
    await today.click();
    await expect(title).toHaveText("January 2027");
    await expect(currentDate.locator('[class$="day-number"]')).toHaveText("1");
    if (calendar.role === "admin") {
      await expect(page.locator("#adminScheduleModal")).toBeHidden();
    } else {
      await expect(page.locator("#eventTitle")).toHaveValue("Unfinished site visit");
      await expect(page.locator("#eventDate")).toHaveValue("2026-12-14");
      await expect(page.locator("#eventEndDate")).toHaveValue("2026-12-16");
    }
  });
}

async function contrastRatio(page, selector) {
  return page.locator(selector).first().evaluate((element) => {
    function parse(value) {
      return (String(value).match(/[\d.]+/g) || []).slice(0, 4).map(Number);
    }
    function backgroundFor(node) {
      let current = node;
      while (current) {
        const parsed = parse(getComputedStyle(current).backgroundColor);
        if (parsed.length >= 3 && (parsed.length < 4 || parsed[3] > 0)) return parsed;
        current = current.parentElement;
      }
      return [255, 255, 255];
    }
    function luminance(rgb) {
      const values = rgb.slice(0, 3).map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.03928 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
      });
      return (0.2126 * values[0]) + (0.7152 * values[1]) + (0.0722 * values[2]);
    }
    const foreground = luminance(parse(getComputedStyle(element).color));
    const background = luminance(backgroundFor(element));
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
}

test("Schedule family uses one token-only shared visual source", async () => {
  const pageSource = fs.readFileSync(path.join(portalRoot, "schedule.html"), "utf8");
  const featureCss = fs.readFileSync(path.join(portalRoot, "schedule-design-system.css"), "utf8");
  const adminSource = fs.readFileSync(path.join(portalRoot, "admin.html"), "utf8");
  const adminCss = fs.readFileSync(path.join(portalRoot, "admin.css"), "utf8");
  const serviceWorker = fs.readFileSync(path.join(portalRoot, "service-worker.js"), "utf8");

  expect(pageSource).not.toMatch(/<style\b/i);
  expect(pageSource).not.toMatch(/\sstyle\s*=/i);
  expect(pageSource).not.toContain("styles.css");
  expect(pageSource).toContain('jgc-design-system.css?v=14');
  expect(pageSource).toContain('schedule-design-system.css?v=10');
  expect(pageSource).toContain('id="scheduleAgenda"');
  expect(pageSource).toMatch(/<body\b[^>]*\bjgc-system-page\b/i);
  expect(featureCss, "Schedule-only CSS must use centralized design tokens instead of page colours").not.toMatch(/#[0-9a-f]{3,8}|rgba?\(/i);

  expect(adminSource).toContain('admin.css?v=19');
  expect(adminSource).toContain('schedule-design-system.css?v=10');
  expect(adminSource).toContain('class="admin-schedule-calendar-scroll"');
  expect(adminSource).toContain("admin-schedule-day-events");
  expect(adminSource).toContain("admin-schedule-vehicle-hint");
  expect(adminSource).not.toMatch(/adminSchedule[^>]*style=/i);
  expect(adminCss).not.toContain(".admin-schedule-summary");
  expect(adminCss).not.toContain(".admin-schedule-modal-backdrop");
  expect(serviceWorker).toMatch(/const JGC_RELEASE_ID = "\d+";/);
  expect(serviceWorker).toContain('"./admin.css?v=19"');
  expect(serviceWorker).toContain('"./schedule-design-system.css?v=10"');
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "phone", width: 390, height: 844 }
]) {
  test(`populated employee Schedule stays readable and contained on ${viewport.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await installState(page, "worker");
    await page.goto("/schedule.html", { waitUntil: "domcontentloaded" });

    await expect(page.locator(".calendar-head")).toHaveCount(7);
    await expect(page.locator(".day-item.work")).toHaveCount(1);
    await expect(page.locator(".day-item.vacation")).toHaveCount(1);
    await expect(page.locator(".detail-item")).toHaveCount(2);
    await expect(page.locator("#jobSelect option")).toHaveCount(2);
    await expect(page.locator("#vehicleSelect option")).toHaveCount(2);

    const dimensions = await page.evaluate(() => {
      const calendarWrap = document.querySelector(".schedule-calendar-scroll");
      const panel = document.querySelector("#scheduleForm");
      const firstButton = document.querySelector(".calendar-controls .jgc-button");
      const fieldOverflows = Array.from(panel.querySelectorAll("input, select, textarea")).filter((field) => {
        const fieldRect = field.getBoundingClientRect();
        const panelRect = panel.getBoundingClientRect();
        return fieldRect.width > 0 && (fieldRect.left < panelRect.left - 1 || fieldRect.right > panelRect.right + 1);
      }).map((field) => ({ id: field.id, type: field.type, left: field.getBoundingClientRect().left, right: field.getBoundingClientRect().right, panelLeft: panel.getBoundingClientRect().left, panelRight: panel.getBoundingClientRect().right }));
      return {
        bodyWidth: document.body.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
        layoutColumns: getComputedStyle(document.querySelector(".layout")).gridTemplateColumns,
        firstButtonHeight: firstButton ? firstButton.getBoundingClientRect().height : 0,
        calendarScrollable: calendarWrap.scrollWidth > calendarWrap.clientWidth,
        fieldOverflows
      };
    });

    expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
    expect(dimensions.fieldOverflows).toEqual([]);
    if (viewport.name === "phone") {
      expect(dimensions.layoutColumns.trim().split(/\s+/)).toHaveLength(1);
      await expect(page.locator("#scheduleAgenda")).toBeVisible();
      await expect(page.locator(".schedule-calendar-scroll")).toBeHidden();
      await expect(page.locator("#scheduleAgenda .admin-agenda-item")).toHaveCount(2);
      const firstAgendaButton = await page.locator("#scheduleAgenda button.admin-agenda-item").first().boundingBox();
      expect(firstAgendaButton.height).toBeGreaterThanOrEqual(44);
      const bottomNav = page.locator(".jgc-mobile-bottom-nav");
      await expect(bottomNav).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, Math.max(0, document.documentElement.scrollHeight / 2)));
      const navBox = await bottomNav.boundingBox();
      expect(Math.abs((navBox.y + navBox.height) - viewport.height)).toBeLessThanOrEqual(1);
    } else {
      expect(dimensions.layoutColumns.trim().split(/\s+/)).toHaveLength(2);
      expect(dimensions.firstButtonHeight).toBeGreaterThanOrEqual(44);
    }

    for (const selector of [".card", ".calendar-head", ".day-item.work", ".day-item.vacation", ".jgc-button"]) {
      expect(await contrastRatio(page, selector), `${selector} must meet normal-text contrast`).toBeGreaterThanOrEqual(4.5);
    }

    if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, { recursive: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, `schedule-${viewport.name}.png`),
        fullPage: true
      });
    }
    expect(errors).toEqual([]);
    await context.close();
  });
}

test("Employee Schedule fits all seven calendar columns in phone landscape", async ({ browser }) => {
  const viewport = { width: 844, height: 390 };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installState(page, "worker");
  await page.goto("/schedule.html", { waitUntil: "domcontentloaded" });

  await expect(page.locator(".schedule-calendar-scroll")).toBeVisible();
  await expect(page.locator("#scheduleAgenda")).toBeHidden();
  await expect(page.locator("#scheduleCalendar .calendar-head")).toHaveCount(7);

  const dimensions = await page.evaluate(() => {
    const wrapper = document.querySelector(".schedule-calendar-scroll");
    const calendar = document.getElementById("scheduleCalendar");
    const columnWidths = Array.from(calendar.querySelectorAll(".calendar-head")).map((head) => head.getBoundingClientRect().width);
    return {
      bodyWidth: document.body.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
      wrapperWidth: wrapper.clientWidth,
      wrapperScrollWidth: wrapper.scrollWidth,
      calendarWidth: calendar.getBoundingClientRect().width,
      minimumColumnWidth: Math.min(...columnWidths)
    };
  });

  expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  expect(dimensions.wrapperScrollWidth).toBeLessThanOrEqual(dimensions.wrapperWidth + 1);
  expect(dimensions.calendarWidth).toBeLessThanOrEqual(dimensions.wrapperWidth + 1);
  expect(dimensions.minimumColumnWidth).toBeGreaterThanOrEqual(70);
  if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
    fs.mkdirSync(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, "schedule-employee-landscape.png"),
      fullPage: true
    });
  }
  expect(errors).toEqual([]);
  await context.close();
});

test("Admin Schedule switches to its contained mobile agenda and modal", async ({ browser }) => {
  const viewport = { width: 390, height: 844 };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installState(page, "admin");
  await page.goto("/admin.html", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof window.renderAdminScheduleCalendar === "function");

  await expect(page.locator(".jgc-schedule-admin")).toBeVisible();
  await expect(page.locator("#adminScheduleAgenda")).toBeVisible();
  await expect(page.locator("#adminScheduleCalendar")).toBeHidden();
  await expect(page.locator("#adminScheduleAgenda .admin-agenda-item.job-start")).toBeVisible();
  await expect(page.locator("#adminScheduleAgenda .admin-agenda-item.job-target")).toBeVisible();

  await page.evaluate(() => {
    document.getElementById("adminScheduleModal").classList.add("open");
    document.getElementById("adminScheduleDate").value = new Date().toISOString().slice(0, 10);
  });
  await expect(page.locator("#adminScheduleModal")).toBeVisible();
  await expect(page.locator("#adminScheduleModal .jgc-schedule-modal")).toBeVisible();

  const dimensions = await page.evaluate(() => {
    const modal = document.querySelector("#adminScheduleModal .jgc-schedule-modal");
    const modalRect = modal.getBoundingClientRect();
    return {
      bodyWidth: document.body.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
      modalLeft: modalRect.left,
      modalRight: modalRect.right,
      modalColumns: getComputedStyle(document.querySelector(".admin-schedule-form-grid")).gridTemplateColumns,
      controlHeight: document.getElementById("adminScheduleSaveButton").getBoundingClientRect().height
    };
  });
  expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  expect(dimensions.modalLeft).toBeGreaterThanOrEqual(0);
  expect(dimensions.modalRight).toBeLessThanOrEqual(viewport.width + 1);
  expect(dimensions.modalColumns.trim().split(/\s+/)).toHaveLength(1);
  expect(dimensions.controlHeight).toBeGreaterThanOrEqual(44);
  expect(await contrastRatio(page, "#adminScheduleModal .jgc-schedule-modal")).toBeGreaterThanOrEqual(4.5);

  if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
    fs.mkdirSync(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, "schedule-admin-phone.png"),
      fullPage: true
    });
  }

  expect(errors).toEqual([]);
  await context.close();
});

test("Admin Schedule fits all seven calendar columns in phone landscape", async ({ browser }) => {
  const viewport = { width: 844, height: 390 };
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installState(page, "admin");
  await page.goto("/admin.html", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof window.renderAdminScheduleCalendar === "function");

  await expect(page.locator("#adminScheduleCalendar")).toBeVisible();
  await expect(page.locator("#adminScheduleAgenda")).toBeHidden();
  await expect(page.locator("#adminScheduleCalendar .admin-schedule-head")).toHaveCount(7);
  // Each day shows two items plus "+N". Today's booked event and vacation come first,
  // so the job start and target milestones are listed in the "+2" panel.
  const more = page.locator("#adminScheduleCalendar .admin-schedule-more");
  await expect(more).toHaveText("+2");
  // The panel closes on scroll or re-render, so let data loading and scrolling settle before opening it.
  await page.waitForLoadState("networkidle");
  await more.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await more.click();
  await expect(page.locator("#adminScheduleOverflow .admin-job-milestone")).toHaveCount(2);
  await page.locator("#adminScheduleOverflow .admin-schedule-overflow-close").click();
  await expect(page.locator("#adminScheduleOverflow")).toHaveCount(0);

  // The Admin calendar is now a resizable Summary dashboard widget, so columns are narrower than the
  // old full-width calendar; each day must still be a comfortable 44px tap target.
  const minimumAdminColumnWidth = 44;
  const dimensions = await page.evaluate(() => {
    const wrapper = document.querySelector(".admin-schedule-calendar-scroll");
    const calendar = document.getElementById("adminScheduleCalendar");
    const columnWidths = Array.from(calendar.querySelectorAll(".admin-schedule-head")).map((head) => head.getBoundingClientRect().width);
    return {
      bodyWidth: document.body.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
      wrapperWidth: wrapper.clientWidth,
      wrapperScrollWidth: wrapper.scrollWidth,
      calendarWidth: calendar.getBoundingClientRect().width,
      minimumColumnWidth: Math.min(...columnWidths)
    };
  });

  expect(dimensions.bodyWidth).toBeLessThanOrEqual(dimensions.viewportWidth + 1);
  expect(dimensions.wrapperScrollWidth).toBeLessThanOrEqual(dimensions.wrapperWidth + 1);
  expect(dimensions.calendarWidth).toBeLessThanOrEqual(dimensions.wrapperWidth + 1);
  expect(dimensions.minimumColumnWidth).toBeGreaterThanOrEqual(minimumAdminColumnWidth);
  if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
    fs.mkdirSync(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, "schedule-admin-landscape.png"),
      fullPage: true
    });
  }
  expect(errors).toEqual([]);
  await context.close();
});

async function openCalendarEditor(page, theme = "light") {
  await installState(page, "admin");
  await page.addInitScript(({ theme, userId }) => {
    localStorage.setItem("jgcPortalTheme", theme);
    localStorage.setItem("jgcPortalTheme:" + userId, theme);
  }, { theme, userId: createSession("admin").user.id });
  await page.goto("/admin.html?tab=summary", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => adminDataLoaded === true);
  await page.evaluate((theme) => applyJgcTheme(theme), theme);
  await page.evaluate(() => openAdminScheduleModal(new Date().getFullYear() + "-09-14"));
}

for (const theme of ["light", "dark"]) {
  test(`event editor fits a laptop without internal scrolling in ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await openCalendarEditor(page, theme);
    await expect(page.getByRole("dialog", { name: "New event", exact: true })).toBeVisible();
    const geometry = await page.locator("#adminScheduleModal .jgc-schedule-modal").evaluate((element) => ({
      top: element.getBoundingClientRect().top,
      bottom: element.getBoundingClientRect().bottom,
      width: element.getBoundingClientRect().width,
      height: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflow: getComputedStyle(element).overflowY,
      titleTop: document.getElementById("adminScheduleItemTitle").getBoundingClientRect().top,
      jobTop: document.getElementById("adminScheduleJob").getBoundingClientRect().top
    }));
    expect(geometry.width).toBeGreaterThan(1000);
    expect(geometry.bottom).toBeLessThan(768);
    expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.height + 1);
    expect(geometry.overflow).toBe("visible");
    expect(geometry.titleTop).toBeLessThan(geometry.jobTop);
    expect(await page.evaluate(() => {
      const settings = document.getElementById("jgcAppearanceSettingsButton").getBoundingClientRect();
      return !!document.elementFromPoint(settings.x + settings.width / 2, settings.y + settings.height / 2)?.closest("#adminScheduleModal");
    })).toBe(true);
    for (const selector of ["#adminScheduleModal .jgc-schedule-modal", "#adminScheduleModalDate", "#adminScheduleTitleLabel", "#adminScheduleItemTitle", "#adminScheduleStartTimeButton", "#adminScheduleSaveButton"]) {
      expect(await contrastRatio(page, selector), selector).toBeGreaterThanOrEqual(4.5);
    }
    await page.locator("#adminScheduleStartTimeButton").click();
    await expect(page.locator("#adminScheduleStartTimePicker .schedule-time-minute button")).toHaveText(["00", "15", "30", "45"]);
    const period = page.locator("#adminScheduleStartTimePicker .schedule-time-period button");
    await expect(period).toHaveText(["AM", "PM"]);
    expect((await period.nth(0).boundingBox()).y).toBeLessThan((await period.nth(1).boundingBox()).y);
    expect(await contrastRatio(page, '#adminScheduleStartTimePicker button[aria-pressed="true"]')).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: path.join(portalRoot, "smoke-tests/screenshots", `calendar-editor-${theme}.png`) });
    await page.keyboard.press("Escape");
    await expect(page.locator("#adminScheduleStartTimePicker")).toBeHidden();
    await expect(page.locator("#adminScheduleModal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#adminScheduleModal")).toBeHidden();
  });
}

test("keyboard opening shows details before Edit and background clicks do not discard edits", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await installState(page, "admin");
  await page.goto("/admin.html", { waitUntil: "domcontentloaded" });
  const entry = page.locator("#adminScheduleCalendar .admin-schedule-event-button").first();
  await expect(entry).toContainText("Cornwall Courthouse access panel installation — Cornwall Courthouse");
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#adminScheduleDetailsTitle")).toHaveText("Cornwall Courthouse access panel installation");
  await expect(page.locator("#adminScheduleModal")).toBeHidden();
  await page.locator("#adminScheduleDetailsEdit").click();
  await expect(page.locator("#adminScheduleDetailsModal")).toBeHidden();
  await expect(page.locator("#adminScheduleModalTitle")).toHaveText("Edit event");
  await expect(page.locator("#adminScheduleItemTitle")).toHaveValue("Cornwall Courthouse access panel installation");
  await page.locator("#adminScheduleItemTitle").fill("Start-up meeting");
  await page.mouse.click(2, 2);
  await expect(page.locator("#adminScheduleModal")).toBeVisible();
  await expect(page.locator("#adminScheduleItemTitle")).toHaveValue("Start-up meeting");
  await page.getByRole("button", { name: "Close event", exact: true }).click();
  await expect(page.locator("#adminScheduleModal")).toBeHidden();
  await expect(entry).toBeFocused();
  expect((await entry.boundingBox()).height).toBeLessThanOrEqual(39);
  await page.locator(".jgc-schedule-admin").screenshot({ path: path.join(portalRoot, "smoke-tests/screenshots/calendar-month.png") });
});

for (const theme of ["light", "dark"]) {
  for (const width of [390, 1440]) {
    test(`event details show saved notes without writing at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await installState(page, "admin");
      await page.addInitScript(({ theme, userId }) => {
        localStorage.setItem("jgcPortalTheme", theme);
        localStorage.setItem("jgcPortalTheme:" + userId, theme);
      }, { theme, userId: createSession("admin").user.id });
      await page.goto("/admin.html?tab=summary");
      await page.waitForFunction(() => adminDataLoaded === true);
      const notes = 'Meet at the site trailer.\nBring the drawings & PPE.\n<script>window.unexpectedEventScript = true</script>';
      await page.evaluate(({ theme, notes }) => {
        applyJgcTheme(theme);
        scheduleEvents[0].notes = notes;
        scheduleEvents[0].location = "1019 Larin Avenue, Cornwall";
      }, { theme, notes });
      const writes = [];
      page.on("request", (request) => {
        // Theme preferences and routine dashboard notices save independently of the event viewer.
        const scheduleRequest = /\/rest\/v1\/(schedule_events|equipment_maintenance_logs|announcements)(\?|$)|script\.google/.test(request.url());
        if (scheduleRequest && ["POST", "PATCH", "DELETE", "PUT"].includes(request.method())) writes.push(request.url());
      });
      const entry = page.locator(width === 390 ? "#adminScheduleAgenda .admin-agenda-item.work" : "#adminScheduleCalendar .admin-schedule-event-button").first();
      await entry.click();
      const modal = page.locator("#adminScheduleDetailsModal");
      await expect(modal).toBeVisible();
      await expect(page.locator("#adminScheduleModal")).toBeHidden();
      await expect(modal.locator("input, textarea, select")).toHaveCount(0);
      await expect(modal.getByRole("button", { name: /Save/ })).toHaveCount(0);
      await expect(modal.locator(".schedule-event-notes p")).toHaveText(notes);
      for (const value of ["7:00 AM – 3:30 PM", "Work", "26090 · Cornwall Courthouse", "1019 Larin Avenue, Cornwall", "Zeth Hummel"]) {
        await expect(modal.locator(".schedule-event-facts")).toContainText(value);
      }
      expect(await page.evaluate(() => window.unexpectedEventScript)).toBeUndefined();
      const geometry = await modal.locator("section").first().evaluate((element) => ({
        left: element.getBoundingClientRect().left,
        right: element.getBoundingClientRect().right,
        width: element.clientWidth,
        scrollWidth: element.scrollWidth
      }));
      expect(geometry.left).toBeGreaterThanOrEqual(0);
      expect(geometry.right).toBeLessThanOrEqual(width);
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
      for (const selector of ["#adminScheduleDetailsTitle", "#adminScheduleDetailsDate", ".schedule-event-facts dt", ".schedule-event-facts dd", ".schedule-event-notes p", "#adminScheduleDetailsEdit"]) {
        expect(await contrastRatio(page, selector), selector).toBeGreaterThanOrEqual(4.5);
      }
      await expect(page.locator("#adminScheduleDetailsTitle")).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(modal.getByRole("button", { name: "Close event details" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.locator("#adminScheduleDetailsEdit")).toBeFocused();
      await expect(page.locator("html")).toHaveAttribute("data-jgc-theme", theme);
      if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, `event-details-${width}-${theme}.png`) });
      }
      await page.keyboard.press("Escape");
      await expect(modal).toBeHidden();
      await expect(entry).toBeFocused();
      expect(writes).toEqual([]);
    });
  }
}

test("event detail Edit preserves values, cancel discards changes and saving updates the next view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installState(page, "admin");
  await page.goto("/admin.html");
  await page.waitForFunction(() => adminDataLoaded === true);
  const entry = page.locator("#adminScheduleCalendar .admin-schedule-event-button").first();
  await entry.click();
  await page.locator("#adminScheduleDetailsEdit").click();
  await expect(page.locator("#adminScheduleNotes")).toHaveValue("Meet at the site trailer.");
  await page.locator("#adminScheduleNotes").fill("Do not save this");
  await page.locator("#adminScheduleModal").getByRole("button", { name: "Cancel", exact: true }).click();
  await entry.click();
  await expect(page.locator(".schedule-event-notes p")).toHaveText("Meet at the site trailer.");
  await page.locator("#adminScheduleDetailsEdit").click();
  const writes = [];
  await page.route(`${supabaseOrigin}/rest/v1/schedule_events**`, async (route) => {
    if (route.request().method() === "PATCH") {
      writes.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...writes.at(-1), id: "schedule-event" }) });
    } else await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.evaluate(() => { syncJgcScheduleEventToGoogle = async () => ({ ok: true }); });
  await page.locator("#adminScheduleNotes").fill("Meet at the south entrance.\nBring PPE.");
  await page.locator("#adminScheduleSaveButton").click();
  await expect(page.locator("#adminScheduleModal")).toBeHidden();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toEqual(expect.objectContaining({ title: "Cornwall Courthouse access panel installation", job_number: "26090", job_name: "Cornwall Courthouse", start_time: "07:00", end_time: "15:30", employee_names: ["Zeth Hummel"], notes: "Meet at the south entrance.\nBring PPE." }));
  await entry.click();
  await expect(page.locator(".schedule-event-notes p")).toHaveText("Meet at the south entrance.\nBring PPE.");
});

test("overflow event details preserve equipment information and handle blank notes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installState(page, "admin");
  await page.goto("/admin.html");
  await page.waitForFunction(() => adminDataLoaded === true);
  await page.evaluate(() => {
    scheduleEvents.push({ ...scheduleEvents[0], id: "equipment-event", event_type: "vehicle", start_time: "16:00", end_time: "16:30", title: "Truck appointment", job_name: "White F-150 #BD48405", job_number: "", maintenance_reason: "Annual inspection", employee_names: [], employee_keys: [], employee_emails: [], notes: "" });
    scheduleEvents.push({ ...scheduleEvents[0], id: "earlier-event", start_time: "06:00" });
    renderAdminScheduleCalendar();
  });
  const more = page.locator("#adminScheduleCalendar .admin-schedule-more").first();
  await more.scrollIntoViewIfNeeded();
  await more.click();
  await page.locator("#adminScheduleOverflow .admin-event-vehicle").click();
  await expect(page.locator("#adminScheduleOverflow")).toHaveCount(0);
  await expect(page.locator("#adminScheduleDetailsTitle")).toHaveText("Truck appointment");
  await expect(page.locator(".schedule-event-facts")).toContainText("White F-150 #BD48405");
  await expect(page.locator(".schedule-event-facts")).toContainText("Annual inspection");
  await expect(page.locator(".schedule-event-facts")).toContainText("No employees tagged");
  await expect(page.locator(".schedule-event-notes p")).toHaveText("No notes entered.");
  await page.getByRole("button", { name: "Close event details" }).click();
  await expect(more).toBeFocused();
});

test("new event saves task, job, quarter-hour times and employees once, and failures remain editable", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openCalendarEditor(page);
  await expect(page.locator("#adminScheduleJob option")).toHaveCount(2);
  await page.locator("#adminScheduleItemTitle").fill("Start-up meeting");
  await page.locator("#adminScheduleJob").selectOption("job-26090");
  await expect(page.locator("#adminScheduleItemTitle")).toHaveValue("Start-up meeting");
  await expect(page.locator("#adminScheduleLocation")).toHaveValue("Cornwall, Ontario");
  await page.locator("#adminScheduleStartTimeButton").click();
  await page.locator('#adminScheduleStartTimePicker .schedule-time-hour button').filter({ hasText: /^8$/ }).click();
  await page.locator('#adminScheduleStartTimePicker .schedule-time-minute button').filter({ hasText: /^15$/ }).click();
  await expect(page.locator("#adminScheduleEndTimeButton")).toHaveText("8:45 AM");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator("#adminScheduleEndTimeButton").click();
  await page.locator('#adminScheduleEndTimePicker .schedule-time-hour button').filter({ hasText: /^9$/ }).click();
  await page.locator('#adminScheduleEndTimePicker .schedule-time-minute button').filter({ hasText: /^00$/ }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.locator("#adminSchedulePeoplePanel summary").click();
  await page.locator("[data-admin-schedule-employee]").first().check();
  await expect(page.locator("#adminSchedulePeopleCount")).toHaveText("1 selected");
  const writes = [];
  let fail = true;
  let saved = null;
  await page.route(`${supabaseOrigin}/rest/v1/schedule_events**`, async (route) => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      if (fail) {
        await route.fulfill({ status: 400, contentType: "application/json", body: '{"message":"Connection test failure"}' });
      } else {
        saved = { ...writes.at(-1), id: "saved-calendar-event" };
        await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(saved) });
      }
    } else {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(saved ? [saved] : []) });
    }
  });
  await page.evaluate(() => { syncJgcScheduleEventToGoogle = async () => ({ ok: true }); });
  await page.locator("#adminScheduleSaveButton").click();
  await expect(page.locator("#adminScheduleStatus")).toContainText("Connection test failure");
  await expect(page.locator("#adminScheduleSaveButton")).toBeEnabled();
  await expect(page.locator("#adminScheduleItemTitle")).toHaveValue("Start-up meeting");
  fail = false;
  await page.evaluate(() => { saveAdminScheduleEvent(); saveAdminScheduleEvent(); });
  await expect(page.locator("#adminScheduleModal")).toBeHidden();
  expect(writes).toHaveLength(2);
  expect(saved).toEqual(expect.objectContaining({ title: "Start-up meeting", job_name: "Cornwall Courthouse", job_id: "job-26090", job_number: "26090", start_time: "08:15", end_time: "09:00", employee_names: ["Zeth Hummel"] }));
  await expect(page.locator("#adminScheduleFeedback")).toContainText("Event saved");
  await expect(page.locator("#adminScheduleCalendar")).toContainText("Start-up meeting — Cornwall Courthouse");
});

test("existing off-quarter times survive editing and employee time controls use the same choices", async ({ page }) => {
  await installState(page, "worker");
  await page.goto("/schedule.html", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#startTimeButton")).toHaveCount(1);
  await page.evaluate(() => {
    scheduleEvents[0].start_time = "08:10:00";
    scheduleEvents[0].end_time = "12:00:00";
    editScheduleEvent("schedule-event");
  });
  await expect(page.locator("#startTimeButton")).toHaveText("8:10 AM");
  await expect(page.locator("#endTimeButton")).toHaveText("12:00 PM");
  await page.locator("#startTimeButton").click();
  await expect(page.locator("#startTimePicker .schedule-time-minute button")).toHaveText(["00", "10", "15", "30", "45"]);
  await page.keyboard.press("Escape");
  await expect(page.locator("#startTime")).toHaveValue("08:10");
});

test("phone editor contains the time picker and only the outer page scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCalendarEditor(page);
  await page.locator("#adminScheduleItemTitle").fill("Start-up meeting");
  await page.locator("#adminScheduleEndTimeButton").click();
  const picker = await page.locator("#adminScheduleEndTimePicker").boundingBox();
  expect(picker.x).toBeGreaterThanOrEqual(0);
  expect(picker.x + picker.width).toBeLessThanOrEqual(390);
  const modalOverflow = await page.locator("#adminScheduleModal .jgc-schedule-modal").evaluate((element) => getComputedStyle(element).overflowY);
  expect(modalOverflow).toBe("visible");
  await page.screenshot({ path: path.join(portalRoot, "smoke-tests/screenshots/calendar-editor-phone.png") });
  await page.keyboard.press("Escape");
  await page.locator("#adminSchedulePeoplePanel summary").click();
  await page.locator("#adminSchedulePeopleSearch").fill("no matching person");
  await expect(page.locator("#adminScheduleEmployees label")).toBeHidden();
  await page.locator("#adminSchedulePeopleSearch").fill("Zeth");
  await page.locator("[data-admin-schedule-employee]").first().check();
  await expect(page.locator("#adminSchedulePeopleCount")).toHaveText("1 selected");
  await expect(page.locator("#adminScheduleItemTitle")).toHaveValue("Start-up meeting");
});

test("late job loading cannot reset a newer event draft or detach an inactive job", async ({ page }) => {
  await openCalendarEditor(page);
  await page.evaluate(() => {
    jobs[0].active = false;
    openAdminScheduleModal(scheduleEvents[0].event_date, "schedule-event");
  });
  await expect(page.locator("#adminScheduleJob")).toHaveValue("job-26090");
  await page.evaluate(() => {
    closeAdminScheduleModal();
    adminScheduleReferenceDataLoaded = false;
    const ensureOriginal = ensureAdminScheduleReferenceData;
    ensureAdminScheduleReferenceData = () => new Promise((resolve) => { window.finishCalendarReferences = resolve; });
    openAdminScheduleModal("2026-09-14");
    closeAdminScheduleModal();
    ensureAdminScheduleReferenceData = ensureOriginal;
    adminScheduleReferenceDataLoaded = true;
    openAdminScheduleModal("2026-09-15");
  });
  await page.locator("#adminScheduleItemTitle").fill("Keep my new draft");
  await page.evaluate(() => finishCalendarReferences());
  await expect(page.locator("#adminScheduleDate")).toHaveValue("2026-09-15");
  await expect(page.locator("#adminScheduleItemTitle")).toHaveValue("Keep my new draft");
  await page.evaluate(() => {
    syncJgcScheduleEventToGoogle = () => new Promise((resolve) => { window.finishCalendarSync = resolve; });
    loadAllAdminData = async () => {};
    window.calendarSyncPending = retryAdminScheduleGoogleSync("schedule-event");
    closeAdminScheduleModal();
  });
  await page.evaluate(async () => { finishCalendarSync({ ok: true }); await calendarSyncPending; });
  await expect(page.locator("#adminScheduleModal")).toBeHidden();
  await expect(page.locator("#adminScheduleFeedback")).toContainText("sync queued");
});

test("the Summary opens the full calendar workspace", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installState(page, "admin");
  await page.addInitScript((userId) => {
    localStorage.setItem("jgcPortalTheme", "light");
    localStorage.setItem("jgcPortalTheme:" + userId, "light");
  }, createSession("admin").user.id);
  await page.goto("/admin.html?tab=summary");
  await page.getByRole("link", { name: "Open full calendar" }).click();
  await expect(page).toHaveURL(/\/schedule\.html$/);
  await expect(page.getByRole("link", { name: "← Summary" })).toHaveAttribute("href", "admin.html?tab=summary");
  await expect(page.locator("#calendarTitle")).toHaveText(/\d{4}/);
  await expect(page.getByRole("button", { name: "+ New event", exact: true })).toBeVisible();
  await expect(page.locator("#selectedDateDetails")).toContainText("Cornwall Courthouse");
  if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, "calendar-summary-light.png") });
  }
});

test("the phone calendar switches views and opens the selected event in a dialog", async ({ page }) => {
  await page.setViewportSize({width: 390, height: 844});
  await installState(page);
  await page.goto("/schedule.html");
  await expect(page.getByRole("button", { name: "Upcoming", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.locator(".schedule-calendar-scroll")).toBeVisible();
  await expect(page.locator(".calendar-head")).toHaveCount(7);
  expect(await page.locator(".schedule-calendar-scroll").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const today = page.locator('#scheduleCalendar [aria-current="date"]');
  await today.click();
  await expect(today).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#selectedDateDetails")).toContainText("Cornwall Courthouse access panel installation");
  await page.locator("#selectedDateDetails").getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit event" })).toBeVisible();
  if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, "calendar-phone-editor.png") });
  }
  await expect(page.locator("#eventTitle")).toHaveValue("Cornwall Courthouse access panel installation");
  expect(await page.locator("#scheduleForm").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator("#scheduleForm")).toBeHidden();
  await page.getByRole("button", { name: "Upcoming", exact: true }).click();
  await expect(page.locator("#scheduleAgenda")).toBeVisible();
});

for (const width of [1440, 390]) {
  test("Summary calendar toolbar and footer fit at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 950 });
    await installState(page, "admin");
    await page.addInitScript((userId) => {
      localStorage.setItem("jgcPortalTheme", "light");
      localStorage.setItem("jgcPortalTheme:" + userId, "light");
    }, createSession("admin").user.id);
    await page.goto("/admin.html?tab=summary");
    const card = page.locator('[data-widget="calendar"]');
    const heading = card.locator(".dashboard-widget-header");
    const footer = card.locator(".dashboard-widget-footer");
    await expect(heading.getByRole("heading", { name: "Schedule Calendar" })).toBeVisible();
    await expect(footer.getByRole("link", { name: "Open full calendar" })).toHaveAttribute("href", "schedule.html");
    if (width === 1440) {
      await expect(heading.getByRole("button", { name: "Today", exact: true })).toBeVisible();
      await expect(heading.locator("#adminScheduleTitle")).toHaveText(/\d{4}/);
      await expect(card.locator(".admin-schedule-legend span")).toHaveCount(7);
      await expect(card.locator(".admin-schedule-head")).toHaveCount(7);
      expect(await card.locator("#adminScheduleCalendar").evaluate(grid => (grid.children.length - 7) % 7)).toBe(0);
    } else {
      await expect(card.locator("#adminScheduleAgenda")).toBeVisible();
    }
    const tools = footer.locator("details");
    await expect(tools.getByRole("button", { name: "Sync All" })).toBeHidden();
    await tools.locator("summary").click();
    await expect(tools.getByRole("button", { name: "Sync All" })).toBeVisible();
    await expect(tools.getByRole("button", { name: "Pull Google Updates" })).toBeVisible();
    const menu = await tools.locator("div").boundingBox();
    const cardBounds = await card.boundingBox();
    expect(menu.x).toBeGreaterThanOrEqual(cardBounds.x);
    expect(menu.x + menu.width).toBeLessThanOrEqual(cardBounds.x + cardBounds.width + 1);
    expect(menu.y).toBeGreaterThanOrEqual(cardBounds.y);
    await tools.locator("summary").click();
    if (process.env.JGC_SCHEDULE_SCREENSHOT_DIR) {
      await card.screenshot({ path: path.join(process.env.JGC_SCHEDULE_SCREENSHOT_DIR, "summary-calendar-" + width + ".png") });
    }
  });
}
