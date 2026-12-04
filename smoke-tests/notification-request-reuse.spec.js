const { expect, test } = require("@playwright/test");

const project = "xnrljkkszoimegfivlya";
const origin = "https://" + project + ".supabase.co";
const user = {
  id: "00000000-0000-4000-8000-000000000120",
  email: "notification-test@example.test",
  app_metadata: { provider: "email" },
  user_metadata: {},
  aud: "authenticated"
};

function sessionFor(sessionId, issuedAt = Math.floor(Date.now() / 1000)) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const expiresAt = issuedAt + 3600;
  return {
    access_token: [
      encode({ alg: "HS256", typ: "JWT" }),
      encode({ sub: user.id, aud: "authenticated", role: "authenticated", session_id: sessionId, iat: issuedAt, exp: expiresAt }),
      "test-signature"
    ].join("."),
    refresh_token: "test-token",
    expires_at: expiresAt,
    user
  };
}

const firstSession = "00000000-0000-4000-8000-000000000121";
const secondSession = "00000000-0000-4000-8000-000000000122";

async function prepare(context) {
  const state = {
    settingsReads: 0,
    bellReads: 0,
    labourReads: 0,
    acknowledgementReads: 0,
    settingsWrites: 0,
    failNextRead: false,
    notifications: [],
    settings: ["wo_hours_requested", "jsa_acknowledgement", "admin_account_pending"].map((type, index) => ({
      id: String(index + 1),
      notification_type: type,
      label: type,
      employee_enabled: false,
      supervisor_enabled: false,
      admin_enabled: false
    }))
  };
  await context.addInitScript(({ session, projectRef, email }) => {
    const key = "sb-" + projectRef + "-auth-token";
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(session));
    localStorage.setItem("currentWorker", "notification tester");
    localStorage.setItem("currentWorkerDisplay", "Notification Tester");
    localStorage.setItem("currentUserEmail", email);
    localStorage.setItem("currentUserRole", "admin");
    localStorage.setItem("currentAccountStatus", "approved");
    localStorage.setItem("jgcStayLoggedIn", "true");
    sessionStorage.setItem("jgcActiveSession", "true");
    localStorage.setItem("jgcPushOnboarding:v1:notification tester", JSON.stringify({ choice: "dismissed" }));

    window.notificationTestHidden = sessionStorage.getItem("notification-test-hidden") === "true";
    Object.defineProperty(document, "hidden", { configurable: true, get: () => window.notificationTestHidden });
  }, { session: sessionFor(firstSession), projectRef: project, email: user.email });

  await context.route("**/__notification_test.html", (route) => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><html><head><title>Notification test</title></head><body><script src="/vendor/supabase-js.min.js"></script><script src="/common.js?v=84"></script></body></html>'
  }));
  await context.route(origin + "/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    let body = [];
    if (url.pathname === "/auth/v1/user") body = user;
    if (url.pathname === "/rest/v1/notifications" && method === "GET") {
      state.bellReads++;
      body = state.notifications;
    }
    if (url.pathname === "/rest/v1/work_order_labour" && method === "GET") state.labourReads++;
    if (url.pathname === "/rest/v1/safety_acknowledgements" && method === "GET") state.acknowledgementReads++;
    if (url.pathname === "/rest/v1/notification_settings") {
      if (method === "GET") {
        state.settingsReads++;
        if (state.failNextRead) {
          state.failNextRead = false;
          return route.fulfill({ status: 403, json: { message: "Test temporary access failure" } });
        }
        body = state.settings;
      } else if (method === "PATCH") {
        state.settingsWrites++;
        Object.assign(state.settings.find((row) => "eq." + row.id === url.searchParams.get("id")), route.request().postDataJSON());
      }
    }
    if (String(route.request().headers().accept).includes("vnd.pgrst.object") && Array.isArray(body)) body = body[0] ?? null;
    await route.fulfill({ json: body });
  });
  return state;
}

