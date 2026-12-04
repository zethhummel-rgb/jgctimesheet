const JGC_SUPABASE_URL = "https://xnrljkkszoimegfivlya.supabase.co";
const JGC_SUPABASE_KEY = "sb_publishable_k_m_R-jzMnsnHhNY_OHwJA_cbO1qO58";
// Who receives admin notices (schedule, notifications). Never used to grant admin rights.
const JGC_ADMIN_EMAILS = ["zeth@johngordonconstruction.com", "jeff@johngordonconstruction.com"];
const JGC_GOOGLE_CALENDAR_SCRIPT_URL = "https://script.google.com/macros/s/AKfycby0Z_lMrs25SO3G4L8cK46vs7ZVcrVH9nxsLsZxyIhpwjsuveu4L3DGlso0xPORmaXf/exec";
const JGC_PUSH_VAPID_PUBLIC_KEY = "BOpdsPpzS67XkYTNHcPDQiLAGaL70bg2KOfYmBFe9CrhenrD9vXhI8ivuZZlCU_EcA8aQH89H1hhNNaDso43XvY";
const JGC_PUSH_FUNCTION_NAME = "send-push-notification";
const JGC_PUSH_SENT_SESSION_IDS = new Set();
const JGC_PUSH_IN_FLIGHT_IDS = new Set();
const JGC_SCRIPT_LOAD_PROMISES = new Map();
let jgcLoadedNotificationRecords = [];
const JGC_NOTIFICATION_SETTINGS_CACHE_KEY = "jgcNotificationSettings:v1";
const JGC_NOTIFICATION_SETTINGS_REVISION_KEY = "jgcNotificationSettingsRevision";
let jgcNotificationSettingsCache = null;
let jgcNotificationSettingsRequest = null;
let jgcNotificationSettingsRevision = "";
// Release 1001 retired the old Subcontractor Access sign-in, a device-only session with this role.
// Subcontractors and visitors use each site's Job Board QR code instead.
const JGC_RETIRED_SUBCONTRACTOR_ROLE = "subcontractor";
clearJgcRetiredSubcontractorSession();
const JGC_LIMITED_ACCESS_STATUS = "limited";
const JGC_LIMITED_ACCESS_HOME_PAGE = "limited-access.html";
const JGC_LIMITED_ACCESS_ALLOWED_PAGES = [
  "limited-access.html"
];
const JGC_DESIGN_SYSTEM_VERSION = "14";
const JGC_UPLOAD_SYSTEM_VERSION = "3";
const JGC_ADMIN_GLOBAL_SEARCH_VERSION = "11";
const JGC_THEME_PREFERENCE_TABLE = "portal_user_preferences";
const JGC_THEME_STORAGE_KEY = "jgcPortalTheme";
const JGC_THEME_ACCOUNT_STORAGE_PREFIX = "jgcPortalTheme:";
const JGC_THEME_PENDING_STORAGE_PREFIX = "jgcPortalThemePending:";
const JGC_THEME_CHOICES = new Set(["dark", "light"]);
let JGC_THEME_PREFERENCE_USER_ID = "";
let JGC_THEME_CHANGE_REVISION = 0;
const JGC_DIAGNOSTICS_QUEUE_KEY = "jgcDiagnosticsQueue";
const JGC_DIAGNOSTICS_DEDUPE_KEY = "jgcDiagnosticsDedupe";
const JGC_ADMIN_NAV_ITEMS = [
  { key: "summary", label: "Summary", href: "admin.html?tab=summary" },
  { key: "timesheets", label: "Timesheets", href: "admin.html?tab=timesheets" },
  { key: "accounting", label: "Accounting", href: "accounting-admin.html", standalone: true },
  { key: "safetyRecords", label: "Safety Records", href: "admin.html?tab=safetyRecords" },
  { key: "vacation", label: "Vacation Requests", href: "admin.html?tab=vacation" },
  { key: "tasks", label: "Tasks", href: "admin.html?tab=tasks" },
  { key: "workOrders", label: "Work Orders", href: "admin.html?tab=workOrders" },
  { key: "purchaseOrders", label: "Purchase Orders", href: "purchase-orders-admin.html", standalone: true },
  { key: "adminTools", label: "Admin Tools", href: "admin.html?tab=adminTools" }
];
let JGC_ACCOUNTING_ACCESS_ALLOWED = null;
const JGC_ADMIN_TOOL_SECTIONS = new Set([
  "employeeProfile",
  "certificates",
  "noticePolicy",
  "jobs",
  "equipment",
  "contacts",
  "subcontractorsSuppliers",
  "backups"
]);

function runJgcBackgroundTask(callback, timeoutMs) {
  const run = function() {
    Promise.resolve()
      .then(callback)
      .catch((error) => console.warn("JGC background task could not finish.", error));
  };

  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(run, { timeout: Number(timeoutMs || 1500) });
    return;
  }

  window.setTimeout(run, 250);
}

function loadJgcScriptOnce(src, globalName, fallbackSrc) {
  if (globalName && window[globalName]) {
    return Promise.resolve(window[globalName]);
  }

  const key = String(src || "").trim();
  if (!key) {
    return Promise.reject(new Error("A script source is required."));
  }

  if (JGC_SCRIPT_LOAD_PROMISES.has(key)) {
    return JGC_SCRIPT_LOAD_PROMISES.get(key);
  }

  const loadSource = function(source) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-jgc-lazy-src="' + source + '"]');
      if (existing && existing.dataset.jgcLoaded === "true") {
        resolve(globalName ? window[globalName] : true);
        return;
      }

      const script = existing || document.createElement("script");
      script.async = true;
      script.src = source;
      script.setAttribute("data-jgc-lazy-src", source);
      script.addEventListener("load", function() {
        script.dataset.jgcLoaded = "true";
        if (globalName && !window[globalName]) {
          reject(new Error(globalName + " did not become available."));
          return;
        }
        resolve(globalName ? window[globalName] : true);
      }, { once: true });
      script.addEventListener("error", function() {
        script.remove();
        reject(new Error("Could not load " + source));
      }, { once: true });

      if (!existing) {
        document.head.appendChild(script);
      }
    });
  };

  const promise = loadSource(key)
    .catch((error) => fallbackSrc ? loadSource(fallbackSrc) : Promise.reject(error))
    .catch((error) => {
      JGC_SCRIPT_LOAD_PROMISES.delete(key);
      throw error;
    });

  JGC_SCRIPT_LOAD_PROMISES.set(key, promise);
  return promise;
}

function loadJgcDesignSystem() {
  if (document.querySelector("link[data-jgc-design-system]")) {
    return;
  }

  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = "jgc-design-system.css?v=" + JGC_DESIGN_SYSTEM_VERSION;
  stylesheet.setAttribute("data-jgc-design-system", JGC_DESIGN_SYSTEM_VERSION);
  document.head.appendChild(stylesheet);
}

loadJgcDesignSystem();

function loadJgcReadabilityStyles() {
  if (document.querySelector("link[data-jgc-readability]")) return;
  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = new URL("portal-readability.css?v=2", document.currentScript?.src || document.baseURI).href;
  stylesheet.setAttribute("data-jgc-readability", "1");
  document.head.appendChild(stylesheet);
}

loadJgcReadabilityStyles();

function loadJgcUploadStyles() {
  if (document.querySelector("link[data-jgc-upload-system]")) {
    return;
  }

  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = "shared-uploads.css?v=" + JGC_UPLOAD_SYSTEM_VERSION;
  stylesheet.setAttribute("data-jgc-upload-system", JGC_UPLOAD_SYSTEM_VERSION);
  document.head.appendChild(stylesheet);
}

function getJgcUploadSystem() {
  loadJgcUploadStyles();
  return loadJgcScriptOnce(
    "shared-uploads.js?v=" + JGC_UPLOAD_SYSTEM_VERSION,
    "JGCUploads"
  ).then((uploads) => uploads.configure({
    projectUrl: JGC_SUPABASE_URL,
    publishableKey: JGC_SUPABASE_KEY,
    createClient: createJgcSupabaseClient
  }));
}

async function uploadJgcFile(options) {
  const uploads = await getJgcUploadSystem();
  return uploads.uploadResult(options);
}

async function openJgcSignedFile(options) {
  const uploads = await getJgcUploadSystem();
  return uploads.openSignedFile(options);
}

window.loadJgcScriptOnce = loadJgcScriptOnce;
window.getJgcUploadSystem = getJgcUploadSystem;
window.uploadJgcFile = uploadJgcFile;
window.openJgcSignedFile = openJgcSignedFile;
runJgcBackgroundTask(() => getJgcUploadSystem(), 2500);

function jgcScheduleArray(value) {
  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [value];
    } catch (error) {
      return [value];
    }
  }

  return [];
}

function jgcScheduleEventTitle(event) {
  const title = String(event && (event.title || event.job_name || event.location) || "").trim();
  const jobName = String(event && event.job_name || "").trim();
  const label = jobName && title && jobName !== title
    ? jobName + " - " + title
    : (title || jobName || "Schedule Event");

  return "[JGC] " + label;
}

function jgcAddDays(dateValue, days) {
  const date = new Date(String(dateValue || "") + "T00:00:00");
  date.setDate(date.getDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

function jgcScheduleEventDescription(event) {
  const employeeNames = jgcScheduleArray(event && event.employee_names).filter(Boolean).join(", ");
  const vehicle = String(event && (event.equipment_name || event.vehicle_name || "") || "").trim();
  const lines = [
    event && event.job_name ? "Job: " + [event.job_number, event.job_name].filter(Boolean).join(" - ") : "",
    employeeNames ? "Employees: " + employeeNames : "",
    vehicle ? "Vehicle / Equipment: " + vehicle : "",
    event && event.location ? "Location: " + event.location : "",
    event && event.maintenance_reason ? "Reason: " + event.maintenance_reason : "",
    event && event.notes ? "Notes: " + event.notes : "",
    "",
    "Created from JGC Portal.",
    "Portal Event ID: " + ((event && event.id) || "")
  ];

  return lines.filter(function(line, index) {
    return line || index === lines.length - 2;
  }).join("\n");
}

function buildJgcGoogleCalendarPayload(event, action) {
  return {
    action: action || "upsert",
    event: {
      id: event.id,
      sync_table: event.google_sync_table || event.sync_table || "schedule_events",
      google_event_id: event.google_event_id || "",
      event_type: event.event_type || "work",
      event_date: event.event_date,
      end_date: event.end_date || event.event_date,
      all_day: Boolean(event.all_day),
      start_time: event.start_time || "07:00",
      end_time: event.end_time || "07:30",
      title: jgcScheduleEventTitle(event),
      description: jgcScheduleEventDescription(event),
      location: event.location || "",
      job_name: event.job_name || "",
      job_number: event.job_number || "",
      employee_names: jgcScheduleArray(event.employee_names),
      employee_emails: jgcScheduleArray(event.employee_emails),
      notes: event.notes || "",
      maintenance_reason: event.maintenance_reason || ""
    }
  };
}

function getJgcGoogleSyncTable(event) {
  const table = String(event && (event.google_sync_table || event.sync_table) || "schedule_events");
  return table === "vacation_requests" ? "vacation_requests" : "schedule_events";
}

async function markJgcScheduleGoogleSyncStatus(supabaseClient, eventId, status, errorText, syncTable) {
  if (!supabaseClient || !eventId) {
    return;
  }

  const record = {
    google_sync_status: status || "not_synced",
    google_sync_error: errorText || null
  };

  if (status === "synced") {
    record.google_synced_at = new Date().toISOString();
  } else {
    record.google_synced_at = null;
  }

  await supabaseClient
    .from(syncTable === "vacation_requests" ? "vacation_requests" : "schedule_events")
    .update(record)
    .eq("id", eventId);
}

async function syncJgcScheduleEventToGoogle(supabaseClient, event, action) {
  if (!event || !event.id) {
    return { ok: false, skipped: true, error: "Missing schedule event." };
  }

  const syncTable = getJgcGoogleSyncTable(event);

  if (!JGC_GOOGLE_CALENDAR_SCRIPT_URL) {
    await markJgcScheduleGoogleSyncStatus(supabaseClient, event.id, "not_synced", "Google Calendar script URL is not configured.", syncTable);
    return { ok: false, skipped: true, error: "Google Calendar script URL is not configured." };
  }

  try {
    if (action !== "delete") {
      await markJgcScheduleGoogleSyncStatus(supabaseClient, event.id, "not_synced", null, syncTable);
    }

    const {data: ticket,error: ticketError} = await supabaseClient.rpc('prepare_calendar_sync', {p_action: action || 'upsert',p_source_table: syncTable,p_source_id: event.id});
    if (ticketError || !ticket?.ticket) throw new Error(ticketError?.message || 'Calendar authorization unavailable.');
    await fetch(JGC_GOOGLE_CALENDAR_SCRIPT_URL, {
      method: "POST",
      mode: "no-cors",
      headers: {
        "Content-Type": "text/plain;charset=utf-8"
      },
      body: JSON.stringify({...ticket.legacy_payload,ticket: ticket.ticket})
    });


    return { ok: true };
  } catch (error) {
    const message = error && error.message ? error.message : String(error || "Google Calendar sync failed.");
    await markJgcScheduleGoogleSyncStatus(supabaseClient, event.id, "sync_failed", message, syncTable);
    return { ok: false, error: message };
  }
}

async function pullJgcGoogleCalendarUpdates(client) {
  if (!JGC_GOOGLE_CALENDAR_SCRIPT_URL) {
    return { ok: false, error: "Google Calendar script URL is not configured." };
  }

  try {
    const calendarClient=client || createJgcSupabaseClient();
    const {data: ticket,error: ticketError}=await calendarClient.rpc('prepare_calendar_sync',{p_action:'pull_google_updates',p_source_table:null,p_source_id:null});
    if(ticketError || !ticket?.ticket)throw new Error(ticketError?.message || 'Calendar authorization unavailable.');
    await fetch(JGC_GOOGLE_CALENDAR_SCRIPT_URL, {
      method: "POST",
      mode: "no-cors",
      headers: {
        "Content-Type": "text/plain;charset=utf-8"
      },
      body: JSON.stringify({...ticket.legacy_payload,ticket: ticket.ticket})
    });

    return { ok: true };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error || "Google Calendar pull failed.") };
  }
}

function getJgcScheduleSyncLabel(event) {
  const status = String(event && event.google_sync_status || "not_synced").toLowerCase();
  const isSyncedVacation = Boolean(event && event.google_event_id && event.start_date);

  if (status === "synced" || isSyncedVacation) {
    return "Synced";
  }

  if (status === "sync_failed") {
    return "Sync Failed";
  }

  return "Not Synced";
}

function getJgcScheduleSyncClass(event) {
  const status = String(event && event.google_sync_status || "not_synced").toLowerCase();
  if (event && event.google_event_id && event.start_date) {
    return "synced";
  }
  return status === "synced" ? "synced" : (status === "sync_failed" ? "failed" : "pending");
}

function applyJgcPortalName() {
  const pageTitles = {
    "accounts.html": "Accounts",
    "acknowledge.html": "Safety Acknowledgement",
    "accident-report.html": "Supervisor Accident Investigation",
    "admin.html": "Admin",
    "aerial-lifts.html": "Aerial Lift Inspection",
    "certificates-admin.html": "Admin Certificates",
    "certificates.html": "Certificates",
    "contacts.html": "Contacts",
    "subcontractors-suppliers.html": "Subcontractors / Suppliers",
    "daily-site-report.html": "Daily Site Report",
    "equipment-vehicles.html": "Equipment / Vehicles",
    "field-calculator.html": "Field Calculator",
    "employee-injury-report.html": "Employee Injury Report",
    "forklift.html": "Forklift Inspection",
    "harness.html": "Harness Inspection",
    "home.html": "Home",
    "hot-work-permit.html": "Hot Work Permit",
    "confined-space-permit.html": "Confined Space Permit",
    "index.html": "Login",
    "inspections.html": "Inspections",
    "incident-report.html": "Incident / Near Miss Report",
    "jsa.html": "JSA",
    "previous-inspections.html": "Previous Inspections",
    "permits.html": "Permits",
    "excavation-permit.html": "Excavation Permit",
    "reset-password.html": "Reset Password",
    "tele-handler.html": "Telehandler Inspection",
    "tasks.html": "Tasks",
    "timesheet.html": "Timesheets",
    "toolbox-talks.html": "Tool Box Talks",
    "todays-inspections.html": "Today's Inspections",
    "vacation-request.html": "Vacation Request",
    "work-orders.html": "Work Orders",
    "policies-announcements.html": "Policies/Announcements",
    "purchase-orders.html": "Purchase Orders",
    "purchase-orders-admin.html": "Purchase Order Admin",
    "job-lists.html": "Job Notes",
    "job-lists-admin.html": "Job Notes Admin",
    "diagnostics-admin.html": "Diagnostics",
    "reports.html": "Reports"
  };
  const page = window.location.pathname.split("/").pop() || "index.html";
  const section = pageTitles[page];

  document.title = section ? "JGC Portal - " + section : "JGC Portal";

  if (page === "index.html") {
    const loginTitle = document.querySelector("body > h2");

    if (loginTitle) {
      loginTitle.textContent = "JGC Portal";
    }
  }

  if (page === "home.html") {
    const heroTitle = document.querySelector(".hero h1");

    if (heroTitle) {
      heroTitle.textContent = "JGC Portal";
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", applyJgcPortalName);
} else {
  applyJgcPortalName();
}

function normalizeJgcThemePreference(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return JGC_THEME_CHOICES.has(normalized) ? normalized : "dark";
}

function getStoredJgcThemePreference(userId) {
  try {
    const accountTheme = userId
      ? localStorage.getItem(JGC_THEME_ACCOUNT_STORAGE_PREFIX + userId)
      : "";
    return normalizeJgcThemePreference(accountTheme || localStorage.getItem(JGC_THEME_STORAGE_KEY));
  } catch (error) {
    return "dark";
  }
}

function storeJgcThemePreference(theme, userId) {
  const normalized = normalizeJgcThemePreference(theme);
  try {
    localStorage.setItem(JGC_THEME_STORAGE_KEY, normalized);
    if (userId) {
      localStorage.setItem(JGC_THEME_ACCOUNT_STORAGE_PREFIX + userId, normalized);
    }
  } catch (error) {
    console.warn("The appearance preference could not be cached in this browser.", error);
  }
  return normalized;
}

function updateJgcThemeMeta() {
  if (!document.head) {
    return;
  }

  let themeMeta = document.querySelector('meta[name="theme-color"]');
  if (!themeMeta) {
    themeMeta = document.createElement("meta");
    themeMeta.name = "theme-color";
    document.head.appendChild(themeMeta);
  }
  // The status-bar strip and top bar are JGC green in both themes, so the browser chrome matches.
  themeMeta.content = "#0b5e3b";
}

function updateJgcAppearanceSettingsUi(theme) {
  const normalized = normalizeJgcThemePreference(theme);
  document.querySelectorAll("[data-jgc-theme-choice]").forEach(function(button) {
    const selected = button.getAttribute("data-jgc-theme-choice") === normalized;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function applyJgcTheme(theme) {
  const normalized = normalizeJgcThemePreference(theme || getStoredJgcThemePreference(JGC_THEME_PREFERENCE_USER_ID));
  document.documentElement.setAttribute("data-jgc-theme", normalized);
  document.documentElement.style.colorScheme = normalized;

  if (document.body) {
    document.body.classList.add("jgc-theme");
    document.body.classList.toggle("jgc-theme--light", normalized === "light");
    document.body.classList.toggle("jgc-theme--dark", normalized === "dark");
  }

  updateJgcThemeMeta();
  updateJgcAppearanceSettingsUi(normalized);
  window.dispatchEvent(new CustomEvent("jgc-theme-change", { detail: { theme: normalized } }));
  return normalized;
}

applyJgcTheme(getStoredJgcThemePreference());

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", function() { applyJgcTheme(); });
} else {
  applyJgcTheme();
}

// A new Portal release must never reload a page someone is typing or signing on: the update then applies on
// the next page they open. (Release 1003: Job Board visitors lost their sign-in details to these reloads.)
let jgcPageHasInput = false;
document.addEventListener("input", function() { jgcPageHasInput = true; }, true);
document.addEventListener("change", function() { jgcPageHasInput = true; }, true);

function hasJgcWorkInProgress() {
  return jgcPageHasInput || Boolean(document.querySelector("dialog[open], [data-jgc-keep-open]:not([hidden])"));
}

// People who scan a Job Board, safety acknowledgement or equipment QR code without a Portal account do not
// need the Portal's offline copy (about 870 files) downloaded to their phone.
function isJgcPublicQrVisit() {
  const page = getCurrentJgcPageName();
  let signedIn = false;
  try { signedIn = Boolean(localStorage.getItem("currentWorker")); } catch (error) { signedIn = false; }
  return ["job-board.html", "acknowledge.html", "equipment-inspection.html"].includes(page) && !signedIn;
}

function activateJgcPwa() {
  if (!document.querySelector('link[rel="manifest"]')) {
    const manifest = document.createElement("link");
    manifest.rel = "manifest";
    manifest.href = "manifest.json?v=3";
    document.head.appendChild(manifest);
  }

  const metaTags = [
    { name: "theme-color", content: "#0b5e3b" },
    { name: "apple-mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-title", content: "JGC Portal" },
    { name: "apple-mobile-web-app-status-bar-style", content: "black" }
  ];

  metaTags.forEach((tag) => {
    if (document.querySelector('meta[name="' + tag.name + '"]')) {
      return;
    }

    const meta = document.createElement("meta");
    meta.name = tag.name;
    meta.content = tag.content;
    document.head.appendChild(meta);
  });

  if (!document.querySelector('link[rel="apple-touch-icon"]')) {
    const appleIcon = document.createElement("link");
    appleIcon.rel = "apple-touch-icon";
    appleIcon.href = "icon-180.png?v=3";
    document.head.appendChild(appleIcon);
  }

  if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
    window.addEventListener("load", function() {
      let refreshing = false;
      // A page that opened without a worker is already up to date, so the first install does not reload it.
      const hadController = Boolean(navigator.serviceWorker.controller);

      function askWorkerToActivate(worker) {
        if (worker) {
          worker.postMessage({ type: "SKIP_WAITING" });
        }
      }

      function checkForUpdate(registration) {
        if (registration && typeof registration.update === "function") {
          registration.update().catch(function(error) {
            console.warn("JGC Portal update check failed.", error);
          });
        }
      }

      navigator.serviceWorker.addEventListener("controllerchange", function() {
        if (refreshing || !hadController || hasJgcWorkInProgress()) {
          return;
        }

        refreshing = true;
        window.location.reload();
      });

      if (!hadController && isJgcPublicQrVisit()) {
        return;
      }

      navigator.serviceWorker.register("service-worker.js", { updateViaCache: "none" }).then(function(registration) {
        checkForUpdate(registration);

        if (registration.waiting) {
          askWorkerToActivate(registration.waiting);
        }

        registration.addEventListener("updatefound", function() {
          const newWorker = registration.installing;

          if (!newWorker) {
            return;
          }

          newWorker.addEventListener("statechange", function() {
            if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
              askWorkerToActivate(newWorker);
            }
          });
        });

        window.setInterval(function() {
          checkForUpdate(registration);
        }, 3 * 60 * 1000);

        document.addEventListener("visibilitychange", function() {
          if (document.visibilityState === "visible") {
            checkForUpdate(registration);
          }
        });

        window.addEventListener("focus", function() {
          checkForUpdate(registration);
        });
      }).catch(function(error) {
        console.warn("JGC Portal service worker could not be registered.", error);
      });
    });
  }
}

function activateJgcOfflineSupport() {
  if (document.querySelector('script[data-jgc-offline-sync="true"]')) {
    return;
  }

  window.__jgcSyncStates = window.__jgcSyncStates || {};
  const script = document.createElement("script");
  script.src = "offline-sync.js?v=3";
  script.async = true;
  script.dataset.jgcOfflineSync = "true";
  document.head.appendChild(script);
}

activateJgcOfflineSupport();

// Purchase orders wait on this phone until the Purchase Orders page sends them (a weak signal, a closed app).
// Other Portal pages show how many are waiting, with a link that sends them.
async function countJgcWaitingPurchaseOrders() {
  const client = createJgcSupabaseClient();
  const owner = await getJgcNotificationCurrentUserId(client);
  if (!owner) return 0;
  const pending = await new Promise(function(resolve) {
    let request = null;
    try {
      request = window.indexedDB ? window.indexedDB.open("jgc-digital-purchase-orders") : null;
    } catch (error) {
      request = null;
    }
    if (!request) {
      resolve(0);
      return;
    }
    // Never create the PO store from here: on a phone that has never used POs, cancel instead.
    request.onupgradeneeded = function() { request.transaction.abort(); };
    request.onerror = function() { resolve(0); };
    request.onblocked = function() { resolve(0); };
    request.onsuccess = function() {
      const db = request.result;
      try {
        const accountStore = db.objectStoreNames.contains("drafts_by_account");
        const storeName = accountStore ? "drafts_by_account" : "drafts";
        if (!db.objectStoreNames.contains(storeName)) {
          db.close();
          resolve(0);
          return;
        }
        const store = db.transaction(storeName, "readonly").objectStore(storeName);
        const isWaiting = function(draft) {
          const draftOwner = accountStore ? draft && draft.owner_profile_id : draft && draft.po && draft.po.creator_profile_id;
          return draftOwner === owner && (draft.pending_submit || draft.dirty || draft.pending_cancel || draft.assignment_dirty);
        };
        if (accountStore) {
          const all = store.index("owner_profile_id").getAll(owner);
          all.onsuccess = function() { db.close(); resolve((all.result || []).filter(isWaiting).length); };
          all.onerror = function() { db.close(); resolve(0); };
        } else {
          // Read old drafts one at a time until the PO page upgrades this phone's store.
          let count = 0;
          const cursor = store.openCursor();
          cursor.onsuccess = function() {
            const entry = cursor.result;
            if (!entry) { db.close(); resolve(count); return; }
            if (isWaiting(entry.value)) count++;
            entry.continue();
          };
          cursor.onerror = function() { db.close(); resolve(0); };
        }
      } catch (error) {
        db.close();
        resolve(0);
      }
    };
  });
  // Do not display the previous account's reminder if sign-in changed during the read.
  return await getJgcNotificationCurrentUserId(client) === owner ? pending : 0;
}

async function remindJgcWaitingPurchaseOrders() {
  const page = getCurrentJgcPageName();
  const embedded = new URLSearchParams(window.location.search).get("embedded") === "1";
  if (embedded || ["purchase-orders.html", "index.html", "reset-password.html", "job-board.html"].includes(page) || !getCurrentWorkerRecord().key) {
    return;
  }
  const pending = await countJgcWaitingPurchaseOrders();
  if (!pending) {
    return;
  }
  const detail = { source: "purchase-orders", pending: pending, status: "idle", message: "", href: "purchase-orders.html", label: pending === 1 ? "purchase order waiting to send" : "purchase orders waiting to send" };
  window.__jgcSyncStates = window.__jgcSyncStates || {};
  window.__jgcSyncStates["purchase-orders"] = detail;
  if (typeof window.reportJgcSyncState === "function") {
    window.reportJgcSyncState("purchase-orders", detail);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", remindJgcWaitingPurchaseOrders);
} else {
  remindJgcWaitingPurchaseOrders();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", activateJgcPwa);
} else {
  activateJgcPwa();
}

const JGC_SUPABASE_AUTH_STORAGE_PREFIX = "sb-" + new URL(JGC_SUPABASE_URL).hostname.split(".")[0] + "-auth-token";

function getJgcSupabaseAuthStorageTarget() {
  try {
    return localStorage.getItem("jgcStayLoggedIn") === "false" ? sessionStorage : localStorage;
  } catch (error) {
    return localStorage;
  }
}

function getJgcSupabaseAuthStorageOtherTarget() {
  return getJgcSupabaseAuthStorageTarget() === sessionStorage ? localStorage : sessionStorage;
}

const JGC_SUPABASE_AUTH_STORAGE = {
  getItem(key) {
    try {
      return getJgcSupabaseAuthStorageTarget().getItem(key);
    } catch (error) {
      return null;
    }
  },
  setItem(key, value) {
    const target = getJgcSupabaseAuthStorageTarget();
    const otherTarget = getJgcSupabaseAuthStorageOtherTarget();
    target.setItem(key, value);
    otherTarget.removeItem(key);
  },
  removeItem(key) {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      // Storage may be unavailable in a restricted browser context.
    }

    try {
      sessionStorage.removeItem(key);
    } catch (error) {
      // Storage may be unavailable in a restricted browser context.
    }
  }
};

function getJgcSupabaseAuthStorageKeys(storage) {
  const keys = [];

  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && key.indexOf(JGC_SUPABASE_AUTH_STORAGE_PREFIX) === 0) {
        keys.push(key);
      }
    }
  } catch (error) {
    return [];
  }

  return keys;
}

function setJgcAuthPersistencePreference(stayLoggedIn) {
  const target = stayLoggedIn ? localStorage : sessionStorage;
  const source = stayLoggedIn ? sessionStorage : localStorage;

  try {
    getJgcSupabaseAuthStorageKeys(source).forEach((key) => {
      const value = source.getItem(key);
      if (value !== null) {
        target.setItem(key, value);
        source.removeItem(key);
      }
    });
    localStorage.setItem("jgcStayLoggedIn", stayLoggedIn ? "true" : "false");
  } catch (error) {
    console.warn("Supabase session persistence could not be changed.", error);
  }
}

let jgcSharedSupabaseClient = null;

function createJgcSupabaseClient() {
  if (!jgcSharedSupabaseClient && window.supabase) {
    jgcSharedSupabaseClient = window.supabase.createClient(JGC_SUPABASE_URL, JGC_SUPABASE_KEY, {
        auth: {
          persistSession: true,
          storage: JGC_SUPABASE_AUTH_STORAGE
        }
      });
  }
  return jgcSharedSupabaseClient;
}

window.setJgcAuthPersistencePreference = setJgcAuthPersistencePreference;

