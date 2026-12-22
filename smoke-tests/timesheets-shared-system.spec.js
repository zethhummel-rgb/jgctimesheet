const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");

const portalRoot = path.resolve(__dirname, "..");
const projectRef = "xnrljkkszoimegfivlya";
const supabaseOrigin = `https://${projectRef}.supabase.co`;

function base64Url(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function createState(now = Math.floor(Date.now() / 1000)) {
  const user = {
    id: "00000000-0000-4000-8000-000000000098",
    aud: "authenticated",
    role: "authenticated",
    email: "timesheets-style-test@johngordonconstruction.com",
    user_metadata: { display_name: "Timesheets Style Test" }
  };
  const profile = {
    id: user.id,
    email: user.email,
    display_name: "Timesheets Style Test",
    worker_key: "timesheets style test",
    role: "admin",
    account_status: "approved"
  };
  const token = [
    base64Url({ alg: "HS256", typ: "JWT" }),
    base64Url({ aud: "authenticated", exp: now + 3600, iat: now, role: "authenticated", sub: user.id, email: user.email }),
    "timesheets-style-test-signature"
  ].join(".");
  return {
    user,
    profile,
    auth: {
      access_token: token,
      refresh_token: "timesheets-style-test-refresh",
      expires_at: now + 3600,
      expires_in: 3600,
      token_type: "bearer",
      user
    }
  };
}

async function installState(page, jobs = [], theme = null) {
  const state = createState(await page.evaluate(() => Math.floor(Date.now() / 1000)));
  await page.addInitScript(({ state, ref, theme }) => {
    if (theme) {
      localStorage.setItem("jgcPortalTheme", theme);
      localStorage.setItem("jgcPortalTheme:" + state.user.id, theme);
    }
    localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(state.auth));
    localStorage.setItem("currentWorker", state.profile.worker_key);
    localStorage.setItem("currentWorkerDisplay", state.profile.display_name);
    localStorage.setItem("currentUserEmail", state.profile.email);
    localStorage.setItem("currentUserRole", state.profile.role);
    localStorage.setItem("currentAccountStatus", state.profile.account_status);
    localStorage.setItem("jgcStayLoggedIn", "true");
    sessionStorage.setItem("jgcActiveSession", "true");
  }, { state, ref: projectRef, theme });

  await page.route(`${supabaseOrigin}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const accept = String(request.headers().accept || "");
    let body = "[]";
    if (url.pathname.startsWith("/auth/v1/user")) body = JSON.stringify(state.user);
    else if (url.pathname.startsWith("/auth/v1/token")) body = JSON.stringify(state.auth);
    else if (url.pathname.includes("/rest/v1/profiles")) body = accept.includes("vnd.pgrst.object") ? JSON.stringify(state.profile) : JSON.stringify([state.profile]);
    else if (url.pathname.includes("/rest/v1/accounts")) body = JSON.stringify([state.profile]);
    else if (url.pathname === "/rest/v1/jobs") body = JSON.stringify(jobs);
    else if (url.pathname.startsWith("/rest/v1/rpc/") && /admin/i.test(url.pathname)) body = "true";
    else if (accept.includes("vnd.pgrst.object")) body = "{}";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*", "Content-Range": "0-0/0" },
      body: request.method() === "HEAD" ? "" : body
    });
  });
}

// Exercise the real job picker with isolated data, including its inherited text colors.
for (const theme of ["light", "dark"]) {
  for (const width of [320, 390, 1280]) {
    test(`timesheet job picker is readable in ${theme} theme at ${width}px`, async ({ browser }, testInfo) => {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      await installState(page, [
        { id: "picker-tm", job_number: "99001", job_name: "Sample Drain Repair", job_type: "T&M", active: true },
        { id: "picker-contract", job_number: "99002", job_name: "Sample Community Centre Wall Panels and Exterior Restoration", job_type: "Contract", active: true }
      ], theme);
      await page.goto("/timesheet.html", { waitUntil: "domcontentloaded" });
      await expect(page.locator(".form-card")).toBeVisible();
      await page.evaluate((value) => { storeJgcThemePreference(value); applyJgcTheme(value); }, theme);
      await page.locator("#jobName").click();
      const options = page.locator("#jobDropdown .jgc-job-option");
      await expect(options).toHaveCount(2);

      const assertContrast = async () => {
        await expect(page.locator("html")).toHaveAttribute("data-jgc-theme", theme);
        const measurements = await page.locator("#jobDropdown").evaluate((dropdown) => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 1;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          const rgba = (color) => {
            ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data);
          };
          const luminance = (channels) => channels.slice(0, 3).reduce((sum, value, i) => {
            const c = value / 255;
            return sum + (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][i];
          }, 0);
          return Array.from(dropdown.querySelectorAll(".jgc-job-option__name, .jgc-job-option__client, .jgc-job-option__number, .jgc-job-option__type, .jgc-job-dropdown__empty")).map((element) => {
            const style = getComputedStyle(element);
            let background = [255, 255, 255, 255];
            const ancestors = [];
            for (let node = element; node; node = node.parentElement) ancestors.unshift(node);
            for (const node of ancestors) {
              const layer = rgba(getComputedStyle(node).backgroundColor);
              const alpha = layer[3] / 255;
              background = background.map((value, i) => i === 3 ? 255 : layer[i] * alpha + value * (1 - alpha));
            }
            const foreground = rgba(style.color);
            const a = luminance(foreground), b = luminance(background);
            return { text: element.textContent, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
          });
        });
        expect(measurements.length).toBeGreaterThan(0);
        for (const measurement of measurements) expect(measurement.ratio, measurement.text).toBeGreaterThanOrEqual(4.5);
      };

      await assertContrast();
      for (const option of await options.all()) {
        await option.hover();
        await assertContrast();
        expect(await option.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      }
      await page.mouse.move(0, 0);
      await page.locator("#jobDropdown").screenshot({ path: testInfo.outputPath(`job-picker-${theme}-${width}.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
      await options.first().focus();
      await assertContrast();
      // The existing picker intentionally closes shortly after the input loses focus.
      await expect(page.locator("#jobDropdown")).not.toBeVisible();
      await page.locator("#jobName").click();
      await options.last().click();
      await expect(page.locator("#jobNumber")).toHaveValue("99002");
      await expect(page.locator("#jobName")).toHaveValue(/Sample Community Centre/);
      await expect(page.locator("#jobDropdown")).not.toBeVisible();
      // A picked job is locked; the X clears it before a new name can be typed.
      await expect(page.locator("#jobName")).not.toBeEditable();
      await page.locator("#jobNameClear").click();
      await expect(page.locator("#jobNumber")).toHaveValue("");
      await page.locator("#jobName").fill("No matching test job");
      await expect(page.locator(".jgc-job-dropdown__empty")).toBeVisible();
      await assertContrast();
      await context.close();
    });
  }
}