async function setHidden(page, hidden) {
  await page.evaluate((value) => {
    window.notificationTestHidden = value;
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

async function openBell(page) {
  await page.locator("#jgcNotificationButton").click();
  await expect(page.locator("#jgcNotificationPanel")).toBeVisible();
}

test("notification settings are read once across concurrent tabs, page loads and token refresh", async ({ page, context }) => {
  const state = await prepare(context);
  const second = await context.newPage();
  await Promise.all([page.goto("/__notification_test.html"), second.goto("/__notification_test.html")]);
  await expect(page.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  await expect(second.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  expect(state.settingsReads).toBe(1);
  expect(state.labourReads).toBe(0);

  await second.evaluate(({ projectRef, session }) => {
    localStorage.setItem("sb-" + projectRef + "-auth-token", JSON.stringify(session));
  }, { projectRef: project, session: sessionFor(firstSession, Math.floor(Date.now() / 1000) + 10) });
  await second.reload();
  await expect(second.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  expect(state.settingsReads).toBe(1);

  await second.evaluate(({ projectRef, session }) => {
    localStorage.setItem("sb-" + projectRef + "-auth-token", JSON.stringify(session));
  }, { projectRef: project, session: sessionFor(secondSession) });
  await second.reload();
  await expect(second.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  expect(state.settingsReads).toBe(2);
});

test("a hidden portal tab pauses checks and catches up immediately when visible", async ({ page, context }) => {
  const state = await prepare(context);
  await page.clock.install();
  await page.goto("/__notification_test.html");
  await expect(page.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  await setHidden(page, true);
  const before = state.bellReads;
  await page.clock.fastForward(10 * 60 * 1000);
  expect(state.bellReads).toBe(before);
  expect(state.settingsReads).toBe(1);

  state.notifications.push({ id: "alert-1", title: "New Job Notes reminder", target_profile_id: user.id });
  await setHidden(page, false);
  await expect(page.locator("#jgcNotificationButton")).toHaveClass(/has-unread/);
  expect(state.bellReads).toBe(before + 1);
  expect(state.settingsReads).toBe(1);

  await page.clock.fastForward(2 * 60 * 1000);
  await expect.poll(() => state.bellReads).toBe(before + 2);
  await openBell(page);
  await expect(page.locator("#jgcNotificationList")).toContainText("New Job Notes reminder");
});

test("foreground tabs refresh the bell as soon as the service worker reports a push", async ({ page, context }) => {
  const state = await prepare(context);
  await page.goto("/__notification_test.html");
  await expect(page.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  state.notifications.push({ id: "alert-2", title: "Timesheet reminder", target_profile_id: user.id });
  await page.evaluate(() => {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "JGC_NOTIFICATION_RECEIVED" } }));
  });
  await expect(page.locator("#jgcNotificationButton")).toHaveClass(/has-unread/);
  expect(state.bellReads).toBe(2);
  expect(state.settingsReads).toBe(1);
});

test("saved settings invalidate other signed-in tabs and a failed settings request can retry", async ({ page, context }) => {
  const state = await prepare(context);
  state.failNextRead = true;
  await page.goto("/__notification_test.html");
  await expect(page.locator("#jgcNotificationList")).toHaveText("No notifications right now.");
  expect(state.settingsReads).toBe(1);

  const settings = await context.newPage();
  await settings.goto("/notification-settings.html");
  const switchControl = settings.getByRole("checkbox", { name: "Admins receive jsa_acknowledgement", exact: true });
  await expect(switchControl).toBeVisible();
  expect(state.settingsReads).toBe(2);
  const initialAcknowledgementReads = state.acknowledgementReads;
  await switchControl.check();
  await expect(settings.locator("#settingsStatus")).toHaveText("Setting saved.");
  expect(state.settingsWrites).toBe(1);

  await openBell(page);
  await expect.poll(() => state.acknowledgementReads).toBe(initialAcknowledgementReads + 1);
  expect(state.labourReads).toBe(0);
  expect(state.settingsReads).toBe(3);
});

test("the service worker shows the device notification and only wakes visible tabs", async () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const events = {};
  const posted = [];
  const shown = [];
  const self = {
    addEventListener: (name, listener) => { events[name] = listener; },
    registration: { showNotification: async (title, options) => shown.push({ title, options }) },
    clients: {
      matchAll: async () => [
        { visibilityState: "visible", postMessage: (message) => posted.push(["visible", message]) },
        { visibilityState: "hidden", postMessage: (message) => posted.push(["hidden", message]) }
      ]
    }
  };
  vm.runInNewContext(fs.readFileSync("service-worker.js", "utf8"), { self, console });
  const pending = [];
  events.push({
    data: { json: () => ({ title: "Job Notes reminder", notification_id: "example-id" }) },
    waitUntil: (promise) => pending.push(promise)
  });
  await Promise.all(pending);

  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({ title: "Job Notes reminder", options: { tag: "example-id" } });
  expect(posted).toEqual([["visible", { type: "JGC_NOTIFICATION_RECEIVED" }]]);
});