function getJgcDiagnosticsQueue() {
  try {
    const saved = JSON.parse(localStorage.getItem(JGC_DIAGNOSTICS_QUEUE_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch (error) {
    return [];
  }
}

function saveJgcDiagnosticsQueue(events) {
  try {
    localStorage.setItem(JGC_DIAGNOSTICS_QUEUE_KEY, JSON.stringify((events || []).slice(-100)));
  } catch (error) {
    console.warn("The local diagnostics queue could not be saved.", error);
  }
}

function sanitizeJgcDiagnosticValue(value, depth) {
  const level = Number(depth || 0);
  if (level > 4) {
    return "[DETAIL LIMIT]";
  }
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    return value.length > 1600 ? value.slice(0, 1600) + "..." : value;
  }
  if (value instanceof Error) {
    return {
      name: sanitizeJgcDiagnosticValue(value.name, level + 1),
      message: sanitizeJgcDiagnosticValue(value.message, level + 1),
      code: sanitizeJgcDiagnosticValue(value.code, level + 1),
      stack: sanitizeJgcDiagnosticValue(value.stack, level + 1)
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map(function(item) {
      return sanitizeJgcDiagnosticValue(item, level + 1);
    });
  }
  if (typeof value === "object") {
    const clean = {};
    Object.keys(value).slice(0, 50).forEach(function(key) {
      if (/token|secret|password|authorization|cookie|api.?key|credential/i.test(key)) {
        clean[key] = "[REDACTED]";
        return;
      }
      clean[key] = sanitizeJgcDiagnosticValue(value[key], level + 1);
    });
    return clean;
  }
  return String(value);
}

function createJgcDiagnosticId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return "diag-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

function getJgcDiagnosticActorName() {
  try {
    const worker = typeof getCurrentWorkerRecord === "function" ? getCurrentWorkerRecord() : null;
    return String(worker && (worker.display || worker.email || worker.key) || "").trim();
  } catch (error) {
    return "";
  }
}

function shouldRecordJgcDiagnostic(event) {
  const key = [event.category, event.event_type, event.message, event.page_url, event.record_id].join("|");
  const now = Date.now();
  try {
    const saved = JSON.parse(sessionStorage.getItem(JGC_DIAGNOSTICS_DEDUPE_KEY) || "{}");
    if (Number(saved[key] || 0) > now - 60000) {
      return false;
    }
    saved[key] = now;
    Object.keys(saved).forEach(function(savedKey) {
      if (Number(saved[savedKey] || 0) < now - 300000) {
        delete saved[savedKey];
      }
    });
    sessionStorage.setItem(JGC_DIAGNOSTICS_DEDUPE_KEY, JSON.stringify(saved));
  } catch (error) {
    // Dedupe is optional when storage is unavailable.
  }
  return true;
}

function normalizeJgcDiagnosticEvent(options) {
  const config = options || {};
  const severity = ["info", "warning", "error"].includes(config.severity) ? config.severity : "error";
  const category = ["sync", "email", "pdf", "storage", "backup", "save", "admin", "system"].includes(config.category)
    ? config.category
    : "system";
  return {
    client_event_id: String(config.client_event_id || createJgcDiagnosticId()),
    occurred_at: config.occurred_at || new Date().toISOString(),
    severity,
    category,
    event_type: String(config.event_type || "portal_error").slice(0, 140),
    source: String(config.source || "portal").slice(0, 180),
    message: String(config.message || "Portal issue").slice(0, 1600),
    details: sanitizeJgcDiagnosticValue(config.details || {}, 0),
    actor_name: String(config.actor_name || getJgcDiagnosticActorName()).slice(0, 240),
    page_url: String(config.page_url || (window.location.pathname.split("/").pop() || "") + window.location.search).slice(0, 700),
    record_table: String(config.record_table || "").slice(0, 140) || null,
    record_id: String(config.record_id || "").slice(0, 240) || null,
    related_url: String(config.related_url || "").slice(0, 700) || null
  };
}

async function sendJgcDiagnosticEvent(event) {
  const client = createJgcSupabaseClient();
  if (!client || navigator.onLine === false) {
    return false;
  }

  try {
    const sessionResult = await client.auth.getSession();
    const user = sessionResult.data && sessionResult.data.session
      ? sessionResult.data.session.user
      : null;
    if (!user) {
      return false;
    }
    const payload = Object.assign({}, event, { profile_id: user.id });
    const result = await client.from("portal_diagnostics").insert(payload);
    if (result.error && result.error.code !== "23505") {
      return false;
    }
    return true;
  } catch (error) {
    return false;
  }
}

async function flushJgcDiagnostics() {
  const queue = getJgcDiagnosticsQueue();
  if (!queue.length || navigator.onLine === false) {
    return { sent: 0, pending: queue.length };
  }

  const pending = [];
  let sent = 0;
  for (const event of queue) {
    if (await sendJgcDiagnosticEvent(event)) {
      sent += 1;
    } else {
      pending.push(event);
    }
  }
  saveJgcDiagnosticsQueue(pending);
  return { sent, pending: pending.length };
}

function logJgcDiagnostic(options) {
  const event = normalizeJgcDiagnosticEvent(options);
  if (!shouldRecordJgcDiagnostic(event)) {
    return Promise.resolve(false);
  }
  const queue = getJgcDiagnosticsQueue();
  queue.push(event);
  saveJgcDiagnosticsQueue(queue);
  return sendJgcDiagnosticEvent(event).then(function(sent) {
    if (sent) {
      saveJgcDiagnosticsQueue(getJgcDiagnosticsQueue().filter(function(item) {
        return item.client_event_id !== event.client_event_id;
      }));
    }
    return sent;
  }).catch(function() {
    return false;
  });
}

window.logJgcDiagnostic = logJgcDiagnostic;
window.flushJgcDiagnostics = flushJgcDiagnostics;
window.addEventListener("online", function() {
  runJgcBackgroundTask(flushJgcDiagnostics, 1200);
});
window.addEventListener("error", function(event) {
  const message = String(event && event.message || "");
  if (!message || message === "Script error." || /ResizeObserver loop/i.test(message)) {
    return;
  }
  logJgcDiagnostic({
    severity: "error",
    category: "system",
    event_type: "browser_error",
    source: "window.error",
    message,
    details: { file: event.filename || "", line: event.lineno || 0, column: event.colno || 0, error: event.error || null }
  });
});
window.addEventListener("unhandledrejection", function(event) {
  const reason = event && event.reason;
  logJgcDiagnostic({
    severity: "error",
    category: "system",
    event_type: "unhandled_promise_rejection",
    source: "window.unhandledrejection",
    message: String(reason && reason.message || reason || "Unhandled promise rejection"),
    details: { error: reason || null }
  });
});
runJgcBackgroundTask(flushJgcDiagnostics, 3500);

let jgcProjectJobOptions = null;

function cleanJgcRepeatedJobName(value) {
  const text = String(value || "").trim();
  const words = text.split(/\s+/).filter(Boolean);

  if (words.length < 4 || words.length % 2 !== 0) {
    return text;
  }

  const half = words.length / 2;
  const first = words.slice(0, half).join(" ");
  const second = words.slice(half).join(" ");

  return first.toLowerCase() === second.toLowerCase() ? first : text;
}

function getJgcProjectJobDisplay(job) {
  const jobNumber = String(job && job.job_number || "").trim();
  const jobName = cleanJgcRepeatedJobName(job && job.job_name);

  return jobNumber ? jobNumber + " - " + jobName : jobName;
}

function getJgcEmployeeJobLabel(job) {
  const type = String(job && job.job_type || "").trim();
  const labelType = /^contract$/i.test(type) ? "Contract" : /^t\s*&\s*m$/i.test(type) ? "T&M" : type;
  return [job && job.job_number, job && job.customer, cleanJgcRepeatedJobName(job && job.job_name), labelType]
    .map((value) => String(value || "").trim()).filter(Boolean).join(" - ");
}

// Where the work is. One client can have many sites (BGIS has a generator roof at each Port of Entry), so the
// job pickers show the site name and address and can be searched by them.
function getJgcJobSiteLabel(job) {
  const site = String(job && job.site_name || "").trim();
  const address = String(job && job.address || "").trim();
  return site && address ? site + " · " + address : site || address;
}

function getJgcJobSearchText(job) {
  return [getJgcEmployeeJobLabel(job), job && job.site_name, job && job.address].filter(Boolean).join(" ").toLowerCase();
}

function getJgcJobTypeTag(job) {
  const type = String(job && job.job_type || "").trim().toLowerCase();
  if (type.includes("contract")) return "Contract";
  if (type.includes("t&m") || type === "tm" || type.includes("time")) return "T&M";
  return "";
}

// One row of the shared job dropdown (.jgc-job-dropdown in jgc-design-system.css), the Timesheet look:
// green job number, Contract/T&M tag, job name, client, site. `attributes` carries the page's select handler.
function getJgcJobOptionHtml(job, attributes) {
  const tag = getJgcJobTypeTag(job);
  const site = getJgcJobSiteLabel(job);
  return '<button type="button" class="jgc-job-option" role="option" ' + (attributes || '') + '>'
    + '<span class="jgc-job-option__meta"><span class="jgc-job-option__number">' + escapeHtml(String(job && job.job_number || '').trim() || 'No Job #') + '</span>'
    + (tag ? '<span class="jgc-job-option__type' + (tag === 'Contract' ? ' is-contract' : '') + '">' + tag + '</span>' : '')
    + '</span><span class="jgc-job-option__name">' + escapeHtml(cleanJgcRepeatedJobName(job && job.job_name)) + '</span>'
    + '<span class="jgc-job-option__client">' + escapeHtml(job && job.customer || 'Client not provided') + '</span>'
    + (site ? '<span class="jgc-job-option__site">Site: ' + escapeHtml(site) + '</span>' : '') + '</button>';
}

function getJgcEmployeeJobDetailsHtml(job) {
  const href = String(job.document_link || "").trim();
  const documents = /^https?:\/\//i.test(href)
    ? '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(job.document_link_label || "Open documents") + '</a>'
    : 'No link';
  const rows = [["Client", job.customer || "Not provided"], ["Job name", job.job_name || "Not provided"], ["Site", job.site_name || "Not provided"], ["Address", job.address || "Not provided"], ["Job number", job.job_number || "Not provided"], ["Contract / T&M", job.job_type || "Not provided"]];
  return '<dl style="display:grid;grid-template-columns:minmax(90px,35%) minmax(0,1fr);gap:8px;margin:0;overflow-wrap:anywhere">'
    + rows.map(([label, value]) => '<dt style="font-weight:700">' + escapeHtml(label) + '</dt><dd style="margin:0">' + escapeHtml(value) + '</dd>').join("")
    + '<dt style="font-weight:700">Documents</dt><dd style="margin:0">' + documents + '</dd></dl>';
}

function installJgcEmployeeJobDetails() {
  const selector = '[data-jgc-project-job], #woJobSearch, #poJobSearch, #jobSelect, #homeScheduleJob, #taskJobNumber, #jobListJob'
    + (/\/timesheet\.html$/i.test(location.pathname) ? ', #jobName' : '');
  const cards = new Map();
  let rows = [];
  let loading = false;
  function render() {
    document.querySelectorAll(selector).forEach((field) => {
      if (field.closest("details:not([open])")) return;
      if (!cards.has(field)) {
        const card = document.createElement('section');
        card.className = 'jgc-employee-job-details';
        card.setAttribute('aria-label', 'Selected job details');
        card.style.cssText = 'grid-column:1/-1;min-width:0;margin-top:10px;padding:12px;border:1px solid var(--jgc-color-border-soft,#ccd8d2);border-radius:8px;font-size:14px;line-height:1.45';
        card.hidden = true;
        const anchor = field.closest('.jgc-project-job-picker, .po-job-picker, .jgc-job-picker') || field;
        anchor.insertAdjacentElement('afterend', card);
        cards.set(field, card);
      }
      const value = String(field.value || '').trim().toLowerCase();
      // Work Orders shows the full label (number - client - job - type) in its job box.
      let matches = value ? rows.filter(job => [job.id, job.job_number, job.job_name, getJgcProjectJobDisplay(job), getJgcEmployeeJobLabel(job)].some(candidate => String(candidate || '').trim().toLowerCase() === value)) : [];
      // The Timesheet box shows only the job name, and one client can have the same job at several sites;
      // its job number field tells them apart.
      const numberField = matches.length > 1 && field.id === 'jobName' ? document.getElementById('jobNumber') : null;
      if (numberField && String(numberField.value || '').trim()) matches = matches.filter(job => String(job.job_number || '').trim() === String(numberField.value).trim());
      const card = cards.get(field);
      const html = matches.length === 1 ? getJgcEmployeeJobDetailsHtml(matches[0]) : '';
      if (card.innerHTML !== html) card.innerHTML = html;
      card.hidden = !html;
    });
  }
  async function refresh() {
    if (loading || document.visibilityState === 'hidden' || !Array.from(document.querySelectorAll(selector)).some(field => !field.closest('details:not([open])'))) return;
    loading = true;
    try { jgcProjectJobOptions = null; rows = await getJgcProjectJobOptions(); render(); }
    finally { loading = false; }
  }
  document.addEventListener('toggle', refresh, true);
  document.addEventListener('input', render);
  document.addEventListener('change', render);
  window.addEventListener('focus', refresh);
  window.addEventListener('jgc-jobs-saved', refresh);
  window.addEventListener('storage', event => { if (event.key === 'jgc-job-list-revision') refresh(); });
  // Existing forms also set selected jobs programmatically when opening a draft.
  window.setInterval(() => { if (document.visibilityState !== 'hidden') render(); }, 1000);
  window.setInterval(refresh, 60000);
  refresh();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installJgcEmployeeJobDetails);
else installJgcEmployeeJobDetails();

function setJgcProjectJobValue(fieldOrId, value) {
  const field = typeof fieldOrId === "string"
    ? document.getElementById(fieldOrId)
    : fieldOrId;

  if (!field) {
    return;
  }

  const nextValue = String(value || "").trim();
  field.value = nextValue;

  const picker = field.closest(".jgc-project-job-picker");
  const select = picker && picker.querySelector(".jgc-project-job-select");

  if (select) {
    const matchingOption = Array.from(select.options).some((option) => option.value === nextValue);
    select.value = matchingOption && nextValue ? nextValue : (nextValue ? "__manual__" : "");
    field.hidden = Boolean(matchingOption && nextValue) || !nextValue;
  }

  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

async function getJgcProjectJobOptions() {
  if (jgcProjectJobOptions) {
    return jgcProjectJobOptions;
  }

  const client = createJgcSupabaseClient();

  if (!client) {
    jgcProjectJobOptions = [];
    return jgcProjectJobOptions;
  }

  const { data, error } = await client
    .from("jobs")
    .select("id, customer, job_number, job_name, job_type, site_name, address, document_link, document_link_label, active")
    .eq("active", true)
    .order("job_number", { ascending: true });

  if (error) {
    console.warn("JGC projects could not be loaded.", error);
    jgcProjectJobOptions = [];
    return jgcProjectJobOptions;
  }

  jgcProjectJobOptions = (data || []).filter((job) => String(job.job_name || "").trim());
  return jgcProjectJobOptions;
}

function enhanceJgcProjectJobInputs() {
  const fields = Array.from(document.querySelectorAll("[data-jgc-project-job]"));

  if (!fields.length) {
    return;
  }

  fields.forEach((field) => {
    field.removeAttribute("list");
    field.setAttribute("autocomplete", "off");
    if (!field.placeholder) {
      field.placeholder = "Enter project/job manually";
    }
  });

  getJgcProjectJobOptions().then((jobs) => {
    fields.forEach((field, fieldIndex) => {
      if (field.dataset.jgcProjectJobEnhanced === "true") {
        return;
      }

      const initialValue = String(field.value || "").trim();
      const picker = document.createElement("div");
      const select = document.createElement("select");
      const fieldId = field.id || "jgcProjectJobManual" + fieldIndex;
      const selectId = fieldId + "Select";

      field.id = fieldId;
      field.dataset.jgcProjectJobEnhanced = "true";
      field.classList.add("jgc-input", "jgc-project-job-manual");
      field.placeholder = "Enter project/job manually";

      picker.className = "jgc-project-job-picker";
      select.id = selectId;
      select.className = "jgc-select jgc-project-job-select";
      select.setAttribute("aria-label", "Select project or job");
      select.innerHTML = [
        '<option value="">Select project / job</option>',
        ...jobs.map((job) => {
          const display = getJgcProjectJobDisplay(job);
          const site = String(job.site_name || "").trim() || String(job.address || "").trim();
          return '<option value="' + escapeHtml(display) + '">' + escapeHtml(getJgcEmployeeJobLabel(job) + (site ? " · " + site : "")) + '</option>';
        }),
        '<option value="__manual__">Enter a job manually...</option>'
      ].join("");

      field.parentNode.insertBefore(picker, field);
      picker.appendChild(select);
      picker.appendChild(field);

      const fieldContainer = picker.closest(".field, .jgc-field, td");
      const label = fieldContainer && fieldContainer.querySelector("label");
      if (label && (!label.htmlFor || label.htmlFor === fieldId)) {
        label.htmlFor = selectId;
      }

      function dispatchProjectJobChange() {
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
      }

      function showManualEntry(shouldFocus) {
        field.hidden = false;
        if (shouldFocus) {
          window.setTimeout(() => field.focus(), 0);
        }
      }

      function useSelectedJob() {
        if (select.value === "__manual__") {
          if (jobs.some((job) => getJgcProjectJobDisplay(job) === field.value)) {
            field.value = "";
          }
          showManualEntry(true);
          dispatchProjectJobChange();
          return;
        }

        field.value = select.value;
        field.hidden = true;
        dispatchProjectJobChange();
      }

      select.addEventListener("change", useSelectedJob);

      const matchingJob = jobs.find((job) => getJgcProjectJobDisplay(job) === initialValue);
      if (matchingJob) {
        select.value = initialValue;
        field.hidden = true;
      } else if (initialValue) {
        select.value = "__manual__";
        showManualEntry(false);
      } else {
        select.value = "";
        field.hidden = true;
      }
    });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", enhanceJgcProjectJobInputs);
} else {
  enhanceJgcProjectJobInputs();
}

async function recordJgcPortalActivity() {
  if (!window.supabase || !localStorage.getItem("currentWorker")) {
    return;
  }

  const lastRecorded = Number(sessionStorage.getItem("jgcPortalActivityRecordedAt") || 0);
  const nowMs = Date.now();

  if (lastRecorded && nowMs - lastRecorded < 15 * 60 * 1000) {
    return;
  }

  const client = createJgcSupabaseClient();

  if (!client) {
    return;
  }

  try {
    const { data } = await client.auth.getSession();
    const user = data && data.session && data.session.user;

    if (!user) {
      return;
    }

    const result = await recordJgcProfileActivity(client, {
      user,
      isLogin: false
    });

    if (result && !result.error) {
      sessionStorage.setItem("jgcPortalActivityRecordedAt", String(nowMs));
    }
  } catch (error) {
    console.warn("JGC Portal activity could not be recorded.", error);
  }
}

async function recordJgcProfileActivity(client, options) {
  const settings = options || {};
  const activityClient = client || createJgcSupabaseClient();

  if (!activityClient) {
    return { error: new Error("Supabase is not available.") };
  }

  let user = settings.user || null;

  if (!user) {
    const { data } = await activityClient.auth.getSession();
    user = data && data.session && data.session.user;
  }

  if (!user) {
    return { error: new Error("Not authenticated.") };
  }

  try {
    const isLogin = Boolean(settings.isLogin);
    const { data: rpcData, error: rpcError } = await activityClient.rpc("record_my_portal_activity", {
      p_is_login: isLogin
    });

    if (!rpcError) {
      const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      return { data: row || null, error: null };
    }

    const activityTime = new Date().toISOString();
    const updatePayload = {
      last_portal_activity: activityTime
    };

    if (isLogin) {
      updatePayload.last_login_at = activityTime;
    }

    const profileId = settings.profileId || user.id;
    const { data: fallbackData, error: fallbackError } = await activityClient
      .from("profiles")
      .update(updatePayload)
      .eq("id", profileId)
      .select("id,last_login_at,last_portal_activity")
      .maybeSingle();

    if (fallbackError) {
      console.warn("JGC profile activity RPC failed and fallback update failed.", rpcError, fallbackError);
      return { data: null, error: fallbackError };
    }

    return { data: fallbackData || null, error: null };
  } catch (error) {
    console.warn("JGC profile activity could not be recorded.", error);
    return { data: null, error };
  }
}

function scheduleJgcPortalActivity() {
  runJgcBackgroundTask(recordJgcPortalActivity, 2000);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", scheduleJgcPortalActivity);
} else {
  scheduleJgcPortalActivity();
}

function normalizeWorkerName(name) {
  return String(name || "").trim().toLowerCase();
}

function getCurrentWorkerRecord() {
  if (localStorage.getItem("jgcStayLoggedIn") === "false" && sessionStorage.getItem("jgcActiveSession") !== "true") {
    clearJgcSession();
  }

  const key = localStorage.getItem("currentWorker");

  return {
    key,
    display: localStorage.getItem("currentWorkerDisplay") || key,
    email: localStorage.getItem("currentUserEmail") || "",
    role: localStorage.getItem("currentUserRole") || "worker",
    status: localStorage.getItem("currentAccountStatus") || ""
  };
}

// Admin comes from the account's role only, as in the database rules. Employees can edit their profile email,
// so an email address never grants admin (JGC_ADMIN_EMAILS is only who receives admin notices).
function isAdminWorker(workerKey, role) {
  return normalizeWorkerName(role || localStorage.getItem("currentUserRole")) === "admin";
}

function isSupervisorWorker(worker) {
  const record = worker || getCurrentWorkerRecord();
  return record && String(record.role || "").toLowerCase() === "supervisor";
}

function getJgcAccountTypeLabel(role) {
  const normalizedRole = String(role || "worker").toLowerCase();
  const labels = {
    admin: "Admin",
    supervisor: "Supervisor",
    worker: "Employee"
  };
  return labels[normalizedRole] || "Employee";
}

function isJgcLimitedAccessSession(worker) {
  const record = worker || getCurrentWorkerRecord();
  return record && String(record.status || "").toLowerCase() === JGC_LIMITED_ACCESS_STATUS;
}

function isJgcLimitedAccessAllowedPage(page) {
  return JGC_LIMITED_ACCESS_ALLOWED_PAGES.includes(page || "");
}

function getCurrentJgcPageName() {
  return window.location.pathname.split("/").pop() || "index.html";
}

function clearJgcSession() {
  localStorage.removeItem("currentWorker");
  localStorage.removeItem("currentWorkerDisplay");
  localStorage.removeItem("currentUserEmail");
  localStorage.removeItem("currentUserRole");
  localStorage.removeItem("currentAccountStatus");
  // Left behind by the retired Subcontractor Access sign-in.
  localStorage.removeItem("jgcSubcontractorCompany");
  localStorage.removeItem("jgcSubcontractorPhone");
  localStorage.removeItem("jgcSubcontractorSessionId");
  localStorage.removeItem("jgcStayLoggedIn");
  sessionStorage.removeItem("jgcActiveSession");
  clearJgcNotificationSettingsCache();
}

// A device still holding a retired Subcontractor Access session is signed out, so pages treat it like any
// signed-out visitor (the sign-in page points subcontractors to the Job Board QR code).
function clearJgcRetiredSubcontractorSession() {
  try {
    if (localStorage.getItem("currentUserRole") === JGC_RETIRED_SUBCONTRACTOR_ROLE) {
      clearJgcSession();
    }
  } catch (error) {
    // Runs as common.js loads; blocked storage must not stop the rest of the file.
  }
}

async function signOutJgc(client) {
  if (client) {
    await client.auth.signOut();
  }

  clearJgcSession();
  window.location.href = "index.html";
}

// Forms save as the signed-in account (release 1002 removed anonymous saves). A page can stay open after the
// login has quietly expired, so forms check first and say so plainly; the entries stay on the page.
const JGC_SIGNED_OUT_SAVE_MESSAGE = "You're signed out, so this wasn't saved. Your entries are still here. Sign in to the Portal in a new tab, then come back and save again.";

async function isJgcSignedOut(client) {
  if (!client || !client.auth || navigator.onLine === false) {
    return false;
  }

  try {
    const { data, error } = await client.auth.getSession();
    // A network failure is not a sign-out: the save reports its own connection error.
    if (error) {
      return !(error.name === "AuthRetryableFetchError" || error.status === 0);
    }
    return !(data && data.session);
  } catch (error) {
    return false;
  }
}

function requireJgcWorker() {
  const worker = getCurrentWorkerRecord();
  const page = getCurrentJgcPageName();

  if (!worker.key) {
    window.location.href = "index.html";
  }

  if (isJgcLimitedAccessSession(worker) && !isJgcLimitedAccessAllowedPage(page)) {
    window.location.href = JGC_LIMITED_ACCESS_HOME_PAGE;
  }

  return worker;
}

function enforceJgcLimitedAccessPages() {
  const worker = getCurrentWorkerRecord();
  const page = getCurrentJgcPageName();

  if (isJgcLimitedAccessSession(worker) && !isJgcLimitedAccessAllowedPage(page) && page !== "index.html" && page !== "reset-password.html") {
    window.location.href = JGC_LIMITED_ACCESS_HOME_PAGE;
  }
}

async function refreshJgcAccountAccess() {
  const worker = getCurrentWorkerRecord();
  const page = getCurrentJgcPageName();

  if (!worker.key || page === "index.html" || page === "reset-password.html") {
    return;
  }

  const client = createJgcSupabaseClient();
  if (!client) {
    return;
  }

  try {
    const userResult = await client.auth.getUser();
    const user = userResult && userResult.data && userResult.data.user;
    if (!user) {
      return;
    }

    const { data: profile, error } = await client
      .from("profiles")
      .select("email,display_name,worker_key,role,account_status")
      .eq("id", user.id)
      .maybeSingle();

    if (error || !profile) {
      return;
    }

    localStorage.setItem("currentWorker", profile.worker_key || worker.key);
    localStorage.setItem("currentWorkerDisplay", profile.display_name || worker.display || worker.key);
    localStorage.setItem("currentUserEmail", profile.email || worker.email || "");
    localStorage.setItem("currentUserRole", profile.role || "worker");
    localStorage.setItem("currentAccountStatus", profile.account_status || "pending");

    if (profile.account_status === "inactive" || profile.account_status === "pending") {
      await signOutJgc(client);
      return;
    }

    if (profile.account_status === JGC_LIMITED_ACCESS_STATUS && !isJgcLimitedAccessAllowedPage(page)) {
      window.location.replace(JGC_LIMITED_ACCESS_HOME_PAGE);
      return;
    }

    if (profile.account_status === "approved" && page === JGC_LIMITED_ACCESS_HOME_PAGE) {
      const destination = isAdminWorker(profile.worker_key, profile.role, profile.email)
        ? "admin.html?tab=summary"
        : "home.html";
      window.location.replace(destination);
    }

    let accountingAllowed = false;
    if (profile.account_status === "approved" && String(profile.role || "").toLowerCase() === "admin") {
      try {
        accountingAllowed = await hasJgcAccountingAccess(client, user.id, profile);
      } catch (accountingError) {
        console.warn("Accounting access could not be confirmed.", accountingError);
      }
    }
    setJgcAccountingNavigationAccess(accountingAllowed);

    if (page === "accounting-admin.html" && !accountingAllowed) {
      window.location.replace("admin.html?tab=summary");
      return;
    }

    if (profile.account_status === "approved" && page !== JGC_LIMITED_ACCESS_HOME_PAGE) {
      activateJgcAdminGlobalSearch();
    }
  } catch (error) {
    console.warn("Account access could not be refreshed.", error);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", function() {
    enforceJgcLimitedAccessPages();
    refreshJgcAccountAccess();
  });
} else {
  enforceJgcLimitedAccessPages();
  refreshJgcAccountAccess();
}

function isJgcAdminPageName(page) {
  return page === "admin.html"
    || page === "accounts.html"
    || page === "notification-settings.html"
    || /-admin\.html$/i.test(page);
}

function getJgcAdminNavigationSection(page, adminNav) {
  if (page === "accounting-admin.html") {
    return "accounting";
  }

  if (page === "purchase-orders-admin.html") {
    return "purchaseOrders";
  }

  if (page === "diagnostics-admin.html") {
    return "adminTools";
  }

  if (page !== "admin.html") {
    return "adminTools";
  }

  const activeItem = adminNav && adminNav.querySelector(".active[id]");
  const activeKey = activeItem
    ? String(activeItem.id || "").replace(/Tab$/i, "")
    : "";

  if (JGC_ADMIN_NAV_ITEMS.some(function(item) { return item.key === activeKey; })) {
    return activeKey;
  }

  const requested = new URLSearchParams(window.location.search).get("tab") || "summary";

  if (JGC_ADMIN_TOOL_SECTIONS.has(requested)) {
    return "adminTools";
  }

  return JGC_ADMIN_NAV_ITEMS.some(function(item) { return item.key === requested; })
    ? requested
    : "summary";
}

async function hasJgcAccountingAccess(client, profileId, profile) {
  const role = String(profile && profile.role || "").toLowerCase();
  const status = String(profile && profile.account_status || "").toLowerCase();
  return Boolean(profileId && role === "admin" && status === "approved");
}

async function refreshJgcAccountingNavigationForCurrentUser() {
  const worker = getCurrentWorkerRecord();
  const page = getCurrentJgcPageName();
  if (!isAdminWorker(worker.key, worker.role, worker.email) || String(worker.status || "").toLowerCase() !== "approved") {
    setJgcAccountingNavigationAccess(false);
    return;
  }

  const client = createJgcSupabaseClient();
  if (!client) {
    setJgcAccountingNavigationAccess(false);
    return;
  }

  try {
    const userResult = await client.auth.getUser();
    const user = userResult && userResult.data && userResult.data.user;
    const allowed = Boolean(user) && await hasJgcAccountingAccess(client, user.id, {
      role: worker.role,
      account_status: worker.status
    });
    setJgcAccountingNavigationAccess(allowed);
    if (page === "accounting-admin.html" && !allowed) {
      window.location.replace("admin.html?tab=summary");
    }
  } catch (error) {
    console.warn("Accounting navigation access could not be verified.", error);
    setJgcAccountingNavigationAccess(false);
    if (page === "accounting-admin.html") {
      window.location.replace("admin.html?tab=summary");
    }
  }
}

function setJgcAccountingNavigationAccess(allowed) {
  const nextValue = allowed === true;
  if (JGC_ACCOUNTING_ACCESS_ALLOWED === nextValue) {
    return;
  }

  JGC_ACCOUNTING_ACCESS_ALLOWED = nextValue;
  document.documentElement.setAttribute(
    "data-jgc-accounting-access",
    nextValue ? "enabled" : "disabled"
  );
  if (!document.body) {
    return;
  }

  const page = getCurrentJgcPageName();
  document.querySelectorAll("[data-jgc-admin-nav]").forEach(function(adminNav) {
    renderJgcAdminNavigation(adminNav, page);
  });
}

function renderJgcAdminNavigation(adminNav, page) {
  const activeSection = getJgcAdminNavigationSection(page, adminNav);
  adminNav.replaceChildren();

  JGC_ADMIN_NAV_ITEMS.forEach(function(item) {
    if (item.key === "accounting" && JGC_ACCOUNTING_ACCESS_ALLOWED === false) {
      return;
    }

    const link = document.createElement("a");
    link.id = item.key + "Tab";
    link.className = "tab-button jgc-admin-nav__item";
    link.href = item.href;
    link.textContent = item.label;
    link.setAttribute("data-jgc-admin-section", item.key);

    if (item.key === activeSection) {
      link.classList.add("active");
      link.setAttribute("aria-current", "page");
    }

    if (page === "admin.html" && !item.standalone) {
      link.addEventListener("click", function(event) {
        if (typeof window.showTab !== "function") {
          return;
        }

        event.preventDefault();
        window.showTab(item.key);
      });
    }

    adminNav.appendChild(link);
  });
}

function markJgcAdminHeaderElements(page) {
  const title = page === "purchase-orders-admin.html"
    ? document.querySelector(".po-shell > h1")
    : document.querySelector("body > h1, .hero h1, .top-actions h1, .jgc-page-header h1");
  const userLine = document.querySelector("#currentUser, #poAdminCurrentUser, #accountingCurrentUser, #diagnosticsCurrentUser, #employeeAccessCurrentUser, #workerName");
  const brandRegion = document.querySelector(".logo-wrap, .po-brand, .diagnostics-brand, .employee-access-page .jgc-brand, .hero, .top-actions .brand");
  const existingHeader = title && title.closest(".hero, .top-actions");

  if (title) {
    title.classList.add("jgc-admin-page-title");
  }

  if (userLine) {
    userLine.classList.add("jgc-admin-user-line");
  }

  if (brandRegion) {
    brandRegion.classList.add("jgc-admin-brand-region");
  }

  if (existingHeader) {
    existingHeader.classList.add("jgc-admin-header");

    if (existingHeader.classList.contains("top-actions")) {
      existingHeader.classList.add("jgc-admin-header--split");
    }
  }
}

function activateJgcDesignSystemHooks() {
  if (!document.body) {
    return;
  }

  const page = getCurrentJgcPageName();

  document.documentElement.setAttribute("data-jgc-design-system", JGC_DESIGN_SYSTEM_VERSION);
  document.body.classList.add("jgc-app");
  document.body.setAttribute("data-jgc-page", page.replace(/\.html$/i, ""));

  if (!isJgcAdminPageName(page)) {
    return;
  }

  document.body.classList.add("jgc-admin-page");

  let adminNav = Array.from(document.body.children).find(function(element) {
    return element.matches && element.matches("[data-jgc-admin-nav], .po-admin-tabs, .tabs");
  });

  if (!adminNav) {
    adminNav = document.createElement("nav");
    document.body.insertBefore(adminNav, document.body.firstChild);
  }

  adminNav.classList.add("jgc-admin-nav");
  adminNav.setAttribute("data-jgc-admin-nav", "true");
  adminNav.setAttribute("aria-label", "Admin navigation");
  renderJgcAdminNavigation(adminNav, page);
  refreshJgcAccountingNavigationForCurrentUser();
  markJgcAdminHeaderElements(page);

  let lastVisibleAdminSection = "";

  function syncAdminNavigationState() {
    Array.from(adminNav.children).forEach(function(item) {
      if (!item.matches || !item.matches("a, button")) {
        return;
      }

      if (item.classList.contains("active")) {
        item.setAttribute("aria-current", "page");
      } else if (item.getAttribute("aria-current") === "page") {
        item.removeAttribute("aria-current");
      }
    });

    const activeItem = adminNav.querySelector(".active, [aria-current='page']");
    const activeSection = activeItem
      ? activeItem.getAttribute("data-jgc-admin-section") || ""
      : "";

    if (activeItem && activeSection !== lastVisibleAdminSection) {
      lastVisibleAdminSection = activeSection;

      const revealActiveItem = function() {
        if (adminNav.scrollWidth > adminNav.clientWidth) {
          const targetLeft = activeItem.offsetLeft
            - ((adminNav.clientWidth - activeItem.offsetWidth) / 2);
          adminNav.scrollLeft = Math.max(0, targetLeft);
        }
      };

      window.requestAnimationFrame(revealActiveItem);
      window.setTimeout(revealActiveItem, 120);
    }
  }

  syncAdminNavigationState();

  const observer = new MutationObserver(syncAdminNavigationState);
  observer.observe(adminNav, {
    attributes: true,
    childList: true,
    subtree: true,
    attributeFilter: ["class"]
  });
}

function activateGlobalTopNavigation() {
  const page = window.location.pathname.split("/").pop() || "index.html";
  const params = new URLSearchParams(window.location.search);
  const excludedPages = ["index.html", "reset-password.html", "home.html", "field-calculator.html", "acknowledge.html", "equipment-inspection.html"];

  if (excludedPages.includes(page) || params.get("embedded") === "1" || document.getElementById("jgcGlobalTopNav")) {
    return;
  }

  const workerRecord = getCurrentWorkerRecord();
  if (!workerRecord.key) {
    return;
  }

  const links = isJgcLimitedAccessSession(workerRecord) ? [
    { label: "Certificates", href: "limited-access.html#certificates" },
    { label: "Timesheets", href: "limited-access.html#timesheets" },
    { label: "Inspections", href: "limited-access.html#inspections" },
    { label: "Reports", href: "limited-access.html#reports" }
  ] : [
    { label: "Timesheets", href: "timesheet.html" },
    { label: "Inspections", href: "inspections.html" },
    { label: "Certificates", href: "certificates.html" },
    { label: "Vacation", href: "vacation-request.html" },
    { label: "Equipment", href: "equipment-vehicles.html" },
    { label: "WO", href: "work-orders.html" },
    { label: "PO", href: "purchase-orders.html" },
    { label: "Notes", href: "job-lists.html" },
    { label: "Permits", href: "permits.html" },
    { label: "Reports", href: "reports.html" },
    { label: "Tasks", href: "tasks.html" },
    { label: "Policies", href: "policies-announcements.html" },
    { label: "Contacts", href: "contacts.html" },
    { label: "Subs/Suppliers", href: "subcontractors-suppliers.html" }
  ];

  const style = document.createElement("style");
  style.id = "jgcGlobalTopNavStyles";
  style.textContent = `
    body.jgc-has-global-nav {
      padding-top: 66px !important;
    }

    .jgc-global-top-nav {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 9999;
      height: 56px;
      min-height: 56px;
      box-sizing: border-box;
      padding: 8px 132px;
      display: flex;
      align-items: center;
      justify-content: center;
      /* Top to bottom, starting on the colour of .jgc-safe-area-top: iOS paints the clock area above the
         bar in that colour, so the two join without a seam. (A left-to-right gradient left one.) */
      background-color: #07371c;
      background-image: linear-gradient(180deg, #07371c 0%, #0b5e3b 100%);
      border-bottom: 1px solid var(--jgc-nav-border, rgba(255, 255, 255, 0.16));
      box-shadow: var(--jgc-nav-shadow, 0 10px 26px rgba(0, 0, 0, 0.26));
      font-family: var(--jgc-font-family, Arial, sans-serif);
      overflow: hidden;
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
    }

    .jgc-global-top-nav button,
    .jgc-global-top-nav a {
      width: auto !important;
      min-width: max-content !important;
      flex: 0 0 auto;
      box-sizing: border-box;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 7px;
      padding: 9px 12px;
      background: var(--jgc-nav-item-background, rgba(255, 255, 255, 0.08));
      color: #ffffff;
      font-size: 13px;
      line-height: 1;
      font-weight: 800;
      text-decoration: none;
      white-space: nowrap !important;
      cursor: pointer;
    }

    .jgc-global-top-nav button:hover,
    .jgc-global-top-nav a:hover,
    .jgc-global-top-nav a.active {
      background: var(--jgc-nav-item-active-background, rgba(57, 200, 72, 0.28));
    }

    .jgc-nav-home,
    .jgc-nav-logout {
      position: absolute;
      top: 8px;
    }

    .jgc-nav-home {
      left: 14px;
    }

    .jgc-nav-logout {
      right: 14px;
    }

    .jgc-nav-center {
      display: flex;
      flex: 0 1 auto;
      min-width: 0;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: min(100%, calc(100vw - 280px));
      max-width: calc(100vw - 280px);
      overflow-x: auto;
      overflow-y: hidden;
      padding: 0 4px;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: none;
    }

    .jgc-nav-center::-webkit-scrollbar {
      display: none;
    }

    .jgc-old-nav-hidden {
      display: none !important;
    }

    @media (min-width: 781px) and (max-width: 1180px) {
      .jgc-global-top-nav {
        padding: 8px 108px;
        justify-content: flex-start;
      }

      .jgc-nav-center {
        max-width: calc(100vw - 230px);
        width: calc(100vw - 230px);
        justify-content: flex-start;
      }

      .jgc-global-top-nav button,
      .jgc-global-top-nav a {
        min-height: 42px;
        padding: 8px 12px;
        font-size: 13px;
        white-space: nowrap !important;
      }
    }

    @media (max-width: 780px) {
      body.jgc-has-global-nav {
        padding-top: 58px !important;
      }

      .jgc-global-top-nav {
        height: 50px;
        min-height: 50px;
        padding: 8px 92px;
        align-items: center;
      }

      .jgc-nav-home,
      .jgc-nav-logout {
        top: 8px;
        padding: 8px 12px !important;
        min-height: 34px !important;
      }

      .jgc-global-top-nav button,
      .jgc-global-top-nav a {
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 36px;
        padding: 7px 8px;
        font-size: 11px;
        line-height: 1.15;
        text-align: center;
        white-space: nowrap !important;
        overflow: hidden;
        word-break: normal;
      }

      .jgc-nav-center {
        display: none;
      }

      .jgc-nav-center a {
        width: 100% !important;
      }
    }

    @media (max-width: 390px) {
      .jgc-global-top-nav button,
      .jgc-global-top-nav a {
        font-size: 10px;
        padding-left: 5px;
        padding-right: 5px;
      }
    }

    /* Compact logo beside Home replaces the large page-top logo. */
    .jgc-nav-start {
      position: absolute;
      top: 8px;
      left: 14px;
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .jgc-nav-start .jgc-nav-home {
      position: static;
    }

    /* logo.webp is 1536x1024 with the artwork at x 114-1423, y 264-686; crop to the artwork. */
    .jgc-global-top-nav .jgc-nav-brand {
      --jgc-nav-logo-height: 34px;
      display: block;
      flex: none;
      box-sizing: content-box;
      width: calc(var(--jgc-nav-logo-height) * 1310 / 423) !important;
      min-width: 0 !important;
      height: var(--jgc-nav-logo-height) !important;
      min-height: 0 !important;
      padding: 0 !important;
      overflow: hidden;
      border: 0;
      border-radius: 4px;
      background: transparent;
    }

    .jgc-global-top-nav .jgc-nav-brand:hover {
      background: transparent;
    }

    .jgc-global-top-nav .jgc-nav-brand:focus-visible {
      outline: 2px solid #ffffff;
      outline-offset: 3px;
    }

    .jgc-nav-brand img {
      display: block;
      width: auto;
      max-width: none;
      height: calc(var(--jgc-nav-logo-height) * 1024 / 423);
      margin: calc(var(--jgc-nav-logo-height) * -264 / 423) 0 0 calc(var(--jgc-nav-logo-height) * -114 / 423);
    }

    .jgc-global-top-nav {
      padding-left: calc(var(--jgc-nav-start-width, 190px) + 30px);
    }

    /* Settings, search and the bell are pinned 104-250px from the right edge; keep the tabs clear of them. */
    @media (min-width: 781px) {
      .jgc-global-top-nav {
        padding-right: 258px;
      }
    }

    /* Stay inside the space beside the logo; "safe" keeps the first tab reachable when the row scrolls. */
    .jgc-nav-center {
      max-width: 100%;
      justify-content: safe center;
    }

    @media (max-width: 780px) {
      .jgc-global-top-nav .jgc-nav-brand {
        --jgc-nav-logo-height: 26px;
      }
    }

    @media (max-width: 370px) {
      .jgc-global-top-nav .jgc-nav-brand {
        --jgc-nav-logo-height: 19px;
      }
    }

    @media screen {
      body.jgc-has-global-nav:not(.jgc-keep-page-logo) :is(.logo-wrap, .jgc-brand, .jgc-brand-region, .jgc-brand-lockup) > img[src^="logo"] {
        display: none !important;
      }

      body.jgc-has-global-nav:not(.jgc-keep-page-logo) :is(.logo-wrap, .jgc-brand, .jgc-brand-region):not(:has(> :not(img))) {
        display: none !important;
      }
    }
  `;
  document.head.appendChild(style);

  const nav = document.createElement("nav");
  nav.id = "jgcGlobalTopNav";
  nav.className = "jgc-global-top-nav";
  nav.setAttribute("aria-label", "JGC Portal navigation");
  nav.innerHTML = `
    <div class="jgc-nav-start">
      <button type="button" class="jgc-nav-home">Home</button>
      <button type="button" class="jgc-nav-brand" aria-label="John Gordon Construction - Home"><img src="logo.webp" alt="" decoding="async"></button>
    </div>
    <div class="jgc-nav-center">
      ${links.map((link) => '<a href="' + link.href + '"' + (page === link.href ? ' class="active"' : "") + ">" + link.label + "</a>").join("")}
    </div>
    <button type="button" class="jgc-nav-logout">Logout</button>
  `;

  document.body.classList.add("jgc-has-global-nav");
  document.body.prepend(nav);

  function goJgcHome() {
    const worker = getCurrentWorkerRecord();
    window.location.href = isJgcLimitedAccessSession(worker)
      ? JGC_LIMITED_ACCESS_HOME_PAGE
      : (isAdminWorker(worker.key, worker.role, worker.email) ? "admin.html?tab=summary" : "home.html");
  }
  nav.querySelector(".jgc-nav-home").addEventListener("click", goJgcHome);
  nav.querySelector(".jgc-nav-brand").addEventListener("click", goJgcHome);

  // The page links start after Home + logo; the logo's width is only known once it loads.
  const navStart = nav.querySelector(".jgc-nav-start");
  const syncNavStart = function() {
    nav.style.setProperty("--jgc-nav-start-width", Math.ceil(navStart.getBoundingClientRect().width) + "px");
  };
  syncNavStart();
  if (window.ResizeObserver) new ResizeObserver(syncNavStart).observe(navStart);

  nav.querySelector(".jgc-nav-logout").addEventListener("click", async function() {
    await signOutJgc(createJgcSupabaseClient());
  });

  hideOldNavigationButtons();

  const observer = new MutationObserver(function() {
    hideOldNavigationButtons();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true
  });
}

function hideOldNavigationButtons() {
  const nav = document.getElementById("jgcGlobalTopNav");

  document.querySelectorAll("button, a").forEach(function(element) {
    if (nav && nav.contains(element)) {
      return;
    }

    const text = String(element.textContent || "").trim().toLowerCase();
    const action = String(element.getAttribute("onclick") || "").toLowerCase();
    const isOldHome = text === "home" && action.includes("home");
    const isOldLogout = (text === "sign out" || text === "logout") && action.includes("signout");

    if (isOldHome || isOldLogout) {
      element.classList.add("jgc-old-nav-hidden");
    }
  });
}

function getJgcMobileNavItems() {
  if (isJgcLimitedAccessSession()) {
    return {
      primary: [
        { label: "Home", href: "limited-access.html", icon: "home", home: true },
        { label: "Certificates", href: "limited-access.html#certificates", icon: "award", tile: "certificates.html" },
        { label: "Timesheets", href: "limited-access.html#timesheets", icon: "clock", tile: "timesheet.html" },
        { label: "Inspections", href: "limited-access.html#inspections", icon: "shield", tile: "inspections.html" },
        { label: "Reports", href: "limited-access.html#reports", icon: "report", tile: "reports.html" }
      ],
      more: []
    };
  }

  const worker = getCurrentWorkerRecord();
  // Admins manage every write-up; employees only ever see their own.
  const writeUps = isAdminWorker(worker.key, worker.role, worker.email)
    ? { label: "Write-Ups", href: "employee-writeups-admin.html", icon: "report" }
    : { label: "My Write-Ups", href: "employee-writeups.html", icon: "report" };
  return {
    primary: [
      { label: "Home", href: "home.html", icon: "home", home: true },
      { label: "Timesheets", href: "timesheet.html", icon: "clock" },
      { label: "PO", href: "purchase-orders.html", icon: "file" },
      { label: "WO", href: "work-orders.html", icon: "file" },
      { label: "Inspections", href: "inspections.html", icon: "shield" },
      { label: "More", icon: "more", more: true }
    ],
    more: [
      { label: "Certificates", href: "certificates.html", icon: "award" },
      { label: "Purchase Orders", href: "purchase-orders.html", icon: "file" },
      { label: "Job Notes", href: "job-lists.html", icon: "tasks" },
      { label: "Reports", href: "reports.html", icon: "report" },
      writeUps,
      { label: "Permits", href: "permits.html", icon: "permit" },
      { label: "Vacation", href: "vacation-request.html", icon: "vacation" },
      { label: "Schedule", href: "schedule.html", icon: "schedule" },
      { label: "Tasks", href: "tasks.html", icon: "tasks" },
      { label: "Field Calculator", href: "field-calculator.html", icon: "calculator" },
      { label: "Equipment", href: "equipment-vehicles.html", icon: "truck" },
      { label: "Jobs", href: "jobs.html", icon: "briefcase" },
      { label: "Contacts", href: "contacts.html", icon: "phone" },
      { label: "Subs/Suppliers", href: "subcontractors-suppliers.html", icon: "briefcase" },
      { label: "Policies", href: "policies-announcements.html", icon: "policy" }
    ]
  };
}

function getJgcMobileNavIcon(name) {
  const icons = {
    home: '<path d="M3 10.5 12 3l9 7.5"></path><path d="M5 10v10h5v-6h4v6h5V10"></path>',
    clock: '<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>',
    briefcase: '<path d="M9 6V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1"></path><rect x="3" y="6" width="18" height="14" rx="2"></rect><path d="M3 12h18"></path>',
    file: '<path d="M6 3h8l4 4v14H6z"></path><path d="M14 3v5h5"></path><path d="M9 13h6"></path><path d="M9 17h4"></path>',
    shield: '<path d="M12 3 20 6v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z"></path><path d="m9 12 2 2 4-5"></path>',
    more: '<circle cx="5" cy="12" r="1.5"></circle><circle cx="12" cy="12" r="1.5"></circle><circle cx="19" cy="12" r="1.5"></circle>',
    award: '<circle cx="12" cy="8" r="5"></circle><path d="m8.5 12.5-2 7 5.5-3 5.5 3-2-7"></path>',
    report: '<path d="M5 3h11l3 3v15H5z"></path><path d="M16 3v4h4"></path><path d="M8 12h8"></path><path d="M8 16h8"></path>',
    permit: '<rect x="5" y="3" width="14" height="18" rx="2"></rect><path d="M9 8h6"></path><path d="M9 12h6"></path><path d="M9 16h4"></path>',
    vacation: '<path d="M12 3c4 3 4 7 0 9-4-2-4-6 0-9Z"></path><path d="M12 12v8"></path><path d="M7 20h10"></path>',
    schedule: '<rect x="4" y="5" width="16" height="17" rx="2"></rect><path d="M8 3v4"></path><path d="M16 3v4"></path><path d="M4 10h16"></path><path d="m9 16 2 2 4-5"></path>',
    tasks: '<path d="M9 6h11"></path><path d="M9 12h11"></path><path d="M9 18h11"></path><path d="m4 6 1 1 2-2"></path><path d="m4 12 1 1 2-2"></path><path d="m4 18 1 1 2-2"></path>',
    calculator: '<rect x="5" y="3" width="14" height="18" rx="2"></rect><path d="M8 7h8"></path><path d="M8 11h.01"></path><path d="M12 11h.01"></path><path d="M16 11h.01"></path><path d="M8 15h.01"></path><path d="M12 15h.01"></path><path d="M16 15h.01"></path><path d="M8 19h8"></path>',
    truck: '<path d="M3 7h11v10H3z"></path><path d="M14 11h4l3 3v3h-7z"></path><circle cx="7" cy="18" r="2"></circle><circle cx="18" cy="18" r="2"></circle>',
    phone: '<path d="M22 16.5v3a2 2 0 0 1-2.2 2 19 19 0 0 1-8.3-3A18.7 18.7 0 0 1 3 8.2 2 2 0 0 1 5 6h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.6a2 2 0 0 1-.5 2.1l-1.3 1.3a15 15 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.8.3 1.7.5 2.6.6A2 2 0 0 1 22 16.5Z"></path>',
    policy: '<path d="M6 3h12v18H6z"></path><path d="M9 8h6"></path><path d="M9 12h6"></path><path d="M9 16h4"></path>'
  };

  return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (icons[name] || icons.file) + '</svg>';
}

// Bottom tab bar and More sheet: each link shows the coloured tile of the page it opens (the same tile
// as that page's bar and its Home card). Home gets the green house tile; More keeps its plain dots.
function getJgcMobileNavTile(item) {
  if (item.more) {
    return getJgcMobileNavIcon(item.icon);
  }

  const page = item.home ? "home.html" : (item.tile || String(item.href || "").split("#")[0]);
  const config = getJgcPageBarConfig(page) || JGC_PAGE_TILE_ONLY[page];
  if (!config) {
    return getJgcMobileNavIcon(item.icon);
  }

  return '<span class="jgc-page-tile" data-tone="' + config.tone + '" aria-hidden="true">' + getJgcPageBarIcon(config.icon) + "</span>";
}

function activateMobileBottomNavigation() {
  const page = window.location.pathname.split("/").pop() || "index.html";
  const params = new URLSearchParams(window.location.search);
  const excludedPages = ["index.html", "reset-password.html", "field-calculator.html", "equipment-inspection.html"];

  if (excludedPages.includes(page) || params.get("embedded") === "1" || document.getElementById("jgcMobileBottomNav")) {
    return;
  }

  const workerRecord = getCurrentWorkerRecord();
  if (!workerRecord.key) {
    return;
  }

  const navItems = getJgcMobileNavItems();
  ensureJgcPageBarStyles();
  const style = document.createElement("style");
  style.id = "jgcMobileBottomNavStyles";
  style.textContent = `
    .jgc-mobile-bottom-nav,
    .jgc-mobile-more-sheet,
    .jgc-mobile-more-backdrop {
      display: none;
    }

    @media (max-width: 780px) {
      body.jgc-has-mobile-bottom-nav {
        padding-bottom: calc(82px + env(safe-area-inset-bottom)) !important;
      }

      .jgc-mobile-bottom-nav {
        position: fixed;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 10020;
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 2px;
        padding: 8px 8px calc(8px + env(safe-area-inset-bottom));
        background: var(--jgc-nav-mobile-background, rgba(3, 18, 16, 0.98));
        border-top: 1px solid var(--jgc-nav-accent-border-soft, rgba(64, 220, 78, 0.34));
        box-shadow: var(--jgc-bottom-nav-shadow, 0 -14px 34px rgba(0, 0, 0, 0.42));
        font-family: var(--jgc-font-family, Arial, sans-serif);
      }

      .jgc-mobile-bottom-nav a,
      .jgc-mobile-bottom-nav button {
        min-width: 0 !important;
        width: 100% !important;
        min-height: 54px;
        margin: 0 !important;
        padding: 6px 3px !important;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 4px;
        border: 1px solid transparent;
        border-radius: 12px;
        background: transparent;
        color: rgba(255, 255, 255, 0.78);
        font-size: 9px;
        line-height: 1.05;
        font-weight: 800;
        text-align: center;
        text-decoration: none;
        cursor: pointer;
        box-sizing: border-box;
      }

      .jgc-mobile-bottom-nav svg,
      .jgc-mobile-more-sheet svg {
        width: 20px;
        height: 20px;
        fill: none;
        stroke: currentColor;
        stroke-width: 2;
        stroke-linecap: round;
        stroke-linejoin: round;
        flex: 0 0 auto;
      }

      .jgc-mobile-bottom-nav .jgc-page-tile {
        width: 28px;
        height: 28px;
        flex: 0 0 auto;
      }

      /* Page button styles (Timesheet's green hover) must not repaint the tab bar. Phones keep a tapped
         item in hover, which left More's faint label on green. */
      .jgc-mobile-bottom-nav a:hover,
      .jgc-mobile-bottom-nav button:hover {
        background: transparent;
        color: #ffffff;
      }

      .jgc-mobile-more-grid .jgc-page-tile {
        width: 30px;
        height: 30px;
        flex: 0 0 auto;
      }

      .jgc-mobile-bottom-nav a.active,
      .jgc-mobile-bottom-nav button.active {
        color: #ffffff;
        background: var(--jgc-nav-item-active-background, rgba(33, 186, 70, 0.28));
        border-color: var(--jgc-nav-accent-border, rgba(64, 220, 78, 0.5));
      }

      .jgc-mobile-more-backdrop.open {
        position: fixed;
        inset: 0;
        z-index: 10018;
        display: block;
        background: rgba(0, 0, 0, 0.48);
      }

      .jgc-mobile-more-sheet {
        position: fixed;
        left: 12px;
        right: 12px;
        bottom: calc(76px + env(safe-area-inset-bottom));
        z-index: 10019;
        display: block;
        padding: 12px;
        border: 1px solid var(--jgc-nav-sheet-border, rgba(64, 220, 78, 0.4));
        border-radius: 16px;
        background: var(--jgc-color-surface, rgba(7, 26, 22, 0.98));
        box-shadow: var(--jgc-nav-sheet-shadow, 0 18px 44px rgba(0, 0, 0, 0.5));
        transform: translateY(18px);
        opacity: 0;
        pointer-events: none;
        transition: transform 0.16s ease, opacity 0.16s ease;
      }

      .jgc-mobile-more-sheet.open {
        transform: translateY(0);
        opacity: 1;
        pointer-events: auto;
      }

      .jgc-mobile-more-title {
        margin: 0 0 10px;
        color: var(--jgc-color-brand-400, #37e857);
        font-size: 14px;
        font-weight: 900;
      }

      .jgc-mobile-more-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }

      .jgc-mobile-more-grid a {
        min-height: 48px;
        padding: 10px;
        display: flex;
        align-items: center;
        gap: 8px;
        border: 1px solid var(--jgc-color-border-soft, rgba(255, 255, 255, 0.12));
        border-radius: 10px;
        background: var(--jgc-color-surface-raised, rgba(255, 255, 255, 0.06));
        color: var(--jgc-color-text, #ffffff);
        text-decoration: none;
        font-size: 13px;
        font-weight: 800;
      }

      .jgc-mobile-more-grid a.active {
        background: var(--jgc-nav-item-active-soft-background, rgba(33, 186, 70, 0.24));
        border-color: var(--jgc-nav-accent-border, rgba(64, 220, 78, 0.52));
      }

      .jgc-mobile-more-grid a:focus-visible {
        outline: 2px solid var(--jgc-color-brand-400, #37e857);
        outline-offset: 2px;
      }
    }
  `;
  document.head.appendChild(style);

  const primaryHtml = navItems.primary.map(function(item) {
    const active = page === item.href || (item.more && navItems.more.some(function(moreItem) { return moreItem.href === page; }));
    if (item.more) {
      return '<button type="button" class="' + (active ? "active" : "") + '" id="jgcMobileMoreButton" aria-expanded="false" aria-controls="jgcMobileMoreSheet">' + getJgcMobileNavIcon(item.icon) + '<span>' + item.label + '</span></button>';
    }

    if (item.home) {
      return '<button type="button" class="' + (page === item.href || page === "home.html" || page === "admin.html" ? "active" : "") + '" id="jgcMobileHomeButton">' + getJgcMobileNavTile(item) + '<span>' + item.label + '</span></button>';
    }

    return '<a href="' + item.href + '" class="' + (page === item.href ? "active" : "") + '">' + getJgcMobileNavTile(item) + '<span>' + item.label + '</span></a>';
  }).join("");

  const moreHtml = navItems.more.map(function(item) {
    return '<a href="' + item.href + '" class="' + (page === item.href ? "active" : "") + '">' + getJgcMobileNavTile(item) + '<span>' + item.label + '</span></a>';
  }).join("");

  const backdrop = document.createElement("div");
  backdrop.id = "jgcMobileMoreBackdrop";
  backdrop.className = "jgc-mobile-more-backdrop";

  const sheet = document.createElement("div");
  sheet.id = "jgcMobileMoreSheet";
  sheet.className = "jgc-mobile-more-sheet";
  sheet.innerHTML = '<div class="jgc-mobile-more-title">More</div><div class="jgc-mobile-more-grid">' + moreHtml + '</div>';

  const nav = document.createElement("nav");
  nav.id = "jgcMobileBottomNav";
  nav.className = "jgc-mobile-bottom-nav";
  nav.setAttribute("aria-label", "Mobile quick navigation");
  nav.innerHTML = primaryHtml;

  document.body.classList.add("jgc-has-mobile-bottom-nav");
  document.body.appendChild(backdrop);
  document.body.appendChild(sheet);
  document.body.appendChild(nav);

  const moreButton = document.getElementById("jgcMobileMoreButton");
  const homeButton = document.getElementById("jgcMobileHomeButton");

  function closeMoreSheet() {
    sheet.classList.remove("open");
    backdrop.classList.remove("open");
    if (moreButton) {
      moreButton.setAttribute("aria-expanded", "false");
    }
  }

  function toggleMoreSheet() {
    const isOpen = sheet.classList.toggle("open");
    backdrop.classList.toggle("open", isOpen);
    if (moreButton) {
      moreButton.setAttribute("aria-expanded", String(isOpen));
    }
  }

  if (moreButton) {
    moreButton.addEventListener("click", toggleMoreSheet);
  }

  if (homeButton) {
    homeButton.addEventListener("click", function() {
      const worker = getCurrentWorkerRecord();
      window.location.href = isJgcLimitedAccessSession(worker)
        ? JGC_LIMITED_ACCESS_HOME_PAGE
        : (isAdminWorker(worker.key, worker.role, worker.email) ? "admin.html?tab=summary" : "home.html");
    });
  }

  backdrop.addEventListener("click", closeMoreSheet);
  sheet.querySelectorAll("a").forEach(function(link) {
    link.addEventListener("click", closeMoreSheet);
  });
}

function getAppPageUrl(pageName) {
  const path = window.location.pathname;
  const folder = path.endsWith("/")
    ? path
    : path.substring(0, path.lastIndexOf("/") + 1);

  return window.location.origin + folder + pageName;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, function(character) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;"
    }[character];
  });
}

function formatDisplayDate(value) {
  if (!value) {
    return "";
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    const parts = String(value).split("-").map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString();
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function activateContactsLinks() {
  const isAdminPage = /admin\.html$/i.test(window.location.pathname);

  document.querySelectorAll("button").forEach((button) => {
    const currentAction = String(button.getAttribute("onclick") || "").toLowerCase();

    if (
      isAdminPage &&
      (
        button.id === "contactsTab" ||
        button.closest(".tabs") ||
        button.closest(".admin-tools-grid") ||
        currentAction.includes("openadmintool(") ||
        currentAction.includes("showtab(")
      )
    ) {
      return;
    }

    const label = button.textContent.replace(/\s+/g, " ").trim().toLowerCase();
    const isContactsLink = label === "contacts"
      || currentAction.includes("contacts.html")
      || currentAction.includes("comingsoon('contacts")
      || currentAction.includes('comingsoon("contacts');

    if (!isContactsLink) {
      return;
    }

    button.onclick = function(event) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }

      window.location.href = "contacts.html";
    };
  });
}

function activateAdminContactsTab() {
  if (!/admin\.html$/i.test(window.location.pathname) || document.getElementById("contactsTab")) {
    return;
  }

  const worker = getCurrentWorkerRecord();

  if (!isAdminWorker(worker.key, worker.role)) {
    return;
  }

  const tabs = document.querySelector(".tabs");
  const signOutButton = Array.from(tabs ? tabs.querySelectorAll("button") : [])
    .find((button) => button.textContent.trim() === "Sign Out");

  if (!tabs || !signOutButton) {
    return;
  }

  const contactTab = document.createElement("button");
  contactTab.id = "contactsTab";
  contactTab.className = "tab-button";
  contactTab.type = "button";
  contactTab.textContent = "Contacts";
  tabs.insertBefore(contactTab, signOutButton);

  const section = document.createElement("div");
  section.id = "contactsSection";
  section.className = "card";
  section.hidden = true;
  section.innerHTML = `
    <h2>Contacts</h2>
    <div class="filters">
      <div>
        <label>Name</label>
        <input id="contactName" placeholder="Name">
      </div>
      <div>
        <label>Role / Description</label>
        <input id="contactRole" placeholder="Example: Safety, Payroll, Supervisor">
      </div>
      <div>
        <label>Phone</label>
        <input id="contactPhone" placeholder="Phone number">
      </div>
      <div>
        <label>Email</label>
        <input id="contactEmail" type="email" placeholder="Email address">
      </div>
      <div>
        <label>Order</label>
        <input id="contactOrder" type="number" value="0">
      </div>
      <div>
        <label>Notes</label>
        <input id="contactNotes" placeholder="Optional note">
      </div>
    </div>
    <div class="actions" style="margin-top:10px;">
      <button id="contactSaveButton" type="button">Add Contact</button>
      <button id="contactClearButton" class="secondary" type="button">Clear</button>
      <button id="contactRefreshButton" class="secondary" type="button">Refresh Contacts</button>
    </div>
    <div id="contactStatus" class="small" style="margin-top:10px;"></div>
    <div id="contactsList" class="small" style="margin-top:12px;">Loading contacts...</div>
  `;
  document.body.insertBefore(section, document.querySelector("script"));

  const client = createJgcSupabaseClient();
  let contacts = [];
  let editingContactId = "";
  let currentUserId = "";

  function showContactsTab() {
    ["timesheets", "inspections", "certificates", "vacation", "announcements", "contacts"].forEach((name) => {
      const panel = document.getElementById(name + "Section");
      const tab = document.getElementById(name + "Tab");

      if (panel) {
        panel.hidden = name !== "contacts";
      }

      if (tab) {
        tab.classList.toggle("active", name === "contacts");
      }
    });

    loadContacts();
  }

  function setContactStatus(message) {
    document.getElementById("contactStatus").textContent = message || "";
  }

  function clearContactForm() {
    editingContactId = "";
    document.getElementById("contactName").value = "";
    document.getElementById("contactRole").value = "";
    document.getElementById("contactPhone").value = "";
    document.getElementById("contactEmail").value = "";
    document.getElementById("contactOrder").value = "0";
    document.getElementById("contactNotes").value = "";
    document.getElementById("contactSaveButton").textContent = "Add Contact";
    setContactStatus("");
  }

  function renderContacts() {
    const list = document.getElementById("contactsList");

    if (!contacts.length) {
      list.textContent = "No contacts added yet.";
      return;
    }

    list.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Role / Description</th>
              <th>Phone</th>
              <th>Email</th>
              <th>Notes</th>
              <th>Order</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${contacts.map((contact) => `
              <tr>
                <td>${escapeHtml(contact.name)}</td>
                <td>${escapeHtml(contact.role || "")}</td>
                <td>${escapeHtml(contact.phone || "")}</td>
                <td>${contact.email ? '<a href="mailto:' + escapeHtml(contact.email) + '">' + escapeHtml(contact.email) + '</a>' : ""}</td>
                <td>${escapeHtml(contact.notes || "")}</td>
                <td>${Number(contact.sort_order || 0)}</td>
                <td>
                  <div class="actions">
                    <button type="button" class="secondary" data-contact-edit="${escapeHtml(contact.id)}">Edit</button>
                    <button type="button" class="delete-button" data-contact-delete="${escapeHtml(contact.id)}">Delete</button>
                  </div>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;

    list.querySelectorAll("[data-contact-edit]").forEach((button) => {
      button.addEventListener("click", () => editContact(button.dataset.contactEdit));
    });
    list.querySelectorAll("[data-contact-delete]").forEach((button) => {
      button.addEventListener("click", () => deleteContact(button.dataset.contactDelete));
    });
  }

  async function loadContacts() {
    const { data, error } = await client
      .from("contacts")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (error) {
      document.getElementById("contactsList").textContent = "Contacts could not be loaded.";
      return;
    }

    contacts = data || [];
    renderContacts();
  }

  function editContact(id) {
    const contact = contacts.find((item) => item.id === id);

    if (!contact) {
      alert("Contact could not be found.");
      return;
    }

    editingContactId = id;
    document.getElementById("contactName").value = contact.name || "";
    document.getElementById("contactRole").value = contact.role || "";
    document.getElementById("contactPhone").value = contact.phone || "";
    document.getElementById("contactEmail").value = contact.email || "";
    document.getElementById("contactOrder").value = contact.sort_order || 0;
    document.getElementById("contactNotes").value = contact.notes || "";
    document.getElementById("contactSaveButton").textContent = "Update Contact";
    setContactStatus("Editing " + (contact.name || "contact") + ".");
  }

  async function saveContact() {
    const name = document.getElementById("contactName").value.trim();
    const role = document.getElementById("contactRole").value.trim();
    const phone = document.getElementById("contactPhone").value.trim();
    const email = document.getElementById("contactEmail").value.trim();
    const notes = document.getElementById("contactNotes").value.trim();
    const sortOrder = Number(document.getElementById("contactOrder").value || 0);

    if (!name) {
      alert("Add a contact name.");
      return;
    }

    if (!phone && !email) {
      alert("Add at least a phone number or email address.");
      return;
    }

    setContactStatus(editingContactId ? "Updating contact..." : "Adding contact...");

    const values = {
      name,
      role,
      phone,
      email,
      notes,
      sort_order: Number.isFinite(sortOrder) ? sortOrder : 0,
      updated_at: new Date().toISOString()
    };

    const result = editingContactId
      ? await client.from("contacts").update(values).eq("id", editingContactId)
      : await client.from("contacts").insert({
          ...values,
          created_by: currentUserId || null,
          created_by_name: worker.display || worker.key,
          is_active: true
        });

    if (result.error) {
      setContactStatus("Contact could not be saved.");
      return;
    }

    clearContactForm();
    setContactStatus("Contact saved.");
    await loadContacts();
  }

  async function deleteContact(id) {
    const contact = contacts.find((item) => item.id === id);

    if (!contact) {
      alert("Contact could not be found.");
      return;
    }

    if (!confirm("Delete " + (contact.name || "this contact") + "?")) {
      return;
    }

    const { error } = await client
      .from("contacts")
      .update({
        is_active: false,
        updated_at: new Date().toISOString()
      })
      .eq("id", id);

    if (error) {
      alert("Contact could not be deleted.");
      return;
    }

    if (editingContactId === id) {
      clearContactForm();
    }

    await loadContacts();
  }

  contactTab.addEventListener("click", showContactsTab);
  section.querySelector("#contactSaveButton").addEventListener("click", saveContact);
  section.querySelector("#contactClearButton").addEventListener("click", clearContactForm);
  section.querySelector("#contactRefreshButton").addEventListener("click", loadContacts);

  if (client) {
    client.auth.getSession().then((result) => {
      currentUserId = result.data.session && result.data.session.user
        ? result.data.session.user.id
        : "";
    });
  }
}

function activateJgcContactsFeature() {
  activateContactsLinks();
  activateAdminContactsTab();
}

function activateAdminPoliciesTab() {
  if (!/admin\.html$/i.test(window.location.pathname) || document.getElementById("policiesTab")) {
    return;
  }

  const worker = getCurrentWorkerRecord();

  if (!isAdminWorker(worker.key, worker.role)) {
    return;
  }

  const tabs = document.querySelector(".tabs");
  const contactsTab = document.getElementById("contactsTab");
  const signOutButton = Array.from(tabs ? tabs.querySelectorAll("button") : [])
    .find((button) => button.textContent.trim() === "Sign Out");

  if (!tabs || !signOutButton) {
    return;
  }

  const policyTab = document.createElement("button");
  policyTab.id = "policiesTab";
  policyTab.className = "tab-button";
  policyTab.type = "button";
  policyTab.textContent = "Policies";
  tabs.insertBefore(policyTab, contactsTab || signOutButton);

  const section = document.createElement("div");
  section.id = "policiesSection";
  section.className = "card";
  section.hidden = true;
  section.innerHTML = `
    <h2>Policies</h2>
    <div class="announcement-grid">
      <div>
        <label>Policy Title</label>
        <input id="policyTitle" placeholder="Example: Fall Protection Policy">
      </div>
      <div>
        <label>Category</label>
        <input id="policyCategory" placeholder="Example: Safety" value="General">
      </div>
      <div>
        <label>Display Order</label>
        <input id="policyOrder" type="number" value="0">
      </div>
      <div class="full">
        <label>Description</label>
        <textarea id="policyDescription" placeholder="Short description for employees"></textarea>
      </div>
      <div class="full">
        <label>Policy PDF</label>
        <input id="policyFile" type="file" accept="application/pdf,.pdf">
      </div>
    </div>
    <div class="actions" style="margin-top:10px;">
      <button id="policySaveButton" type="button">Add Policy</button>
      <button id="policyRefreshButton" class="secondary" type="button">Refresh Policies</button>
    </div>
    <div id="policyStatus" class="small" style="margin-top:10px;"></div>
    <div id="policiesList" class="small" style="margin-top:12px;">Loading policies...</div>
  `;
  document.body.insertBefore(section, document.querySelector("script"));

  const client = createJgcSupabaseClient();
  let policies = [];
  let policyUrls = {};
  let currentUserId = "";

  function showPoliciesTab() {
    ["timesheets", "inspections", "certificates", "vacation", "announcements", "policies", "contacts"].forEach((name) => {
      const panel = document.getElementById(name + "Section");
      const tab = document.getElementById(name + "Tab");

      if (panel) {
        panel.hidden = name !== "policies";
      }

      if (tab) {
        tab.classList.toggle("active", name === "policies");
      }
    });

    loadPolicies();
  }

  function setPolicyStatus(message) {
    document.getElementById("policyStatus").textContent = message || "";
  }

  function makePolicyFileName(name) {
    return String(name || "policy.pdf")
      .trim()
      .replace(/[^a-z0-9.\-_]+/gi, "-")
      .replace(/-+/g, "-")
      .toLowerCase();
  }

  async function preparePolicyUrls() {
    policyUrls = {};

    for (const policy of policies) {
      if (!policy.file_path) {
        continue;
      }

      const { data } = await client
        .storage
        .from("policies")
        .createSignedUrl(policy.file_path, 604800);

      if (data && data.signedUrl) {
        policyUrls[policy.id] = data.signedUrl;
      }
    }
  }

  function renderPolicies() {
    const list = document.getElementById("policiesList");

    if (!policies.length) {
      list.textContent = "No active policies yet.";
      return;
    }

    list.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>Category</th>
              <th>Description</th>
              <th>PDF</th>
              <th>Order</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${policies.map((policy) => `
              <tr>
                <td>${escapeHtml(policy.title)}</td>
                <td>${escapeHtml(policy.category || "General")}</td>
                <td>${escapeHtml(policy.description || "")}</td>
                <td>${policyUrls[policy.id] ? '<a class="file-link" href="' + policyUrls[policy.id] + '" target="_blank" rel="noopener">Open PDF</a>' : "-"}</td>
                <td>${Number(policy.sort_order || 0)}</td>
                <td>${escapeHtml(formatDisplayDate(policy.created_at))}</td>
                <td><button type="button" class="delete-button" data-policy-delete="${escapeHtml(policy.id)}">Delete</button></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;

    list.querySelectorAll("[data-policy-delete]").forEach((button) => {
      button.addEventListener("click", () => deletePolicy(button.dataset.policyDelete));
    });
  }

  async function loadPolicies() {
    const { data, error } = await client
      .from("policies")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("title", { ascending: true });

    if (error) {
      document.getElementById("policiesList").textContent = "Policies could not be loaded.";
      return;
    }

    policies = data || [];
    await preparePolicyUrls();
    renderPolicies();
  }

  async function publishPolicy() {
    const title = document.getElementById("policyTitle").value.trim();
    const description = document.getElementById("policyDescription").value.trim();
    const category = document.getElementById("policyCategory").value.trim() || "General";
    const sortOrder = Number(document.getElementById("policyOrder").value || 0);
    const fileInput = document.getElementById("policyFile");
    const file = fileInput.files[0];

    if (!title || !file) {
      alert("Add a policy title and PDF.");
      return;
    }

    if (file.type && file.type !== "application/pdf") {
      alert("Please upload a PDF file.");
      return;
    }

    setPolicyStatus("Uploading policy PDF...");

    const filePath = "policies/" + Date.now() + "-" + makePolicyFileName(file.name);
    const fileType = file.type || "application/pdf";
    const { error: uploadError } = await uploadJgcFile({
      client,
      bucket: "policies",
      path: filePath,
      file,
      input: fileInput,
      cacheControl: "3600",
      upsert: false,
      contentType: fileType,
      retry: publishPolicy
    });

    if (uploadError) {
      setPolicyStatus("Policy PDF upload failed: " + uploadError.message);
      return;
    }

    setPolicyStatus("Saving policy...");

    const { error } = await client
      .from("policies")
      .insert({
        title,
        description,
        category,
        sort_order: Number.isFinite(sortOrder) ? sortOrder : 0,
        file_path: filePath,
        file_name: file.name,
        file_type: fileType,
        created_by: currentUserId || null,
        created_by_name: worker.display || worker.key
      });

    if (error) {
      await client.storage.from("policies").remove([filePath]);
      setPolicyStatus("Policy could not be saved.");
      return;
    }

    document.getElementById("policyTitle").value = "";
    document.getElementById("policyDescription").value = "";
    document.getElementById("policyCategory").value = "General";
    document.getElementById("policyOrder").value = "0";
    fileInput.value = "";
    setPolicyStatus("Policy added.");
    await loadPolicies();
  }

  async function deletePolicy(id) {
    const policy = policies.find((item) => item.id === id);

    if (!policy) {
      alert("Policy could not be found.");
      return;
    }

    if (!confirm("Delete this policy?")) {
      return;
    }

    const { error } = await client
      .from("policies")
      .update({
        is_active: false,
        updated_at: new Date().toISOString()
      })
      .eq("id", id);

    if (error) {
      alert("Policy could not be deleted.");
      return;
    }

    await loadPolicies();
  }

  policyTab.addEventListener("click", showPoliciesTab);
  section.querySelector("#policySaveButton").addEventListener("click", publishPolicy);
  section.querySelector("#policyRefreshButton").addEventListener("click", loadPolicies);

  if (client) {
    client.auth.getSession().then((result) => {
      currentUserId = result.data.session && result.data.session.user
        ? result.data.session.user.id
        : "";
    });
  }
}

function activateJgcPoliciesFeature() {
  activateAdminPoliciesTab();
}

function activatePoliciesAnnouncementsTile() {
  if (!/home\.html$/i.test(window.location.pathname)) {
    return;
  }

  function normalizeSinglePoliciesItem(selector, id) {
    const items = Array.from(document.querySelectorAll(selector)).filter((item) => {
      const target = String(item.getAttribute("onclick") || "").toLowerCase();
      const text = String(item.textContent || "").toLowerCase();
      return target.includes("policies-announcements.html") || text.includes("policies/announcements") || text.includes("policies & announcements");
    });

    items.forEach((item, index) => {
      if (index === 0) {
        item.id = id;
      } else {
        item.remove();
      }
    });
  }

  normalizeSinglePoliciesItem(".side-nav .side-link", "policiesAnnouncementsSideLink");
  normalizeSinglePoliciesItem("#moreSheet button", "policiesAnnouncementsMoreLink");
  normalizeSinglePoliciesItem(".cards-grid .feature-card", "policiesAnnouncementsCard");

  const sideNav = document.querySelector(".side-nav");

  if (sideNav && !document.getElementById("policiesAnnouncementsSideLink")) {
    const sideLink = document.createElement("button");
    sideLink.id = "policiesAnnouncementsSideLink";
    sideLink.type = "button";
    sideLink.className = "side-link";
    sideLink.onclick = function() {
      window.location.href = "policies-announcements.html";
    };
    sideLink.innerHTML = '<i data-lucide="file-text"></i><span class="side-label">Policies / Announcements</span>';

    const adminSideButton = document.getElementById("sideAdminButton");

    if (adminSideButton && adminSideButton.parentElement === sideNav) {
      sideNav.insertBefore(sideLink, adminSideButton);
    } else {
      sideNav.appendChild(sideLink);
    }
  }

  const moreSheet = document.getElementById("moreSheet");

  if (moreSheet && !document.getElementById("policiesAnnouncementsMoreLink")) {
    const moreLink = document.createElement("button");
    moreLink.id = "policiesAnnouncementsMoreLink";
    moreLink.type = "button";
    moreLink.onclick = function() {
      window.location.href = "policies-announcements.html";
    };
    moreLink.innerHTML = '<i data-lucide="file-text"></i>Policies / Announcements';

    const mobileAdminButton = document.getElementById("mobileAdminButton");

    if (mobileAdminButton && mobileAdminButton.parentElement === moreSheet) {
      moreSheet.insertBefore(moreLink, mobileAdminButton);
    } else {
      moreSheet.appendChild(moreLink);
    }
  }

  if (document.getElementById("policiesAnnouncementsCard")) {
    if (window.lucide) {
      window.lucide.createIcons();
    }
    return;
  }

  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function activateTimesheetTableContrastFeature() {
  if (!/timesheet\.html$/i.test(window.location.pathname) || document.getElementById("jgcTimesheetTableContrast")) {
    return;
  }

  const style = document.createElement("style");
  style.id = "jgcTimesheetTableContrast";
  style.textContent = `
    body.jgc-theme .entries-card table,
    body.jgc-theme .entries-card tbody,
    body.jgc-theme .entries-card tbody tr,
    body.jgc-theme .entries-card tbody tr:nth-child(even),
    body.jgc-theme .entries-card tbody tr:nth-child(odd) {
      background: var(--jgc-color-table) !important;
      color: var(--jgc-color-text) !important;
    }

    body.jgc-theme .entries-card tbody td,
    body.jgc-theme .entries-card tbody tr:nth-child(even) td,
    body.jgc-theme .entries-card tbody tr:nth-child(odd) td {
      background: var(--jgc-color-table-row) !important;
      color: var(--jgc-color-text) !important;
    }

    body.jgc-theme .entries-card tbody tr:nth-child(even) td {
      background: var(--jgc-color-table-row-alt) !important;
    }

    body.jgc-theme .entries-card .empty-cell {
      color: var(--jgc-color-text-muted) !important;
    }
  `;
  document.head.appendChild(style);
}

let jgcNotificationRecords = [];
let jgcNotificationLoadInFlight = false;
let jgcNotificationRefreshPending = false;

const JGC_LOCAL_CLEARED_NOTIFICATIONS_KEY = "jgcLocalClearedNotifications";
const JGC_NOTIFICATION_REFRESH_INTERVAL = 120000;

function getJgcNotificationPages() {
  const page = getCurrentJgcPageName();
  const blockedPages = new Set([
    "",
    "index.html",
    "reset-password.html",
    "subcontractor.html",
    "acknowledge.html"
  ]);

  return blockedPages.has(page) ? [] : [page];
}

// A Job Board inside a job uses the parent Portal's navigation and settings.
function isJgcJobBoardTab() {
  return window.parent !== window && document.documentElement.dataset.jobBoardHost === "job";
}

function shouldActivateJgcNotificationBell() {
  if (isJgcJobBoardTab()) return false;
  const page = getCurrentJgcPageName();
  const worker = getCurrentWorkerRecord();
  return Boolean(getJgcNotificationPages().includes(page) && worker && worker.key);
}

function shouldActivateJgcAdminGlobalSearch() {
  const worker = getCurrentWorkerRecord();
  return shouldActivateJgcNotificationBell() && worker && worker.status === "approved";
}

function shouldActivateJgcAppearanceSettings() {
  return shouldActivateJgcAdminGlobalSearch();
}

function setJgcAppearanceSettingsStatus(message, state) {
  const status = document.getElementById("jgcAppearanceSettingsStatus");
  if (!status) {
    return;
  }
  status.textContent = message || "";
  status.setAttribute("data-state", state || "idle");
}

async function getJgcThemePreferenceIdentity(client) {
  const activeClient = client || createJgcSupabaseClient();
  if (!activeClient) {
    return { client: null, user: null };
  }

  const userResult = await activeClient.auth.getUser();
  const user = userResult && userResult.data && userResult.data.user;
  if (userResult && userResult.error) {
    throw userResult.error;
  }
  return { client: activeClient, user: user || null };
}

async function saveJgcThemePreference(theme) {
  JGC_THEME_CHANGE_REVISION += 1;
  const normalized = storeJgcThemePreference(theme, JGC_THEME_PREFERENCE_USER_ID);
  applyJgcTheme(normalized);
  setJgcAppearanceSettingsStatus("Saving to your account...", "saving");

  try {
    const identity = await getJgcThemePreferenceIdentity();
    if (!identity.user) {
      throw new Error("Your signed-in account could not be confirmed.");
    }

    JGC_THEME_PREFERENCE_USER_ID = identity.user.id;
    storeJgcThemePreference(normalized, identity.user.id);

    const result = await identity.client
      .from(JGC_THEME_PREFERENCE_TABLE)
      .upsert({
        user_id: identity.user.id,
        theme: normalized,
        updated_at: new Date().toISOString()
      }, { onConflict: "user_id" });

    if (result.error) {
      throw result.error;
    }

    localStorage.removeItem(JGC_THEME_PENDING_STORAGE_PREFIX + identity.user.id);
    setJgcAppearanceSettingsStatus("Saved to your account.", "saved");
  } catch (error) {
    if (JGC_THEME_PREFERENCE_USER_ID) {
      try {
        localStorage.setItem(
          JGC_THEME_PENDING_STORAGE_PREFIX + JGC_THEME_PREFERENCE_USER_ID,
          normalized
        );
      } catch (storageError) {
        console.warn("The pending appearance preference could not be cached.", storageError);
      }
    }
    console.warn("The appearance preference could not sync to the account.", error);
    setJgcAppearanceSettingsStatus(
      "Saved on this device. Account sync will retry next time.",
      "warning"
    );
  }
}

async function loadJgcThemePreference() {
  if (!shouldActivateJgcAppearanceSettings()) {
    return;
  }

  const startingRevision = JGC_THEME_CHANGE_REVISION;
  try {
    const identity = await getJgcThemePreferenceIdentity();
    if (!identity.user) {
      return;
    }
    if (startingRevision !== JGC_THEME_CHANGE_REVISION) {
      return;
    }

    JGC_THEME_PREFERENCE_USER_ID = identity.user.id;
    const accountStorageKey = JGC_THEME_ACCOUNT_STORAGE_PREFIX + identity.user.id;
    const cachedAccountTheme = localStorage.getItem(accountStorageKey);
    if (JGC_THEME_CHOICES.has(String(cachedAccountTheme || "").toLowerCase())) {
      applyJgcTheme(cachedAccountTheme);
    }

    const pendingTheme = localStorage.getItem(JGC_THEME_PENDING_STORAGE_PREFIX + identity.user.id);
    if (JGC_THEME_CHOICES.has(String(pendingTheme || "").toLowerCase())) {
      applyJgcTheme(pendingTheme);
      await saveJgcThemePreference(pendingTheme);
      return;
    }

    const result = await identity.client
      .from(JGC_THEME_PREFERENCE_TABLE)
      .select("theme")
      .eq("user_id", identity.user.id)
      .maybeSingle();

    if (result.error) {
      throw result.error;
    }

    if (startingRevision !== JGC_THEME_CHANGE_REVISION) {
      return;
    }

    if (result.data && JGC_THEME_CHOICES.has(String(result.data.theme || "").toLowerCase())) {
      const remoteTheme = storeJgcThemePreference(result.data.theme, identity.user.id);
      localStorage.removeItem(JGC_THEME_PENDING_STORAGE_PREFIX + identity.user.id);
      applyJgcTheme(remoteTheme);
      setJgcAppearanceSettingsStatus("Saved to your account.", "saved");
      return;
    }

    const initialTheme = JGC_THEME_CHOICES.has(String(cachedAccountTheme || "").toLowerCase())
      ? cachedAccountTheme
      : "dark";
    await saveJgcThemePreference(initialTheme);
  } catch (error) {
    console.warn("The account appearance preference could not be loaded.", error);
    setJgcAppearanceSettingsStatus(
      "Using this device's saved appearance. Account sync will retry next time.",
      "warning"
    );
  }
}

function toggleJgcAppearanceSettings(forceOpen) {
  const panel = document.getElementById("jgcAppearanceSettingsPanel");
  const button = document.getElementById("jgcAppearanceSettingsButton");
  if (!panel || !button) {
    return;
  }

  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !shouldOpen;
  button.setAttribute("aria-expanded", String(shouldOpen));
  if (shouldOpen) {
    updateJgcAppearanceSettingsUi(document.documentElement.getAttribute("data-jgc-theme"));
  }
}

function syncJgcAppearanceSettingsPosition(wrapper) {
  const useHomeMobileHeader = document.body.classList.contains("home-dashboard-page")
    && window.matchMedia("(max-width: 980px)").matches;

  if (useHomeMobileHeader) {
    // Home keeps Search 62px from the right and Notifications 12px from the right.
    // Continue that evenly spaced action group with Appearance at 112px.
    wrapper.style.right = "112px";
    return;
  }

  wrapper.style.removeProperty("right");
}

function activateJgcAppearanceSettings() {
  if (!shouldActivateJgcAppearanceSettings() || document.getElementById("jgcAppearanceSettings")) {
    return;
  }

  const wrapper = document.createElement("div");
  wrapper.id = "jgcAppearanceSettings";
  wrapper.className = "jgc-appearance-settings";
  wrapper.innerHTML = `
    <button id="jgcAppearanceSettingsButton" class="jgc-appearance-settings__button" type="button" aria-label="Open appearance settings" aria-expanded="false" aria-controls="jgcAppearanceSettingsPanel">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3"></circle>
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.16.38.37.72.6 1 .3.36.69.58 1.1.6h.1v4h-.1a1.7 1.7 0 0 0-1.7.4Z"></path>
      </svg>
    </button>
    <section id="jgcAppearanceSettingsPanel" class="jgc-appearance-settings__panel" role="dialog" aria-modal="false" aria-labelledby="jgcAppearanceSettingsTitle" hidden>
      <header class="jgc-appearance-settings__header">
        <div>
          <span>Settings</span>
          <strong id="jgcAppearanceSettingsTitle">Appearance</strong>
        </div>
        <button type="button" data-jgc-appearance-close>Close</button>
      </header>
      <div class="jgc-appearance-settings__body">
        <p class="jgc-appearance-settings__account" hidden>Signed in as <b></b></p>
        <p>Choose how the Portal looks for your account.</p>
        <div class="jgc-appearance-settings__choices" aria-label="Choose Portal appearance">
          <button type="button" data-jgc-theme-choice="dark" aria-pressed="false">
            <span class="jgc-theme-preview jgc-theme-preview--dark" aria-hidden="true"><i></i><i></i><i></i></span>
            <span><strong>Dark</strong><small>Current deep green theme</small></span>
            <b aria-hidden="true">✓</b>
          </button>
          <button type="button" data-jgc-theme-choice="light" aria-pressed="false">
            <span class="jgc-theme-preview jgc-theme-preview--light" aria-hidden="true"><i></i><i></i><i></i></span>
            <span><strong>Light</strong><small>Clean green and grey theme</small></span>
            <b aria-hidden="true">✓</b>
          </button>
        </div>
        <div id="jgcAppearanceSettingsStatus" class="jgc-appearance-settings__status" data-state="idle" aria-live="polite">Loading your account preference...</div>
      </div>
    </section>
  `;

  document.body.appendChild(wrapper);
  ensureJgcPageBarStyles();
  const accountLine = wrapper.querySelector(".jgc-appearance-settings__account");
  const signedInWorker = getCurrentWorkerRecord();
  const signedInName = signedInWorker.display || signedInWorker.key;
  if (signedInName) {
    accountLine.querySelector("b").textContent = signedInName;
    accountLine.hidden = false;
  }
  syncJgcAppearanceSettingsPosition(wrapper);
  window.addEventListener("resize", function() {
    syncJgcAppearanceSettingsPosition(wrapper);
  }, { passive: true });
  const button = document.getElementById("jgcAppearanceSettingsButton");
  button.addEventListener("click", function(event) {
    event.stopPropagation();
    if (globalThis.JGCAdminGlobalSearch && typeof globalThis.JGCAdminGlobalSearch.close === "function") {
      globalThis.JGCAdminGlobalSearch.close();
    }
    toggleJgcNotificationPanel(false);
    toggleJgcAppearanceSettings();
  });

  wrapper.querySelector("[data-jgc-appearance-close]").addEventListener("click", function() {
    toggleJgcAppearanceSettings(false);
  });
  wrapper.querySelectorAll("[data-jgc-theme-choice]").forEach(function(themeButton) {
    themeButton.addEventListener("click", function() {
      saveJgcThemePreference(themeButton.getAttribute("data-jgc-theme-choice"));
    });
  });
  document.addEventListener("click", function(event) {
    const panel = document.getElementById("jgcAppearanceSettingsPanel");
    if (panel && !panel.hidden && !wrapper.contains(event.target)) {
      toggleJgcAppearanceSettings(false);
    }
  });
  document.addEventListener("keydown", function(event) {
    if (event.key === "Escape") {
      toggleJgcAppearanceSettings(false);
    }
  });

  updateJgcAppearanceSettingsUi(document.documentElement.getAttribute("data-jgc-theme"));
  runJgcBackgroundTask(loadJgcThemePreference, 900);
}

window.JGCAppearanceSettings = {
  open: function() { toggleJgcAppearanceSettings(true); },
  close: function() { toggleJgcAppearanceSettings(false); },
  setTheme: saveJgcThemePreference,
  getTheme: function() { return normalizeJgcThemePreference(document.documentElement.getAttribute("data-jgc-theme")); }
};

function loadJgcAdminGlobalSearchStyles() {
  if (document.querySelector('link[data-jgc-admin-global-search="true"]')) {
    return;
  }

  const stylesheet = document.createElement("link");
  stylesheet.rel = "stylesheet";
  stylesheet.href = "admin-global-search.css?v=" + JGC_ADMIN_GLOBAL_SEARCH_VERSION;
  stylesheet.setAttribute("data-jgc-admin-global-search", "true");
  document.head.appendChild(stylesheet);
}

function activateJgcAdminGlobalSearch() {
  if (!shouldActivateJgcAdminGlobalSearch()) {
    return;
  }

  loadJgcAdminGlobalSearchStyles();
  loadJgcScriptOnce(
    "admin-global-search.js?v=" + JGC_ADMIN_GLOBAL_SEARCH_VERSION,
    "JGCAdminGlobalSearch"
  ).then((search) => search.init()).catch((error) => {
    console.warn("Portal search could not start.", error);
  });
}

function formatJgcNotificationTime(value) {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
}

// Notification links open Portal pages (with an optional ?query or #fragment) or https addresses only; any
// other link (javascript:, data:, ...) is ignored so it can never run in the Portal.
function getJgcNotificationHref(value) {
  const href = String(value || "").trim().replace(/^\/+/, "");

  if (/^https:\/\/\S+$/i.test(href) || /^[A-Za-z0-9][A-Za-z0-9._\/-]*([?#]\S*)?$/.test(href)) {
    return href;
  }

  return "";
}

function getJgcNotificationUuid(value) {
  const text = String(value || "").trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text) ? text : null;
}

function getJgcNotificationRecipientRole(recipient) {
  const role = String(recipient && recipient.role || "").trim().toLowerCase();
  const email = normalizeWorkerName(recipient && (recipient.email || recipient.matched_employee_email));

  if (role === "admin" || role === "supervisor" || role === "worker") {
    return role;
  }

  if (email && JGC_ADMIN_EMAILS.includes(email)) {
    return "admin";
  }

  return "worker";
}

function getJgcNotificationRecipientKey(recipient) {
  const role = getJgcNotificationRecipientRole(recipient);

  return normalizeWorkerName(
    recipient && (
      recipient.recipient_key ||
      recipient.profile_id ||
      recipient.id ||
      recipient.matched_employee_id ||
      recipient.email ||
      recipient.matched_employee_email ||
      recipient.worker_key ||
      recipient.attendee_key ||
      recipient.display_name ||
      recipient.attendee_name ||
      recipient.name ||
      recipient.target_role ||
      (role ? "role:" + role : "")
    )
  );
}

function getJgcNotificationTargetProfileId(recipient) {
  return getJgcNotificationUuid(
    recipient && (
      recipient.profile_id ||
      recipient.matched_employee_id
    )
  );
}

async function getJgcAdminNotificationRecipients(client) {
  const notificationClient = client || createJgcSupabaseClient();

  if (!notificationClient) {
    return [{ role: "admin" }];
  }

  try {
    const { data, error } = await notificationClient
      .from("profiles")
      .select("id,email,display_name,worker_key,role,account_status")
      .eq("role", "admin")
      .eq("account_status", "approved");

    if (error) {
      console.warn("Admin notification recipients could not be loaded.", error);
      return [{ role: "admin" }];
    }

    const recipients = (data || []).map((profile) => ({
      profile_id: profile.id,
      id: profile.id,
      email: profile.email || "",
      worker_key: profile.worker_key || "",
      display_name: profile.display_name || "",
      role: "admin"
    })).filter((recipient) => recipient.profile_id || recipient.email || recipient.worker_key);

    return recipients.length ? recipients : [{ role: "admin" }];
  } catch (error) {
    console.warn("Admin notification recipients could not be prepared.", error);
    return [{ role: "admin" }];
  }
}

function getJgcNotificationSettingEnabled(setting, role) {
  const normalizedRole = normalizeWorkerName(role);

  if (!setting) {
    return true;
  }

  if (normalizedRole === "admin") {
    return setting.admin_enabled !== false;
  }

  if (normalizedRole === "supervisor") {
    return setting.supervisor_enabled !== false;
  }

  return setting.employee_enabled !== false;
}

function clearJgcNotificationSettingsCache() {
  jgcNotificationSettingsCache = null;
  jgcNotificationSettingsRequest = null;
  try {
    localStorage.removeItem(JGC_NOTIFICATION_SETTINGS_CACHE_KEY);
    sessionStorage.removeItem(JGC_NOTIFICATION_SETTINGS_CACHE_KEY);
  } catch (error) {
    // An unavailable browser cache never prevents sign-out.
  }
}

function invalidateJgcNotificationSettings() {
  clearJgcNotificationSettingsCache();
  jgcNotificationSettingsRevision = Date.now() + ":" + Math.random();
  try {
    localStorage.setItem(JGC_NOTIFICATION_SETTINGS_REVISION_KEY, jgcNotificationSettingsRevision);
  } catch (error) {
    // The current tab will still reload its settings.
  }
}

function getJgcNotificationSettingsRevision() {
  try {
    return localStorage.getItem(JGC_NOTIFICATION_SETTINGS_REVISION_KEY) || jgcNotificationSettingsRevision;
  } catch (error) {
    return jgcNotificationSettingsRevision;
  }
}

// Use the stable auth session ID only to scope this cache. The API still enforces access.
function getJgcNotificationSettingsSessionKey(session) {
  try {
    const encoded = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sessionId = JSON.parse(window.atob(encoded)).session_id;
    return sessionId && session.user.id ? session.user.id + ":" + sessionId : "";
  } catch (error) {
    return "";
  }
}

async function loadJgcNotificationSettings(client, session) {
  if (session === undefined) {
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    session = data?.session;
  }
  if (!session) return [];

  const sessionKey = getJgcNotificationSettingsSessionKey(session);
  const revision = getJgcNotificationSettingsRevision();
  const storage = getJgcSupabaseAuthStorageTarget();
  const matches = (entry) => entry && entry.sessionKey === sessionKey && entry.revision === revision;
  if (sessionKey && matches(jgcNotificationSettingsCache)) return jgcNotificationSettingsCache.rows;
  if (sessionKey && matches(jgcNotificationSettingsRequest)) return jgcNotificationSettingsRequest.promise;

  const load = async () => {
    if (sessionKey && revision === getJgcNotificationSettingsRevision()) {
      if (matches(jgcNotificationSettingsCache)) return jgcNotificationSettingsCache.rows;
      try {
        const saved = JSON.parse(storage.getItem(JGC_NOTIFICATION_SETTINGS_CACHE_KEY));
        if (matches(saved) && Array.isArray(saved.rows)) {
          jgcNotificationSettingsCache = saved;
          return saved.rows;
        }
      } catch (error) {
        // Read through if storage is unavailable or corrupt.
      }
    }

    const { data, error } = await client
      .from("notification_settings")
      .select("id,notification_type,label,description,employee_enabled,supervisor_enabled,admin_enabled")
      .order("label", { ascending: true });
    if (error) throw error;

    const rows = data || [];
    if (sessionKey && matches(jgcNotificationSettingsRequest) && revision === getJgcNotificationSettingsRevision()) {
      jgcNotificationSettingsCache = { sessionKey, revision, rows };
      try {
        storage.setItem(JGC_NOTIFICATION_SETTINGS_CACHE_KEY, JSON.stringify(jgcNotificationSettingsCache));
      } catch (error) {
        // This tab can still reuse the settings in memory.
      }
    }
    return rows;
  };

  if (!sessionKey) return load();

  const request = { sessionKey, revision };
  jgcNotificationSettingsRequest = request;
  // A second tab starting at the same time can read the first tab's result.
  request.promise = (storage === localStorage && navigator.locks
    ? navigator.locks.request(JGC_NOTIFICATION_SETTINGS_CACHE_KEY, load)
    : load()).finally(() => {
    if (jgcNotificationSettingsRequest === request) jgcNotificationSettingsRequest = null;
  });
  return request.promise;
}

// Explicit admin sends still consult current settings, including changes from another device.
async function getJgcNotificationSetting(client, notificationType) {
  if (!client || !notificationType) {
    return null;
  }

  try {
    const { data, error } = await client
      .from("notification_settings")
      .select("notification_type,employee_enabled,supervisor_enabled,admin_enabled")
      .eq("notification_type", notificationType)
      .maybeSingle();

    if (error) {
      console.warn("JGC notification setting could not be loaded.", error);
      return null;
    }

    return data || null;
  } catch (error) {
    console.warn("JGC notification setting could not be loaded.", error);
    return null;
  }
}

async function getJgcNotificationCurrentUserId(client) {
  if (!client || !client.auth) {
    return "";
  }

  try {
    const { data } = await client.auth.getSession();
    return data && data.session && data.session.user ? data.session.user.id : "";
  } catch (error) {
    return "";
  }
}

function isJgcPushConfigured() {
  return Boolean(
    JGC_PUSH_VAPID_PUBLIC_KEY &&
    !JGC_PUSH_VAPID_PUBLIC_KEY.includes("REPLACE_WITH")
  );
}

function isJgcPushSupported() {
  return Boolean(
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window &&
    isJgcPushConfigured()
  );
}

function jgcPushUrlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
}

async function getJgcPushRegistration() {
  if (!("serviceWorker" in navigator)) {
    return null;
  }

  try {
    return await navigator.serviceWorker.ready;
  } catch (error) {
    console.warn("JGC push service worker was not ready.", error);
    return null;
  }
}

async function saveJgcPushSubscription(client, subscription) {
  const pushClient = client || createJgcSupabaseClient();
  const worker = getCurrentWorkerRecord();
  const authUserId = await getJgcNotificationCurrentUserId(pushClient);

  if (!pushClient || !subscription || !worker.key) {
    return { ok: false };
  }

  const json = subscription.toJSON();
  const keys = json.keys || {};
  const now = new Date().toISOString();
  const row = {
    profile_id: getJgcNotificationUuid(authUserId),
    worker_key: worker.key || "",
    worker_display_name: worker.display || worker.key || "",
    worker_email: worker.email || "",
    role: worker.role || "worker",
    endpoint: json.endpoint || subscription.endpoint,
    p256dh: keys.p256dh || "",
    auth: keys.auth || "",
    user_agent: navigator.userAgent || "",
    enabled: true,
    last_seen_at: now,
    updated_at: now
  };

  const { error } = await pushClient
    .from("push_subscriptions")
    .upsert(row, { onConflict: "endpoint" });

  if (error) {
    console.warn("JGC push subscription could not be saved.", error);
    return { ok: false, error };
  }

  return { ok: true };
}

async function disableJgcPushSubscription(client, subscription) {
  const pushClient = client || createJgcSupabaseClient();

  if (!pushClient || !subscription) {
    return;
  }

  const endpoint = subscription.endpoint || "";

  if (!endpoint) {
    return;
  }

  try {
    await pushClient
      .from("push_subscriptions")
      .update({
        enabled: false,
        updated_at: new Date().toISOString()
      })
      .eq("endpoint", endpoint);
  } catch (error) {
    console.warn("JGC push subscription could not be disabled.", error);
  }
}

async function getJgcCurrentPushSubscription() {
  const registration = await getJgcPushRegistration();

  if (!registration || !registration.pushManager) {
    return null;
  }

  return registration.pushManager.getSubscription();
}

async function subscribeJgcPushNotifications() {
  const button = document.getElementById("jgcPushToggleButton");
  const status = document.getElementById("jgcPushStatus");

  if (!isJgcPushSupported()) {
    if (status) {
      status.textContent = isJgcPushConfigured()
        ? "Push notifications are not supported on this browser."
        : "Push needs VAPID keys added before it can be enabled.";
    }
    return;
  }

  if (button) {
    button.disabled = true;
  }

  try {
    const permission = await Notification.requestPermission();

    if (permission !== "granted") {
      if (status) {
        status.textContent = "Push permission was not granted.";
      }
      return;
    }

    const registration = await getJgcPushRegistration();

    if (!registration) {
      if (status) {
        status.textContent = "Service worker is not ready yet.";
      }
      return;
    }

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: jgcPushUrlBase64ToUint8Array(JGC_PUSH_VAPID_PUBLIC_KEY)
    });
    const result = await saveJgcPushSubscription(createJgcSupabaseClient(), subscription);

    if (status) {
      status.textContent = result.ok ? "Push notifications enabled on this device." : "Push subscription could not be saved.";
    }

    if (result.ok && typeof loadJgcNotifications === "function") {
      await loadJgcNotifications();
    }
  } catch (error) {
    console.warn("JGC push subscription failed.", error);
    if (status) {
      status.textContent = "Push notifications could not be enabled.";
    }
  } finally {
    if (button) {
      button.disabled = false;
    }
    await refreshJgcPushUi();
  }
}

async function unsubscribeJgcPushNotifications() {
  const button = document.getElementById("jgcPushToggleButton");
  const status = document.getElementById("jgcPushStatus");

  if (button) {
    button.disabled = true;
  }

  try {
    const subscription = await getJgcCurrentPushSubscription();

    if (subscription) {
      await disableJgcPushSubscription(createJgcSupabaseClient(), subscription);
      await subscription.unsubscribe();
    }

    if (status) {
      status.textContent = "Push notifications disabled on this device.";
    }
  } catch (error) {
    console.warn("JGC push unsubscribe failed.", error);
    if (status) {
      status.textContent = "Push notifications could not be disabled.";
    }
  } finally {
    if (button) {
      button.disabled = false;
    }
    await refreshJgcPushUi();
  }
}

async function refreshJgcPushUi() {
  const button = document.getElementById("jgcPushToggleButton");
  const status = document.getElementById("jgcPushStatus");

  if (!button || !status) {
    return;
  }

  if (!isJgcPushConfigured()) {
    button.textContent = "Push Setup Needed";
    button.disabled = true;
    status.textContent = "Add VAPID keys to finish phone notifications.";
    return;
  }

  if (!isJgcPushSupported()) {
    button.textContent = "Push Unavailable";
    button.disabled = true;
    status.textContent = "This browser does not support PWA push here.";
    return;
  }

  const subscription = await getJgcCurrentPushSubscription();
  button.disabled = false;

  if (subscription && Notification.permission === "granted") {
    button.textContent = "Disable Push";
    button.dataset.pushEnabled = "true";
    status.textContent = "Push is enabled on this device.";
    await saveJgcPushSubscription(createJgcSupabaseClient(), subscription);
    return;
  }

  button.textContent = "Enable Push";
  button.dataset.pushEnabled = "false";
  status.textContent = Notification.permission === "denied"
    ? "Push is blocked in this browser."
    : "Enable phone notifications for portal alerts.";
}

async function toggleJgcPushNotifications() {
  const button = document.getElementById("jgcPushToggleButton");

  if (button && button.dataset.pushEnabled === "true") {
    await unsubscribeJgcPushNotifications();
    return;
  }

  await subscribeJgcPushNotifications();
}

// One-time push onboarding. Push is enabled per device, so the prompt is remembered per device and account.
const JGC_PUSH_ONBOARDING_KEY_PREFIX = "jgcPushOnboarding:v1:";

function getJgcPushOnboardingKey() {
  const worker = getCurrentWorkerRecord();
  return worker && worker.key ? JGC_PUSH_ONBOARDING_KEY_PREFIX + worker.key : "";
}

function readJgcPushOnboardingChoice() {
  const key = getJgcPushOnboardingKey();
  if (!key) return "unavailable";
  try {
    return localStorage.getItem(key) || "";
  } catch (error) {
    return "unavailable";
  }
}

function rememberJgcPushOnboardingChoice(choice) {
  const key = getJgcPushOnboardingKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify({ choice, at: new Date().toISOString() }));
  } catch (error) {
    console.warn("Push onboarding choice could not be saved.", error);
  }
}

async function shouldShowJgcPushOnboarding() {
  if (window.top !== window || new URLSearchParams(window.location.search).get("embedded") === "1") return false;
  if (!document.getElementById("jgcNotificationBell") || document.getElementById("jgcPushOnboarding")) return false;
  // Storage that cannot remember the choice would nag on every page, so skip rather than repeat.
  if (readJgcPushOnboardingChoice() !== "") return false;
  if (!isJgcPushSupported() || Notification.permission !== "default") return false;
  // A service worker that is slow to start should not hold the prompt back indefinitely.
  const subscription = await Promise.race([
    getJgcCurrentPushSubscription().catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), 3000))
  ]);
  return !subscription;
}