test("Timesheets family has one token-only visual source", async () => {
  const employee = fs.readFileSync(path.join(portalRoot, "timesheet.html"), "utf8");
  const employeeHead = employee.match(/<head>[\s\S]*?<\/head>/i)?.[0] || "";
  const featureCss = fs.readFileSync(path.join(portalRoot, "timesheet-design-system.css"), "utf8");
  const admin = fs.readFileSync(path.join(portalRoot, "admin.html"), "utf8");
  const adminCss = fs.readFileSync(path.join(portalRoot, "admin.css"), "utf8");
  const adminJs = fs.readFileSync(path.join(portalRoot, "admin-timesheets.js"), "utf8");
  const serviceWorker = fs.readFileSync(path.join(portalRoot, "service-worker.js"), "utf8");

  expect(employeeHead).not.toMatch(/<style\b/i);
  expect(employeeHead).not.toContain("styles.css");
  expect(employeeHead).toContain('jgc-design-system.css?v=14');
  expect(employeeHead).toContain('timesheet-design-system.css?v=10');
  expect(employee).toMatch(/<body\b[^>]*\bjgc-system-page\b/i);
  expect(employee.match(/<style\b/gi) || [], "Only the generated PDF template keeps its print style block").toHaveLength(1);
  expect(featureCss, "Timesheet-only CSS must use centralized design tokens").not.toMatch(/#[0-9a-f]{3,8}|rgba?\(/i);
  expect(admin).toContain('timesheet-design-system.css?v=10');
  expect(adminCss).not.toMatch(/admin-time-entry-card|timesheet-(?:edit|worker)/i);
  expect(adminJs.match(/\sstyle\s*=/gi) || [], "Only the generated Admin PDF night row keeps inline print styling").toHaveLength(1);
  const releaseMatch = serviceWorker.match(/const JGC_RELEASE_ID = "(\d+)"/);
  expect(releaseMatch, "The service worker must expose a numeric release id").not.toBeNull();
  expect(Number(releaseMatch[1])).toBeGreaterThanOrEqual(758);
  expect(serviceWorker).toContain('timesheet-design-system.css?v=10');
});

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "phone portrait", width: 390, height: 844 },
  { name: "phone landscape", width: 844, height: 390 }
]) {
  test(`employee Timesheets remains contained on ${viewport.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await installState(page);
    await page.goto("/timesheet.html", { waitUntil: "domcontentloaded" });
    await expect(page.locator(".form-card")).toBeVisible();
    await expect(page.locator(".entries-card")).toBeVisible();
    await expect(page.locator("#timesheetCalendar")).toBeVisible();
    await expect(page.locator("#submitButton")).toBeVisible();

    const layout = await page.evaluate(() => {
      const form = document.querySelector(".form-card");
      const button = document.getElementById("submitButton");
      const rect = form && form.getBoundingClientRect();
      return {
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
        formContained: Boolean(rect && rect.left >= -1 && rect.right <= document.documentElement.clientWidth + 1),
        buttonHeight: button ? button.getBoundingClientRect().height : 0,
        inputContained: Array.from(document.querySelectorAll(".form-card input, .form-card select, .form-card textarea")).filter((control) => control.offsetParent !== null).every((control) => {
          const controlRect = control.getBoundingClientRect();
          return rect && controlRect.left >= rect.left - 1 && controlRect.right <= rect.right + 1;
        })
      };
    });
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(layout.formContained).toBe(true);
    expect(layout.inputContained).toBe(true);
    expect(layout.buttonHeight).toBeGreaterThanOrEqual(44);
    expect(errors).toEqual([]);
    await context.close();
  });
}

for (const viewport of [
  { name: "desktop", width: 1280, height: 900 },
  { name: "phone", width: 390, height: 844 }
]) {
  test(`Admin Timesheets remains usable on ${viewport.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await installState(page);
    await page.goto("/admin.html?tab=timesheets", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#timesheetsSection")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("#timesheetsSection .admin-time-entry-card")).toBeVisible();
    await page.locator("#timesheetsSection .admin-time-entry-card summary").click();
    await expect(page.locator("#adminTimeEntryWorker")).toBeVisible();
    const layout = await page.evaluate(() => {
      const section = document.getElementById("timesheetsSection");
      const rect = section && section.getBoundingClientRect();
      return {
        pageWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
        sectionContained: Boolean(rect && rect.left >= -1 && rect.right <= document.documentElement.clientWidth + 1),
        controlsContained: Array.from(section.querySelectorAll("input, select, textarea")).filter((control) => control.offsetParent !== null).every((control) => {
          const controlRect = control.getBoundingClientRect();
          return controlRect.left >= rect.left - 1 && controlRect.right <= rect.right + 1;
        })
      };
    });
    expect(layout.pageWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(layout.sectionContained).toBe(true);
    expect(layout.controlsContained).toBe(true);
    expect(errors).toEqual([]);
    await context.close();
  });
}

for (const width of [390, 1366]) {
  test('admin can assign and save submitted timesheet hours using the job picker at ' + width + 'px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await installState(page, [
      { id: "north-gates", job_number: "99001", job_name: "Gate Repair", customer: "North Centre", active: true },
      { id: "south-gates", job_number: "99002", job_name: "Gate Repair", customer: "South Centre", active: true },
      { id: "closed-gates", job_number: "99003", job_name: "Previous Gate Repair", active: false }
    ]);
    const weekId = "00000000-0000-4000-8000-000000000996";
    const originalEntry = {
      entryType: "work", weekStartValue: "2026-12-13", weekEnd: "Dec 19, 2026",
      jobName: "Previous Gate Repair", jobNumber: "99003"
    };
    let week = {
      id: weekId,
      worker_name: "timesheets style test",
      week_label: "Dec 13, 2026 to Dec 19, 2026",
      submitted_at: "2026-12-20T13:00:00.000Z",
      total_hours: 13,
      entries: [
        { ...originalEntry, day: "Thursday", timeIn: "13:00", timeOut: "15:00", hours: "2.00" },
        { ...originalEntry, id: "saved-monday", day: "Monday", timeIn: "07:15", timeOut: "15:45", tookLunch: true, hours: "8.00" },
        { ...originalEntry, day: "Thursday", timeIn: "07:00", timeOut: "09:00", hours: "2.00" },
        { ...originalEntry, day_of_week: "Sunday", time_in: "08:00", time_out: "09:00", hours: "1.00" }
      ]
    };
    const updates = [];
    await page.route(supabaseOrigin + "/rest/v1/previous_timesheet_weeks**", async (route) => {
      const request = route.request();
      if (request.method() === "PATCH") {
        updates.push({ id: new URL(request.url()).searchParams.get("id"), ...request.postDataJSON() });
        week = { ...week, ...request.postDataJSON() };
        await route.fulfill({ status: 204 });
        return;
      }
      await route.fulfill({ json: [week] });
    });

    async function openSubmittedWeek(action) {
      await page.goto("/admin.html?tab=timesheets", { waitUntil: "domcontentloaded" });
      await page.locator("#timesheetWorkerFilter").fill("timesheets style test");
      await page.locator("#timesheetsList").getByRole("button", { name: action, exact: true }).click();
    }

    await openSubmittedWeek("View Hours");
    const viewedRows = page.locator("#timesheetViewPanel tbody tr");
    await expect(viewedRows.locator("td:nth-child(2)")).toHaveText(["Monday", "Thursday", "Thursday", "Sunday"]);
    await expect(viewedRows.locator("td:nth-child(6)")).toHaveText(["07:15 - 15:45", "07:00 - 09:00", "13:00 - 15:00", "08:00 - 09:00"]);

    await openSubmittedWeek("Edit");
    const rows = page.locator("#adminTimesheetEditRows tr");
    expect(await rows.locator('[data-field="day"]').evaluateAll(selects => selects.map(select => select.value)))
      .toEqual(["Monday", "Thursday", "Thursday", "Sunday"]);
    await expect(rows.nth(1).getByLabel("Time in")).toHaveValue("07:00");
    await expect(rows.nth(2).getByLabel("Time in")).toHaveValue("13:00");
    const existing = rows.first();
    await expect(existing.getByLabel("Time in")).toHaveValue("07:15");
    await expect(existing.getByLabel("Job number")).toHaveValue("99003");
    await existing.getByLabel("Time out").fill("16:15");
    await expect(existing.getByLabel("Hours")).toHaveValue("8.50");
    await existing.getByRole("button", { name: "Pick job" }).click();
    const picker = page.getByRole("dialog", { name: "Choose a job" });
    const search = picker.getByRole("searchbox", { name: "Search jobs" });
    await search.fill("99003");
    await expect(picker.getByRole("status")).toHaveText("No matching jobs.");
    await picker.getByLabel("Include inactive jobs").check();
    await expect(picker.getByRole("option", { name: /99003.*Previous Gate Repair/ })).toBeVisible();
    await search.press("Escape");
    await expect(picker).toBeHidden();

    await page.getByRole("button", { name: "Add Entry", exact: true }).click();
    await expect(rows).toHaveCount(5);
    const added = rows.last();
    await added.locator('[data-field="day"]').selectOption("Tuesday");
    await added.getByRole("button", { name: "Pick job" }).click();
    await expect(search).toBeFocused();
    await search.fill("South Gate");
    await expect(picker.getByRole("option")).toHaveCount(1);
    await picker.screenshot({ path: testInfo.outputPath("admin-timesheet-job-picker.png") });
    await search.press("ArrowDown");
    await expect(picker.getByRole("option", { name: /99002.*Gate Repair.*South Centre/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picker).toBeHidden();
    await expect(added.getByLabel("Job name")).toHaveValue("Gate Repair");
    await expect(added.getByLabel("Job number")).toHaveValue("99002");
    await expect(existing.getByLabel("Job number")).toHaveValue("99003");

    await added.getByLabel("Time in").fill("07:15");
    await added.getByLabel("Time out").fill("15:30");
    await added.getByRole("checkbox", { name: "Lunch" }).check();
    await expect(added.getByLabel("Hours")).toHaveValue("7.75");
    await page.getByRole("button", { name: "Save Changes", exact: true }).click();
    await expect(page.locator("#timesheetEditPanel")).toBeHidden();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      id: "eq." + weekId,
      total_hours: 21.25,
      entries: [
        { day: "Thursday", timeIn: "13:00", hours: "2.00" },
        { id: "saved-monday", day: "Monday", jobName: "Previous Gate Repair", jobNumber: "99003", timeIn: "07:15", timeOut: "16:15", hours: "8.50" },
        { day: "Thursday", timeIn: "07:00", hours: "2.00" },
        { day: "Sunday", timeIn: "08:00", hours: "1.00" },
        { day: "Tuesday", jobName: "Gate Repair", jobNumber: "99002", timeIn: "07:15", timeOut: "15:30", tookLunch: true, hours: "7.75" }
      ]
    });

    await openSubmittedWeek("Edit");
    expect(await rows.locator('[data-field="day"]').evaluateAll(selects => selects.map(select => select.value)))
      .toEqual(["Monday", "Tuesday", "Thursday", "Thursday", "Sunday"]);
    await expect(rows.nth(1).getByLabel("Job number")).toHaveValue("99002");
    await expect(rows.nth(1).getByLabel("Hours")).toHaveValue("7.75");
  });
}