function injectJgcPushOnboardingStyles() {
  if (document.getElementById("jgcPushOnboardingStyles")) return;
  const style = document.createElement("style");
  style.id = "jgcPushOnboardingStyles";
  style.textContent = `
    .jgc-push-onboarding {
      position: fixed;
      inset: 0;
      z-index: 10100;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(0, 0, 0, 0.55);
      font-family: var(--jgc-font-family, Arial, sans-serif);
    }

    .jgc-push-onboarding__card {
      width: min(440px, 100%);
      max-height: calc(100vh - 32px);
      overflow: auto;
      box-sizing: border-box;
      padding: 22px;
      border: 1px solid var(--jgc-color-border, rgba(255, 255, 255, 0.16));
      border-top: 4px solid var(--jgc-color-brand-500, #39c848);
      border-radius: 12px;
      background: var(--jgc-color-surface-raised, #10231a);
      color: var(--jgc-color-text, #f4f8f4);
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.4);
    }

    .jgc-push-onboarding__card h2 {
      margin: 0 0 8px;
      font-size: 1.25rem;
      line-height: 1.25;
      color: var(--jgc-color-text, #f4f8f4);
    }

    .jgc-push-onboarding__card p {
      margin: 0 0 12px;
      font-size: 0.95rem;
      line-height: 1.5;
      color: var(--jgc-color-text, #f4f8f4);
    }

    .jgc-push-onboarding__bell {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      margin: 14px 0;
      padding: 12px;
      border-radius: 10px;
      background: var(--jgc-color-surface, rgba(255, 255, 255, 0.06));
    }

    .jgc-push-onboarding__bell svg {
      flex: none;
      width: 30px;
      height: 30px;
      padding: 6px;
      border-radius: 50%;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      color: var(--jgc-color-on-brand, #ffffff);
      background: var(--jgc-color-brand-700, #0b5e3b);
    }

    .jgc-push-onboarding__bell p {
      margin: 0;
    }

    .jgc-push-onboarding__note,
    .jgc-push-onboarding__status {
      font-size: 0.85rem !important;
      color: var(--jgc-color-text-muted, #c7d6cc) !important;
    }

    .jgc-push-onboarding__actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 16px;
    }

    .jgc-push-onboarding__actions button {
      flex: 1 1 160px;
      min-height: 44px;
      padding: 10px 14px;
      border-radius: 8px;
      font: inherit;
      font-weight: 800;
      cursor: pointer;
    }

    .jgc-push-onboarding__enable {
      border: 0;
      background: var(--jgc-color-brand-700, #0b5e3b);
      color: var(--jgc-color-on-brand, #ffffff);
    }

    .jgc-push-onboarding .jgc-push-onboarding__later {
      border: 1px solid var(--jgc-color-border, rgba(255, 255, 255, 0.24));
      background: var(--jgc-color-surface, #0c1a13) !important;
      color: var(--jgc-color-text, #f4f8f4) !important;
    }

    .jgc-push-onboarding .jgc-push-onboarding__enable {
      background: var(--jgc-color-brand-700, #0b5e3b) !important;
      color: var(--jgc-color-on-brand, #ffffff) !important;
    }

    .jgc-push-onboarding__actions button:focus-visible {
      outline: 3px solid var(--jgc-color-brand-500, #39c848);
      outline-offset: 2px;
    }

    .jgc-push-onboarding__actions button:disabled {
      opacity: 0.65;
      cursor: progress;
    }
  `;
  document.head.appendChild(style);
}

function closeJgcPushOnboarding() {
  const overlay = document.getElementById("jgcPushOnboarding");
  if (!overlay) return;
  const returnFocus = overlay._returnFocus;
  overlay.remove();
  if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === "function") returnFocus.focus();
}

function openJgcPushOnboarding() {
  injectJgcPushOnboardingStyles();
  const overlay = document.createElement("div");
  overlay.id = "jgcPushOnboarding";
  overlay.className = "jgc-push-onboarding";
  overlay.innerHTML = `
    <section class="jgc-push-onboarding__card" role="dialog" aria-modal="true" aria-labelledby="jgcPushOnboardingTitle" aria-describedby="jgcPushOnboardingIntro">
      <h2 id="jgcPushOnboardingTitle">Get JGC alerts on this device</h2>
      <p id="jgcPushOnboardingIntro">Push notifications let the Portal alert you about things that need you, such as new tasks, approvals, schedule changes and submissions, even when the Portal is closed.</p>
      <div class="jgc-push-onboarding__bell">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"></path><path d="M10 21h4"></path></svg>
        <p>Every alert also lands in the <strong>Notification Centre</strong>. Tap the <strong>bell</strong> at the top of the page to see and clear them.</p>
      </div>
      <p class="jgc-push-onboarding__note">Your browser will ask for permission after you choose Enable. You can turn push on or off later from the bell with <strong>Enable Push</strong> / <strong>Disable Push</strong>.</p>
      <p class="jgc-push-onboarding__status" role="status" aria-live="polite" hidden></p>
      <div class="jgc-push-onboarding__actions">
        <button type="button" class="jgc-push-onboarding__later">Not now</button>
        <button type="button" class="jgc-push-onboarding__enable">Enable Push Notifications</button>
      </div>
    </section>
  `;
  overlay._returnFocus = document.activeElement;
  document.body.appendChild(overlay);

  const card = overlay.querySelector(".jgc-push-onboarding__card");
  const enable = overlay.querySelector(".jgc-push-onboarding__enable");
  const later = overlay.querySelector(".jgc-push-onboarding__later");
  const status = overlay.querySelector(".jgc-push-onboarding__status");

  const dismiss = function() {
    rememberJgcPushOnboardingChoice("dismissed");
    closeJgcPushOnboarding();
  };

  later.addEventListener("click", dismiss);
  overlay.addEventListener("keydown", function(event) {
    if (event.key === "Escape" && !enable.disabled) {
      event.preventDefault();
      if (enable.dataset.done === "true") closeJgcPushOnboarding(); else dismiss();
      return;
    }
    if (event.key === "Tab") {
      const focusable = Array.from(card.querySelectorAll("button:not(:disabled)"));
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });

  enable.addEventListener("click", async function() {
    if (enable.dataset.done === "true") {
      closeJgcPushOnboarding();
      return;
    }
    // Remember first so a closed tab or blocked prompt never re-asks.
    rememberJgcPushOnboardingChoice("enable");
    enable.disabled = true;
    later.disabled = true;
    enable.textContent = "Waiting for your browser...";
    const withinSeconds = (promise, seconds) => Promise.race([
      Promise.resolve(promise).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), seconds * 1000))
    ]);
    // The native prompt waits on the person, so it has no time limit; the setup after it does.
    const permission = await Notification.requestPermission().catch(() => Notification.permission);
    let subscription = null;
    if (permission === "granted") {
      await withinSeconds(subscribeJgcPushNotifications(), 20);
      subscription = await withinSeconds(getJgcCurrentPushSubscription(), 5);
    }
    status.hidden = false;
    status.textContent = subscription
      ? "Push notifications are on for this device."
      : Notification.permission === "denied"
        ? "Notifications are blocked in this browser. To allow them later, change the site's notification setting in your browser, then use Enable Push in the bell."
        : "Push was not turned on. You can try again any time with Enable Push in the bell.";
    later.hidden = true;
    enable.disabled = false;
    enable.dataset.done = "true";
    enable.textContent = "Done";
    enable.focus();
  });

  enable.focus();
}