for (const [theme, width] of [["light", 1280], ["dark", 390]]) {
  test("Admin shows daily hours, leave and missing weekdays in live and submitted weeks in " + theme, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.setFixedTime(new Date("2026-12-10T16:00:00Z"));
    await installState(page, [], theme);
    const worker = "Test Employee";
    const week = "2026-12-06";
    const row = (day, type, hours = 0.01, leave = "") => ({
      worker_name: worker, week_start: week, day_of_week: day, entry_type: type,
      leave_type: leave, hours, job_name: type === "work" ? "Warehouse" : "", leave_note: "Internal note"
    });
    const live = [
      row("Monday", "work", 3.25), row("Monday", "work", 4.75),
      row("Tuesday", "sick"), row("Wednesday", "vacation", 0.01, "paid"),
      { ...row("Monday", "civic_holiday"), week_start: "2026-11-29" },
      { ...row("Tuesday", "work", 4), week_start: "2026-11-29" },
      { ...row("Tuesday", "vacation", 4, "half_day"), week_start: "2026-11-29" },
      { ...row("Wednesday", "sick"), week_start: "2026-11-29" },
      { ...row("Thursday", "vacation", 0.01, "unpaid"), week_start: "2026-11-29" },
      { ...row("Saturday", "work", 2), week_start: "2026-11-29" },
      { ...row("Wednesday", "sick"), worker_name: "Test Leave Only", week_start: "2026-11-29" },
      { ...row("Tuesday", "work", 5), worker_name: "Test Future", week_start: "2027-01-03" },
      { ...row("Thursday", "vacation", 0.01, "paid"), worker_name: "Test Future", week_start: "2027-01-03" },
      { ...row("Monday", "vacation"), week_start: "2027-01-03" }
    ].map((entry, i) => ({ ...entry, id: "entry-" + i }));
    const submitted = {
      id: "test-week", worker_name: worker, week_label: "Nov 22, 2026 to Nov 28, 2026",
      submitted_at: "2026-11-28T16:00:00Z", total_hours: 8,
      entries: [
        { weekStartValue: "2026-11-22", day: "Monday", entryType: "sick", hours: 0.01 },
        { day: "Tuesday", entryType: "vacation", leaveType: "paid", hours: 0.01 },
        { day_of_week: "Wednesday", entry_type: "civic_holiday", hours: 0 },
        { day: "Thursday", entryType: "work", hours: "8.00" },
        { day: "Friday", entryType: "vacation", leaveType: "unpaid", hours: 0.01 }
      ]
    };
    await page.route(supabaseOrigin + "/rest/v1/timesheet_entries**", route => route.fulfill({ json: live }));
    await page.route(supabaseOrigin + "/rest/v1/previous_timesheet_weeks**", route => route.fulfill({ json: [submitted] }));
    await page.goto("/admin.html?tab=timesheets", { waitUntil: "domcontentloaded" });
    const list = page.locator("#timesheetsList");
    await expect(list).toContainText("3 of 5 weekdays filled");
    await expect(list).toContainText("8.00 hrs saved this week");
    await page.locator("#timesheetWorkerFilter").fill(worker);
    const summaries = list.getByRole("list", { name: "Daily hours and leave" });
    await expect(summaries).toHaveCount(2);
    await expect(summaries.first().locator("strong")).toHaveText(["8 hrs", "Sick Day", "Paid vacation", "Missing", "Upcoming"]);
    await expect(summaries.first()).not.toContainText("Internal note");
    const previous = summaries.nth(1);
    await expect(previous.locator("strong")).toHaveText(["Civic Holiday", "4 hrs + Half-day vacation", "Sick Day", "Unpaid vacation", "Missing", "2 hrs"]);
    await expect(previous.locator('[data-state="missing"]')).toContainText("Friday");
    await expect(list.getByRole("button", { name: "Submit Timesheet", exact: true })).toHaveCount(0);
    await expect(list).not.toContainText("0.01");
    expect(await previous.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await previous.screenshot({ path: testInfo.outputPath("admin-coverage.png") });
    await list.getByRole("button", { name: "View Hours", exact: true }).click();
    const archive = page.locator("#timesheetViewPanel");
    await expect(archive.locator(".timesheet-coverage strong")).toHaveText(["Sick Day", "Paid vacation", "Civic Holiday", "8 hrs", "Unpaid vacation"]);
    await expect(archive).toContainText("Total Hours: 8.00");
    await page.locator("#timesheetWorkerFilter").fill("Test Leave Only");
    await expect(summaries.first()).toContainText("Sick Day");
    expect(await page.evaluate(() => Array.from(timesheetMissingNotificationKeys).some(key => key.includes("Test Leave Only")))).toBe(false);
    await page.evaluate(() => {
      accounts.push({ worker_key: "test leave only", hire_date: "2026-12-02" });
      renderTimesheets();
    });
    await expect(summaries.first().locator("strong")).toHaveText(["Before start", "Before start", "Sick Day", "Missing", "Missing"]);
    await page.locator("#timesheetWorkerFilter").fill("Test Future");
    await expect(summaries.first().locator("strong")).toHaveText(["Upcoming", "5 hrs", "Upcoming", "Paid vacation", "Upcoming"]);
    expect(await page.evaluate(() => Array.from(timesheetMissingNotificationKeys).some(key => key.includes("Test Future")))).toBe(false);
  });
}

async function installLastWeekFixture(page, initialState = "ready", theme = null, lastWeekStart = "2026-11-29") {
  const monday = new Date(lastWeekStart + "T16:00:00Z");
  monday.setUTCDate(monday.getUTCDate() + 8);
  await page.clock.setFixedTime(monday);
  await installState(page, [], theme);
  const worker = "timesheets style test";
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
  const lastWeek = days.map((day, index) => ({
    id: "last-" + index, worker_name: worker, week_start: lastWeekStart, week_end: "Dec 5, 2026",
    job_name: "Last Week Repair", job_number: "99001", day_of_week: day, entry_type: "work",
    time_in: "07:00", time_out: "15:30", took_lunch: true, hours: 8,
  }));
  const current = { ...lastWeek[0], id: "current-1", week_start: "2026-12-06", week_end: "Dec 12, 2026",
    job_name: "Current Week Job", job_number: "99002" };
  const savedDays = initialState === "friday-off" ? 4 : initialState === "missing" ? 3 : initialState === "empty" ? 0 : 5;
  let live = lastWeek.slice(0, savedDays).concat(current);
  let archives = initialState === "submitted" ? [{
    id: "submitted-last-week", worker_name: worker, submitted_at: "2026-12-05T16:00:00Z",
    week_label: "Nov 29, 2026 to Dec 5, 2026", entries: [{ weekStartValue: lastWeekStart }], total_hours: 40
  }] : [];
  const calls = { archives: [], deletedWeeks: [], emails: [], failArchive: false };
  await page.route(supabaseOrigin + "/rest/v1/previous_timesheet_weeks**", async (route) => {
    if (route.request().method() === "POST") {
      const record = route.request().postDataJSON();
      calls.archives.push(record);
      if (calls.failArchive) {
        await route.fulfill({ status: 409, json: { message: "Test archive unavailable" } });
        return;
      }
      archives.push({ ...record, id: "saved-last-week", submitted_at: "2026-12-07T16:00:00Z" });
      await route.fulfill({ status: 201, body: "" });
      return;
    }
    await route.fulfill({ json: archives });
  });
  await page.route(supabaseOrigin + "/rest/v1/timesheet_entries**", async (route) => {
    if (route.request().method() === "DELETE") {
      const week = new URL(route.request().url()).searchParams.get("week_start");
      calls.deletedWeeks.push(week);
      live = live.filter((entry) => "eq." + entry.week_start !== week);
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({ json: live });
  });
  await page.route("https://script.google.com/**", async (route) => {
    calls.emails.push(route.request().postDataJSON());
    await route.fulfill({ json: {} });
  });
  await page.goto("/timesheet.html", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => lastWeekDataLoaded);
  return { calls, lastWeekStart, lastWeek, live };
}

test("Submit last week keeps this week open and emails only the saved previous week", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  const { calls, lastWeekStart } = await installLastWeekFixture(page);
  await expect(page.locator("#lastWeekSubmitDetail")).toContainText("40.00 hrs ready to submit");
  const submit = page.getByRole("button", { name: "Submit last week", exact: true });
  await expect(submit).toBeInViewport();
  await expect(submit).toBeEnabled();
  const selectedWeek = await page.evaluate(() => getSelectedWeekStartValue());
  await page.locator("#jobName").fill("Unfinished new entry");
  const messages = [];
  page.on("dialog", async (dialog) => {
    messages.push(dialog.message());
    await dialog.accept(dialog.type() === "prompt" ? "Last week note" : undefined);
  });

  calls.failArchive = true;
  await submit.click();
  await expect.poll(() => messages).toContain("This week could not be saved online. Your entries are still available. Please try again.");
  await expect(submit).toBeEnabled();
  expect(calls.deletedWeeks).toEqual([]);
  expect(calls.emails).toEqual([]);

  calls.failArchive = false;
  await submit.click();
  await expect.poll(() => calls.emails.length).toBe(1);
  await expect(page.locator("#lastWeekSubmitBanner")).toBeHidden();
  await expect(page.locator("#submitLastWeekButton")).toBeDisabled();
  await expect(page.locator("#currentTabButton")).toHaveClass(/active-tab/);
  await expect(page.locator("#jobName")).toHaveValue("Unfinished new entry");
  expect(await page.evaluate(() => getSelectedWeekStartValue())).toBe(selectedWeek);
  expect(calls.archives).toHaveLength(2);
  const record = calls.archives[1];
  expect(record.note).toBe("Last week note");
  expect(record.total_hours).toBe(40);
  expect(record.entries.map((entry) => entry.weekStartValue)).toEqual(Array(5).fill(lastWeekStart));
  expect(calls.deletedWeeks).toEqual(["eq." + lastWeekStart]);
  expect(calls.emails[0].weekLabel).toBe(record.week_label);
  expect(calls.emails[0].pdfHtml).toContain("Last Week Repair");
  expect(calls.emails[0].pdfHtml).not.toContain("Current Week Job");
});