function activateJgcPushOnboarding() {
  runJgcBackgroundTask(async function() {
    if (await shouldShowJgcPushOnboarding()) openJgcPushOnboarding();
  }, 2500);
}

async function sendJgcPushForNotifications(client, notificationIds, lookup) {
  const pushClient = client || createJgcSupabaseClient();
  const ids = Array.from(new Set((notificationIds || []).filter(Boolean)))
    .filter((id) => !JGC_PUSH_SENT_SESSION_IDS.has(String(id)) && !JGC_PUSH_IN_FLIGHT_IDS.has(String(id)));
  const lookupPayload = lookup && typeof lookup === "object" ? lookup : {};
  const hasLookup = Boolean(lookupPayload.notification_type && lookupPayload.source_table && lookupPayload.source_id);
  const status = document.getElementById("jgcPushLastResult") || document.getElementById("jgcPushStatus");

  if (!pushClient || (!ids.length && !hasLookup) || !isJgcPushConfigured()) {
    if (status && (ids.length || hasLookup)) {
      status.textContent = "Push could not start. Refresh the portal and try again.";
    }
    return;
  }

  try {
    ids.forEach((id) => JGC_PUSH_IN_FLIGHT_IDS.add(String(id)));

    if (status) {
      status.textContent = "Push sending " + ids.length + " notification check" + (ids.length === 1 ? "" : "s") + "...";
    }

    const sessionResult=await pushClient.auth.getSession();
    const accessToken=sessionResult.data && sessionResult.data.session && sessionResult.data.session.access_token;
    if(sessionResult.error || !accessToken) return;

    const response = await fetch(JGC_SUPABASE_URL + "/functions/v1/" + JGC_PUSH_FUNCTION_NAME, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": JGC_SUPABASE_KEY,
        "Authorization": "Bearer " + accessToken
      },
      body: JSON.stringify(Object.assign({ notification_ids: ids }, hasLookup ? {
        notification_type: lookupPayload.notification_type,
        source_table: lookupPayload.source_table,
        source_id: lookupPayload.source_id
      } : {}))
    });
    const body = await response.json().catch(() => ({}));

    if (!response.ok || body.success === false) {
      console.warn("JGC push notifications could not be sent.", body);
      if (status) {
        status.textContent = "Push send failed: " + (body.error || response.status);
      }
      return;
    }

    if (status) {
      status.textContent = "Push checked " + (body.checked || 0) + ", sent " + (body.sent || 0) + ".";
    }
    ids.forEach((id) => JGC_PUSH_SENT_SESSION_IDS.add(String(id)));
  } catch (error) {
    console.warn("JGC push notifications could not be sent.", error);
    if (status) {
      status.textContent = "Push send failed before reaching Supabase.";
    }
  } finally {
    ids.forEach((id) => JGC_PUSH_IN_FLIGHT_IDS.delete(String(id)));
  }
}

async function clearJgcPendingAccountNotifications(client, accountId) {
  const cleanAccountId = String(accountId || "").trim();

  if (!cleanAccountId) {
    return;
  }

  if (typeof clearJgcNotifications === "function") {
    await clearJgcNotifications(["account-pending:" + cleanAccountId]);
  }

  const notificationClient = client || createJgcSupabaseClient();

  if (!notificationClient) {
    return;
  }

  try {
    const now = new Date().toISOString();
    await notificationClient
      .from("notifications")
      .update({
        cleared_at: now,
        updated_at: now
      })
      .eq("notification_type", "admin_account_pending")
      .eq("source_table", "profiles")
      .eq("source_id", cleanAccountId)
      .is("cleared_at", null);
  } catch (error) {
    console.warn("Pending account notification could not be cleared.", error);
  }
}

async function clearJgcNotificationsForSource(sourceTable, sourceIds, client) {
  const notificationClient = client || createJgcSupabaseClient();
  const ids = Array.isArray(sourceIds) ? sourceIds : [sourceIds];
  const cleanIds = ids.map((id) => String(id || "").trim()).filter(Boolean);

  if (!notificationClient || !sourceTable || !cleanIds.length) {
    return;
  }

  try {
    const { error } = await notificationClient
      .from("notifications")
      .delete()
      .eq("source_table", sourceTable)
      .in("source_id", cleanIds);

    if (error) {
      console.warn("Related notifications could not be removed.", error);
    }
  } catch (error) {
    console.warn("Related notifications could not be removed.", error);
  }
}

async function clearJgcNotificationsForSourceAndCurrentUser(notificationType, sourceTable, sourceIds, client) {
  const notificationClient = client || createJgcSupabaseClient();
  const cleanType = String(notificationType || "").trim();
  const cleanTable = String(sourceTable || "").trim();
  const cleanIds = Array.from(new Set((Array.isArray(sourceIds) ? sourceIds : [sourceIds])
    .map((id) => String(id || "").trim())
    .filter(Boolean)));

  if (!notificationClient || !cleanType || !cleanTable || !cleanIds.length) {
    return;
  }

  try {
    const worker = getCurrentWorkerRecord();
    const currentUserId = await getJgcNotificationCurrentUserId(notificationClient);
    const { data, error } = await notificationClient
      .from("notifications")
      .select("id,source_id,target_profile_id,target_worker_key,target_worker_email,target_role,cleared_at")
      .eq("notification_type", cleanType)
      .eq("source_table", cleanTable)
      .in("source_id", cleanIds)
      .is("cleared_at", null);

    if (error) {
      console.warn("Current user notification records could not be checked.", error);
      return;
    }

    const matchingIds = (data || [])
      .filter((notification) => jgcNotificationTargetsCurrentWorker(notification, worker, currentUserId))
      .map((notification) => notification.id)
      .filter(Boolean);

    if (!matchingIds.length) {
      return;
    }

    const now = new Date().toISOString();
    const { error: clearError } = await notificationClient
      .from("notifications")
      .update({
        cleared_at: now,
        updated_at: now
      })
      .in("id", matchingIds);

    if (clearError) {
      console.warn("Current user notification records could not be cleared.", clearError);
      return;
    }

    jgcNotificationRecords = jgcNotificationRecords.filter((notification) => !matchingIds.includes(notification.id));
    jgcLoadedNotificationRecords = jgcLoadedNotificationRecords.filter((notification) => !matchingIds.includes(notification.id));
    renderJgcNotificationPanel();
  } catch (error) {
    console.warn("Current user notification records could not be cleared.", error);
  }
}

function buildJgcNotificationDedupeKey(notificationType, payload, recipientKey) {
  const settings = payload || {};
  const sourceTable = normalizeWorkerName(settings.source_table || "portal");
  const sourceId = normalizeWorkerName(settings.source_id || settings.id || settings.dedupe_id || "");
  const prefix = normalizeWorkerName(settings.dedupe_key_prefix || [notificationType, sourceTable, sourceId].filter(Boolean).join(":"));
  return [prefix || normalizeWorkerName(notificationType), recipientKey].filter(Boolean).join(":").slice(0, 420);
}

async function getJgcClearedNotificationSourceIds(client, notificationType, sourceTable, sourceIds, worker, profileId) {
  const notificationClient = client || createJgcSupabaseClient();
  const cleanType = String(notificationType || "").trim();
  const cleanTable = String(sourceTable || "").trim();
  const cleanIds = Array.from(new Set((Array.isArray(sourceIds) ? sourceIds : [sourceIds])
    .map((id) => String(id || "").trim())
    .filter(Boolean)));

  if (!notificationClient || !cleanType || !cleanTable || !cleanIds.length) {
    return new Set();
  }

  try {
    const { data, error } = await notificationClient
      .from("notifications")
      .select("source_id,target_profile_id,target_worker_key,target_worker_email,target_role,cleared_at")
      .eq("notification_type", cleanType)
      .eq("source_table", cleanTable)
      .in("source_id", cleanIds);

    if (error) {
      console.warn("Cleared notification records could not be checked.", error);
      return new Set();
    }

    return new Set((data || [])
      .filter((notification) =>
        notification &&
        notification.cleared_at &&
        jgcNotificationTargetsCurrentWorker(notification, worker, profileId)
      )
      .map((notification) => String(notification.source_id || "").trim())
      .filter(Boolean));
  } catch (error) {
    console.warn("Cleared notification records could not be checked.", error);
    return new Set();
  }
}

async function getJgcActiveNotificationSourceIds(client, notificationType, sourceTable, sourceIds, worker, profileId) {
  const notificationClient = client || createJgcSupabaseClient();
  const cleanType = String(notificationType || "").trim();
  const cleanTable = String(sourceTable || "").trim();
  const cleanIds = Array.from(new Set((Array.isArray(sourceIds) ? sourceIds : [sourceIds])
    .map((id) => String(id || "").trim())
    .filter(Boolean)));

  if (!notificationClient || !cleanType || !cleanTable || !cleanIds.length) {
    return new Set();
  }

  try {
    const { data, error } = await notificationClient
      .from("notifications")
      .select("source_id,target_profile_id,target_worker_key,target_worker_email,target_role,cleared_at")
      .eq("notification_type", cleanType)
      .eq("source_table", cleanTable)
      .in("source_id", cleanIds)
      .is("cleared_at", null);

    if (error) {
      console.warn("Active notification records could not be checked.", error);
      return new Set();
    }

    return new Set((data || [])
      .filter((notification) => jgcNotificationTargetsCurrentWorker(notification, worker, profileId))
      .map((notification) => String(notification.source_id || "").trim())
      .filter(Boolean));
  } catch (error) {
    console.warn("Active notification records could not be checked.", error);
    return new Set();
  }
}

function getJgcNotificationListDedupeKey(notification) {
  const metadata = notification && notification.metadata && typeof notification.metadata === "object"
    ? notification.metadata
    : {};
  const localNotificationId = String(metadata.local_notification_id || "").trim();
  const type = normalizeWorkerName(notification && notification.notification_type);
  const message = String(notification && notification.message || "");
  const woNumberFromMessage = normalizeWorkerName(((message.match(/\bWO\s*([A-Z0-9-]+)/i) || message.match(/\b(WO[0-9-]+)/i) || [])[1]));
  const dateFromMessage = normalizeWorkerName(((message.match(/\b\d{4}-\d{2}-\d{2}\b/) || [])[0]));
  const jobNumberFromMessage = normalizeWorkerName(((message.match(/\b\d{5}\b/) || [])[0]));
  const woNumber = normalizeWorkerName(metadata.wo_number) || woNumberFromMessage;
  const jobNumber = normalizeWorkerName(metadata.job_number) || jobNumberFromMessage;
  const jobName = normalizeWorkerName(metadata.job_name);
  const workOrderDate = normalizeWorkerName(metadata.work_order_date) || dateFromMessage;

  if (type === "wo_hours_requested" && (woNumber || jobNumber || jobName || workOrderDate || message)) {
    return ["wo_hours_requested", woNumber, jobNumber, jobName, workOrderDate].filter(Boolean).join(":");
  }

  const ackRecordType = normalizeWorkerName(metadata.record_type);
  const rawAckSourceTable = String(notification && notification.source_table || "").trim();
  const rawAckSourceId = String(notification && notification.source_id || "").trim();
  const ackSourceTable = normalizeWorkerName(rawAckSourceTable);
  const ackSourceParts = rawAckSourceId.includes(":") ? rawAckSourceId.split(":") : [];
  const ackRecordId = normalizeWorkerName(metadata.record_id) || normalizeWorkerName(ackSourceParts.length > 1 ? ackSourceParts.slice(1).join(":") : "");
  const ackTitle = normalizeWorkerName(metadata.record_title) || normalizeWorkerName(notification && notification.title);
  const ackDate = normalizeWorkerName(metadata.record_date) || dateFromMessage;
  const ackProject = normalizeWorkerName(metadata.project);
  const ackAttendee = normalizeWorkerName(metadata.attendee_key || metadata.attendee_name || metadata.matched_employee_email || notification && (notification.target_worker_key || notification.target_worker_email));
  const ackMessage = normalizeWorkerName(message);

  if (type === "jsa_acknowledgement" && (ackTitle || ackDate || ackProject || ackAttendee || ackMessage)) {
    return ["jsa_acknowledgement", ackRecordType, ackTitle, ackDate, ackProject, ackAttendee || ackMessage].filter(Boolean).join(":");
  }

  if (type === "jsa_acknowledgement" && ackSourceTable === "safety_acknowledgements" && (ackRecordId || rawAckSourceId) && ackAttendee) {
    return ["jsa_acknowledgement", ackRecordType, ackRecordId || normalizeWorkerName(rawAckSourceId), ackAttendee].filter(Boolean).join(":");
  }

  const sourceTable = normalizeWorkerName(notification && notification.source_table);
  const sourceId = normalizeWorkerName(notification && notification.source_id);

  if (type && sourceTable && sourceId) {
    return [type, sourceTable, sourceId].join(":");
  }

  if (localNotificationId) {
    return "local:" + localNotificationId;
  }

  if (notification && notification.local_only && notification.id) {
    return "local:" + String(notification.id);
  }

  return "id:" + String(notification && notification.id || "");
}

function dedupeJgcNotificationList(notifications) {
  const seenKeys = new Set();
  return (notifications || []).filter((notification) => {
    const dedupeKey = getJgcNotificationListDedupeKey(notification);
    if (!notification || !notification.id || seenKeys.has(dedupeKey)) {
      return false;
    }

    seenKeys.add(dedupeKey);
    return true;
  });
}

function jgcNotificationTargetsCurrentWorker(notification, worker, profileId) {
  const record = worker || getCurrentWorkerRecord();
  const role = normalizeWorkerName(record.role || "worker");
  const email = normalizeWorkerName(record.email);
  const aliases = new Set(getJgcWorkerAliases(record));
  const targetProfileId = String(notification && notification.target_profile_id || "").trim();
  const targetEmail = normalizeWorkerName(notification && notification.target_worker_email);
  const targetKey = normalizeWorkerName(notification && notification.target_worker_key);
  const targetRole = normalizeWorkerName(notification && notification.target_role);

  if (targetProfileId) {
    return Boolean(profileId && targetProfileId === String(profileId));
  }

  if (targetEmail) {
    return Boolean(email && targetEmail === email);
  }

  if (targetKey) {
    return aliases.has(targetKey);
  }

  if (targetRole) {
    return targetRole === role;
  }

  return false;
}