for (const state of ["submitted", "empty"]) {
  test("Submit last week stays hidden when the week is " + state, async ({ page }) => {
    const { calls } = await installLastWeekFixture(page, state);
    await expect(page.locator("#lastWeekSubmitBanner")).toBeHidden();
    await expect(page.locator("#submitLastWeekButton")).toBeDisabled();
    await page.getByRole("button", {name:"Last Week", exact:true}).click();
    await expect(page.locator("#lastWeekSubmitBanner")).toBeHidden();
    expect(calls.archives).toEqual([]);
    expect(calls.emails).toEqual([]);
  });
}

for (const [theme, width] of [["light", 390], ["dark", 1280]]) {
  test("Submit last week explains missing days and updates when filled in " + theme, async ({ page }, testInfo) => {
    await page.setViewportSize({width, height: 850});
    const { live, lastWeek, calls } = await installLastWeekFixture(page, "missing", theme);
    const banner = page.locator("#lastWeekSubmitBanner");
    const submit = banner.getByRole("button", {name:"Submit last week", exact:true});
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Missing hours for Thursday, Friday");
    await expect(submit).toBeDisabled();
    await banner.screenshot({path:testInfo.outputPath("missing-days.png")});
    live.push({...lastWeek[3], entry_type:"sick", job_name:"Sick Day"});
    await page.evaluate(() => loadTimesheetsFromSupabase());
    await expect(banner).toContainText("Missing hours for Friday");
    await expect(submit).toBeDisabled();
    live.push(lastWeek[4]);
    await page.evaluate(() => loadTimesheetsFromSupabase());
    await expect(banner).toContainText("hrs ready to submit");
    await expect(submit).toBeEnabled();
    expect(calls.emails).toEqual([]);
    expect(calls.archives).toEqual([]);
  });
}

test("Submit last week stays hidden while saved entries are loading", async ({page}) => {
  await installLastWeekFixture(page);
  await expect(page.locator("#lastWeekSubmitBanner")).toBeVisible();
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  await page.route(supabaseOrigin + "/rest/v1/timesheet_entries**", async route => {
    await pending;
    await route.fallback();
  });
  const loading = page.waitForRequest(supabaseOrigin + "/rest/v1/timesheet_entries**");
  await page.reload({waitUntil:"domcontentloaded"});
  await loading;
  try {
    await expect(page.locator("#lastWeekSubmitBanner")).toBeHidden();
  } finally {
    resume();
  }
  await expect(page.locator("#lastWeekSubmitBanner")).toBeVisible();
});

for (const [week, name] of [["2026-12-20", "Christmas Day"], ["2026-12-27", "New Year's Day"]]) {
  for (const worked of [false, true]) {
    test(name + " submission with Friday " + (worked ? "worked" : "off"), async ({ page }) => {
      const { calls } = await installLastWeekFixture(page, worked ? "ready" : "friday-off", null, week);
      const button = page.locator("#submitLastWeekButton");
      await expect(button).toBeEnabled();
      if (!worked) await expect(page.locator("#lastWeekSubmitDetail")).toContainText(name);
      const confirms = [];
      page.on("dialog", async dialog => {
        if (dialog.type() === "confirm") confirms.push(dialog.message());
        await dialog.accept();
      });
      await button.click();
      await expect.poll(() => calls.emails.length).toBe(1);
      expect(calls.archives).toHaveLength(1);
      const archived = calls.archives[0];
      expect(archived.total_hours).toBe(worked ? 40 : 32);
      const friday = archived.entries.filter(entry => entry.day === "Friday");
      expect(friday).toHaveLength(1);
      expect(friday[0].entryType).toBe(worked ? "work" : "civic_holiday");
      if (worked) {
        expect(Number(friday[0].hours)).toBe(8);
        expect(confirms.join(" ")).not.toContain(name);
      } else {
        expect(friday[0].leaveNote).toBe(name);
        expect(confirms.join(" ")).toContain(name);
        expect(calls.emails[0].body).toContain("Civic Holiday");
      }
    });
  }
}

test("New Year's Friday is available from Toronto midnight and never masks hours or another missing day", async ({ page }) => {
  await installLastWeekFixture(page, "friday-off", null, "2026-12-27");
  await page.clock.setFixedTime(new Date("2027-01-01T04:59:59Z"));
  const preview = () => page.evaluate(() => {
    const { holiday, entries } = weeklySubmission("2026-12-27");
    return [holiday, getMissingMandatoryWeekdays(entries, "2026-12-27"), loadTimesheets().length];
  });
  expect(await preview()).toEqual(["", ["Friday"], 5]);
  await page.clock.setFixedTime(new Date("2027-01-01T05:00:00Z"));
  expect(await preview()).toEqual(["New Year's Day", [], 5]);
  await page.evaluate(() => { memoryTimesheets = memoryTimesheets.filter(entry => entry.day !== "Thursday"); });
  expect(await preview()).toEqual(["New Year's Day", ["Thursday"], 4]);
  await page.evaluate(() => { currentEmploymentStartDate = "2027-01-02"; });
  expect((await preview())[0]).toBe("");
});