function getJgcLocalClearedNotificationIds() {
  try {
    const saved = JSON.parse(localStorage.getItem(JGC_LOCAL_CLEARED_NOTIFICATIONS_KEY) || "[]");
    return Array.isArray(saved) ? saved : [];
  } catch (error) {
    return [];
  }
}

function saveJgcLocalClearedNotificationIds(ids) {
  const uniqueIds = Array.from(new Set((ids || []).filter(Boolean))).slice(-250);
  localStorage.setItem(JGC_LOCAL_CLEARED_NOTIFICATIONS_KEY, JSON.stringify(uniqueIds));
}

function isJgcLocalNotificationId(id) {
  const text = String(id || "");
  return text.startsWith("wo-request:") || text.startsWith("safety-ack:") || text.startsWith("account-pending:");
}

function getJgcWorkerAliases(worker) {
  const record = worker || getCurrentWorkerRecord();
  const email = normalizeWorkerName(record.email);
  const aliases = [
    record.key,
    record.display,
    email
  ];

  return Array.from(new Set(aliases.map(normalizeWorkerName).filter(Boolean)));
}

function getJgcNotificationEntryDate(entry) {
  const weekStartText = String(entry && entry.week_start || "");
  const dayText = String(entry && entry.day_of_week || "");
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const dayIndex = dayNames.indexOf(dayText);
  const parts = weekStartText.split("-").map(Number);

  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part)) || dayIndex < 0) {
    return "";
  }

  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  date.setDate(date.getDate() + dayIndex);
  return date.getFullYear() + "-" +
    String(date.getMonth() + 1).padStart(2, "0") + "-" +
    String(date.getDate()).padStart(2, "0");
}

function jgcTimesheetEntryMatchesWoRequest(entry, request) {
  const entryDate = getJgcNotificationEntryDate(entry);
  const entryJobNumber = normalizeWorkerName(entry && entry.job_number);
  const entryJobName = normalizeWorkerName(entry && entry.job_name);
  const requestJobNumber = normalizeWorkerName(request && request.jobNumber);
  const requestJobName = normalizeWorkerName(request && request.jobName);
  const jobMatches = Boolean(requestJobNumber && entryJobNumber === requestJobNumber) ||
    Boolean(requestJobName && entryJobName === requestJobName);

  return jobMatches && entryDate === String(request && request.dateValue || "");
}

async function loadJgcWoRequestedHourNotifications(client, setting) {
  const worker = getCurrentWorkerRecord();

  if (!client || !worker || !worker.key) {
    return [];
  }


  if (!getJgcNotificationSettingEnabled(setting, "worker")) {
    return [];
  }

  const aliases = getJgcWorkerAliases(worker);

  if (!aliases.length) {
    return [];
  }

  try {
    const { data: labourRows, error: labourError } = await client
      .from("work_order_labour")
      .select("id, work_order_id, employee_name, worker_key, hours, complete, expected, created_at")
      .eq("expected", true)
      .or("complete.eq.false,complete.is.null")
      .order("created_at", { ascending: true })
      .limit(300);

    if (labourError) {
      console.warn("WO requested-hour notifications could not load labour rows.", labourError);
      return [];
    }

    const myLabourRows = (labourRows || []).filter((row) =>
      aliases.includes(normalizeWorkerName(row.worker_key)) ||
      aliases.includes(normalizeWorkerName(row.employee_name))
    );

    const workOrderIds = Array.from(new Set(myLabourRows.map((row) => row.work_order_id).filter(Boolean)));

    if (!workOrderIds.length) {
      return [];
    }

    const [workOrderResult, timesheetResult] = await Promise.all([
      client
        .from("work_orders")
        .select("id, wo_number, work_order_date, job_number, job_name, status, created_at")
        .in("id", workOrderIds),
      client
        .from("timesheet_entries")
        .select("id, worker_name, week_start, day_of_week, job_name, job_number, hours")
        .in("worker_name", aliases)
        .limit(1000)
    ]);

    if (workOrderResult.error) {
      console.warn("WO requested-hour notifications could not load work orders.", workOrderResult.error);
      return [];
    }

    const existingTimesheets = timesheetResult.error ? [] : (timesheetResult.data || []);
    const workOrdersById = {};
    (workOrderResult.data || []).forEach((wo) => {
      workOrdersById[wo.id] = wo;
    });

    const clearedIds = new Set(getJgcLocalClearedNotificationIds());
    const currentUserId = await getJgcNotificationCurrentUserId(client);
    const clearedSourceIds = await getJgcClearedNotificationSourceIds(
      client,
      "wo_hours_requested",
      "work_orders",
      workOrderIds,
      worker,
      currentUserId
    );

    return myLabourRows.map((row) => {
      const wo = workOrdersById[row.work_order_id];

      if (!wo || String(wo.status || "").toLowerCase() === "submitted") {
        return null;
      }

      if (clearedSourceIds.has(String(wo.id || "").trim())) {
        return null;
      }

      const dateValue = wo.work_order_date || "";
      const request = {
        jobNumber: wo.job_number || "",
        jobName: wo.job_name || "",
        dateValue
      };

      const alreadySubmitted = existingTimesheets.some((entry) => jgcTimesheetEntryMatchesWoRequest(entry, request));

      if (alreadySubmitted) {
        return null;
      }

      const id = "wo-request:" + row.id;

      if (clearedIds.has(id)) {
        return null;
      }

      const jobLabel = [wo.job_number, wo.job_name].filter(Boolean).join(" - ") || "Job not listed";
      const woLabel = wo.wo_number ? "WO " + wo.wo_number : "Work Order";

      return {
        id,
        local_only: true,
        notification_type: "wo_hours_requested",
        title: "WO hours requested",
        message: [dateValue, jobLabel, woLabel].filter(Boolean).join(" - "),
        link_url: "timesheet.html",
        source_table: "work_orders",
        source_id: wo.id,
        metadata: {
          labour_id: row.id || "",
          wo_number: wo.wo_number || "",
          job_number: wo.job_number || "",
          job_name: wo.job_name || "",
          work_order_date: wo.work_order_date || ""
        },
        created_at: row.created_at || wo.created_at || new Date().toISOString(),
        expires_at: null
      };
    }).filter(Boolean);
  } catch (error) {
    console.warn("WO requested-hour notifications could not be prepared.", error);
    return [];
  }
}

async function loadJgcSafetyAcknowledgementNotifications(client, setting) {
  const worker = getCurrentWorkerRecord();

  if (!client || !worker || !worker.key) {
    return [];
  }


  if (!getJgcNotificationSettingEnabled(setting, worker.role || "worker")) {
    return [];
  }

  const aliases = getJgcWorkerAliases(worker);

  if (!aliases.length) {
    return [];
  }

  try {
    const { data, error } = await client
      .from("safety_acknowledgements")
      .select("id,record_type,record_id,record_title,record_date,project,location,attendee_key,attendee_name,matched_employee_email,acknowledgement_status,acknowledged_at,created_at")
      .in("acknowledgement_status", ["pending"])
      .is("acknowledged_at", null)
      .is("removed_at", null)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      console.warn("Safety acknowledgement notifications could not be loaded.", error);
      return [];
    }

    const clearedIds = new Set(getJgcLocalClearedNotificationIds());
    const acknowledgementSourceIds = [];
    (data || []).forEach((row) => {
      if (row && row.id) {
        acknowledgementSourceIds.push(row.id);
      }

      if (row && row.record_id) {
        acknowledgementSourceIds.push([row.record_type || "record", row.record_id].join(":"));
      }
    });
    const currentUserId = await getJgcNotificationCurrentUserId(client);
    const clearedSourceIds = await getJgcClearedNotificationSourceIds(
      client,
      "jsa_acknowledgement",
      "safety_acknowledgements",
      acknowledgementSourceIds,
      worker,
      currentUserId
    );

    return (data || []).map((row) => {
      // New Workers Onsite JSAs collect signatures on the creator phone only.
      if (row.record_type === "jsa" && /^jsa-(?:worker|external):/.test(row.attendee_key || "")) return null;
      const rowAliases = [
        row.attendee_key,
        row.attendee_name,
        row.matched_employee_email
      ].map(normalizeWorkerName).filter(Boolean);
      const belongsToWorker = rowAliases.some((alias) => aliases.includes(alias));

      if (!belongsToWorker) {
        return null;
      }

      const id = "safety-ack:" + row.id;
      const sourceId = row.record_id
        ? [row.record_type || "record", row.record_id].join(":")
        : row.id;

      if (
        clearedIds.has(id) ||
        clearedSourceIds.has(String(row.id || "").trim()) ||
        clearedSourceIds.has(String(sourceId || "").trim())
      ) {
        return null;
      }

      const recordType = normalizeWorkerName(row.record_type);
      const label = recordType === "toolbox" || recordType === "toolbox_talk" ? "Toolbox Talk" : "JSA";
      const detail = [
        row.record_title || label,
        row.project || "",
        row.record_date ? String(row.record_date).slice(0, 10) : ""
      ].filter(Boolean).join(" - ");

      return {
        id,
        local_only: true,
        notification_type: "jsa_acknowledgement",
        title: label + " acknowledgement required",
        message: detail,
        link_url: "home.html",
        source_table: "safety_acknowledgements",
        source_id: sourceId,
        metadata: {
          acknowledgement_id: row.id || "",
          record_type: row.record_type || "",
          record_id: row.record_id || "",
          record_title: row.record_title || "",
          record_date: row.record_date || "",
          project: row.project || "",
          location: row.location || "",
          attendee_key: row.attendee_key || "",
          attendee_name: row.attendee_name || "",
          matched_employee_email: row.matched_employee_email || ""
        },
        created_at: row.created_at || new Date().toISOString(),
        expires_at: null
      };
    }).filter(Boolean);
  } catch (error) {
    console.warn("Safety acknowledgement notifications could not be prepared.", error);
    return [];
  }
}

async function loadJgcPendingAccountNotifications(client, setting) {
  const worker = getCurrentWorkerRecord();

  if (!client || !isAdminWorker(worker.key, worker.role, worker.email)) {
    return [];
  }


  if (!getJgcNotificationSettingEnabled(setting, "admin")) {
    return [];
  }

  try {
    const { data, error } = await client
      .from("profiles")
      .select("id,email,display_name,worker_key,account_status,created_at")
      .eq("account_status", "pending")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      console.warn("Pending account notifications could not be loaded.", error);
      return [];
    }

    const clearedIds = new Set(getJgcLocalClearedNotificationIds());
    const accountIds = (data || []).map((account) => account.id).filter(Boolean);
    const currentUserId = await getJgcNotificationCurrentUserId(client);
    const clearedSourceIds = await getJgcClearedNotificationSourceIds(
      client,
      "admin_account_pending",
      "profiles",
      accountIds,
      worker,
      currentUserId
    );
    const activeSourceIds = new Set();

    if (accountIds.length) {
      try {
        const { data: activeNotifications, error: activeError } = await client
          .from("notifications")
          .select("source_id")
          .eq("notification_type", "admin_account_pending")
          .eq("source_table", "profiles")
          .in("source_id", accountIds)
          .is("cleared_at", null);

        if (activeError) {
          console.warn("Existing pending account notifications could not be checked.", activeError);
        } else {
          (activeNotifications || []).forEach((notification) => {
            const sourceId = String(notification.source_id || "").trim();
            if (sourceId) {
              activeSourceIds.add(sourceId);
            }
          });
        }
      } catch (activeError) {
        console.warn("Existing pending account notifications could not be checked.", activeError);
      }
    }

    return (data || []).map((account) => {
      const id = "account-pending:" + account.id;

      const accountId = String(account.id || "").trim();

      if (clearedIds.has(id) || clearedSourceIds.has(accountId) || activeSourceIds.has(accountId)) {
        return null;
      }

      const displayName = account.display_name || account.worker_key || account.email || "New account";

      return {
        id,
        local_only: true,
        notification_type: "admin_account_pending",
        title: "Account approval needed",
        message: displayName + " requested portal access.",
        link_url: "accounts.html",
        source_table: "profiles",
        source_id: account.id,
        created_at: account.created_at || new Date().toISOString(),
        expires_at: null
      };
    }).filter(Boolean);
  } catch (error) {
    console.warn("Pending account notifications could not be prepared.", error);
    return [];
  }
}

async function createJgcPortalNotifications(client, notificationType, recipients, payload, cachedSetting) {
  const notificationClient = client || createJgcSupabaseClient();
  const cleanType = String(notificationType || "").trim();
  const settings = payload || {};

  if (!notificationClient || !cleanType) {
    return { ok: false, skipped: true, inserted: 0 };
  }

  // Employees request a source-owned notification. Targets and content are derived by the server.
  // The admin composer retains its existing controls; the database independently checks admin access.
  if (String(getCurrentWorkerRecord()?.role || '').toLowerCase() !== 'admin') {
    try {
      const { data, error } = await notificationClient.rpc('publish_portal_workflow_notification', {
        p_notification_type: cleanType,
        p_source_table: String(settings.source_table || ''),
        p_source_id: String(settings.source_id || '')
      });
      if (error) return { ok: false, error, inserted: 0, notificationIds: [] };
      return data || { ok: true, skipped: true, inserted: 0, notificationIds: [] };
    } catch (error) { return { ok: false, error, inserted: 0, notificationIds: [] }; }
  }

  const recipientRows = (Array.isArray(recipients) ? recipients : [recipients])
    .filter(Boolean)
    .map((recipient) => ({
      ...recipient,
      recipient_key: getJgcNotificationRecipientKey(recipient),
      notification_role: getJgcNotificationRecipientRole(recipient)
    }))
    .filter((recipient) => recipient.recipient_key);

  if (!recipientRows.length) {
    return { ok: true, skipped: true, reason: "no recipients", inserted: 0, notificationIds: [] };
  }

  const setting = cachedSetting === undefined ? await getJgcNotificationSetting(notificationClient, cleanType) : cachedSetting;
  const seen = new Set();
  const filteredRecipients = recipientRows.filter((recipient) => {
    if (!getJgcNotificationSettingEnabled(setting, recipient.notification_role)) {
      return false;
    }

    if (seen.has(recipient.recipient_key)) {
      return false;
    }

    seen.add(recipient.recipient_key);
    return true;
  });

  if (!filteredRecipients.length) {
    return { ok: true, skipped: true, reason: "notification setting disabled", inserted: 0, notificationIds: [] };
  }

  const currentWorker = getCurrentWorkerRecord();
  const authUserId = await getJgcNotificationCurrentUserId(notificationClient);
  const createdBy = authUserId || getJgcNotificationUuid(settings.created_by);
  const createdByName = settings.created_by_name || currentWorker.display || currentWorker.key || "";
  const title = String(settings.title || "Portal notification").trim();
  const message = String(settings.message || "").trim();
  const linkUrl = getJgcNotificationHref(settings.link_url || "");
  const sourceTable = String(settings.source_table || "").trim();
  const sourceId = String(settings.source_id || "").trim();
  const metadata = settings.metadata && typeof settings.metadata === "object" ? settings.metadata : {};

  const rows = filteredRecipients.map((recipient) => ({
    notification_type: cleanType,
    title,
    message,
    link_url: linkUrl,
    target_profile_id: getJgcNotificationTargetProfileId(recipient),
    target_worker_key: recipient.worker_key || recipient.attendee_key || recipient.display_name || recipient.attendee_name || recipient.name || "",
    target_worker_email: recipient.email || recipient.matched_employee_email || "",
    target_role: recipient.notification_role,
    source_table: sourceTable,
    source_id: sourceId,
    dedupe_key: buildJgcNotificationDedupeKey(cleanType, settings, recipient.recipient_key),
    metadata,
    created_by: createdBy || null,
    created_by_name: createdByName,
    expires_at: settings.expires_at || null,
    updated_at: new Date().toISOString()
  }));

  try {
    const { data, error } = await notificationClient
      .from("notifications")
      .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true })
      .select("id,notification_type,title,message,link_url,source_table,source_id,target_profile_id,target_worker_key,target_worker_email,target_role,metadata,created_at,expires_at");

    if (error) {
      console.warn("JGC notifications could not be created.", error);
      return { ok: false, error, inserted: 0, notificationIds: [] };
    }

    const insertedRows = Array.isArray(data) ? data : [];
    const insertedNotificationIds = insertedRows.map((row) => row.id).filter(Boolean);
    let notificationIds = insertedNotificationIds.slice();
    const dedupeKeys = rows.map((row) => row.dedupe_key).filter(Boolean);

    if (!notificationIds.length && dedupeKeys.length) {
      const { data: existingRows, error: existingError } = await notificationClient
        .from("notifications")
        .select("id")
        .in("dedupe_key", dedupeKeys)
        .is("cleared_at", null);

      if (!existingError) {
        notificationIds = (existingRows || []).map((row) => row.id).filter(Boolean);
      }
    }

    if (!settings.suppress_push && insertedNotificationIds.length) {
      const pushStatus = document.getElementById("jgcPushLastResult");
      if (pushStatus) pushStatus.textContent = "Push queued by Supabase.";
    }

    return { ok: true, inserted: notificationIds.length || rows.length, notificationIds };
  } catch (error) {
    console.warn("JGC notifications could not be created.", error);
    return { ok: false, error, inserted: 0, notificationIds: [] };
  }
}

async function syncJgcLocalNotificationsToDatabase(client, notifications, settingsByType) {
  const notificationClient = client || createJgcSupabaseClient();
  const worker = getCurrentWorkerRecord();
  const status = document.getElementById("jgcPushLastResult");
  const localNotifications = (notifications || []).filter((notification) =>
    notification &&
    notification.local_only &&
    notification.notification_type &&
    notification.id
  );

  if (!notificationClient || !worker || !worker.key || !localNotifications.length) {
    if (status && localNotifications.length) {
      status.textContent = "Push sync skipped. Refresh the portal and try again.";
    }
    return;
  }

  const recipient = {
    worker_key: worker.key,
    display_name: worker.display || worker.key,
    email: worker.email || "",
    role: worker.role || "worker"
  };

  for (const notification of localNotifications) {
    if (status) {
      status.textContent = "Syncing notification for " + (notification.title || "notification") + "...";
    }

    const sourceTable = notification.source_table || "local_notifications";
    const sourceId = notification.source_id || notification.id;
    const notificationMetadata = notification.metadata && typeof notification.metadata === "object"
      ? notification.metadata
      : {};
    const dedupePrefix = notification.source_table && notification.source_id
      ? ""
      : [notification.notification_type, notification.id].filter(Boolean).join(":");

    const result = await createJgcPortalNotifications(notificationClient, notification.notification_type, [recipient], {
      title: notification.title || "Portal notification",
      message: notification.message || "",
      link_url: notification.link_url || "home.html",
      source_table: sourceTable,
      source_id: sourceId,
      dedupe_key_prefix: dedupePrefix,
      suppress_push: true,
      expires_at: notification.expires_at || null,
      metadata: Object.assign({}, notificationMetadata, {
        local_notification_id: notification.id
      })
    }, settingsByType.get(notification.notification_type) || null);

    if (status && result && result.skipped) {
      status.textContent = "Push sync skipped: " + (result.reason || "not eligible") + ".";
    } else if (status && result && !result.ok) {
      const message = result.error && (result.error.message || result.error.details || result.error.code)
        ? (result.error.message || result.error.details || result.error.code)
        : "unknown error";
      status.textContent = "Push sync failed: " + String(message).slice(0, 120);
    } else if (status && result && result.ok && !(result.notificationIds || []).length) {
      status.textContent = "Push sync found no database notification ID.";
    }
  }
}

function injectJgcNotificationBellStyles() {
  if (document.getElementById("jgcNotificationBellStyles")) {
    return;
  }

  const style = document.createElement("style");
  style.id = "jgcNotificationBellStyles";
  style.textContent = `
    .jgc-notification-bell {
      position: fixed;
      top: 0;
      right: 104px;
      height: 56px;
      display: flex;
      align-items: center;
      z-index: 10040;
      font-family: Arial, sans-serif;
    }

    .jgc-notification-bell .jgc-notification-button {
      position: relative;
      width: 42px !important;
      min-width: 42px !important;
      height: 42px !important;
      min-height: 42px !important;
      padding: 0 !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid rgba(255, 255, 255, 0.22);
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.09);
      color: #ffffff;
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.24);
      cursor: pointer;
    }

    .jgc-notification-bell .jgc-notification-button svg {
      width: 22px;
      height: 22px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .jgc-notification-bell .jgc-notification-button.has-unread::after {
      content: "";
      position: absolute;
      top: 5px;
      right: 5px;
      width: 11px;
      height: 11px;
      border-radius: 999px;
      background: #d71920;
      border: 2px solid #ffffff;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
    }

    .jgc-notification-panel {
      position: fixed;
      top: 62px;
      right: 16px;
      width: min(390px, calc(100vw - 32px));
      max-height: min(540px, calc(100vh - 110px));
      overflow: hidden;
      display: flex;
      flex-direction: column;
      border: 1px solid color-mix(in srgb, var(--jgc-color-brand-400) 48%, transparent);
      border-top: 4px solid var(--jgc-color-brand-400);
      border-radius: 10px;
      background: var(--jgc-color-surface);
      color: var(--jgc-color-text);
      box-shadow: var(--jgc-shadow-lg);
    }

    .jgc-notification-panel[hidden] {
      display: none;
    }

    .jgc-notification-panel-header,
    .jgc-notification-panel-footer {
      flex: 0 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px;
      border-bottom: 1px solid var(--jgc-color-border-soft);
    }

    .jgc-notification-panel-footer {
      border-top: 1px solid var(--jgc-color-border-soft);
      border-bottom: 0;
      align-items: flex-start;
      flex-wrap: wrap;
    }

    .jgc-notification-panel-header strong {
      color: var(--jgc-color-brand-500);
      font-size: 18px;
    }

    .jgc-notification-panel-header button,
    .jgc-notification-panel-footer button {
      width: auto !important;
      min-width: 0 !important;
      padding: 8px 10px !important;
      border: 1px solid var(--jgc-color-border);
      border-radius: 6px;
      background: var(--jgc-color-surface-raised);
      color: var(--jgc-color-text);
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
    }

    /* The Portal's primary button green: white text reads at 4.5:1 on it (#159447 was 3.9:1). */
    .jgc-notification-panel-footer button {
      background: #13843f;
      color: var(--jgc-color-on-brand);
    }

    .jgc-notification-push-row {
      width: 100%;
      display: flex;
      align-items: center;
      padding-bottom: 2px;
    }

    .jgc-notification-push-status {
      flex: 1 1 auto;
      color: var(--jgc-color-text-muted);
      font-size: 12px;
      line-height: 1.35;
    }

    .jgc-notification-footer-notes {
      width: 100%;
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 10px;
    }

    .jgc-notification-footer-notes .jgc-notification-empty {
      padding: 8px 0;
      text-align: left;
    }

    .jgc-notification-footer-actions {
      width: 100%;
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 12px;
      padding-top: 2px;
    }

    /* "Disable Push" stays small and quiet, in muted text (white on the light surface was invisible). */
    #jgcPushToggleButton[data-push-enabled="true"] {
      padding: 4px 7px !important;
      background: var(--jgc-color-surface-raised);
      color: var(--jgc-color-text-muted);
      font-size: 10px;
      line-height: 1.1;
    }

    .jgc-notification-panel-footer button:disabled {
      cursor: not-allowed;
      opacity: 0.65;
    }

    .jgc-notification-list {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 8px;
    }

    .jgc-notification-item {
      width: 100% !important;
      min-width: 0 !important;
      margin: 0 0 8px !important;
      padding: 11px !important;
      display: block;
      border: 1px solid var(--jgc-color-border);
      border-radius: 8px;
      background: var(--jgc-color-surface-raised);
      color: var(--jgc-color-text);
      text-align: left;
      cursor: pointer;
    }

    .jgc-notification-item:hover {
      background: color-mix(in srgb, var(--jgc-color-brand-500) 12%, var(--jgc-color-surface-raised));
    }

    .jgc-notification-item-title {
      color: var(--jgc-color-text);
      font-size: 14px;
      font-weight: 800;
      line-height: 1.25;
    }

    .jgc-notification-item-message,
    .jgc-notification-empty,
    .jgc-notification-time {
      color: var(--jgc-color-text-muted);
      font-size: 12px;
      line-height: 1.35;
    }

    .jgc-notification-item-message {
      margin-top: 4px;
    }

    .jgc-notification-time {
      margin-top: 7px;
      color: var(--jgc-color-text-muted);
      font-weight: 700;
    }

    .jgc-notification-empty {
      padding: 18px 12px;
      text-align: center;
    }

    @media (max-width: 780px) {
      .jgc-notification-bell {
        top: 0;
        right: 88px;
        height: 50px;
      }

      .jgc-notification-bell .jgc-notification-button {
        width: 38px !important;
        min-width: 38px !important;
        height: 38px !important;
        min-height: 38px !important;
      }

      .jgc-notification-panel {
        top: 56px;
        right: 10px;
        width: calc(100vw - 20px);
        max-height: calc(100vh - 142px);
      }
    }
  `;
  document.head.appendChild(style);
}

function renderJgcNotificationPanel() {
  const list = document.getElementById("jgcNotificationList");
  const button = document.getElementById("jgcNotificationButton");

  if (!list || !button) {
    return;
  }

  button.classList.toggle("has-unread", jgcNotificationRecords.length > 0);
  button.setAttribute("aria-label", jgcNotificationRecords.length ? "Open notifications" : "No notifications");

  if (!jgcNotificationRecords.length) {
    list.innerHTML = '<div class="jgc-notification-empty">No notifications right now.</div>';
    return;
  }

  list.innerHTML = jgcNotificationRecords.map((notification) => `
    <button type="button" class="jgc-notification-item" data-notification-id="${escapeHtml(notification.id)}">
      <div class="jgc-notification-item-title">${escapeHtml(notification.title || "Portal notification")}</div>
      ${notification.message ? `<div class="jgc-notification-item-message">${escapeHtml(notification.message)}</div>` : ""}
      <div class="jgc-notification-time">${escapeHtml(formatJgcNotificationTime(notification.created_at))}</div>
    </button>
  `).join("");
}

async function loadJgcNotifications() {
  if (document.hidden || navigator.onLine === false || !shouldActivateJgcNotificationBell() || jgcNotificationLoadInFlight) {
    return;
  }

  const client = createJgcSupabaseClient();

  if (!client) {
    return;
  }

  jgcNotificationLoadInFlight = true;

  try {
    const worker = getCurrentWorkerRecord();
    const { data: authData } = await client.auth.getSession();
    const session = authData?.session;
    if (document.hidden || !session) return;
    const currentUserId = session.user.id;
    const { data, error } = await client
      .from("notifications")
      .select("id,notification_type,title,message,link_url,source_table,source_id,target_profile_id,target_worker_key,target_worker_email,target_role,metadata,created_at,expires_at")
      .is("cleared_at", null)
      .order("created_at", { ascending: false })
      .limit(40);

    if (error) {
      console.warn("JGC notifications could not be loaded.", error);
      return;
    }

    const now = Date.now();
    const tableNotifications = (data || []).filter((notification) => {
      if (!jgcNotificationTargetsCurrentWorker(notification, worker, currentUserId)) {
        return false;
      }

      if (!notification.expires_at) {
        return true;
      }

      const expiresAt = new Date(notification.expires_at).getTime();
      return Number.isNaN(expiresAt) || expiresAt > now;
    });

    if (document.hidden) return;
    const settings = await loadJgcNotificationSettings(client, session).catch((error) => {
      console.warn("JGC notification settings could not be loaded.", error);
      return [];
    });
    if (document.hidden) return;
    const settingsByType = new Map(settings.map((setting) => [setting.notification_type, setting]));
    const [woRequestNotifications, safetyAcknowledgementNotifications, pendingAccountNotifications] = await Promise.all([
      loadJgcWoRequestedHourNotifications(client, settingsByType.get("wo_hours_requested")),
      loadJgcSafetyAcknowledgementNotifications(client, settingsByType.get("jsa_acknowledgement")),
      loadJgcPendingAccountNotifications(client, settingsByType.get("admin_account_pending"))
    ]);
    const tableNotificationDedupeKeys = new Set(
      tableNotifications.map(getJgcNotificationListDedupeKey).filter(Boolean)
    );
    const localNotifications = dedupeJgcNotificationList(woRequestNotifications
      .concat(safetyAcknowledgementNotifications)
      .concat(pendingAccountNotifications))
      .filter((notification) => !tableNotificationDedupeKeys.has(getJgcNotificationListDedupeKey(notification)));
    if (document.hidden) return;
    await syncJgcLocalNotificationsToDatabase(client, localNotifications, settingsByType);

    jgcLoadedNotificationRecords = tableNotifications.concat(localNotifications);
    jgcNotificationRecords = dedupeJgcNotificationList(jgcLoadedNotificationRecords)
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
      .slice(0, 40);

    renderJgcNotificationPanel();
  } catch (error) {
    console.warn("JGC notifications could not be loaded.", error);
  } finally {
    jgcNotificationLoadInFlight = false;
    if (jgcNotificationRefreshPending) {
      jgcNotificationRefreshPending = false;
      loadJgcNotifications();
    }
  }
}

async function clearJgcNotifications(ids, clickedId) {
  const cleanIds = (ids || []).filter(Boolean);

  if (!cleanIds.length) {
    return true;
  }

  const localIds = cleanIds.filter(isJgcLocalNotificationId);
  const tableIds = cleanIds.filter((id) => !isJgcLocalNotificationId(id));

  if (localIds.length) {
    saveJgcLocalClearedNotificationIds(getJgcLocalClearedNotificationIds().concat(localIds));
  }

  if (!tableIds.length) {
    jgcNotificationRecords = jgcNotificationRecords.filter((notification) => !cleanIds.includes(notification.id));
    jgcLoadedNotificationRecords = jgcLoadedNotificationRecords.filter((notification) => !cleanIds.includes(notification.id));
    renderJgcNotificationPanel();
    return true;
  }

  const client = createJgcSupabaseClient();

  if (!client) {
    return false;
  }

  const now = new Date().toISOString();
  const values = {
    cleared_at: now,
    updated_at: now
  };

  if (clickedId) {
    values.clicked_at = now;
  }

  const { error } = await client
    .from("notifications")
    .update(values)
    .in("id", tableIds);

  if (error) {
    console.warn("JGC notifications could not be cleared.", error);
    return false;
  }

  jgcNotificationRecords = jgcNotificationRecords.filter((notification) => !cleanIds.includes(notification.id));
  jgcLoadedNotificationRecords = jgcLoadedNotificationRecords.filter((notification) => !cleanIds.includes(notification.id));
  renderJgcNotificationPanel();
  return true;
}

async function handleJgcNotificationClick(id) {
  const notification = jgcNotificationRecords.find((item) => item.id === id);

  if (!notification) {
    return;
  }

  const href = getJgcNotificationHref(notification.link_url);
  const clickedDedupeKey = getJgcNotificationListDedupeKey(notification);
  const clickedSourceTable = String(notification.source_table || "").trim();
  const clickedSourceId = String(notification.source_id || "").trim();
  const relatedRecords = (jgcLoadedNotificationRecords.length ? jgcLoadedNotificationRecords : jgcNotificationRecords)
    .filter((item) => {
      if (!item || !item.id) {
        return false;
      }

      if (item.id === id) {
        return true;
      }

      if (clickedDedupeKey && getJgcNotificationListDedupeKey(item) === clickedDedupeKey) {
        return true;
      }

      return Boolean(
        clickedSourceTable &&
        clickedSourceId &&
        String(item.source_table || "").trim() === clickedSourceTable &&
        String(item.source_id || "").trim() === clickedSourceId &&
        String(item.notification_type || "") === String(notification.notification_type || "")
      );
    });
  const idsToClear = relatedRecords.map((item) => item.id);

  await clearJgcNotifications(idsToClear.length ? idsToClear : [id], id);

  if (href) {
    window.location.href = href;
  }
}

async function clearAllJgcNotifications() {
  const records = jgcLoadedNotificationRecords.length ? jgcLoadedNotificationRecords : jgcNotificationRecords;
  const ids = records.map((notification) => notification.id);
  await clearJgcNotifications(ids);
  jgcLoadedNotificationRecords = [];
}

function toggleJgcNotificationPanel(forceOpen) {
  const panel = document.getElementById("jgcNotificationPanel");

  if (!panel) {
    return;
  }

  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !shouldOpen;

  if (shouldOpen) {
    loadJgcNotifications();
  }
}

function activateJgcNotificationBell() {
  if (!shouldActivateJgcNotificationBell() || document.getElementById("jgcNotificationBell")) {
    return;
  }

  injectJgcNotificationBellStyles();

  const wrapper = document.createElement("div");
  wrapper.id = "jgcNotificationBell";
  wrapper.className = "jgc-notification-bell";
  wrapper.innerHTML = `
    <button id="jgcNotificationButton" class="jgc-notification-button" type="button" aria-label="Open notifications">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"></path>
        <path d="M10 21h4"></path>
      </svg>
    </button>
    <section id="jgcNotificationPanel" class="jgc-notification-panel" hidden>
      <div class="jgc-notification-panel-header">
        <strong>Notifications</strong>
        <button type="button" data-notification-close>Close</button>
      </div>
      <div id="jgcNotificationList" class="jgc-notification-list">
        <div class="jgc-notification-empty">Loading notifications...</div>
      </div>
      <div class="jgc-notification-panel-footer">
        <div class="jgc-notification-push-row">
          <span id="jgcPushStatus" class="jgc-notification-push-status">Checking push notifications...</span>
        </div>
        <div class="jgc-notification-footer-notes">
          <span id="jgcPushLastResult" class="jgc-notification-empty">No push check yet.</span>
          <span class="jgc-notification-empty">Opened items clear automatically.</span>
        </div>
        <div class="jgc-notification-footer-actions">
          <button type="button" data-notification-clear-all>Clear All</button>
          <button id="jgcPushToggleButton" type="button" data-push-enabled="false">Enable Push</button>
        </div>
      </div>
    </section>
  `;

  document.body.appendChild(wrapper);

  document.getElementById("jgcNotificationButton").addEventListener("click", function(event) {
    event.stopPropagation();
    if (globalThis.JGCAdminGlobalSearch && typeof globalThis.JGCAdminGlobalSearch.close === "function") {
      globalThis.JGCAdminGlobalSearch.close();
    }
    if (globalThis.JGCAppearanceSettings && typeof globalThis.JGCAppearanceSettings.close === "function") {
      globalThis.JGCAppearanceSettings.close();
    }
    toggleJgcNotificationPanel();
  });

  wrapper.querySelector("[data-notification-close]").addEventListener("click", function() {
    toggleJgcNotificationPanel(false);
  });

  wrapper.querySelector("[data-notification-clear-all]").addEventListener("click", clearAllJgcNotifications);
  wrapper.querySelector("#jgcPushToggleButton").addEventListener("click", toggleJgcPushNotifications);

  wrapper.addEventListener("click", function(event) {
    const item = event.target.closest("[data-notification-id]");

    if (item) {
      event.preventDefault();
      handleJgcNotificationClick(item.getAttribute("data-notification-id"));
    }
  });

  document.addEventListener("click", function(event) {
    const panel = document.getElementById("jgcNotificationPanel");

    if (panel && !panel.hidden && !wrapper.contains(event.target)) {
      toggleJgcNotificationPanel(false);
    }
  });

  let notificationTimer = null;
  let pushUiChecked = false;
  function updateNotificationPolling() {
    if (notificationTimer !== null) window.clearInterval(notificationTimer);
    notificationTimer = null;
    if (document.hidden || navigator.onLine === false) return;

    loadJgcNotifications();
    notificationTimer = window.setInterval(loadJgcNotifications, JGC_NOTIFICATION_REFRESH_INTERVAL);
    if (!pushUiChecked) {
      pushUiChecked = true;
      refreshJgcPushUi();
    }
  }

  document.addEventListener("visibilitychange", updateNotificationPolling);
  window.addEventListener("online", updateNotificationPolling);
  window.addEventListener("offline", updateNotificationPolling);
  window.addEventListener("pageshow", (event) => { if (event.persisted) updateNotificationPolling(); });
  navigator.serviceWorker?.addEventListener?.("message", (event) => {
    if (event.data?.type !== "JGC_NOTIFICATION_RECEIVED" || document.hidden) return;
    if (jgcNotificationLoadInFlight) jgcNotificationRefreshPending = true;
    else loadJgcNotifications();
  });
  runJgcBackgroundTask(() => {
    if (notificationTimer === null) updateNotificationPolling();
  }, 2000);
}

function isInstalledJgcPwa() {
  const standaloneDisplay = window.matchMedia
    && window.matchMedia("(display-mode: standalone)").matches;

  return Boolean(standaloneDisplay || window.navigator.standalone === true);
}

function activateJgcPwaRefresh() {
  if (isJgcJobBoardTab() || !isInstalledJgcPwa() || document.getElementById("jgcPwaPullIndicator")) {
    return;
  }

  document.body.classList.add("jgc-standalone-pwa");
  document.documentElement.classList.add("jgc-pwa-pull-enabled");

  const style = document.createElement("style");
  style.id = "jgcPwaRefreshStyles";
  style.textContent = `
    html.jgc-pwa-pull-enabled {
      background: #07100f;
      overscroll-behavior-y: contain;
    }

    body.jgc-pwa-pulling,
    body.jgc-pwa-pull-settling {
      transform: translate3d(0, var(--jgc-pwa-pull-offset, 0px), 0);
    }

    body.jgc-pwa-pulling {
      transition: none !important;
      will-change: transform;
    }

    body.jgc-pwa-pull-settling {
      transition: transform 220ms cubic-bezier(0.2, 0.75, 0.25, 1) !important;
    }

    /* Hidden (not just transparent) until a pull starts: iOS reads the top edge for the status-bar
       colour, and an invisible box parked there makes it fall back to a blur. */
    .jgc-pwa-pull-indicator {
      position: fixed;
      top: calc(var(--jgc-top-inset, env(safe-area-inset-top, 0px)) + 10px);
      left: 50%;
      z-index: 10030;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 32px;
      max-width: calc(100vw - 32px);
      padding: 6px 10px;
      color: #075c31;
      background: transparent;
      border: 0;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translate(-50%, -16px);
      transition: opacity 140ms ease, transform 120ms ease, visibility 0s linear 140ms;
    }

    .jgc-pwa-pull-indicator.is-visible {
      opacity: 1;
      visibility: visible;
      transform: translate(-50%, 0);
      transition-delay: 0s;
    }

    .jgc-pwa-pull-indicator svg {
      width: 21px;
      height: 21px;
      flex: 0 0 auto;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .jgc-pwa-pull-indicator.is-ready svg {
      transform: rotate(180deg);
    }

    .jgc-pwa-pull-indicator.is-refreshing svg {
      animation: jgc-pwa-refresh-spin 700ms linear infinite;
    }

    .jgc-pwa-pull-indicator span {
      overflow: hidden;
      font-size: 15px;
      font-weight: 700;
      letter-spacing: 0;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    @keyframes jgc-pwa-refresh-spin {
      to { transform: rotate(360deg); }
    }
  `;
  document.head.appendChild(style);

  const refreshIcon = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21 12a9 9 0 0 0-15.55-6.18L3 8"></path>
      <path d="M3 3v5h5"></path>
      <path d="M3 12a9 9 0 0 0 15.55 6.18L21 16"></path>
      <path d="M16 16h5v5"></path>
    </svg>
  `;

  const indicator = document.createElement("div");
  indicator.id = "jgcPwaPullIndicator";
  indicator.className = "jgc-pwa-pull-indicator";
  indicator.setAttribute("role", "status");
  indicator.setAttribute("aria-live", "polite");
  indicator.innerHTML = `${refreshIcon}<span>Pull down further to refresh</span>`;

  document.body.appendChild(indicator);

  const statusText = indicator.querySelector("span");
  const refreshThreshold = 176;
  let startX = 0;
  let startY = 0;
  let tracking = false;
  let ready = false;
  let refreshing = false;
  let temporaryMessageTimer = 0;
  let settleTimer = 0;

  function isPageAtTop() {
    return window.scrollY <= 1 && document.documentElement.scrollTop <= 1;
  }

  function releasePagePull() {
    window.clearTimeout(settleTimer);
    document.body.classList.remove("jgc-pwa-pulling");
    document.body.classList.add("jgc-pwa-pull-settling");
    document.body.style.setProperty("--jgc-pwa-pull-offset", "0px");
    indicator.style.transform = "translate(-50%, -16px)";
    settleTimer = window.setTimeout(function() {
      document.body.classList.remove("jgc-pwa-pull-settling");
      document.body.style.removeProperty("--jgc-pwa-pull-offset");
    }, 240);
  }

  function applyPagePull(pullDistance) {
    const pullOffset = Math.min(112, Math.round(pullDistance * 0.6));

    window.clearTimeout(settleTimer);
    document.body.classList.remove("jgc-pwa-pull-settling");
    document.body.classList.add("jgc-pwa-pulling");
    document.body.style.setProperty("--jgc-pwa-pull-offset", pullOffset + "px");
    indicator.style.transform = "translate(-50%, " + Math.round(-pullOffset * 0.46) + "px)";
  }

  function resetPullIndicator() {
    tracking = false;
    ready = false;
    releasePagePull();
    indicator.classList.remove("is-visible", "is-ready");
    statusText.textContent = "Pull down further to refresh";
  }

  function showTemporaryMessage(message) {
    window.clearTimeout(temporaryMessageTimer);
    indicator.classList.remove("is-ready", "is-refreshing");
    indicator.classList.add("is-visible");
    statusText.textContent = message;
    temporaryMessageTimer = window.setTimeout(resetPullIndicator, 1800);
  }

  async function refreshPortal() {
    if (refreshing) {
      return;
    }

    if (window.navigator.onLine === false) {
      showTemporaryMessage("Offline - reconnect to refresh");
      return;
    }

    refreshing = true;
    tracking = false;
    releasePagePull();
    document.body.classList.add("jgc-pwa-refreshing");
    indicator.classList.remove("is-ready");
    indicator.classList.add("is-visible", "is-refreshing");
    statusText.textContent = "Refreshing...";

    try {
      if ("serviceWorker" in navigator) {
        const registration = await navigator.serviceWorker.getRegistration();

        if (registration) {
          await Promise.race([
            registration.update().catch(function() {}),
            new Promise(function(resolve) {
              window.setTimeout(resolve, 800);
            })
          ]);
        }
      }
    } catch (error) {
      console.warn("JGC PWA update check failed before refresh.", error);
    }

    window.location.reload();
  }

  document.addEventListener("touchstart", function(event) {
    if (refreshing || !isPageAtTop() || !event.touches || event.touches.length !== 1) {
      return;
    }

    const target = event.target;
    const blockedTarget = target && target.closest(
      "a, button, input, textarea, select, [contenteditable='true'], [role='dialog'], .jgc-mobile-more-sheet, .jgc-notification-panel"
    );

    if (blockedTarget) {
      return;
    }

    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    tracking = true;
  }, { passive: true });

  document.addEventListener("touchmove", function(event) {
    if (!tracking || refreshing || !event.touches || event.touches.length !== 1) {
      return;
    }

    const horizontalDistance = Math.abs(event.touches[0].clientX - startX);
    const pullDistance = event.touches[0].clientY - startY;

    if (!isPageAtTop() || pullDistance <= 0 || horizontalDistance > pullDistance) {
      resetPullIndicator();
      return;
    }

    if (pullDistance > 8) {
      event.preventDefault();
      indicator.classList.add("is-visible");
      applyPagePull(pullDistance);
    }

    ready = pullDistance >= refreshThreshold;
    indicator.classList.toggle("is-ready", ready);
    statusText.textContent = ready ? "Release to refresh" : "Pull down further to refresh";
  }, { passive: false });

  document.addEventListener("touchend", function() {
    if (!tracking || refreshing) {
      return;
    }

    if (ready) {
      refreshPortal();
      return;
    }

    resetPullIndicator();
  }, { passive: true });

  document.addEventListener("touchcancel", resetPullIndicator, { passive: true });
}

// iPhone status bar: iOS 26+ blurs the top of a Home Screen web app unless it can read a solid colour
// there. WebKit hit-tests the middle of the top edge a few px down, takes the first fixed box it lands
// on, and uses that box's plain background-color only if it is taller than 10px, at least 90% of the
// screen wide and visible. So the Home Screen app gets a solid 12px band (or the full status-bar inset
// when the page draws under the clock) above everything, and the fixed top controls move below it.
// Browsers get no band; there every offset below is the device inset (zero on computers).
// --jgc-safe-area-top can be set on <html> to simulate an iPhone inset in tests.
const JGC_IOS_APP_BAND = 12;

function isJgcIosHomeScreenApp() {
  if (window.self !== window.top || !isInstalledJgcPwa()) {
    return false;
  }

  const nav = window.navigator;
  return nav.standalone === true
    || /iP(hone|ad|od)/.test(nav.userAgent)
    || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

function activateJgcSafeArea() {
  if (isJgcJobBoardTab() || document.getElementById("jgcSafeAreaStyles")) {
    return;
  }

  if (isJgcIosHomeScreenApp()) {
    document.documentElement.classList.add("jgc-ios-app");
  }

  const style = document.createElement("style");
  style.id = "jgcSafeAreaStyles";
  style.textContent = `
    :root {
      --jgc-safe-area-top: env(safe-area-inset-top, 0px);
      --jgc-app-band: 0px;
      --jgc-top-inset: max(var(--jgc-app-band), var(--jgc-safe-area-top));
    }

    html.jgc-ios-app {
      --jgc-app-band: ${JGC_IOS_APP_BAND}px;
    }

    html {
      padding-left: env(safe-area-inset-left, 0px);
      padding-right: env(safe-area-inset-right, 0px);
    }

    html:has(> body:is(.login-page, .reset-password-page, .home-dashboard-page, .acknowledgement-page, .qr-inspection-page)) {
      padding-top: var(--jgc-top-inset);
    }

    /* Field Calculator keeps its own top room from --jgc-top-inset (field-calculator.css). */

    /* The box iOS reads: full width, one plain background-color, never a gradient or pseudo-element. */
    .jgc-safe-area-top {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 10090;
      height: var(--jgc-top-inset);
      background-color: #07371c;
      pointer-events: none;
    }

    /* Without the green top bar the band matches the page, so it reads as page margin. */
    body:not(.jgc-has-global-nav) > .jgc-safe-area-top {
      background-color: var(--jgc-color-page, #06110f);
    }

    html body.jgc-has-global-nav {
      padding-top: calc(66px + var(--jgc-top-inset)) !important;
    }

    html .jgc-global-top-nav {
      top: var(--jgc-top-inset);
    }

    html .jgc-nav-start,
    html .jgc-nav-home {
      left: calc(14px + env(safe-area-inset-left, 0px));
    }

    html .jgc-nav-logout {
      right: calc(14px + env(safe-area-inset-right, 0px));
    }

    html .jgc-appearance-settings,
    html .jgc-notification-bell,
    html .jgc-admin-global-search {
      top: var(--jgc-top-inset);
    }

    html .jgc-appearance-settings__panel,
    html .jgc-notification-panel,
    html .jgc-admin-search-panel {
      top: calc(62px + var(--jgc-top-inset));
    }

    html .jgc-notification-panel {
      max-height: min(540px, calc(100vh - 110px - var(--jgc-top-inset)));
    }

    html .jgc-admin-search-panel {
      max-height: min(720px, calc(100vh - 88px - var(--jgc-top-inset)));
    }

    html body.jgc-app .jgc-admin-nav {
      top: calc(66px + var(--jgc-top-inset)) !important;
    }

    /* Without the green top bar (Home, Field Calculator) the round controls sit on a light page in light mode. */
    html[data-jgc-theme="light"] body:not(.jgc-has-global-nav) :is(#jgcAppearanceSettingsButton, .jgc-notification-button, .jgc-admin-search-button) {
      color: var(--jgc-color-text) !important;
      background: var(--jgc-color-surface-raised) !important;
      border-color: var(--jgc-color-border) !important;
    }

    /* Without the green top bar the round controls belong to the page's own header (Home), so they
       scroll away with it instead of floating over the content. Same spot at the top of the page;
       their panels still open pinned to the screen. Field Calculator never scrolls and keeps them pinned. */
    html body:not(.jgc-has-global-nav):not(.field-calculator-page) > :is(.jgc-appearance-settings, .jgc-notification-bell, .jgc-admin-global-search) {
      position: absolute !important;
    }

    @media (max-width: 780px) {
      html body.jgc-has-global-nav {
        padding-top: calc(58px + var(--jgc-top-inset)) !important;
      }

      html .jgc-appearance-settings__panel,
      html .jgc-notification-panel,
      html .jgc-admin-search-panel {
        top: calc(56px + var(--jgc-top-inset));
      }

      html .jgc-appearance-settings__panel,
      html .jgc-notification-panel {
        max-height: calc(100vh - 142px - var(--jgc-top-inset));
      }

      html .jgc-admin-search-panel {
        max-height: calc(100vh - 76px - var(--jgc-top-inset));
      }

      html body.jgc-app .jgc-admin-nav {
        top: calc(58px + var(--jgc-top-inset)) !important;
      }
    }
  `;
  document.head.appendChild(style);

  const strip = document.createElement("div");
  strip.className = "jgc-safe-area-top";
  strip.setAttribute("aria-hidden", "true");
  document.body.prepend(strip);
}

// Page bar: one green header per page with a coloured icon tile, the page name, a one-line description
// and the page's main action. It replaces the old page title and "Signed in as" line on screen only;
// printouts and PDFs keep the original header. On phones the Admin section tabs fold into the bar's
// title ("Timesheets v"); computers keep the tab row.
const JGC_PAGE_BAR_ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3M8 18h.01M12 18h.01"/>',
  shield: '<path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  checklist: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zM9 11h6M9 15h4"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/><path d="M3 4h2l2.4 11h10.2L20 8H6.2"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c.7-3.8 4-6 8-6s7.3 2.2 8 6"/>',
  award: '<circle cx="12" cy="9" r="5.5"/><path d="M9 14l-1 7 4-2 4 2-1-7"/>',
  megaphone: '<path d="M3 10h4l9-5v14l-9-5H3z"/><path d="M7 14v5h3v-4M19 9.5a3.5 3.5 0 0 1 0 5"/>',
  truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  contacts: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8.5 17c.6-2 2-3 3.5-3s2.9 1 3.5 3M3 8h2M3 12h2M3 16h2"/>',
  building: '<path d="M4 21V5l8-2v18M12 21h8V9l-8-2M2 21h20"/><path d="M8 8h.01M8 12h.01M8 16h.01M16 12h.01M16 16h.01"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14.5 8.5l2 2"/>',
  pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h5"/>',
  book: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H20v15H6.5A1.5 1.5 0 0 0 5 19.5z"/><path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H20M9 7h7"/>',
  warning: '<path d="M12 3.5l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-3.5 3.3-5.5 6.5-5.5s6 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .6 3.3 2.5 3.5 5.5"/>',
  bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  clipcheck: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v3H9zM9 13.5l2 2 4-4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  medical: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  flame: '<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z"/>',
  home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
};

// Admin sections, keyed like JGC_ADMIN_NAV_ITEMS and the admin.html "<key>Section" panels.
const JGC_PAGE_BAR_ADMIN_SECTIONS = {
  summary: { title: "Summary", subtitle: "Your day at a glance", icon: "dashboard", tone: "green", phoneOnly: true },
  timesheets: { title: "Timesheets", subtitle: "Live entries and payroll", icon: "clock", tone: "amber", action: { label: "Add time", target: "#timesheetsSection details.admin-time-entry-card > summary" } },
  accounting: { title: "Accounting", subtitle: "Job lists, pay periods and exports", icon: "calculator", tone: "blue" },
  safetyRecords: { title: "Safety Records", subtitle: "Inspections, reports and permits", icon: "shield", tone: "red" },
  vacation: { title: "Vacation Requests", subtitle: "Review and approve time off", icon: "sun", tone: "gold" },
  tasks: { title: "Tasks", subtitle: "Assign and track tasks", icon: "checklist", tone: "violet" },
  workOrders: { title: "Work Orders", subtitle: "Create and track work orders", icon: "clipboard", tone: "orange" },
  purchaseOrders: { title: "Purchase Orders", subtitle: "Approvals, drafts and number blocks", icon: "cart", tone: "teal" },
  adminTools: { title: "Admin Tools", subtitle: "Setup and maintenance tools", icon: "sliders", tone: "slate" },
  employeeProfile: { title: "Employee Profiles", subtitle: "History, hours, certificates and activity", icon: "user", tone: "cyan" },
  certificates: { title: "Certificates", subtitle: "Upload certificates and track expiries", icon: "award", tone: "violet" },
  noticePolicy: { title: "Notices & Policies", subtitle: "Announcements and acknowledgements", icon: "megaphone", tone: "rose" },
  equipment: { title: "Equipment", subtitle: "Vehicles, equipment and QR codes", icon: "truck", tone: "slate" },
  contacts: { title: "Contacts", subtitle: "Company and crew contacts", icon: "contacts", tone: "cyan" },
  subcontractorsSuppliers: { title: "Subcontractors & Suppliers", subtitle: "Trade partners and suppliers", icon: "building", tone: "indigo" },
  backups: { title: "Backups", subtitle: "Portal data backups", icon: "database", tone: "slate" }
};

// Admin pages outside admin.html. "key" reuses a section above.
const JGC_PAGE_BAR_PAGES = {
  "accounting-admin.html": { key: "accounting" },
  "purchase-orders-admin.html": { key: "purchaseOrders" },
  "certificates-admin.html": { key: "certificates", action: { label: "Upload", target: "details.sub-card > summary" } },
  "employee-access-admin.html": { title: "Employee Page Access", subtitle: "Choose the pages each employee sees", icon: "key", tone: "teal" },
  "diagnostics-admin.html": { title: "Portal Diagnostics", subtitle: "Sync, email and backup health", icon: "pulse", tone: "slate" },
  "job-lists-admin.html": { title: "Job Notes", subtitle: "Manage job note lists", icon: "notes", tone: "lime" },
  "jsa-library-admin.html": { title: "JSA Library", subtitle: "Custom tasks for every JSA's library search", icon: "book", tone: "red" },
  "employee-writeups-admin.html": { title: "Employee Write-Ups", subtitle: "Confidential · visible only to administrators and the employee involved", icon: "warning", tone: "slate" },
  "policies-admin.html": { title: "Manage Policies", subtitle: "Publish policies and announcements", icon: "megaphone", tone: "rose" },
  "accounts.html": { title: "Accounts", subtitle: "Approve accounts and set access", icon: "users", tone: "blue" },
  "notification-settings.html": { title: "Notification Settings", subtitle: "Who receives each notification", icon: "bell", tone: "amber" },

  // Employee pages. Their headers differ page to page, so each lists exactly what the bar replaces
  // on screen ("hide"). Form pages keep their printed letterhead; it is only hidden on screen.
  // titleFrom / subtitleFrom mirror page text that changes while the page is open.
  "timesheet.html": { title: "Timesheets", subtitle: "Log your hours and submit your week", icon: "clock", tone: "amber", hide: ["main > .logo-wrap", "main > .page-title", "main > #currentUser"] },
  "inspections.html": { title: "Inspections", subtitle: "Start an inspection or look up past ones", icon: "clipcheck", tone: "sky", hide: ["header.inspection-page-header", "main > .container > h1"] },
  "todays-inspections.html": { title: "Today's Inspections", subtitle: "Inspections dated today", icon: "clipcheck", tone: "sky", titleFrom: "main > .container > h1", subtitleFrom: "main > .container > .subtitle", hide: ["header.inspection-page-header", "main > .container > h1", "main > .container > .subtitle"] },
  "previous-inspections.html": { title: "Previous Inspections", subtitle: "Completed inspections from the last 2 months", icon: "clipcheck", tone: "sky", titleFrom: "main > .container > h1", subtitleFrom: "main > .container > .subtitle", hide: ["header.inspection-page-header", "main > .container > h1", "main > .container > .subtitle"] },
  "certificates.html": { title: "Certificates", subtitle: "Your training certificates", icon: "award", tone: "violet", hide: ["header.certificates-page-header"] },
  "vacation-request.html": { title: "Vacation Request", subtitle: "Submit a request for review", icon: "sun", tone: "gold", subtitleFrom: "#vacationFormSubtitle", hide: ["header.vacation-page-header"] },
  "equipment-vehicles.html": { title: "Equipment / Vehicles", subtitle: "Vehicles, equipment and their records", icon: "truck", tone: "slate", hide: ["header.equipment-page-header"] },
  "work-orders.html": { title: "Work Orders", subtitle: "Create and track work orders", icon: "clipboard", tone: "orange", hide: ["header.work-order-page-header"] },
  "purchase-orders.html": { title: "Purchase Orders", subtitle: "Request and track purchase orders", icon: "cart", tone: "teal", hide: ["main > header.jgc-page-header"] },
  "job-lists.html": { title: "Job Notes", subtitle: "Notes and lists for each job", icon: "notes", tone: "lime", hide: ["main > header.jgc-page-header"] },
  "permits.html": { title: "Permits", subtitle: "Start a permit or look up past ones", icon: "key", tone: "red", hide: ["header.permit-page-header", "main > .container > h1"] },
  "reports.html": { title: "Reports", subtitle: "Safety reports and site forms", icon: "notes", tone: "blue", hide: ["main > header.jgc-page-header", "main > .container > h1"] },
  "tasks.html": { title: "Tasks", subtitle: "Your assigned tasks", icon: "checklist", tone: "violet", hide: ["header.tasks-page-header"] },
  "schedule.html": { title: "Schedule", subtitle: "Crew schedule and upcoming events", icon: "calendar", tone: "green", hide: ["header.schedule-page-header"] },
  "jobs.html": { title: "Job Lookup", subtitle: "Find job details and contacts", icon: "search", tone: "teal", hide: ["header.jobs-page-header"] },
  "contacts.html": { title: "Contacts", subtitle: "Company and crew contacts", icon: "contacts", tone: "cyan", hide: ["main > .logo-wrap", "main > h1", "main > #currentUser"] },
  "subcontractors-suppliers.html": { title: "Subcontractors / Suppliers", subtitle: "Trade partners and suppliers", icon: "building", tone: "indigo", hide: ["main > .logo-wrap", "main > h1", "main > #currentUser"] },
  "policies-announcements.html": { title: "Policies & Announcements", subtitle: "Company policies and previous announcements", icon: "megaphone", tone: "rose", hide: ["main > .top-actions", "main > .hero-card"] },
  "employee-writeups.html": { title: "My Write-Ups", subtitle: "Private · only you and JGC administrators can see these", icon: "warning", tone: "slate", hide: ["main > header.jgc-page-header"] },
  "jsa.html": { title: "Job Safety Analysis", subtitle: "Plan the work, review the hazards, confirm the controls", icon: "shield", tone: "red", hide: ["main > .logo-wrap", "main > #currentUser", "main > .container > h1", "main > .container > h1 + .subtitle"] },
  "prepared-jsas.html": { title: "Prepared JSAs", subtitle: "Prepare and export a JSA ahead of the work", icon: "shield", tone: "red", hide: ["main > .logo-wrap", ".jsa-section-heading > h1"] },
  "toolbox-talks.html": { title: "Tool Box Talks", subtitle: "Pick a talk, complete the report, record the crew", icon: "users", tone: "violet", hide: ["main > .logo-wrap", "main > #currentUser", "main > .container > h1", "main > .container > h1 + .subtitle"] },
  "daily-site-report.html": { title: "Daily Site Report", subtitle: "Work, crew, weather and site notes", icon: "notes", tone: "blue", titleFrom: "main > .container > h1", hide: ["main > .logo-wrap", "main > #userBar", "main > .container > h1"] },
  "incident-report.html": { title: "Incident / Near Miss Report", subtitle: "Near misses, injuries, damage and spills", icon: "warning", tone: "orange", hide: ["main > .logo-wrap", "main > #currentUser", "main > .container > h1", "main > .container > h1 + .subtitle"] },
  "accident-report.html": { title: "Accident Investigation", subtitle: "Supervisor's accident investigation", icon: "warning", tone: "red", hide: ["main > .logo-wrap", "main > #currentUser", "main > .container > h1", "main > .container > h1 + h2"] },
  "employee-injury-report.html": { title: "Injury & Incident Report", subtitle: "JGC health and safety", icon: "medical", tone: "red", hide: ["main > .logo-wrap", "main > #currentUser", "main > .container > .eyebrow", "main > .container > h1"] },
  "aerial-lifts.html": { title: "Aerial Lift Inspection", subtitle: "Pre-use inspection form", icon: "clipcheck", tone: "sky", hide: ["body > .logo-wrap", "body > #userBar", "body > .container > h1"] },
  "forklift.html": { title: "Forklift Inspection", subtitle: "Daily inspection form", icon: "clipcheck", tone: "sky", hide: ["body > .logo-wrap", "body > #userBar", "body > .container > h1", "body > .container > h1 + h2"] },
  "harness.html": { title: "Harness Inspection", subtitle: "Harness inspection checklist", icon: "clipcheck", tone: "sky", hide: ["body > .logo-wrap", "body > #userBar", "body > .container > h1", "body > .container > h1 + h2"] },
  "tele-handler.html": { title: "Telehandler Inspection", subtitle: "Inspection and daily checklist", icon: "clipcheck", tone: "sky", hide: ["body > .logo-wrap", "body > #userBar", "body > .container > h1"] },
  "hot-work-permit.html": { title: "Hot Work Permit", subtitle: "Complete before any hot work starts", icon: "flame", tone: "orange", hide: ["header.permit-page-header", "main > .container > h1"] },
  "confined-space-permit.html": { title: "Confined Space Entry Permit", subtitle: "Complete before anyone enters the space", icon: "warning", tone: "gold", hide: ["header.permit-page-header", "main > .container > h1"] },
  "excavation-permit.html": { title: "Excavation Permit", subtitle: "Complete before digging starts", icon: "warning", tone: "amber", hide: ["header.permit-page-header", "main > .container > h1"] },

  // Home page for limited accounts: the green Home tile, as on their tab bar.
  "limited-access.html": { title: "Limited Access", subtitle: "Read-only view of your own records", icon: "home", tone: "green", hide: ["header.limited-hero"] }
};

// Tile colours: [background, icon]. Neighbouring Home cards must not share a colour.
const JGC_PAGE_TILE_TONES = {
  green: ["#4ade80", "#052e16"],
  amber: ["#f5a524", "#2b1a00"],
  blue: ["#60a5fa", "#0b1f44"],
  red: ["#f87171", "#450a0a"],
  sky: ["#38bdf8", "#06283a"],
  violet: ["#a78bfa", "#2e1065"],
  orange: ["#fb923c", "#431407"],
  teal: ["#2dd4bf", "#042f2e"],
  slate: ["#cbd5e1", "#0f172a"],
  cyan: ["#22d3ee", "#083344"],
  gold: ["#facc15", "#3b2f00"],
  rose: ["#fb7185", "#4c0519"],
  indigo: ["#a5b4fc", "#1e1b4b"],
  lime: ["#a3e635", "#1a2e05"]
};

// Pages with a tile (Home cards, bottom tab bar) but no page bar.
const JGC_PAGE_TILE_ONLY = {
  "field-calculator.html": { title: "Field Calculator", icon: "calculator", tone: "orange" },
  "home.html": { title: "Home", icon: "home", tone: "green" }
};

// Employee Home cards and counters show the same icon tile as the page they open, taken from the
// page-bar config, so a page looks the same everywhere. Mark an element data-jgc-page-tile="page.html".
function activateJgcPageTiles() {
  const hosts = document.querySelectorAll("[data-jgc-page-tile]");
  if (!hosts.length) {
    return;
  }

  ensureJgcPageBarStyles();
  hosts.forEach(function(host) {
    const page = host.getAttribute("data-jgc-page-tile");
    const config = getJgcPageBarConfig(page) || JGC_PAGE_TILE_ONLY[page];
    if (!config) {
      return;
    }

    host.classList.add("jgc-page-tile");
    host.setAttribute("data-tone", config.tone);
    host.innerHTML = getJgcPageBarIcon(config.icon);
  });
}

function getJgcPageBarIcon(name) {
  return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (JGC_PAGE_BAR_ICONS[name] || JGC_PAGE_BAR_ICONS.dashboard) + "</svg>";
}

function ensureJgcPageBarStyles() {
  if (document.getElementById("jgcPageBarStyles")) {
    return;
  }

  // Page CSS styles bare buttons, links and paragraphs heavily, so every bar rule is anchored on the
  // bar's id and marked important.
  const style = document.createElement("style");
  style.id = "jgcPageBarStyles";
  style.textContent = `
    #jgcPageBar {
      position: relative !important;
      z-index: 110 !important;
      box-sizing: border-box !important;
      display: flex !important;
      align-items: center !important;
      gap: 14px !important;
      width: min(var(--jgc-admin-width, 1500px), calc(100vw - 40px)) !important;
      max-width: var(--jgc-admin-width, 1500px) !important;
      margin: 0 auto 16px !important;
      padding: 14px 18px !important;
      color: #ffffff !important;
      background: linear-gradient(135deg, #0f5a33 0%, #0b4a2a 100%) !important;
      border: 1px solid rgba(57, 200, 72, 0.24) !important;
      border-radius: 16px !important;
      box-shadow: 0 10px 24px rgba(0, 0, 0, 0.16) !important;
      font-family: var(--jgc-font-family, Arial, sans-serif) !important;
      text-align: left !important;
    }

    #jgcPageBar[hidden],
    #jgcPageBar.jgc-page-bar--phone-only {
      display: none !important;
    }

    /* Employee pages: as wide as the page's own content column (measured by common.js). */
    #jgcPageBar.jgc-page-bar--page {
      width: var(--jgc-page-bar-width, min(var(--jgc-page-width, 1180px), calc(100vw - 32px))) !important;
      max-width: calc(100vw - 32px) !important;
      margin: 16px auto var(--jgc-page-bar-gap, 0px) !important;
    }

    #jgcPageBar svg {
      width: 24px;
      height: 24px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
      flex: 0 0 auto;
    }

${Object.keys(JGC_PAGE_TILE_TONES).map(function(tone) {
    return `    #jgcPageBar [data-tone="${tone}"], .jgc-page-tile[data-tone="${tone}"] { --jgc-tile-bg: ${JGC_PAGE_TILE_TONES[tone][0]}; --jgc-tile-ink: ${JGC_PAGE_TILE_TONES[tone][1]}; }`;
  }).join("\n")}

    /* Page tiles outside the bar (employee Home cards and counters): same colours, rounded square. */
    .jgc-page-tile[data-tone] {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      color: var(--jgc-tile-ink) !important;
      background: var(--jgc-tile-bg) !important;
      border: 0 !important;
      border-radius: 28% !important;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.28), 0 4px 10px rgba(0, 0, 0, 0.16) !important;
    }

    .jgc-page-tile[data-tone] svg {
      width: 54% !important;
      height: 54% !important;
      color: inherit !important;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    #jgcPageBar .jgc-page-bar__tile {
      display: grid !important;
      flex: 0 0 auto !important;
      place-items: center !important;
      width: 44px !important;
      height: 44px !important;
      color: var(--jgc-tile-ink) !important;
      background: var(--jgc-tile-bg) !important;
      border-radius: 12px !important;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.28), 0 4px 10px rgba(0, 0, 0, 0.18) !important;
    }

    #jgcPageBar .jgc-page-bar__text {
      flex: 1 1 auto !important;
      min-width: 0 !important;
    }

    #jgcPageBar .jgc-page-bar__heading {
      display: block !important;
      margin: 0 !important;
      padding: 0 !important;
      color: #ffffff !important;
      font-size: 22px !important;
      font-weight: 800 !important;
      line-height: 1.2 !important;
      letter-spacing: -0.01em !important;
    }

    #jgcPageBar .jgc-page-bar__subtitle {
      display: block !important;
      margin: 3px 0 0 !important;
      padding: 0 !important;
      color: #d5e8db !important;
      font-size: 14px !important;
      font-weight: 500 !important;
      line-height: 1.35 !important;
    }

    #jgcPageBar button {
      all: unset;
      box-sizing: border-box !important;
      cursor: pointer !important;
      -webkit-tap-highlight-color: transparent;
    }

    #jgcPageBar button:focus-visible,
    #jgcPageBar a:focus-visible {
      outline: 3px solid #9be7a6 !important;
      outline-offset: 2px !important;
    }

    #jgcPageBar .jgc-page-bar__switch {
      display: none !important;
    }

    #jgcPageBar .jgc-page-bar__action {
      display: inline-flex !important;
      flex: 0 0 auto !important;
      align-items: center !important;
      gap: 6px !important;
      min-height: 40px !important;
      padding: 8px 14px !important;
      color: #ffffff !important;
      background: rgba(255, 255, 255, 0.08) !important;
      border: 1px solid rgba(255, 255, 255, 0.45) !important;
      border-radius: 10px !important;
      font-size: 14px !important;
      font-weight: 700 !important;
      line-height: 1.2 !important;
      white-space: nowrap !important;
    }

    #jgcPageBar .jgc-page-bar__action:hover {
      background: rgba(255, 255, 255, 0.18) !important;
    }

    #jgcPageBar .jgc-page-bar__action svg {
      width: 18px;
      height: 18px;
    }

    #jgcPageBar .jgc-page-bar__menu {
      position: absolute !important;
      top: calc(100% + 6px) !important;
      left: 10px !important;
      right: 10px !important;
      z-index: 5 !important;
      display: grid !important;
      gap: 2px !important;
      max-height: min(70vh, 540px) !important;
      overflow-y: auto !important;
      margin: 0 !important;
      padding: 6px !important;
      background: var(--jgc-color-surface-raised, #12211c) !important;
      border: 1px solid var(--jgc-color-border, rgba(255, 255, 255, 0.16)) !important;
      border-radius: 14px !important;
      box-shadow: 0 18px 40px rgba(0, 0, 0, 0.32) !important;
    }

    #jgcPageBar .jgc-page-bar__menu[hidden] {
      display: none !important;
    }

    #jgcPageBar .jgc-page-bar__menu a {
      display: flex !important;
      align-items: center !important;
      gap: 12px !important;
      min-height: 46px !important;
      margin: 0 !important;
      padding: 6px 10px !important;
      color: var(--jgc-color-text, #eef7f1) !important;
      background: transparent !important;
      border: 0 !important;
      border-radius: 10px !important;
      font-size: 15px !important;
      font-weight: 700 !important;
      text-decoration: none !important;
    }

    #jgcPageBar .jgc-page-bar__menu a[aria-current="page"] {
      background: rgba(57, 200, 72, 0.16) !important;
    }

    #jgcPageBar .jgc-page-bar__menu a > span:not(.jgc-page-bar__tile) {
      flex: 1 1 auto !important;
    }

    #jgcPageBar .jgc-page-bar__menu .jgc-page-bar__tile {
      width: 32px !important;
      height: 32px !important;
      border-radius: 9px !important;
    }

    #jgcPageBar .jgc-page-bar__menu .jgc-page-bar__tile svg {
      width: 18px;
      height: 18px;
    }

    #jgcPageBar .jgc-page-bar__menu a > svg {
      width: 20px;
      height: 20px;
      color: var(--jgc-color-brand-500, #39c848);
    }

    /* Menu opened from the compact bar drops down from it (common.js sets the position). */
    #jgcPageBar.jgc-page-bar--menu-from-compact .jgc-page-bar__menu {
      position: fixed !important;
      top: var(--jgc-page-bar-menu-top) !important;
      left: var(--jgc-page-bar-menu-left) !important;
      right: auto !important;
      width: var(--jgc-page-bar-menu-width) !important;
      max-height: calc(100vh - var(--jgc-page-bar-menu-top) - 16px) !important;
    }

    /* Compact bar: pinned under the top bar once the full bar has scrolled away (common.js sets
       top/left/width and .is-shown). Title, tile, section switcher and action only. */
    #jgcPageBar .jgc-page-bar__compact {
      position: fixed !important;
      z-index: 4 !important;
      box-sizing: border-box !important;
      display: flex !important;
      align-items: center !important;
      gap: 10px !important;
      min-height: 48px !important;
      margin: 0 !important;
      padding: 7px 14px !important;
      color: #ffffff !important;
      background: linear-gradient(135deg, #0f5a33 0%, #0b4a2a 100%) !important;
      border: 1px solid rgba(57, 200, 72, 0.24) !important;
      border-top: 0 !important;
      border-radius: 0 0 14px 14px !important;
      box-shadow: 0 10px 22px rgba(0, 0, 0, 0.22) !important;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translateY(-10px);
      transition: opacity 160ms ease, transform 160ms ease, visibility 0s linear 160ms;
    }

    #jgcPageBar .jgc-page-bar__compact.is-shown {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: none;
      transition-delay: 0s;
    }

    #jgcPageBar .jgc-page-bar__compact .jgc-page-bar__tile {
      width: 32px !important;
      height: 32px !important;
      border-radius: 9px !important;
    }

    #jgcPageBar .jgc-page-bar__compact .jgc-page-bar__tile svg {
      width: 18px;
      height: 18px;
    }

    #jgcPageBar .jgc-page-bar__compact-title {
      flex: 1 1 auto !important;
      min-width: 0 !important;
      overflow: hidden !important;
      color: #ffffff !important;
      font-size: 16px !important;
      font-weight: 800 !important;
      line-height: 1.2 !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
    }

    #jgcPageBar .jgc-page-bar__compact-switch {
      display: none !important;
    }

    #jgcPageBar .jgc-page-bar__compact-action {
      display: inline-flex !important;
      flex: 0 0 auto !important;
      align-items: center !important;
      gap: 5px !important;
      min-height: 34px !important;
      padding: 5px 11px !important;
      color: #ffffff !important;
      background: rgba(255, 255, 255, 0.08) !important;
      border: 1px solid rgba(255, 255, 255, 0.45) !important;
      border-radius: 9px !important;
      font-size: 13px !important;
      font-weight: 700 !important;
      white-space: nowrap !important;
    }

    #jgcPageBar .jgc-page-bar__compact-action svg {
      width: 16px;
      height: 16px;
    }

    @media (prefers-reduced-motion: reduce) {
      #jgcPageBar .jgc-page-bar__compact,
      #jgcPageBar .jgc-page-bar__compact.is-shown {
        transform: none;
        transition: none;
      }
    }

    /* The old page header stays in the page for printouts and PDFs. */
    @media screen {
      .jgc-page-bar-source {
        display: none !important;
      }
    }

    @media print {
      #jgcPageBar {
        display: none !important;
      }
    }

    @media (max-width: 780px) {
      html body.jgc-app.jgc-has-page-bar .jgc-admin-nav {
        display: none !important;
      }

      /* Pages start 58px below the phone top bar, which is 50px tall: pull the bar up by the
         difference so it sits flush under the top bar with no page colour showing between. */
      #jgcPageBar,
      #jgcPageBar.jgc-page-bar--phone-only {
        display: flex !important;
        gap: 12px !important;
        width: 100vw !important;
        max-width: none !important;
        margin: -8px calc(50% - 50vw) 12px !important;
        padding: 10px 14px !important;
        border-width: 0 0 1px !important;
        border-radius: 0 !important;
      }

      #jgcPageBar[hidden] {
        display: none !important;
      }

      #jgcPageBar.jgc-page-bar--page {
        width: 100vw !important;
        max-width: none !important;
        margin: -8px calc(50% - 50vw) var(--jgc-page-bar-gap, 0px) !important;
      }

      #jgcPageBar .jgc-page-bar__tile {
        width: 38px !important;
        height: 38px !important;
        border-radius: 10px !important;
      }

      #jgcPageBar .jgc-page-bar__tile svg {
        width: 21px;
        height: 21px;
      }

      #jgcPageBar .jgc-page-bar__heading {
        font-size: 18px !important;
      }

      #jgcPageBar.jgc-page-bar--switcher .jgc-page-bar__title {
        display: none !important;
      }

      #jgcPageBar.jgc-page-bar--switcher .jgc-page-bar__switch {
        display: inline-flex !important;
        align-items: center !important;
        gap: 4px !important;
        max-width: 100% !important;
        min-height: 30px !important;
        color: #ffffff !important;
        font-size: 18px !important;
        font-weight: 800 !important;
        line-height: 1.2 !important;
      }

      #jgcPageBar .jgc-page-bar__switch > span {
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }

      #jgcPageBar .jgc-page-bar__switch svg {
        width: 18px;
        height: 18px;
        transition: transform 160ms ease;
      }

      #jgcPageBar .jgc-page-bar__switch[aria-expanded="true"] svg {
        transform: rotate(180deg);
      }

      #jgcPageBar .jgc-page-bar__compact {
        padding: 6px 12px !important;
        border-width: 0 0 1px !important;
        border-radius: 0 !important;
      }

      #jgcPageBar.jgc-page-bar--switcher .jgc-page-bar__compact-title {
        display: none !important;
      }

      #jgcPageBar.jgc-page-bar--switcher .jgc-page-bar__compact-switch {
        display: inline-flex !important;
        flex: 1 1 auto !important;
        align-items: center !important;
        gap: 4px !important;
        min-width: 0 !important;
        min-height: 34px !important;
        color: #ffffff !important;
        font-size: 16px !important;
        font-weight: 800 !important;
      }

      #jgcPageBar .jgc-page-bar__compact-switch > span {
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        white-space: nowrap !important;
      }

      #jgcPageBar .jgc-page-bar__compact-switch svg {
        width: 17px;
        height: 17px;
      }

      #jgcPageBar .jgc-page-bar__compact-switch[aria-expanded="true"] svg {
        transform: rotate(180deg);
      }

      #jgcPageBar .jgc-page-bar__subtitle {
        display: -webkit-box !important;
        overflow: hidden !important;
        font-size: 12.5px !important;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
      }

      #jgcPageBar .jgc-page-bar__action {
        min-height: 38px !important;
        padding: 7px 10px !important;
        font-size: 13px !important;
      }
    }

    /* Signed-in name, shown in the gear (settings) panel now that pages no longer print it on screen. */
    .jgc-appearance-settings__body > .jgc-appearance-settings__account {
      margin: 0 !important;
      padding: 0 0 12px !important;
      color: var(--jgc-color-text) !important;
      font-size: 14px !important;
      border-bottom: 1px solid var(--jgc-color-border) !important;
    }

    .jgc-appearance-settings__account b {
      font-weight: 800 !important;
    }

    /* Last, so the hidden attribute beats every display rule above (the button reset clears it). */
    #jgcPageBar [hidden][hidden] {
      display: none !important;
    }
  `;
  document.head.appendChild(style);
}

function getJgcPageBarConfig(page) {
  const entry = JGC_PAGE_BAR_PAGES[page];
  if (!entry) {
    return null;
  }

  return Object.assign({}, entry.key ? JGC_PAGE_BAR_ADMIN_SECTIONS[entry.key] : {}, entry);
}

// The section panel admin.html is showing right now ("timesheets", "certificates", ...).
function getJgcAdminHtmlVisibleSection() {
  return Object.keys(JGC_PAGE_BAR_ADMIN_SECTIONS).find(function(key) {
    const section = document.getElementById(key + "Section");
    return section && !section.hidden;
  }) || "summary";
}

// Hide the old title block on screen: the whole header when it only carries the logo, title and
// "Signed in as" line, otherwise just those pieces.
function markJgcPageBarSources() {
  const title = document.querySelector(".jgc-page-header h1, body > h1, .hero h1, .top-actions h1");
  if (!title) {
    return;
  }

  const lockup = title.closest(".jgc-brand-lockup");
  const header = title.closest(".jgc-page-header, .hero");
  const sources = lockup
    ? [lockup]
    : header
    ? [header]
    : [title, document.querySelector("body > #currentUser, body > .user-bar"), document.querySelector("body > .logo-wrap")];

  sources.forEach(function(element) {
    if (element) {
      element.classList.add("jgc-page-bar-source");
    }
  });
}

function getJgcPageBarMirroredText(selector) {
  const element = selector && document.querySelector(selector);
  return element ? element.textContent.replace(/\s+/g, " ").trim() : "";
}

// A panel that opens with the same heading as the bar ("Timesheets" under "Timesheets") drops it on screen.
function markJgcPageBarDuplicateHeading(title, scope) {
  const heading = scope && scope.querySelector("h2");
  if (heading && !heading.closest("#jgcPageBar") && heading.textContent.trim().toLowerCase() === String(title).toLowerCase()) {
    heading.classList.add("jgc-page-bar-source");
  }
}

function activateJgcPageBar() {
  const page = getCurrentJgcPageName();
  const params = new URLSearchParams(window.location.search);
  const onAdminHtml = page === "admin.html";

  if (!document.body || document.getElementById("jgcPageBar") || params.get("embedded") === "1" || window.self !== window.top) {
    return;
  }

  if (!onAdminHtml && !JGC_PAGE_BAR_PAGES[page]) {
    return;
  }

  const adminNav = document.querySelector("[data-jgc-admin-nav]");
  const globalNav = document.getElementById("jgcGlobalTopNav");
  const pageConfig = onAdminHtml ? null : getJgcPageBarConfig(page);

  // Employee pages only get the bar under the Portal top bar (a signed-in session).
  if (!adminNav && !globalNav) {
    return;
  }

  ensureJgcPageBarStyles();
  if (pageConfig && pageConfig.hide) {
    pageConfig.hide.forEach(function(selector) {
      document.querySelectorAll(selector).forEach(function(element) {
        element.classList.add("jgc-page-bar-source");
      });
    });
  } else {
    markJgcPageBarSources();
  }

  const bar = document.createElement("header");
  bar.id = "jgcPageBar";
  bar.className = "jgc-page-bar" + (adminNav ? " jgc-page-bar--switcher" : "");
  bar.innerHTML = `
    <span class="jgc-page-bar__tile" aria-hidden="true"></span>
    <div class="jgc-page-bar__text">
      <div class="jgc-page-bar__heading" role="heading" aria-level="1">
        <span class="jgc-page-bar__title"></span>
        <button type="button" class="jgc-page-bar__switch" aria-haspopup="true" aria-expanded="false" aria-controls="jgcPageBarMenu"><span></span>${getJgcPageBarIcon("chevron")}</button>
      </div>
      <p class="jgc-page-bar__subtitle"></p>
    </div>
    <button type="button" class="jgc-page-bar__action" hidden></button>
    <nav id="jgcPageBarMenu" class="jgc-page-bar__menu" aria-label="Admin sections" hidden></nav>
    <div class="jgc-page-bar__compact" aria-hidden="true" inert>
      <span class="jgc-page-bar__tile" aria-hidden="true"></span>
      <span class="jgc-page-bar__compact-title"></span>
      <button type="button" class="jgc-page-bar__compact-switch" aria-haspopup="true" aria-expanded="false" aria-controls="jgcPageBarMenu"><span></span>${getJgcPageBarIcon("chevron")}</button>
      <button type="button" class="jgc-page-bar__compact-action" hidden></button>
    </div>
  `;

  if (adminNav) {
    adminNav.after(bar);
  } else {
    // Employee pages: line the bar up with the page's content (the widest visible block inside <main>,
    // or the form panel itself on pages without one) and keep a steady 16px gap above that content.
    globalNav.after(bar);
    bar.classList.add("jgc-page-bar--page");
    const main = document.querySelector("main");
    const shell = main || document.querySelector("body > .container");
    if (shell && window.ResizeObserver) {
      let gapAdded = 0;
      const syncLayout = function() {
        const blocks = main
          ? Array.from(main.children).filter(function(element) {
            const position = getComputedStyle(element).position;
            return !element.classList.contains("jgc-page-bar-source") && element.getClientRects().length && position !== "fixed" && position !== "absolute";
          })
          : [shell];
        const widths = blocks.map(function(element) { return element.getBoundingClientRect().width; }).filter(Boolean);
        bar.style.setProperty("--jgc-page-bar-width", Math.round(widths.length ? Math.max.apply(null, widths) : shell.getBoundingClientRect().width) + "px");

        if (blocks[0]) {
          const naturalGap = blocks[0].getBoundingClientRect().top - bar.getBoundingClientRect().bottom - gapAdded;
          gapAdded = Math.max(0, Math.round(16 - naturalGap));
          bar.style.setProperty("--jgc-page-bar-gap", gapAdded + "px");
        }
      };
      syncLayout();
      new ResizeObserver(syncLayout).observe(shell);
      window.addEventListener("load", syncLayout);
    }
  }
  document.body.classList.add("jgc-has-page-bar");

  const tile = bar.querySelector(".jgc-page-bar__tile");
  const titleText = bar.querySelector(".jgc-page-bar__title");
  const switchButton = bar.querySelector(".jgc-page-bar__switch");
  const subtitle = bar.querySelector(".jgc-page-bar__subtitle");
  const actionButton = bar.querySelector(".jgc-page-bar__action");
  const menu = bar.querySelector(".jgc-page-bar__menu");
  const compact = bar.querySelector(".jgc-page-bar__compact");
  const compactTile = compact.querySelector(".jgc-page-bar__tile");
  const compactTitle = compact.querySelector(".jgc-page-bar__compact-title");
  const compactSwitch = compact.querySelector(".jgc-page-bar__compact-switch");
  const compactAction = compact.querySelector(".jgc-page-bar__compact-action");
  let action = null;
  let menuOpener = switchButton;
  let compactReady = false;

  function render() {
    const sectionKey = onAdminHtml ? getJgcAdminHtmlVisibleSection() : "";
    const config = onAdminHtml
      ? JGC_PAGE_BAR_ADMIN_SECTIONS[sectionKey]
      : getJgcPageBarConfig(page);

    markJgcPageBarDuplicateHeading(config.title, onAdminHtml
      ? document.getElementById(sectionKey + "Section")
      : document.querySelector("main") || document.body);

    const title = getJgcPageBarMirroredText(config.titleFrom) || config.title;
    const subtitleText = getJgcPageBarMirroredText(config.subtitleFrom) || config.subtitle || "";
    tile.setAttribute("data-tone", config.tone);
    tile.innerHTML = getJgcPageBarIcon(config.icon);
    titleText.textContent = title;
    switchButton.querySelector("span").textContent = title;
    switchButton.setAttribute("aria-label", title + ", switch Admin section");
    subtitle.textContent = subtitleText;
    subtitle.hidden = !subtitleText;
    bar.classList.toggle("jgc-page-bar--phone-only", Boolean(config.phoneOnly));

    action = config.action && document.querySelector(config.action.target) ? config.action : null;
    [actionButton, compactAction].forEach(function(button) {
      button.hidden = !action;
      if (action) {
        button.innerHTML = getJgcPageBarIcon("plus") + "<span></span>";
        button.querySelector("span").textContent = action.label;
      }
    });

    compactTile.setAttribute("data-tone", config.tone);
    compactTile.innerHTML = getJgcPageBarIcon(config.icon);
    compactTitle.textContent = title;
    compactSwitch.querySelector("span").textContent = title;
    compactSwitch.setAttribute("aria-label", title + ", switch Admin section");
    if (typeof schedulePlaceCompact === "function" && compactReady) {
      schedulePlaceCompact();
    }
  }

  function runAction() {
    const target = action && document.querySelector(action.target);
    if (!target || target.closest("[hidden]")) {
      return;
    }

    if (target.tagName === "SUMMARY") {
      target.parentElement.open = true;
      target.scrollIntoView({ block: "start", behavior: "smooth" });
      target.focus({ preventScroll: true });
      return;
    }

    target.click();
  }

  actionButton.addEventListener("click", runAction);
  compactAction.addEventListener("click", runAction);

  function buildMenu() {
    const activeSection = getJgcAdminNavigationSection(page, adminNav);
    menu.replaceChildren();

    JGC_ADMIN_NAV_ITEMS.forEach(function(item) {
      if (item.key === "accounting" && JGC_ACCOUNTING_ACCESS_ALLOWED === false) {
        return;
      }

      const section = JGC_PAGE_BAR_ADMIN_SECTIONS[item.key];
      const link = document.createElement("a");
      link.href = item.href;
      link.setAttribute("data-jgc-admin-section", item.key);
      link.innerHTML = '<span class="jgc-page-bar__tile" aria-hidden="true"></span><span></span>';
      link.firstElementChild.setAttribute("data-tone", section.tone);
      link.firstElementChild.innerHTML = getJgcPageBarIcon(section.icon);
      link.lastElementChild.textContent = item.label;

      if (item.key === activeSection) {
        link.setAttribute("aria-current", "page");
        link.insertAdjacentHTML("beforeend", getJgcPageBarIcon("check"));
      }

      if (onAdminHtml && !item.standalone) {
        link.addEventListener("click", function(event) {
          if (typeof window.showTab !== "function") {
            return;
          }

          event.preventDefault();
          toggleMenu(false);
          window.showTab(item.key);
          window.scrollTo({ top: 0 });
        });
      }

      menu.appendChild(link);
    });
  }

  function toggleMenu(force) {
    const open = typeof force === "boolean" ? force : menu.hidden;
    if (open) {
      buildMenu();
      // Opened from the compact bar: drop the menu down from it (the full bar is off screen).
      const fromCompact = menuOpener === compactSwitch;
      bar.classList.toggle("jgc-page-bar--menu-from-compact", fromCompact);
      if (fromCompact) {
        const box = compact.getBoundingClientRect();
        bar.style.setProperty("--jgc-page-bar-menu-top", Math.round(box.bottom + 6) + "px");
        bar.style.setProperty("--jgc-page-bar-menu-left", Math.round(box.left + 10) + "px");
        bar.style.setProperty("--jgc-page-bar-menu-width", Math.round(box.width - 20) + "px");
      }
    }
    menu.hidden = !open;
    switchButton.setAttribute("aria-expanded", open && menuOpener === switchButton ? "true" : "false");
    compactSwitch.setAttribute("aria-expanded", open && menuOpener === compactSwitch ? "true" : "false");
  }

  [switchButton, compactSwitch].forEach(function(button) {
    button.addEventListener("click", function(event) {
      event.stopPropagation();
      if (!menu.hidden && menuOpener !== button) {
        toggleMenu(false);
      }
      menuOpener = button;
      toggleMenu();
    });
  });

  document.addEventListener("click", function(event) {
    if (!menu.hidden && !bar.contains(event.target)) {
      toggleMenu(false);
    }
  });

  document.addEventListener("keydown", function(event) {
    if (event.key === "Escape" && !menu.hidden) {
      toggleMenu(false);
      menuOpener.focus();
    }
  });

  // Compact bar: once the full bar has scrolled away under the top bar (and the Admin tab row on
  // computers), a slim copy with the tile, title, section switcher and action slides in there. It is
  // pinned rather than resizing the real bar, so the page never jumps.
  let compactShown = false;
  let compactFrame = 0;
  function placeCompact() {
    compactFrame = 0;
    let shown = false;
    if (bar.getClientRects().length) {
      const barBox = bar.getBoundingClientRect();
      let top = globalNav ? globalNav.getBoundingClientRect().bottom : 0;
      if (adminNav && adminNav.getClientRects().length) {
        top = Math.max(top, adminNav.getBoundingClientRect().bottom);
      }
      shown = barBox.bottom <= top + 1;
      compact.style.top = Math.round(top) + "px";
      compact.style.left = Math.round(barBox.left) + "px";
      compact.style.width = Math.round(barBox.width) + "px";
    }

    if (shown !== compactShown) {
      compactShown = shown;
      compact.classList.toggle("is-shown", shown);
      compact.inert = !shown;
      compact.setAttribute("aria-hidden", shown ? "false" : "true");
      toggleMenu(false);
    }
  }

  function schedulePlaceCompact() {
    if (!compactFrame) {
      compactFrame = window.requestAnimationFrame(placeCompact);
    }
  }

  window.addEventListener("scroll", schedulePlaceCompact, { passive: true });
  window.addEventListener("resize", schedulePlaceCompact);

  render();
  compactReady = true;
  placeCompact();

  // Page text the bar mirrors can change later (e.g. "Today's Reports", "Edit Daily Site Report").
  if (pageConfig) {
    [pageConfig.titleFrom, pageConfig.subtitleFrom].forEach(function(selector) {
      const source = selector && document.querySelector(selector);
      if (source) {
        new MutationObserver(render).observe(source, { childList: true, characterData: true, subtree: true });
      }
    });
  }

  if (onAdminHtml) {
    const observer = new MutationObserver(render);
    Object.keys(JGC_PAGE_BAR_ADMIN_SECTIONS).forEach(function(key) {
      const section = document.getElementById(key + "Section");
      if (section) {
        observer.observe(section, { attributes: true, attributeFilter: ["hidden"] });
      }
    });
  }
}

// Field Calculator fills the screen, so the floating gear/search/bell can land on its toolbar (phones,
// small laptops). When they would, the calculator gives up a row at the top for them
// (.jgc-calc-controls-room in field-calculator.css). The check is made against the layout without that
// row, so it never flips back and forth.
function activateJgcCalculatorControlsRoom() {
  const workbench = document.querySelector("body.field-calculator-page .calculator-workbench");
  if (!workbench) {
    return;
  }

  const controls = "#jgcAppearanceSettingsButton, .jgc-notification-button, .jgc-admin-search-button";
  function update() {
    document.body.classList.remove("jgc-calc-controls-room");
    const bench = workbench.getBoundingClientRect();
    const covers = Array.from(document.querySelectorAll(controls)).some(function(button) {
      const box = button.getBoundingClientRect();
      return box.width > 0 && box.left < bench.right && box.right > bench.left && box.top < bench.bottom && box.bottom > bench.top;
    });
    document.body.classList.toggle("jgc-calc-controls-room", covers);
  }

  update();
  window.addEventListener("resize", update);
  window.addEventListener("load", update);
  // Search is added a moment later, when its script has loaded.
  new MutationObserver(update).observe(document.body, { childList: true });
}

function activateJgcEnhancements() {
  activateJgcDesignSystemHooks();
  activateGlobalTopNavigation();
  activateJgcPageBar();
  activateJgcPageTiles();
  activateMobileBottomNavigation();
  activateJgcPwaRefresh();
  activateJgcAppearanceSettings();
  activateJgcNotificationBell();
  activateJgcPushOnboarding();
  activateJgcAdminGlobalSearch();
  activateJgcContactsFeature();
  activateJgcPoliciesFeature();
  activatePoliciesAnnouncementsTile();
  activateTimesheetTableContrastFeature();
  activateJgcSafeArea();
  activateJgcCalculatorControlsRoom();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", activateJgcEnhancements);
} else {
  activateJgcEnhancements();
}

function getJgcEstimatorUrl() {
  const script = document.querySelector('script[src*="common.js"]');
  return new URL("estimating/", script ? script.src : document.baseURI).href;
}

// Only admin search calls this; estimator workspace RLS enforces access.
async function loadJgcEstimatorSearchRecords(client) {
  const result = await client.from("estimator_workspaces").select("payload").eq("id", "main").maybeSingle();
  if (result.error) throw new Error("Estimator search could not be loaded.");
  const data = result.data && result.data.payload || {};
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  const quotes = Array.isArray(data.quotes) ? data.quotes : [];
  const clients = Array.isArray(data.clients) ? data.clients : [];
  const clientName = (id) => (clients.find((item) => item.id === id) || {}).name || "";
  const records = jobs.map((job) => ({
    id:job.id, title:[job.jobNumber,job.portalJobName || job.project].filter(Boolean).join(" - "),
    detail:[job.portalCustomer || clientName(job.clientId),job.portalSiteName,job.clientReference,job.projectManager].filter(Boolean).join(" · "),
    href:getJgcEstimatorUrl() + "?view=jobs&job=" + encodeURIComponent(job.jobNumber),
    updated_at:job.portalLastSyncedAt || job.acceptedAt || ""
  }));
  quotes.forEach((quote) => {
    const job = jobs.find((item) => item.quoteId === quote.id || item.id === quote.jobId);
    records.push({ id:quote.id, title:[quote.number,quote.project].filter(Boolean).join(" - "),
      detail:[clientName(quote.clientId),quote.site,quote.reference,quote.customerPo,job && job.jobNumber].filter(Boolean).join(" · "),
      href:getJgcEstimatorUrl() + (job ? "?view=jobs&job=" + encodeURIComponent(job.jobNumber) : "?quote=" + encodeURIComponent(quote.id)),
      updated_at:quote.updatedAt || "" });
  });
  return records;
}
