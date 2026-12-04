(function() {
  "use strict";

  const DB_NAME = "jgc-digital-purchase-orders";
  const DB_VERSION = 2;
  const META_STORE = "meta";
  const LEGACY_DRAFT_STORE = "drafts";
  const LEGACY_RECEIPT_STORE = "receipts";
  const DRAFT_STORE = "drafts_by_account";
  const RECEIPT_STORE = "receipts_by_account";
  const TEMP_BUCKET = "digital-po-temp";
  const EDITABLE_STATUSES = new Set(["draft", "assigned", "opened", "ready_to_submit"]);
  // Weak signal: a PO is saved on this phone before anything is sent, so a slow or dropped connection never
  // loses it. The page stops waiting after SLOW_SEND_MS (the send carries on) and retries while it is open.
  const SLOW_SEND_MS = 20000;
  const RETRY_EVERY_MS = 60000;
  const sendsInFlight = new Map();

  const state = {
    db: null,
    client: null,
    worker: null,
    user: null,
    storageAccountId: "",
    profile: null,
    deviceToken: "",
    deviceContext: null,
    jobs: [],
    workers: [],
    jobNotes: {
      lists: [],
      items: [],
      cached_at: ""
    },
    jobNotesLoading: false,
    jobNotesError: "",
    jobNotesExpanded: false,
    jobNotesMatchKey: "",
    serverRecords: [],
    drafts: [],
    activeId: "",
    listTab: "drafts",
    handoffRecordIds: new Set(),
    pendingReceipt: null,
    receiptPreviewUrl: "",
    syncing: false,
    formLocked: false,
    initialized: false,
    paper: null
  };

  const elements = {};

  function byId(id) {
    return document.getElementById(id);
  }

  function escapeText(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function clone(value) {
    return value ? JSON.parse(JSON.stringify(value)) : value;
  }

  function localDateValue() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Toronto",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date());
    const values = {};
    parts.forEach((part) => { values[part.type] = part.value; });
    return values.year + "-" + values.month + "-" + values.day;
  }

  function formatDate(value) {
    if (!value) {
      return "";
    }
    const parts = String(value).split("-").map(Number);
    if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) {
      return String(value);
    }
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12)));
  }

  function formatDateTime(value) {
    if (!value) {
      return "";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return String(value);
    }
    return new Intl.DateTimeFormat("en-CA", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "America/Toronto"
    }).format(date);
  }

  function formatPoNumber(value) {
    if (window.JgcPurchaseOrderPdf) {
      return window.JgcPurchaseOrderPdf.formatPoNumber(value);
    }
    return value ? "PO-" + String(value).replace(/^PO-/i, "") : "PO-PENDING";
  }

  function statusLabel(value) {
    const labels = {
      draft: "Draft",
      assigned: "Assigned",
      opened: "Opened",
      ready_to_submit: "Ready to Submit",
      submitted: "Submitted",
      partially_received: "Partially Received",
      fully_received: "Fully Received",
      closed: "Closed",
      cancelled: "Cancelled",
      pending: "Email Pending",
      sending: "Email Sending",
      emailed: "Emailed",
      failed: "Email Failed",
      not_ready: "Not Submitted",
      pending_sync: "Pending Sync",
      offline_draft: "Offline Draft"
    };
    return labels[value] || String(value || "Draft").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function badgeClass(tone) {
    const sharedTone = {
      green: "jgc-badge--success",
      warning: "jgc-badge--warning",
      danger: "jgc-badge--danger",
      info: "jgc-badge--info"
    }[tone] || "";
    return ["po-badge", "jgc-badge", tone || "", sharedTone].filter(Boolean).join(" ");
  }

  function showNotice(message, kind) {
    elements.notice.textContent = message || "";
    elements.notice.className = [
      "po-notice",
      "jgc-notice",
      kind || "",
      kind === "warning" ? "jgc-notice--warning" : "",
      kind === "error" ? "jgc-notice--danger" : ""
    ].filter(Boolean).join(" ");
    elements.notice.hidden = !message;
    elements.notice.setAttribute("role", kind === "error" ? "alert" : "status");
    elements.notice.setAttribute("aria-live", kind === "error" ? "assertive" : "polite");
    elements.notice.removeAttribute("tabindex");
  }

  function showSubmitError(error) {
    const message = error && error.message ? error.message : "PO could not be submitted.";
    showNotice("PO SUBMISSION FAILED: " + message, "error");
    elements.notice.classList.add("po-submit-error");
    elements.notice.setAttribute("tabindex", "-1");
    requestAnimationFrame(() => {
      elements.notice.scrollIntoView({ behavior: "smooth", block: "start" });
      elements.notice.focus({ preventScroll: true });
    });
  }

  // A dropped or too-weak connection, as opposed to the server refusing the PO.
  function isConnectionProblem(error) {
    if (navigator.onLine === false) return true;
    if (!error) return false;
    if (error.status === 0 || error.name === "AbortError" || error.name === "TimeoutError") return true;
    const text = String(error.message || error).toLowerCase();
    return /failed to fetch|load failed|networkerror|network request failed|network connection was lost|appears to be offline|timed out|lost its internet connection|tus: failed.*(progressevent|response code: n\/a)/.test(text);
  }

  function isLockedSaveError(error) {
    const message = String(error?.message || "");
    return error?.code === "PO_LOCKED" || /^(?:This PO is locked\b|This PO is already submitted or locked\b|This PO is no longer pending submission\b|This purchase order can no longer be changed\b)/i.test(message);
  }

  function lockedSaveError() {
    return Object.assign(new Error("This PO is locked. Ask an admin to reopen it before editing."), { code: "PO_LOCKED" });
  }

  // The PO is already on this phone: say so calmly instead of "failed".
  function showWaitingToSend(draft, submitting) {
    showNotice(formatPoNumber(draft.po.po_number) + " is saved on this phone. The signal is too weak to "
      + (submitting ? "submit" : "sync") + " it right now; it will send automatically. Keep this page open, or open Purchase Orders again later.", "warning");
  }

  function wait(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function showPurchaseOrderList(tab) {
    state.listTab = tab;
    document.querySelectorAll("[data-po-list-tab]").forEach((button) => {
      button.classList.toggle("active", button.dataset.poListTab === state.listTab);
      button.classList.toggle("secondary", button.dataset.poListTab !== state.listTab);
    });
    closeForm();
  }

  async function uploadPoStorageFile(path, file, options) {
    const config = options || {};
    const label = config.label || "purchase order file";
    return uploadJgcFile({
      client: state.client,
      bucket: TEMP_BUCKET,
      path,
      file,
      input: config.input || null,
      upsert: config.upsert !== false,
      contentType: config.contentType || file.type || "application/octet-stream",
      cacheControl: "0",
      retry: config.retry || null,
      onProgress: function(bytesUploaded, bytesTotal, percent) {
        showNotice("Uploading " + label + "... " + Math.round(percent) + "%");
      }
    });
  }

  function updateIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
      window.lucide.createIcons();
    }
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("IndexedDB request failed."));
    });
  }

  function transactionToPromise(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed."));
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction was cancelled."));
    });
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(DRAFT_STORE)) {
          const drafts = db.createObjectStore(DRAFT_STORE, { keyPath: ["owner_profile_id", "id"] });
          drafts.createIndex("updated_local_at", "updated_local_at");
          drafts.createIndex("owner_profile_id", "owner_profile_id");
        }
        if (!db.objectStoreNames.contains(RECEIPT_STORE)) {
          db.createObjectStore(RECEIPT_STORE, { keyPath: ["owner_profile_id", "po_id"] }).createIndex("owner_profile_id", "owner_profile_id");
        }
        // Copy only records with a known creator. Retain the old stores, including orphaned
        // receipts, so an upgrade never discards another employee's unsent work.
        if (db.objectStoreNames.contains(LEGACY_DRAFT_STORE)) {
          const legacy = request.transaction.objectStore(LEGACY_DRAFT_STORE);
          const cursor = legacy.openCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return;
            const owner = entry.value.po && entry.value.po.creator_profile_id;
            if (owner) request.transaction.objectStore(DRAFT_STORE).put(Object.assign({}, entry.value, { owner_profile_id: owner }));
            entry.continue();
          };
          if (db.objectStoreNames.contains(LEGACY_RECEIPT_STORE)) {
            const receipts = request.transaction.objectStore(LEGACY_RECEIPT_STORE).openCursor();
            receipts.onsuccess = () => {
              const entry = receipts.result;
              if (!entry) return;
              const receipt = entry.value;
              const draft = legacy.get(receipt.po_id);
              draft.onsuccess = () => {
                const owner = draft.result && draft.result.po && draft.result.po.creator_profile_id;
                if (owner) request.transaction.objectStore(RECEIPT_STORE).put(Object.assign({}, receipt, { owner_profile_id: owner }));
              };
              entry.continue();
            };
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Offline PO storage could not be opened."));
    });
  }

  function offlineAccountId() {
    if (!state.user || !state.storageAccountId || state.user.id !== state.storageAccountId) {
      throw new Error("Your account changed. Reopen Purchase Orders before continuing.");
    }
    return state.storageAccountId;
  }

  function isAccountStore(storeName) {
    return storeName === DRAFT_STORE || storeName === RECEIPT_STORE;
  }

  async function idbGet(storeName, key) {
    const owner = offlineAccountId();
    const transaction = state.db.transaction(storeName, "readonly");
    let value = await requestToPromise(transaction.objectStore(storeName).get(isAccountStore(storeName) ? [owner, key] : key));
    if (owner !== offlineAccountId()) throw new Error("Account changed while reading offline work.");
    if (storeName === RECEIPT_STORE && !value && state.db.objectStoreNames.contains(LEGACY_RECEIPT_STORE)) {
      // A receipt without a legacy draft is recovered only after its own PO was loaded
      // for this account. Another employee's exact-number handoff never reads their receipt.
      const record = getServerRecord(key);
      if (record && record.creator_profile_id === owner) {
        value = await requestToPromise(state.db.transaction(LEGACY_RECEIPT_STORE, "readonly").objectStore(LEGACY_RECEIPT_STORE).get(key));
        if (value) await idbPut(RECEIPT_STORE, Object.assign({}, value, { owner_profile_id: owner }));
      }
    }
    if (owner !== offlineAccountId()) throw new Error("Account changed while reading offline work.");
    return value;
  }

  async function idbGetAll(storeName) {
    const owner = offlineAccountId();
    const transaction = state.db.transaction(storeName, "readonly");
    const store = transaction.objectStore(storeName);
    const values = await requestToPromise(isAccountStore(storeName) ? store.index("owner_profile_id").getAll(owner) : store.getAll());
    if (owner !== offlineAccountId()) throw new Error("Account changed while reading offline work.");
    return values;
  }

  async function idbPut(storeName, value) {
    const owner = offlineAccountId();
    if (isAccountStore(storeName)) {
      if (value.owner_profile_id && value.owner_profile_id !== owner) throw new Error("This offline record belongs to another account.");
      if (storeName === DRAFT_STORE && value.po && value.po.creator_profile_id !== owner && !isAdmin()) throw new Error("This draft belongs to another employee.");
      value.owner_profile_id = owner;
    }
    const transaction = state.db.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(value);
    await transactionToPromise(transaction);
    return value;
  }

  async function idbDelete(storeName, key) {
    const owner = offlineAccountId();
    const transaction = state.db.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).delete(isAccountStore(storeName) ? [owner, key] : key);
    await transactionToPromise(transaction);
  }

  async function getMeta(key, fallback) {
    const record = await idbGet(META_STORE, key);
    return record ? record.value : fallback;
  }

  async function setMeta(key, value) {
    await idbPut(META_STORE, { key, value });
    return value;
  }

  async function getOrCreateDeviceToken() {
    let token = await getMeta("device_token", "");
    if (!token) {
      token = crypto.randomUUID();
      await setMeta("device_token", token);
    }
    return token;
  }

  function cacheKeyForUser(name) {
    const id = state.user && state.user.id ? state.user.id : "anonymous";
    return name + ":" + id;
  }

  async function loadOfflineState() {
    state.profile = await getMeta(cacheKeyForUser("profile"), null);
    state.jobs = await getMeta("cache:jobs", []);
    state.workers = await getMeta("cache:po-workers", []);
    const cachedJobNotes = await getMeta(cacheKeyForUser("po_job_notes"), {
      lists: [],
      items: [],
      cached_at: ""
    });
    state.jobNotes = cachedJobNotes
      && Array.isArray(cachedJobNotes.lists)
      && Array.isArray(cachedJobNotes.items)
      ? cachedJobNotes
      : { lists: [], items: [], cached_at: "" };
    state.deviceContext = await getMeta(cacheKeyForUser("device_context"), null);
    state.serverRecords = await getMeta(cacheKeyForUser("server_records"), []);
    state.drafts = await idbGetAll(DRAFT_STORE);
  }

  function mergeDeviceContext(serverContext) {
    if (!serverContext || !serverContext.registered) {
      return serverContext;
    }
    const local = state.deviceContext && state.deviceContext.device_id === serverContext.device_id
      ? state.deviceContext
      : null;
    const localBlocks = new Map(((local && local.blocks) || []).map((block) => [block.id, block]));
    serverContext.blocks = (serverContext.blocks || []).map((block) => {
      const cached = localBlocks.get(block.id);
      const nextNumber = Math.max(Number(block.next_number || block.range_start), Number(cached && cached.next_number || 0));
      return Object.assign({}, block, {
        next_number: nextNumber,
        remaining: Math.max(Number(block.range_end) - nextNumber + 1, 0)
      });
    });
    return serverContext;
  }

  async function loadProfileOnline() {
    const result = await state.client
      .from("profiles")
      .select("id,email,display_name,worker_key,role,account_status,can_create_digital_pos")
      .eq("id", state.user.id)
      .single();
    if (result.error) {
      throw result.error;
    }
    state.profile = result.data;
    await setMeta(cacheKeyForUser("profile"), state.profile);
    renderIdentity();
  }

  function renderIdentity() {
    elements.currentUser.textContent = "Signed in as: " + (state.profile && state.profile.display_name || state.worker.display || state.worker.key || "");
  }

  async function loadReferencesOnline() {
    state.jobNotesLoading = true;
    state.jobNotesError = "";
    renderJobNotesPanel();
    const results = await Promise.all([
      state.client.from("jobs").select("id,customer,job_number,job_name,job_type,site_name,address,document_link,document_link_label,active").eq("active", true).order("job_number"),
      state.client.from("work_order_labour_workers").select("id,profile_id,display_name,worker_key,approved").eq("approved", true).order("display_name"),
      state.client.from("job_lists")
        .select("id,job_id,job_number,job_name,title,status,updated_at")
        .eq("status", "open")
        .is("deleted_at", null)
        .order("updated_at", { ascending: false }),
      state.client.from("job_list_items")
        .select("id,list_id,item_text,quantity,position,completed,updated_at")
        .eq("completed", false)
        .order("position")
    ]);

    if (!results[0].error) {
      state.jobs = results[0].data || [];
      await setMeta("cache:jobs", state.jobs);
    }
    if (!results[1].error) {
      state.workers = (results[1].data || []).filter((worker) => worker.profile_id);
      await setMeta("cache:po-workers", state.workers);
    }
    if (!results[2].error && !results[3].error) {
      const lists = results[2].data || [];
      const visibleListIds = new Set(lists.map((list) => String(list.id)));
      state.jobNotes = {
        lists,
        items: (results[3].data || []).filter((item) => visibleListIds.has(String(item.list_id))),
        cached_at: new Date().toISOString()
      };
      await setMeta(cacheKeyForUser("po_job_notes"), state.jobNotes);
    } else {
      const errors = [results[2].error, results[3].error].filter(Boolean);
      state.jobNotesError = errors.map((error) => error.message || "Job Notes could not be loaded.").join(" ");
    }
    state.jobNotesLoading = false;
    renderJobNotesPanel();
  }

  async function refreshDeviceContext() {
    if (!navigator.onLine || !state.profile || !state.profile.can_create_digital_pos) {
      renderDeviceState();
      return;
    }
    const result = await state.client.rpc("digital_po_get_device_context", {
      p_device_token: state.deviceToken
    });
    if (result.error) {
      throw result.error;
    }
    state.deviceContext = mergeDeviceContext(result.data);
    await setMeta(cacheKeyForUser("device_context"), state.deviceContext);
    renderDeviceState();
  }

  async function registerDevice() {
    if (!navigator.onLine) {
      showNotice("Connect to the internet to register this device.", "warning");
      return;
    }
    elements.registerDeviceButton.disabled = true;
    try {
      const label = [navigator.platform || "Portal", navigator.userAgent.includes("Mobile") ? "mobile" : "computer"].join(" - ");
      const result = await state.client.rpc("digital_po_register_device", {
        p_device_token: state.deviceToken,
        p_device_label: label
      });
      if (result.error) {
        throw result.error;
      }
      await refreshDeviceContext();
      showNotice(result.data && result.data.status === "pending"
        ? "This device is awaiting an admin number block."
        : "This PO device is registered and ready to refresh.", result.data && result.data.status === "pending" ? "warning" : "success");
    } catch (error) {
      showNotice(error.message || "Device registration failed.", "error");
    } finally {
      elements.registerDeviceButton.disabled = false;
    }
  }

  function deviceCanCreate() {
    const context = state.deviceContext;
    if (!state.profile || !state.profile.can_create_digital_pos || !context || !context.registered) {
      return false;
    }
    if (context.device_status !== "active" || !context.lease_expires_at || new Date(context.lease_expires_at) <= new Date()) {
      return false;
    }
    return (context.blocks || []).some((block) =>
      block.status === "active" && Number(block.next_number) <= Number(block.range_end)
    );
  }

  function renderDeviceState() {
    const profileCanCreate = Boolean(state.profile && state.profile.can_create_digital_pos);
    const context = state.deviceContext;
    elements.newButton.disabled = !deviceCanCreate();
    elements.devicePanel.hidden = true;
    elements.rangeBadge.hidden = true;

    if (!profileCanCreate) {
      return;
    }

    if (!context || !context.registered) {
      elements.devicePanel.hidden = false;
      elements.deviceTitle.textContent = "Register this PO device";
      elements.deviceMessage.textContent = "An admin will assign its PO number block after registration.";
      elements.registerDeviceButton.hidden = false;
      return;
    }

    if (context.device_status === "pending") {
      elements.devicePanel.hidden = false;
      elements.deviceTitle.textContent = "Device approval pending";
      elements.deviceMessage.textContent = "Waiting for an admin to assign a PO number block.";
      elements.registerDeviceButton.hidden = true;
      return;
    }

    if (context.device_status === "revoked") {
      elements.devicePanel.hidden = false;
      elements.deviceTitle.textContent = "PO device revoked";
      elements.deviceMessage.textContent = "This device cannot issue new PO numbers.";
      elements.registerDeviceButton.hidden = true;
      return;
    }

    const leaseExpired = !context.lease_expires_at || new Date(context.lease_expires_at) <= new Date();
    const remaining = (context.blocks || []).reduce((total, block) => total + Math.max(Number(block.range_end) - Number(block.next_number) + 1, 0), 0);
    elements.rangeBadge.hidden = false;
    elements.rangeBadge.textContent = remaining + " PO number" + (remaining === 1 ? "" : "s") + " available";
    elements.rangeBadge.className = badgeClass(remaining <= 25 ? "warning" : "green");

    if (leaseExpired || remaining === 0) {
      elements.devicePanel.hidden = false;
      elements.deviceTitle.textContent = leaseExpired ? "Offline authorization expired" : "PO number block exhausted";
      elements.deviceMessage.textContent = leaseExpired
        ? "Connect and refresh this device before issuing another PO."
        : "An admin must assign another PO number block.";
      elements.registerDeviceButton.hidden = true;
    }
  }

  async function loadServerRecords(id) {
    if (!navigator.onLine) {
      return;
    }
    const query = state.client.from("digital_purchase_orders").select("*");
    const poResult = id ? await query.eq("id", id).limit(1)
      : await query.order("created_at", { ascending: false }).limit(500);
    if (poResult.error) {
      throw poResult.error;
    }

    const records = poResult.data || [];
    if (id && !records.some(record => record.id === id)) return;
    const ids = records.map((record) => record.id);
    let items = [];
    if (ids.length) {
      const itemResult = await state.client
        .from("digital_po_items")
        .select("*")
        .in("po_id", ids)
        .order("sort_order");
      if (itemResult.error) {
        throw itemResult.error;
      }
      items = itemResult.data || [];
    }

    const loaded = records.map((record) => Object.assign({}, record, {
      items: items.filter((item) => item.po_id === record.id)
    }));
    state.serverRecords = id ? [...loaded, ...state.serverRecords.filter(record => record.id !== id)] : loaded;
    await setMeta(cacheKeyForUser("server_records"), state.serverRecords);

    for (const record of loaded) {
      const draft = getDraft(record.id);
      if (record.receipt_status === "deleted" && !draft?.dirty && !draft?.save_blocked) {
        await idbDelete(RECEIPT_STORE, record.id).catch(() => {});
      }
    }
  }

  function getDraft(id) {
    const owner = offlineAccountId();
    return state.drafts.find((draft) => draft.id === id && draft.owner_profile_id === owner) || null;
  }

  function getServerRecord(id) {
    return state.serverRecords.find((record) => record.id === id) || null;
  }

  function getCombinedRecords() {
    const records = new Map();
    state.serverRecords.forEach((record) => records.set(record.id, {
      id: record.id,
      po: record,
      items: record.items || [],
      dirty: false,
      pending_submit: false,
      pending_cancel: false,
      source: "server"
    }));
    state.drafts.filter((draft) => draft.owner_profile_id === offlineAccountId()).forEach((draft) => {
      const server = records.get(draft.id);
      if (draft.dirty || draft.pending_submit || draft.pending_cancel || !server) {
        records.set(draft.id, Object.assign({}, draft, { source: "local" }));
      }
    });
    return Array.from(records.values()).sort((a, b) => {
      const aTime = new Date(a.po.updated_at || a.updated_local_at || a.po.client_created_at || 0).getTime();
      const bTime = new Date(b.po.updated_at || b.updated_local_at || b.po.client_created_at || 0).getTime();
      return bTime - aTime;
    });
  }

  function compositeStatus(record) {
    if (record.pending_cancel) {
      return "pending_sync";
    }
    if (record.pending_submit || record.dirty) {
      return navigator.onLine ? "pending_sync" : "offline_draft";
    }
    if (record.save_blocked) return "locked";
    if (record.po.email_status === "failed" || record.po.email_status === "emailed") {
      return record.po.email_status;
    }
    return record.po.workflow_status || "draft";
  }

  function renderList() {
    const search = elements.search.value.trim().toLowerCase();
    const status = elements.statusFilter.value;
    const profileId = state.user && state.user.id;
    const records = getCombinedRecords().filter((record) => {
      const po = record.po;
      const currentStatus = compositeStatus(record);
      const isDraft = ["draft", "assigned", "opened", "ready_to_submit"].includes(po.workflow_status) && !record.pending_submit;
      const isPendingSubmission = record.pending_submit || (po.workflow_status === "submitted" && ["not_ready", "pending", "sending"].includes(po.email_status));
      const isCancelled = po.workflow_status === "cancelled" || record.pending_cancel;
      const isSubmitted = !isCancelled && !isPendingSubmission && ["submitted", "partially_received", "fully_received", "closed"].includes(po.workflow_status);
      const inTab = po.creator_profile_id === profileId && (state.listTab === "drafts" ? isDraft
        : state.listTab === "pending" ? isPendingSubmission
          : state.listTab === "submitted" ? isSubmitted
            : state.listTab === "cancelled" ? isCancelled
              : false);
      const haystack = [
        formatPoNumber(po.po_number),
        po.supplier_name,
        po.job_number,
        po.job_name,
        po.creator_name,
        po.last_edited_by_name,
        currentStatus
      ].join(" ").toLowerCase();
      return inTab && (!search || haystack.includes(search)) && (!status || currentStatus === status || po.workflow_status === status);
    });

    if (!records.length) {
      elements.list.innerHTML = '<div class="po-list-empty">No purchase orders found.</div>';
      return;
    }

    elements.list.innerHTML = records.map((record) => {
      const po = record.po;
      const currentStatus = compositeStatus(record);
      const cssClass = po.workflow_status === "cancelled" ? "cancelled" : (record.dirty || record.pending_submit ? "pending" : "");
      const itemCount = (record.items || []).length;
      const canCancelFromList = po.creator_profile_id === profileId
        && ["submitted", "emailed", "partially_received", "fully_received"].includes(po.workflow_status);
      return `
        <article class="po-record jgc-card ${cssClass}">
          <div class="po-record-header">
            <div>
              <div class="po-record-number">${escapeText(formatPoNumber(po.po_number))}</div>
              <div class="po-record-title">${escapeText(po.supplier_name || "Supplier not entered")}</div>
            </div>
            <span class="${badgeClass(currentStatus === "failed" || currentStatus === "cancelled" ? "danger" : (currentStatus === "pending_sync" || currentStatus === "offline_draft" ? "warning" : "green"))}">${escapeText(statusLabel(currentStatus))}</span>
          </div>
          <div class="po-record-meta">
            <span><strong>Job:</strong> ${escapeText([po.job_number, po.job_name].filter(Boolean).join(" - "))}</span>
            <span><strong>Date:</strong> ${escapeText(formatDate(po.order_date))}</span>
            <span><strong>Created by:</strong> ${escapeText(po.creator_name || "")}</span>
            ${po.last_edited_by_name ? `<span><strong>Last edited by:</strong> ${escapeText(po.last_edited_by_name)}</span>` : ""}
            <span><strong>Materials:</strong> ${itemCount} ${po.receipt_attached ? " | Receipt attached" : ""}</span>
          </div>
          <div class="po-record-actions jgc-actions">
            <button class="jgc-button" type="button" data-po-open="${escapeText(record.id)}"><i data-lucide="folder-open"></i> Open</button>
            <button type="button" class="secondary jgc-button jgc-button--secondary" data-po-pdf="${escapeText(record.id)}"><i data-lucide="file-text"></i> PDF</button>
            ${canCancelFromList ? `<button type="button" class="danger jgc-button jgc-button--danger" data-po-cancel="${escapeText(record.id)}">Cancel</button>` : ""}
          </div>
        </article>
      `;
    }).join("");
    updateIcons();
  }

  function renderReferenceOptions() {
    const selectedJob = state.jobs.find((job) => String(job.id) === String(elements.job.value || ""));
    if (selectedJob) {
      elements.jobSearch.value = getJgcEmployeeJobLabel(selectedJob);
    }
    renderJobOptions(elements.jobSearch.value);
    syncJobLock();
  }

  // A picked job locks the box and the X is the only way to remove it, as on Work Orders and Timesheet.
  function syncJobLock() {
    const picked = Boolean(elements.job.value);
    elements.jobPicker.classList.toggle("is-selected", picked);
    elements.jobSearch.readOnly = picked;
    if (picked) {
      closeJobOptions();
    }
  }

  function clearSelectedJob() {
    selectJob("");
    elements.jobSearch.focus();
    openJobOptions();
  }

  function getJobDisplay(job) {
    return [job && job.job_number, job && job.job_name].filter(Boolean).join(" - ");
  }

  function getMatchingJobs(searchValue) {
    const terms = String(searchValue || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) {
      return state.jobs.slice(0, 80);
    }

    return state.jobs.filter((job) => {
      const haystack = getJgcJobSearchText(job);
      return terms.every((term) => haystack.includes(term));
    }).slice(0, 80);
  }

  // The shared job dropdown rows (jgc-design-system.css), also used by Work Orders and Timesheet.
  function renderJobOptions(searchValue) {
    const matches = getMatchingJobs(searchValue);
    elements.jobOptions.innerHTML = matches.length
      ? matches.map((job) => getJgcJobOptionHtml(job, `data-po-job-id="${escapeText(job.id)}"`)).join("")
      : '<div class="jgc-job-dropdown__empty">No matching listed jobs. Use Manual Entry.</div>';
  }

  function openJobOptions() {
    if (elements.jobSearch.disabled || elements.jobSearch.readOnly) {
      return;
    }
    renderJobOptions(elements.jobSearch.value);
    elements.jobOptions.hidden = false;
    elements.jobOptions.classList.add("open");
    elements.jobSearch.setAttribute("aria-expanded", "true");
  }

  function closeJobOptions() {
    elements.jobOptions.hidden = true;
    elements.jobOptions.classList.remove("open");
    elements.jobSearch.setAttribute("aria-expanded", "false");
  }

  function selectJob(jobId, options) {
    const settings = options || {};
    const job = state.jobs.find((item) => String(item.id) === String(jobId || ""));
    elements.job.value = job ? String(job.id) : "";
    elements.jobSearch.value = job ? getJgcEmployeeJobLabel(job) : "";

    if (job && settings.clearManual !== false) {
      elements.manualJobNumber.value = "";
      elements.manualJobName.value = "";
    }

    closeJobOptions();
    syncJobLock();
    renderJobNotesPanel();
    state.paper?.refresh();
  }

  function handleJobSearchInput() {
    if (elements.job.value) {
      return;
    }
    openJobOptions();
    renderJobNotesPanel();
  }

  function hasManualJobEntry() {
    return Boolean(elements.manualJobNumber.value.trim() || elements.manualJobName.value.trim());
  }

  function validateJobEntry() {
    if (elements.job.value) {
      return true;
    }
    return Boolean(elements.manualJobName.value.trim());
  }

  function normalizeJobReference(value) {
    return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  }

  function getCurrentPoJobReference() {
    const selectedJob = state.jobs.find((job) => String(job.id) === String(elements.job.value || ""));
    if (selectedJob) {
      return {
        key: "id:" + String(selectedJob.id),
        id: String(selectedJob.id),
        number: normalizeJobReference(selectedJob.job_number),
        name: normalizeJobReference(selectedJob.job_name),
        label: getJobDisplay(selectedJob)
      };
    }

    const number = normalizeJobReference(elements.manualJobNumber.value);
    const name = normalizeJobReference(elements.manualJobName.value);
    if (!number && !name) {
      return null;
    }

    return {
      key: number ? "number:" + number : "name:" + name,
      id: "",
      number,
      name,
      label: [elements.manualJobNumber.value.trim(), elements.manualJobName.value.trim()].filter(Boolean).join(" - ")
    };
  }

  function getMatchingJobNotes() {
    const reference = getCurrentPoJobReference();
    if (!reference) {
      return { reference: null, lists: [], itemsByList: new Map(), itemCount: 0, ambiguous: false };
    }

    const openLists = ((state.jobNotes && state.jobNotes.lists) || []).filter((list) => {
      return !list.status || list.status === "open";
    });
    let lists = [];
    let ambiguous = false;

    if (reference.id) {
      lists = openLists.filter((list) => {
        const listJobId = String(list.job_id || "");
        if (listJobId) {
          return listJobId === reference.id;
        }
        return reference.number && normalizeJobReference(list.job_number) === reference.number;
      });
    } else if (reference.number) {
      lists = openLists.filter((list) => normalizeJobReference(list.job_number) === reference.number);
    } else if (reference.name) {
      const namedLists = openLists.filter((list) => normalizeJobReference(list.job_name) === reference.name);
      const distinctJobs = new Set(namedLists.map((list) => {
        return normalizeJobReference(list.job_number) || String(list.job_id || "") || reference.name;
      }));
      ambiguous = distinctJobs.size > 1;
      lists = ambiguous ? [] : namedLists;
    }

    const listIds = new Set(lists.map((list) => String(list.id)));
    const itemsByList = new Map();
    ((state.jobNotes && state.jobNotes.items) || []).forEach((item) => {
      if (item.completed || !listIds.has(String(item.list_id))) {
        return;
      }
      const key = String(item.list_id);
      if (!itemsByList.has(key)) {
        itemsByList.set(key, []);
      }
      itemsByList.get(key).push(item);
    });
    itemsByList.forEach((items) => {
      items.sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
    });

    const itemCount = Array.from(itemsByList.values()).reduce((total, items) => total + items.length, 0);
    return { reference, lists, itemsByList, itemCount, ambiguous };
  }

  function getAddedJobNoteState() {
    const sourceIds = new Set();
    const descriptions = new Set();
    if (!elements.materialList) {
      return { sourceIds, descriptions };
    }

    elements.materialList.querySelectorAll(".po-material-tile").forEach((row) => {
      if (row.dataset.jobNoteItemId) {
        sourceIds.add(String(row.dataset.jobNoteItemId));
      }
      const description = row.querySelector('[data-item-field="description"]');
      const normalized = normalizeJobReference(description && description.value);
      if (normalized) {
        descriptions.add(normalized);
      }
    });
    return { sourceIds, descriptions };
  }

  function formatJobNotesCacheTime(value) {
    if (!value) {
      return "";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Toronto",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    }).format(date);
  }

  function renderJobNotesPanel() {
    if (!elements.jobNotesPanel || !elements.jobNotesSummary || !elements.jobNotesList) {
      return;
    }

    const match = getMatchingJobNotes();
    if (!match.reference) {
      state.jobNotesMatchKey = "";
      state.jobNotesExpanded = false;
      elements.jobNotesPanel.hidden = true;
      return;
    }

    if (state.jobNotesMatchKey !== match.reference.key) {
      state.jobNotesMatchKey = match.reference.key;
      state.jobNotesExpanded = false;
    }

    elements.jobNotesPanel.hidden = false;
    elements.jobNotesToggle.setAttribute("aria-expanded", String(state.jobNotesExpanded));
    elements.jobNotesBody.hidden = !state.jobNotesExpanded;
    elements.jobNotesStatus.textContent = "";

    if (state.jobNotesLoading) {
      elements.jobNotesSummary.textContent = "Loading notes for " + (match.reference.label || "this job") + "...";
    } else if (match.ambiguous) {
      elements.jobNotesSummary.textContent = "More than one job has this name. Enter its job number to match notes.";
    } else if (!match.lists.length) {
      elements.jobNotesSummary.textContent = "No open Job Notes found for " + (match.reference.label || "this job") + ".";
    } else {
      const listLabel = match.lists.length + " open note" + (match.lists.length === 1 ? "" : "s");
      const itemLabel = match.itemCount + " unchecked item" + (match.itemCount === 1 ? "" : "s");
      elements.jobNotesSummary.textContent = listLabel + " | " + itemLabel;
    }

    if (match.ambiguous) {
      elements.jobNotesStatus.textContent = "Use the manual job number so the correct job notes can be shown.";
      elements.jobNotesList.innerHTML = "";
      updateIcons();
      return;
    }

    const hasCachedNotes = Boolean((state.jobNotes.lists || []).length || (state.jobNotes.items || []).length);
    if (state.jobNotesError && hasCachedNotes) {
      elements.jobNotesStatus.textContent = "Live Job Notes could not be refreshed. Showing the saved copy.";
    } else if (state.jobNotesError) {
      elements.jobNotesStatus.textContent = "Job Notes could not be loaded. The PO can still be completed.";
    } else if (!navigator.onLine && hasCachedNotes) {
      const cachedAt = formatJobNotesCacheTime(state.jobNotes.cached_at);
      elements.jobNotesStatus.textContent = "Offline copy" + (cachedAt ? " saved " + cachedAt : "") + ".";
    } else if (!navigator.onLine) {
      elements.jobNotesStatus.textContent = "Connect once to load Job Notes for offline use.";
    } else if (match.lists.length && !match.itemCount) {
      elements.jobNotesStatus.textContent = "Every item on these notes has already been checked off.";
    } else {
      elements.jobNotesStatus.textContent = "Add only the material or equipment entries needed on this PO.";
    }

    const added = getAddedJobNoteState();
    elements.jobNotesList.innerHTML = match.lists.map((list) => {
      const items = match.itemsByList.get(String(list.id)) || [];
      if (!items.length) {
        return "";
      }
      return `
        <section class="po-job-note-group" aria-label="${escapeText(list.title || "Job note")}">
          <div class="po-job-note-heading">
            <strong>${escapeText(list.title || "Untitled note")}</strong>
            <span>${items.length} item${items.length === 1 ? "" : "s"}</span>
          </div>
          <div class="po-job-note-items">
            ${items.map((item) => {
              const alreadyAdded = added.sourceIds.has(String(item.id))
                || added.descriptions.has(normalizeJobReference(item.item_text));
              const disabled = alreadyAdded || state.formLocked;
              return `
                <div class="po-job-note-item">
                  <span class="po-job-note-item-copy">${escapeText(item.item_text || "")}${item.quantity !== null && item.quantity !== undefined && String(item.quantity) !== "" ? `<span class="po-job-note-quantity">Qty ${escapeText(item.quantity)}</span>` : ""}</span>
                  <button class="${alreadyAdded ? "secondary jgc-button jgc-button--secondary" : "jgc-button"}" type="button"
                    data-po-job-note-add="${escapeText(item.id)}" ${disabled ? "disabled" : ""}>
                    <i data-lucide="${alreadyAdded ? "check" : "plus"}"></i>
                    ${alreadyAdded ? "On PO" : "Add to PO"}
                  </button>
                </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    }).join("");
    updateIcons();
  }

  function addJobNoteItemToPo(itemId) {
    if (state.formLocked) {
      return;
    }
    const item = ((state.jobNotes && state.jobNotes.items) || []).find((candidate) => String(candidate.id) === String(itemId));
    if (!item || !String(item.item_text || "").trim()) {
      return;
    }

    const normalizedDescription = normalizeJobReference(item.item_text);
    const rows = Array.from(elements.materialList.querySelectorAll(".po-material-tile"));
    const existing = rows.find((row) => {
      const description = row.querySelector('[data-item-field="description"]');
      return String(row.dataset.jobNoteItemId || "") === String(item.id)
        || normalizeJobReference(description && description.value) === normalizedDescription;
    });
    if (existing) {
      existing.scrollIntoView({ block: "nearest", behavior: "smooth" });
      renderJobNotesPanel();
      return;
    }

    let targetRow = rows.find((row) => {
      const quantity = row.querySelector('[data-item-field="quantity_ordered"]');
      const description = row.querySelector('[data-item-field="description"]');
      return !String(quantity && quantity.value || "").trim() && !String(description && description.value || "").trim();
    });

    if (targetRow) {
      targetRow.dataset.jobNoteItemId = String(item.id);
      targetRow.querySelector('[data-item-field="description"]').value = item.item_text;
      targetRow.querySelector('[data-item-field="quantity_ordered"]').value = item.quantity !== null && item.quantity !== undefined ? item.quantity : "";
    } else {
      addMaterialRow({
        description: item.item_text,
        quantity_ordered: item.quantity,
        source_job_list_item_id: item.id
      });
      targetRow = elements.materialList.lastElementChild;
    }

    const quantityInput = targetRow && targetRow.querySelector('[data-item-field="quantity_ordered"]');
    if (quantityInput) {
      quantityInput.focus({ preventScroll: true });
    }
    renderJobNotesPanel();
  }

  function addMaterialRow(item) {
    const isBlankRow = !item || Object.keys(item).length === 0;
    const row = document.createElement("div");
    row.className = "po-material-tile jgc-card";
    row.dataset.itemId = item && item.id ? item.id : crypto.randomUUID();
    row.dataset.jobNoteItemId = item && item.source_job_list_item_id ? item.source_job_list_item_id : "";
    row.innerHTML = `
      <div>
        <label class="jgc-label">Qty.</label>
        <input class="jgc-input" data-item-field="quantity_ordered" type="number" min="0" step="0.001" inputmode="decimal" autocomplete="off" value="${escapeText(item && item.quantity_ordered !== null && item.quantity_ordered !== undefined ? item.quantity_ordered : "")}">
      </div>
      <div class="description">
        <label class="jgc-label">Material Description</label>
        <input class="jgc-input" data-item-field="description" maxlength="1000" autocomplete="off" value="${escapeText(item && item.description || "")}">
      </div>
      <div class="remove-wrap">
        <button class="icon-button danger jgc-button jgc-button--danger jgc-button--icon" type="button" data-remove-item title="Remove material row" aria-label="Remove material row">X</button>
      </div>
    `;
    elements.materialList.appendChild(row);
    if (isBlankRow) {
      row.querySelectorAll("input").forEach((input) => { input.value = ""; });
    }
    updateIcons();
  }

  function collectMaterialRows() {
    return Array.from(elements.materialList.querySelectorAll(".po-material-tile")).map((row) => {
      const value = (field) => {
        const input = row.querySelector('[data-item-field="' + field + '"]');
        return input ? input.value.trim() : "";
      };
      return {
        id: row.dataset.itemId || crypto.randomUUID(),
        quantity_ordered: value("quantity_ordered"),
        description: value("description")
      };
    }).filter((item) => item.description || item.quantity_ordered);
  }

  function collectJobNoteLinks() {
    return Array.from(elements.materialList.querySelectorAll(".po-material-tile")).map((row) => {
      return {
        material_item_id: row.dataset.itemId || "",
        job_list_item_id: row.dataset.jobNoteItemId || ""
      };
    }).filter((link) => link.material_item_id && link.job_list_item_id);
  }

  function getRecord(id) {
    return getCombinedRecords().find((record) => record.id === id) || null;
  }

  function clearReceiptPreview() {
    if (state.receiptPreviewUrl) {
      URL.revokeObjectURL(state.receiptPreviewUrl);
      state.receiptPreviewUrl = "";
    }
    elements.receiptPreview.textContent = "No receipt attached";
  }

  async function renderReceiptPreview(poId) {
    clearReceiptPreview();
    const receipt = poId ? await idbGet(RECEIPT_STORE, poId) : state.pendingReceipt;
    if (!receipt || !receipt.blob) {
      return;
    }
    state.receiptPreviewUrl = URL.createObjectURL(receipt.blob);
    elements.receiptPreview.innerHTML = `<img src="${escapeText(state.receiptPreviewUrl)}" alt="Receipt preview"><span>${escapeText(receipt.name || "receipt.jpg")}<br>${Math.round(receipt.blob.size / 1024)} KB</span>`;
  }

  function isAdmin() {
    return Boolean(state.profile && state.profile.role === "admin");
  }

  function canSubmitPo(po) {
    return Boolean(po && state.user && po.creator_profile_id === state.user.id);
  }

  function canEditPendingSubmission(po) {
    return Boolean(po && state.user && po.creator_profile_id === state.user.id
      && po.workflow_status === "submitted" && po.email_status === "pending");
  }

  function isPendingHandoff(po) {
    return Boolean(po && state.handoffRecordIds.has(po.id) && po.creator_profile_id !== state.user.id);
  }

  function setFormLocked(locked, po) {
    state.formLocked = Boolean(locked);
    const editableInputs = elements.form.querySelectorAll("input:not(#poId):not(#poRevision), select, textarea");
    editableInputs.forEach((input) => { input.disabled = locked; });
    elements.jobClear.disabled = locked;
    elements.addItemButton.disabled = locked;
    elements.materialList.querySelectorAll("button").forEach((button) => { button.disabled = locked; });
    elements.saveButton.hidden = locked;
    elements.submitButton.hidden = locked || Boolean(po && po.id && !canSubmitPo(po));

    elements.saveButton.textContent = canEditPendingSubmission(po) ? "Save Pending Changes" : "Save Draft";
    if (!locked && canEditPendingSubmission(po)) {
      elements.saveButton.hidden = false;
      elements.submitButton.hidden = true;
    }
    if (!locked && isPendingHandoff(po)) {
      editableInputs.forEach((input) => { input.disabled = true; });
      elements.addItemButton.disabled = false;
      elements.materialList.querySelectorAll("input, button").forEach((input) => { input.disabled = false; });
      elements.saveButton.hidden = false;
      elements.saveButton.textContent = "Save Material Changes";
      elements.submitButton.hidden = true;
    }
    elements.cancelButton.hidden = !(po && po.id && state.user && (po.creator_profile_id === state.user.id || isAdmin()) && po.workflow_status !== "cancelled" && po.workflow_status !== "closed");
    closeJobOptions();
    renderJobNotesPanel();
    state.paper?.locked();
  }

  function renderUnsavedEdits(id) {
    const draft = id && getDraft(id);
    elements.unsavedEdits.hidden = !draft?.save_blocked;
    elements.unsavedEdits.open = false;
    if (!draft?.save_blocked) {
      elements.unsavedEditDetails.textContent = "";
      return;
    }
    const po = draft.po;
    const fields = [
      ["Date", formatDate(po.order_date)],
      ["Job", [po.job_number, po.job_name].filter(Boolean).join(" – ")],
      ["Supplier", po.supplier_name],
      ["Notes", po.notes]
    ];
    const lines = fields.filter(([, value]) => value)
      .map(([label, value]) => "<p><strong>" + label + "</strong> " + escapeText(value) + "</p>");
    const materials = (draft.items || []).map(item =>
      "<li>" + escapeText([item.quantity_ordered, item.description].filter(Boolean).join(" × ")) + "</li>");
    elements.unsavedEditDetails.innerHTML = lines.join("") + (materials.length ? "<ul>" + materials.join("") + "</ul>" : "");
  }

  function showLockedSave(id) {
    const server = getServerRecord(id);
    const draft = getDraft(id);
    const po = server || draft?.po;
    const prefix = po?.po_number ? formatPoNumber(po.po_number) : "This PO";
    if (state.activeId === id) {
      setFormLocked(true, po);
      elements.formStatusBadge.textContent = "Locked";
      elements.formStatusBadge.className = badgeClass("warning");
      renderUnsavedEdits(id);
    }
    const next = server && canEditPendingSubmission(server)
      ? "Open the PO again to check whether it can still be edited."
      : "Ask an admin to reopen it before editing.";
    showNotice(prefix + " is locked. " + next + (draft?.save_blocked ? " Unsaved edits are available on this device." : ""), "warning");
  }

  async function currentPoStatus(id) {
    const result = await state.client.from("digital_purchase_orders")
      .select("id,workflow_status,email_status,revision").eq("id", id).maybeSingle();
    if (result.error) throw result.error;
    return result.data?.id === id ? result.data : null;
  }

  async function openForm(id) {
    await state.paper?.settled();
    state.paper?.reset();
    showNotice("");
    state.pendingReceipt = null;
    const record = id ? getRecord(id) : null;
    const po = record ? clone(record.po) : {
      id: "",
      po_number: null,
      revision: null,
      order_date: localDateValue(),
      job_id: "",
      supplier_id: "",
      supplier_name: "",
      notes: "",
      workflow_status: "draft",
      email_status: "not_ready",
      creator_profile_id: state.user.id,
      creator_name: state.profile.display_name
    };

    state.activeId = po.id || "";
    elements.id.value = po.id || "";
    elements.revision.value = po.revision || "";
    elements.numberDisplay.textContent = po.po_number ? formatPoNumber(po.po_number) : "Number assigned on first save";
    elements.orderDate.value = po.order_date || localDateValue();
    renderReferenceOptions();
    selectJob(po.job_id || "", { clearManual: false });
    elements.manualJobNumber.value = po.job_id ? "" : (po.job_number || "");
    elements.manualJobName.value = po.job_id ? "" : (po.job_name || "");
    elements.supplierName.value = po.supplier_name || "";
    elements.notes.value = po.notes || "";
    elements.materialList.innerHTML = "";
    const items = record && record.items && record.items.length ? record.items : [{}];
    const jobNoteLinks = new Map(((record && record.job_note_links) || []).map((link) => {
      return [String(link.material_item_id), String(link.job_list_item_id)];
    }));
    items.forEach((item) => addMaterialRow(Object.assign({}, item, {
      source_job_list_item_id: jobNoteLinks.get(String(item.id)) || ""
    })));
    elements.receiptInput.value = "";
    await renderReceiptPreview(po.id);

    const currentStatus = record ? compositeStatus(record) : "draft";
    elements.formStatusBadge.textContent = statusLabel(currentStatus);
    elements.formStatusBadge.className = badgeClass(currentStatus === "failed" || currentStatus === "cancelled" ? "danger" : (currentStatus === "pending_sync" || currentStatus === "offline_draft" ? "warning" : "green"));
    const blocked = po.id && getDraft(po.id)?.save_blocked;
    const cached = po.id && getServerRecord(po.id);
    const stillBlocked = blocked && (!cached || (EDITABLE_STATUSES.has(cached.workflow_status)
      && Number(cached.revision) <= Number(getDraft(po.id).po.revision)));
    const locked = stillBlocked || Boolean(po.id && !EDITABLE_STATUSES.has(po.workflow_status) && !isPendingHandoff(po) && !canEditPendingSubmission(po));
    setFormLocked(locked, po);
    renderUnsavedEdits(po.id);
    if (blocked && locked) showLockedSave(po.id);
    renderJobNotesPanel();

    elements.listView.hidden = true;
    elements.formView.hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
    updateIcons();
    state.paper?.refresh();

  }

  function closeForm() {
    state.paper?.reset();
    state.activeId = "";
    state.pendingReceipt = null;
    state.jobNotesExpanded = false;
    state.jobNotesMatchKey = "";
    state.formLocked = false;
    clearReceiptPreview();
    elements.jobNotesPanel.hidden = true;
    elements.formView.hidden = true;
    elements.listView.hidden = false;
    renderList();
  }

  async function allocateDraftNumber() {
    const transaction = state.db.transaction([META_STORE], "readwrite");
    const store = transaction.objectStore(META_STORE);
    const key = cacheKeyForUser("device_context");
    const saved = await requestToPromise(store.get(key));
    const context = clone(saved && saved.value ? saved.value : state.deviceContext);

    if (!context || context.device_status !== "active" || !context.lease_expires_at || new Date(context.lease_expires_at) <= new Date()) {
      transaction.abort();
      throw new Error("This device does not have a valid offline PO authorization lease.");
    }

    const block = (context.blocks || []).find((item) => item.status === "active" && Number(item.next_number) <= Number(item.range_end));
    if (!block) {
      transaction.abort();
      throw new Error("No PO numbers remain on this device. Ask an admin for another block.");
    }

    const number = Number(block.next_number);
    block.next_number = number + 1;
    block.remaining = Math.max(Number(block.range_end) - block.next_number + 1, 0);
    if (block.next_number > Number(block.range_end)) {
      block.status = "exhausted";
    }
    store.put({ key, value: context });
    await transactionToPromise(transaction);
    state.deviceContext = context;
    renderDeviceState();
    return {
      po_number: number,
      number_block_id: block.id,
      device_id: context.device_id,
      device_token: state.deviceToken
    };
  }

  async function startNewPurchaseOrder() {
    const reusableDraft = state.drafts
      .filter((draft) => {
        const po = draft.po || {};
        const hasMaterial = (draft.items || []).some((item) => String(item.quantity_ordered || "").trim() || String(item.description || "").trim());
        return po.creator_profile_id === state.user.id
          && po.workflow_status === "draft"
          && !po.job_id
          && !po.job_number
          && !po.job_name
          && !po.supplier_name
          && !po.notes
          && !po.receipt_attached
          && !hasMaterial
          && !draft.dirty
          && !draft.pending_submit
          && !draft.pending_cancel;
      })
      .sort((a, b) => new Date(b.updated_local_at || 0).getTime() - new Date(a.updated_local_at || 0).getTime())[0];

    if (reusableDraft) {
      state.activeId = reusableDraft.id;
      await openForm(reusableDraft.id);
      showNotice(formatPoNumber(reusableDraft.po.po_number) + " reopened. No new PO number was used.");
      return;
    }

    if (!deviceCanCreate()) {
      throw new Error("This device is not ready to issue a digital PO number.");
    }

    const issued = await allocateDraftNumber();
    const now = new Date().toISOString();
    const po = {
      id: crypto.randomUUID(),
      po_number: issued.po_number,
      number_block_id: issued.number_block_id,
      device_id: issued.device_id,
      device_token: issued.device_token,
      creator_profile_id: state.user.id,
      creator_name: state.profile.display_name,
      assigned_profile_id: null,
      assigned_name: null,
      workflow_status: "draft",
      email_status: "not_ready",
      receipt_status: "none",
      receipt_attached: false,
      origin: navigator.onLine ? "online" : "offline",
      client_created_at: now,
      created_at: now,
      updated_at: now,
      revision: null
    };
    const draft = {
      id: po.id,
      po,
      items: [],
      job_note_links: [],
      dirty: false,
      assignment_dirty: false,
      desired_assigned_profile_id: null,
      pending_submit: false,
      pending_cancel: false,
      updated_local_at: now
    };

    await persistDraft(draft);
    state.activeId = po.id;
    await openForm(po.id);
    showNotice(formatPoNumber(po.po_number) + " reserved for this purchase order.");
  }

  function collectFormData() {
    const job = state.jobs.find((item) => item.id === elements.job.value);
    const manualJob = !job && hasManualJobEntry();
    return {
      order_date: elements.orderDate.value,
      job_id: job ? job.id : "",
      job_number: job ? job.job_number : (manualJob ? elements.manualJobNumber.value.trim() : ""),
      job_name: job ? job.job_name : (manualJob ? elements.manualJobName.value.trim() : ""),
      supplier_id: null,
      supplier_name: elements.supplierName.value.trim(),
      assigned_profile_id: null,
      notes: elements.notes.value.trim(),
      items: collectMaterialRows()
    };
  }

  async function saveDraftLocally(options) {
    const settings = options || {};
    const formData = collectFormData();
    if (!settings.checkpoint && (!formData.order_date || !validateJobEntry())) {
      throw new Error("Date and either a listed job or a manual job name are required before the first draft can be saved.");
    }

    let record = state.activeId ? getRecord(state.activeId) : null;
    let po = record ? clone(record.po) : null;

    if (!po || !po.id) {
      if (!deviceCanCreate()) {
        throw new Error("This device is not ready to issue a digital PO number.");
      }
      const issued = await allocateDraftNumber();
      const now = new Date().toISOString();
      po = {
        id: crypto.randomUUID(),
        po_number: issued.po_number,
        number_block_id: issued.number_block_id,
        device_id: issued.device_id,
        device_token: issued.device_token,
        creator_profile_id: state.user.id,
        creator_name: state.profile.display_name,
        assigned_profile_id: null,
        assigned_name: null,
        workflow_status: "draft",
        email_status: "not_ready",
        receipt_status: "none",
        receipt_attached: false,
        origin: navigator.onLine ? "online" : "offline",
        client_created_at: now,
        created_at: now,
        revision: null
      };
      state.activeId = po.id;
      elements.id.value = po.id;
      elements.numberDisplay.textContent = formatPoNumber(po.po_number);
    }

    po.order_date = formData.order_date;
    po.job_id = formData.job_id;
    po.job_number = formData.job_number;
    po.job_name = formData.job_name;
    po.supplier_id = formData.supplier_id;
    po.supplier_name = formData.supplier_name;
    po.notes = formData.notes;
    po.updated_at = new Date().toISOString();

    const draft = {
      id: po.id,
      po,
      items: formData.items,
      job_note_links: collectJobNoteLinks(),
      dirty: !settings.blocked,
      save_blocked: Boolean(settings.blocked),
      defer_sync_until_valid: !formData.order_date || !validateJobEntry(),
      assignment_dirty: false,
      desired_assigned_profile_id: null,
      pending_submit: !settings.blocked && Boolean(settings.submit || (record && record.pending_submit)),
      pending_cancel: !settings.blocked && Boolean(record && record.pending_cancel),
      updated_local_at: new Date().toISOString()
    };
    await idbPut(DRAFT_STORE, draft);
    const index = state.drafts.findIndex((item) => item.id === draft.id);
    if (index >= 0) {
      state.drafts[index] = draft;
    } else {
      state.drafts.push(draft);
    }

    if (state.pendingReceipt && state.pendingReceipt.blob) {
      await idbPut(RECEIPT_STORE, Object.assign({}, state.pendingReceipt, { po_id: po.id }));
      state.pendingReceipt = null;
    }
    renderList();
    return draft;
  }

  async function updateServerRecord(po, items) {
    const record = Object.assign({}, po, { items: items || [] });
    const index = state.serverRecords.findIndex((item) => item.id === po.id);
    if (index >= 0) {
      state.serverRecords[index] = record;
    } else {
      state.serverRecords.unshift(record);
    }
    await setMeta(cacheKeyForUser("server_records"), state.serverRecords);
  }

  async function openPendingPoByNumber() {
    const poNumber = Number(String(elements.lookupNumber.value || "").replace(/\D/g, ""));
    if (!Number.isInteger(poNumber) || poNumber < 30000) {
      throw new Error("Enter the exact PO number, for example PO-30000.");
    }
    if (!navigator.onLine) {
      throw new Error("Opening another employee's pending PO requires an internet connection.");
    }
    const result = await state.client.rpc("digital_po_lookup_pending", { p_po_number: poNumber });
    if (result.error) {
      throw result.error;
    }
    if (!result.data || !result.data.po) {
      throw new Error("That PO is not available for changes. It may be invalid, cancelled, or already released for email.");
    }
    state.handoffRecordIds.add(result.data.po.id);
    await updateServerRecord(result.data.po, result.data.items || []);
    await openForm(result.data.po.id);
  }

  function pdfWithClient(data) {
    const job = state.jobs.find(job => data.job_id && String(job.id) === String(data.job_id));
    return Object.assign({}, data, { pdf_client_name: job && job.customer || "" });
  }

  async function savePendingMaterialChanges(record) {
    if (!navigator.onLine) {
      throw new Error("Material changes to a pending PO require an internet connection.");
    }
    const items = collectMaterialRows();
    if (!items.length || items.some((item) => !item.description)) {
      throw new Error("Enter a description for every material row before saving changes.");
    }

    const lookup = await state.client.rpc("digital_po_lookup_pending", { p_po_number: record.po.po_number });
    if (lookup.error?.code === "P0002" || (!lookup.error && !lookup.data?.po)) throw lockedSaveError();
    if (lookup.error) throw lookup.error;
    if (lookup.data.po.revision !== record.po.revision) throw new Error("This PO changed on another device. Open it again before saving.");
    const pdfData = Object.assign({}, record.po, {
      items,
      last_edited_by_name: state.profile.display_name
    });
    const pdfBlob = await window.JgcPurchaseOrderPdf.createBlob(pdfWithClient(pdfData));
    const pdfPath = record.id + "/current/po.pdf";
    const uploadResult = await uploadPoStorageFile(pdfPath, pdfBlob, {
      label: "updated PO PDF",
      contentType: "application/pdf",
      retry: function() { return savePendingMaterialChanges(record); }
    });
    if (uploadResult.error) {
      throw uploadResult.error;
    }
    const result = await state.client.rpc("digital_po_revise_pending", {
      p_po_id: record.id,
      p_expected_revision: record.po.revision,
      p_items: items,
      p_pdf_storage_path: pdfPath
    });
    if (result.error) {
      throw result.error;
    }
    await updateServerRecord(result.data, items);
    elements.revision.value = result.data.revision;
    showNotice(formatPoNumber(result.data.po_number) + " material changes saved. The PO will email at 8:00 AM tomorrow.");
    await openForm(record.id);
  }

  async function savePendingSubmissionChanges(record) {
    if (!navigator.onLine) {
      throw new Error("Pending submission changes require an internet connection.");
    }
    const formData = collectFormData();
    if (!formData.order_date || !validateJobEntry() || !formData.supplier_name || !formData.items.some((item) => item.description)) {
      throw new Error("Date, a listed job or manual job name, supplier, and at least one material description are required.");
    }

    const latest = await currentPoStatus(record.id);
    if (latest && (latest.workflow_status !== "submitted" || latest.email_status !== "pending")) throw lockedSaveError();
    if (latest && latest.revision !== record.po.revision) throw new Error("This PO changed on another device. Refresh it before saving.");

    const pdfData = Object.assign({}, record.po, formData, {
      items: formData.items,
      last_edited_by_name: state.profile.display_name
    });
    const pdfBlob = await window.JgcPurchaseOrderPdf.createBlob(pdfWithClient(pdfData));
    const pdfPath = record.id + "/current/po.pdf";
    const retryPendingSave = function() { return savePendingSubmissionChanges(record); };
    const pdfUpload = await uploadPoStorageFile(pdfPath, pdfBlob, {
      label: "updated PO PDF",
      contentType: "application/pdf",
      retry: retryPendingSave
    });
    if (pdfUpload.error) {
      throw pdfUpload.error;
    }

    let receiptPath = null;
    let receiptName = null;
    if (state.pendingReceipt && state.pendingReceipt.blob) {
      receiptPath = record.id + "/current/receipt.jpg";
      receiptName = state.pendingReceipt.name || "receipt.jpg";
      const receiptUpload = await uploadPoStorageFile(receiptPath, state.pendingReceipt.blob, {
        label: "receipt photo",
        input: elements.receiptInput,
        contentType: "image/jpeg",
        retry: retryPendingSave
      });
      if (receiptUpload.error) {
        throw receiptUpload.error;
      }
    }

    const result = await state.client.rpc(formData.job_id ? "digital_po_update_pending" : "digital_po_update_pending_manual", {
      p_order: Object.assign({}, record.po, formData),
      p_items: formData.items,
      p_expected_revision: record.po.revision,
      p_pdf_storage_path: pdfPath,
      p_receipt_storage_path: receiptPath,
      p_receipt_original_filename: receiptName
    });
    if (result.error) {
      throw result.error;
    }

    state.pendingReceipt = null;
    await updateServerRecord(result.data, formData.items);
    elements.revision.value = result.data.revision;
    showNotice(formatPoNumber(result.data.po_number) + " updated. It will email at 8:00 AM tomorrow.");
    await openForm(record.id);
  }

  async function persistDraft(draft) {
    await idbPut(DRAFT_STORE, draft);
    const index = state.drafts.findIndex((item) => item.id === draft.id);
    if (index >= 0) {
      state.drafts[index] = draft;
    } else {
      state.drafts.push(draft);
    }
  }

  function isMissingPurchaseOrderError(error) {
    return /(?:purchase order|po) was not found|purchase order not found/i.test(String(error && error.message || error || ""));
  }

  async function discardDeletedLocalDraft(draft) {
    if (!draft) return;
    await idbDelete(DRAFT_STORE, draft.id);
    await idbDelete(RECEIPT_STORE, draft.id).catch(() => {});
    state.drafts = state.drafts.filter((item) => item.id !== draft.id);
    state.serverRecords = state.serverRecords.filter((item) => item.id !== draft.id);
    await setMeta(cacheKeyForUser("server_records"), state.serverRecords);
    if (state.activeId === draft.id) closeForm();
  }

  function hasDifferentDraftEdits(draft, server) {
    const editableFields = ["order_date", "job_id", "job_number", "job_name", "supplier_name", "notes"];
    const value = input => String(input ?? "").trim();
    if (editableFields.some(field => value(draft.po[field]) !== value(server[field]))) return true;
    const materials = items => (items || []).map(item => {
      const quantity = value(item.quantity_ordered);
      return [quantity && Number.isFinite(Number(quantity)) ? Number(quantity) : quantity, value(item.description)];
    });
    return JSON.stringify(materials(draft.items)) !== JSON.stringify(materials(server.items));
  }

  async function reconcileSettledServerDrafts(locked) {
    const reconciled = [];
    for (const draft of state.drafts.slice()) {
      const server = getServerRecord(draft.id);
      if (!server) {
        continue;
      }
      if (draft.save_blocked) {
        if (draft.pending_cancel && ["closed", "cancelled"].includes(server.workflow_status)) {
          await persistDraft(Object.assign({}, draft, { pending_cancel: false }));
        }
        continue;
      }

      const serverIsSettled = !EDITABLE_STATUSES.has(server.workflow_status);
      const cancellationAlreadyAccepted = draft.pending_cancel && server.workflow_status === "cancelled";
      if ((!draft.pending_cancel && serverIsSettled) || cancellationAlreadyAccepted) {
        if (!draft.pending_cancel && serverIsSettled && (draft.dirty || draft.pending_submit)
          && (state.activeId === draft.id || hasDifferentDraftEdits(draft, server))) {
          await pauseLockedDraft(draft);
          locked.push(draft.id);
          continue;
        }
        await idbDelete(DRAFT_STORE, draft.id);
        await idbDelete(RECEIPT_STORE, draft.id).catch(() => {});
        state.drafts = state.drafts.filter((item) => item.id !== draft.id);
        if (state.activeId === draft.id) {
          closeForm();
        }
        reconciled.push(formatPoNumber(server.po_number));
      }
    }
    return reconciled;
  }

  async function pauseLockedDraft(draft) {
    await persistDraft(Object.assign({}, draft, {
      dirty: false, assignment_dirty: false, pending_submit: false, pending_cancel: false, save_blocked: true
    }));
  }

  async function refreshAfterLock(id) {
    // The write has already been stopped. A dropped connection during this read must not requeue it.
    await loadServerRecords(id).catch(() => {});
    state.handoffRecordIds.delete(id);
    renderList();
  }

  async function refreshDraftDeviceAuthorization(draft) {
    const context = state.deviceContext;
    const po = draft && draft.po;
    if (!context || !po || context.device_status !== "active" || !state.deviceToken) return;
    const number = Number(po.po_number);
    const block = (context.blocks || []).find((item) => item.status === "active"
      && number >= Number(item.range_start)
      && number <= Number(item.range_end));
    if (!block) return;

    if (po.device_id !== context.device_id || po.device_token !== state.deviceToken || po.number_block_id !== block.id) {
      po.device_id = context.device_id;
      po.device_token = state.deviceToken;
      po.number_block_id = block.id;
      await persistDraft(draft);
    }
  }

  async function uploadSubmissionFiles(draft) {
    const pdfData = Object.assign({}, draft.po, {
      items: draft.items,
      submitted_by_name: state.profile.display_name
    });
    const pdfBlob = await window.JgcPurchaseOrderPdf.createBlob(pdfWithClient(pdfData));
    const pdfPath = draft.id + "/current/po.pdf";
    const retrySubmission = function() { return syncDraft(draft.id); };
    const pdfResult = await uploadPoStorageFile(pdfPath, pdfBlob, {
      label: "PO PDF",
      contentType: "application/pdf",
      retry: retrySubmission
    });
    if (pdfResult.error) {
      throw pdfResult.error;
    }

    const receipt = await idbGet(RECEIPT_STORE, draft.id);
    let receiptPath = null;
    if (receipt && receipt.blob) {
      receiptPath = draft.id + "/current/receipt.jpg";
      const receiptResult = await uploadPoStorageFile(receiptPath, receipt.blob, {
        label: "receipt photo",
        input: elements.receiptInput,
        contentType: "image/jpeg",
        retry: retrySubmission
      });
      if (receiptResult.error) {
        throw receiptResult.error;
      }
    }
    return {
      pdfPath,
      receiptPath,
      receiptName: receipt ? receipt.name : null
    };
  }

  async function submitSyncedDraft(draft) {
    if (!draft.po.supplier_name || !(draft.items || []).some((item) => item.description)) {
      throw new Error("Supplier and at least one material description are required before submission.");
    }
    const files = await uploadSubmissionFiles(draft);
    const result = await state.client.rpc("digital_po_submit", {
      p_po_id: draft.id,
      p_expected_revision: draft.po.revision,
      p_pdf_storage_path: files.pdfPath,
      p_receipt_storage_path: files.receiptPath,
      p_receipt_original_filename: files.receiptName
    });
    if (result.error) {
      throw result.error;
    }

    draft.po = result.data;
    draft.dirty = false;
    draft.pending_submit = false;
    draft.assignment_dirty = false;
    draft.updated_local_at = new Date().toISOString();
    await persistDraft(draft);
    await updateServerRecord(result.data, draft.items);

    return draft;
  }

  // One send at a time per PO: a retry joins the send already under way instead of starting a second one.
  function syncDraft(id) {
    const key = offlineAccountId() + ":" + id;
    if (sendsInFlight.has(key)) {
      return sendsInFlight.get(key);
    }
    const sending = syncDraftNow(id).catch(async error => {
      if (isLockedSaveError(error)) {
        const draft = await idbGet(DRAFT_STORE, id);
        if (draft && !draft.save_blocked) await pauseLockedDraft(draft);
        await refreshAfterLock(id);
      }
      throw error;
    }).finally(() => sendsInFlight.delete(key));
    sendsInFlight.set(key, sending);
    return sending;
  }

  async function syncDraftNow(id) {
    const owner = offlineAccountId();
    const draft = await idbGet(DRAFT_STORE, id);
    if (!draft || !navigator.onLine || draft.defer_sync_until_valid) {
      return draft;
    }
    if (draft.save_blocked && !draft.pending_cancel) throw lockedSaveError();

    await refreshDraftDeviceAuthorization(draft);
    if (owner !== offlineAccountId()) throw new Error("Account changed while syncing offline work.");

    if (draft.dirty || draft.pending_submit) {
      // New offline POs don't have a server revision until their first save.
      const latest = draft.po.revision != null || getServerRecord(id) ? await currentPoStatus(id) : null;
      if (latest && !EDITABLE_STATUSES.has(latest.workflow_status)) throw lockedSaveError();
    }
    if (draft.dirty) {
      const saveResult = await state.client.rpc(draft.po.job_id ? "digital_po_save" : "digital_po_save_manual", {
        p_order: draft.po,
        p_items: draft.items || [],
        p_expected_revision: draft.po.revision || null
      });
      if (saveResult.error) {
        throw saveResult.error;
      }
      draft.po = saveResult.data;
      draft.dirty = false;
      await persistDraft(draft);
      await updateServerRecord(draft.po, draft.items);
    }

    if (draft.pending_cancel) {
      const current = draft.save_blocked ? getServerRecord(id) : null;
      const cancelResult = await state.client.rpc("digital_po_cancel", {
        p_po_id: draft.id,
        p_expected_revision: current?.revision ?? draft.po.revision
      });
      if (cancelResult.error) {
        throw cancelResult.error;
      }
      if (!draft.save_blocked) draft.po = cancelResult.data;
      draft.pending_cancel = false;
      await persistDraft(draft);
      await updateServerRecord(cancelResult.data, current?.items ?? draft.items);
      state.client.functions.invoke("send-digital-po-email", {
        body: { action: "cancellation_notification", po_id: draft.id }
      }).catch(() => {});
    } else if (draft.pending_submit) {
      await submitSyncedDraft(draft);
    }

    return draft;
  }

  async function syncAll(options) {
    const settings = options || {};
    if (state.syncing || !navigator.onLine) {
      updateSyncBadge();
      return;
    }
    state.syncing = true;
    const openRecord = state.activeId && getRecord(state.activeId);
    updateSyncBadge();
    const failures = [];
    const waiting = [];
    const discarded = [];
    const reconciled = [];
    const locked = [];
    try {
      await loadProfileOnline();
      await loadReferencesOnline();
      await refreshDeviceContext();
      await loadServerRecords();
      state.drafts = await idbGetAll(DRAFT_STORE);
      reconciled.push(...await reconcileSettledServerDrafts(locked));
      for (const draft of state.drafts.filter((item) => !item.defer_sync_until_valid && (item.dirty || item.assignment_dirty || item.pending_submit || item.pending_cancel))) {
        try {
          await syncDraft(draft.id);
        } catch (error) {
          if (isMissingPurchaseOrderError(error)) {
            await discardDeletedLocalDraft(draft);
            discarded.push(formatPoNumber(draft.po.po_number));
          } else if (isLockedSaveError(error)) {
            locked.push(draft.id);
          } else if (isConnectionProblem(error)) {
            waiting.push(formatPoNumber(draft.po.po_number));
          } else {
            failures.push(formatPoNumber(draft.po.po_number) + ": " + (error.message || "Sync failed"));
          }
        }
      }
      await loadServerRecords();
      state.drafts = await idbGetAll(DRAFT_STORE);
      renderReferenceOptions();
      renderList();
      const current = openRecord?.id === state.activeId && getServerRecord(openRecord.id);
      const wasEditable = openRecord && (EDITABLE_STATUSES.has(openRecord.po.workflow_status)
        || canEditPendingSubmission(openRecord.po) || isPendingHandoff(openRecord.po));
      if (current && wasEditable && !state.formLocked && !EDITABLE_STATUSES.has(current.workflow_status)
        && !canEditPendingSubmission(current) && !(isPendingHandoff(current) && current.email_status === "pending")) {
        locked.push(current.id);
      }
      if (locked.length && (locked.includes(state.activeId) || !failures.length)) {
        showLockedSave(locked.includes(state.activeId) ? state.activeId : locked[0]);
      } else if (failures.length || discarded.length || (settings.showSuccess && reconciled.length)) {
        const messages = [];
        if (discarded.length) messages.push(discarded.join(", ") + " removed because it was deleted by an admin.");
        if (reconciled.length) messages.push(reconciled.join(", ") + " updated to match the submitted portal record.");
        if (failures.length) messages.push(failures.join(" | "));
        showNotice(messages.join(" | "), failures.length ? "error" : "");
      } else if (waiting.length) {
        // Automatic retries stay quiet on a weak signal; the badge already shows what is waiting.
        if (settings.showSuccess) showNotice(waiting.join(", ") + " saved on this phone and still waiting for a better signal.", "warning");
      } else if (settings.showSuccess) {
        showNotice("Purchase orders are synced.");
      }
    } catch (error) {
      if (!isConnectionProblem(error)) {
        showNotice(error.message || "Purchase order sync failed.", "error");
      } else if (settings.showSuccess) {
        showNotice("The signal is too weak to sync right now. Saved purchase orders stay on this phone and will send automatically.", "warning");
      }
    } finally {
      state.syncing = false;
      updateSyncBadge();
    }
  }

  function updateNetworkBadge() {
    elements.networkBadge.textContent = navigator.onLine ? "Online" : "Offline";
    elements.networkBadge.className = badgeClass(navigator.onLine ? "green" : "warning");
  }

  function updateSyncBadge() {
    const pending = state.drafts.filter((draft) => draft.dirty || draft.assignment_dirty || draft.pending_submit || draft.pending_cancel).length;
    if (state.syncing) {
      elements.syncBadge.textContent = "Syncing";
      elements.syncBadge.className = badgeClass("info");
    } else if (pending) {
      elements.syncBadge.textContent = pending + " pending";
      elements.syncBadge.className = badgeClass("warning");
    } else {
      elements.syncBadge.textContent = "Synced";
      elements.syncBadge.className = badgeClass("green");
    }

    const syncDetail = {
      source: "purchase-orders",
      pending,
      status: state.syncing ? "syncing" : "idle",
      message: ""
    };
    window.__jgcSyncStates = window.__jgcSyncStates || {};
    window.__jgcSyncStates["purchase-orders"] = syncDetail;
    if (typeof window.reportJgcSyncState === "function") {
      window.reportJgcSyncState("purchase-orders", syncDetail);
    } else {
      window.dispatchEvent(new CustomEvent("jgc:sync-state", { detail: syncDetail }));
    }
  }

  // A send that outlasted SLOW_SEND_MS: report how it ended without interrupting what the person is doing now.
  async function finishLateSend(sending, draft, submitting) {
    try {
      await sending;
      state.drafts = await idbGetAll(DRAFT_STORE);
      await loadServerRecords();
      if (!state.activeId) renderList();
      showNotice(formatPoNumber(draft.po.po_number) + (submitting ? " submitted. It will email at 8:00 AM tomorrow." : " saved."));
    } catch (error) {
      if (isLockedSaveError(error)) {
        showLockedSave(draft.id);
      } else if (!isConnectionProblem(error)) {
        if (submitting) showSubmitError(error); else showNotice(error.message || "PO could not be saved.", "error");
      }
    } finally {
      updateSyncBadge();
    }
  }

  // Send now, but give up waiting on a weak signal: true when it finished, false when it is still going.
  async function sendOrKeepWaiting(draft, submitting) {
    const sending = syncDraft(draft.id);
    const outcome = await Promise.race([sending.then(() => "sent"), wait(SLOW_SEND_MS).then(() => "slow")]);
    if (outcome === "sent") return true;
    showWaitingToSend(draft, submitting);
    void finishLateSend(sending, draft, submitting);
    return false;
  }

  async function handleSave(event) {
    event.preventDefault();
    await state.paper?.settled();
    if (state.formLocked) return;
    const activeId = state.activeId;
    const activeRecord = activeId ? getRecord(activeId) : null;
    elements.saveButton.disabled = true;
    let savedDraft = null;
    try {
      if (activeRecord && isPendingHandoff(activeRecord.po)) {
        await savePendingMaterialChanges(activeRecord);
        return;
      }
      if (activeRecord && canEditPendingSubmission(activeRecord.po)) {
        await savePendingSubmissionChanges(activeRecord);
        return;
      }
      const draft = savedDraft = await saveDraftLocally();
      showNotice(navigator.onLine ? "Saving purchase order..." : formatPoNumber(draft.po.po_number) + " saved offline.");
      if (navigator.onLine) {
        if (!(await sendOrKeepWaiting(draft, false))) return;
        state.drafts = await idbGetAll(DRAFT_STORE);
        await loadServerRecords();
        showNotice(formatPoNumber(draft.po.po_number) + " saved.");
        await openForm(draft.id);
      } else {
        elements.formStatusBadge.textContent = "Offline Draft";
        elements.formStatusBadge.className = badgeClass("warning");
      }
    } catch (error) {
      if (activeId && isLockedSaveError(error)) {
        if (!savedDraft) {
          if (activeId === state.activeId && canSubmitPo(activeRecord?.po)) {
            await saveDraftLocally({ checkpoint: true, blocked: true });
          }
          await refreshAfterLock(activeId);
        }
        showLockedSave(activeId);
      } else if (savedDraft && isConnectionProblem(error)) {
        showWaitingToSend(savedDraft, false);
      } else {
        showNotice(error.message || "PO could not be saved.", "error");
      }
    } finally {
      elements.saveButton.disabled = false;
      updateSyncBadge();
    }
  }

  async function handleSubmit() {
    await state.paper?.settled();
    if (state.formLocked) return;
    elements.submitButton.disabled = true;
    let draft = null;
    try {
      const record = state.activeId ? getRecord(state.activeId) : null;
      if (record && !canSubmitPo(record.po)) {
        throw new Error("Only the PO creator can submit it. Another approved employee can add materials using its exact PO number before 8:00 AM tomorrow.");
      }
      const data = collectFormData();
      if (!data.supplier_name || !data.items.some((item) => item.description)) {
        throw new Error("Supplier and at least one material description are required before submission.");
      }
      if (!confirm("Submit this purchase order? It will remain available for material changes by exact PO number and email at 8:00 AM tomorrow.")) {
        return;
      }
      draft = await saveDraftLocally({ submit: true });
      if (!navigator.onLine) {
        showNotice(formatPoNumber(draft.po.po_number) + " is pending sync and will submit when online.", "warning");
        showPurchaseOrderList("pending");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      showNotice("Submitting " + formatPoNumber(draft.po.po_number) + "...");
      if (await sendOrKeepWaiting(draft, true)) {
        showNotice(formatPoNumber(draft.po.po_number) + " submitted. It will email at 8:00 AM tomorrow.");
      }
      showPurchaseOrderList("pending");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      if (draft && isLockedSaveError(error)) {
        showLockedSave(draft.id);
      } else if (draft && isConnectionProblem(error)) {
        showWaitingToSend(draft, true);
        showPurchaseOrderList("pending");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        showSubmitError(error);
      }
    } finally {
      elements.submitButton.disabled = false;
      updateSyncBadge();
    }
  }

  async function handleCancel(id) {
    await state.paper?.settled();
    id = typeof id === "string" ? id : null;
    const record = getRecord(id || state.activeId);
    if (!record || !confirm("Cancel " + formatPoNumber(record.po.po_number) + "? Its number and history will be retained.")) {
      return;
    }
    try {
      let draft = getDraft(record.id) || {
        id: record.id,
        po: clone(record.po),
        items: clone(record.items || []),
        dirty: false,
        assignment_dirty: false,
        pending_submit: false,
        updated_local_at: new Date().toISOString()
      };
      if (draft.defer_sync_until_valid) {
        const server = state.serverRecords.find((item) => item.id === draft.id);
        if (!server) {
          // This reserved number has never reached the server. Retain it locally,
          // without inventing job details just to cancel an unfinished order.
          draft.po.workflow_status = "cancelled";
          draft.dirty = false;
          draft.pending_submit = false;
          draft.pending_cancel = false;
          await persistDraft(draft);
          closeForm();
          renderList();
          showNotice(formatPoNumber(record.po.po_number) + " cancelled on this device. Its reserved number is retained.");
          updateSyncBadge();
          return;
        }
        draft.po = clone(server.po || server);
        draft.dirty = false;
        draft.defer_sync_until_valid = false;
      }
      draft.pending_cancel = true;
      draft.pending_submit = false;
      await persistDraft(draft);
      if (navigator.onLine) {
        await syncDraft(draft.id);
        await loadServerRecords();
        state.drafts = await idbGetAll(DRAFT_STORE);
        showNotice(formatPoNumber(record.po.po_number) + " cancelled.");
        if (id) {
          renderList();
        } else {
          await openForm(record.id);
        }
      } else {
        showNotice("Cancellation is pending sync.", "warning");
        closeForm();
      }
    } catch (error) {
      showNotice(error.message || "PO could not be cancelled.", "error");
    }
    updateSyncBadge();
  }

  async function handleViewPdf(id) {
    await state.paper?.settled();
    const record = id ? getRecord(id) : null;
    const displayedNumber = elements.numberDisplay.textContent.match(/PO-(\d+)/i);
    const data = record
      ? Object.assign({}, record.po, { items: record.items || [] })
      : Object.assign({}, collectFormData(), {
          po_number: displayedNumber ? Number(displayedNumber[1]) : null,
          creator_name: state.profile.display_name,
          items: collectMaterialRows()
        });
    try {
      await window.JgcPurchaseOrderPdf.view(pdfWithClient(data));
    } catch (error) {
      showNotice(error.message || "PO PDF could not be opened.", "error");
    }
  }

  async function compressReceipt(file) {
    if (!file || !file.type.startsWith("image/")) {
      throw new Error("Select a receipt image.");
    }
    const image = typeof createImageBitmap === "function"
      ? await createImageBitmap(file)
      : await loadReceiptImage(file);
    const maxDimension = 1800;
    const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (typeof image.close === "function") {
      image.close();
    }
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Receipt compression failed.")), "image/jpeg", 0.78);
    });
    if (blob.size > 10 * 1024 * 1024) {
      throw new Error("The compressed receipt is still larger than 10 MB.");
    }
    return { blob, name: file.name || "receipt.jpg", original_type: file.type, captured_at: new Date().toISOString() };
  }

  function loadReceiptImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        URL.revokeObjectURL(url);
        resolve(image);
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Receipt image could not be opened."));
      };
      image.src = url;
    });
  }

  async function handleReceiptChange() {
    const file = elements.receiptInput.files && elements.receiptInput.files[0];
    if (!file) {
      return;
    }
    try {
      const receipt = await compressReceipt(file);
      if (state.activeId) {
        await idbPut(RECEIPT_STORE, Object.assign({}, receipt, { po_id: state.activeId }));
      } else {
        state.pendingReceipt = receipt;
      }
      await renderReceiptPreview(state.activeId);
      showNotice("Receipt attached locally.");
    } catch (error) {
      elements.receiptInput.value = "";
      showNotice(error.message || "Receipt could not be prepared.", "error");
    }
  }

  function bindEvents() {
    elements.registerDeviceButton.addEventListener("click", registerDevice);
    elements.refreshDeviceButton.addEventListener("click", () => syncAll({ showSuccess: true }));
    elements.newButton.addEventListener("click", async () => {
      elements.newButton.disabled = true;
      try {
        await startNewPurchaseOrder();
      } catch (error) {
        showNotice(error.message || "A PO number could not be reserved.", "error");
      } finally {
        renderDeviceState();
      }
    });
    elements.syncButton.addEventListener("click", () => syncAll({ showSuccess: true }));
    elements.openPendingButton.addEventListener("click", () => {
      elements.lookupPanel.hidden = !elements.lookupPanel.hidden;
      if (!elements.lookupPanel.hidden) elements.lookupNumber.focus();
    });
    elements.closeFormButton.addEventListener("click", closeForm);
    elements.form.addEventListener("submit", handleSave);
    elements.submitButton.addEventListener("click", handleSubmit);
    elements.cancelButton.addEventListener("click", handleCancel);
    elements.pdfButton.addEventListener("click", () => handleViewPdf(state.activeId));
    elements.jobSearch.addEventListener("focus", openJobOptions);
    elements.jobSearch.addEventListener("click", openJobOptions);
    elements.jobSearch.addEventListener("input", handleJobSearchInput);
    elements.jobSearch.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        closeJobOptions();
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        openJobOptions();
        const firstOption = elements.jobOptions.querySelector("[data-po-job-id]");
        if (firstOption) firstOption.focus();
        return;
      }

      if (event.key === "Enter" && !elements.jobOptions.hidden) {
        const options = Array.from(elements.jobOptions.querySelectorAll("[data-po-job-id]"));
        const exactValue = elements.jobSearch.value.trim().toLowerCase();
        const exactOption = options.find((option) => {
          const job = state.jobs.find((item) => String(item.id) === option.dataset.poJobId);
          return job && [getJgcEmployeeJobLabel(job), getJobDisplay(job), job.job_number].some((label) => String(label || "").trim().toLowerCase() === exactValue);
        });
        const option = exactOption || (options.length === 1 ? options[0] : null);
        if (option) {
          event.preventDefault();
          selectJob(option.dataset.poJobId);
        }
      }
    });
    elements.jobOptions.addEventListener("click", (event) => {
      const option = event.target.closest("[data-po-job-id]");
      if (option) {
        selectJob(option.dataset.poJobId);
      }
    });
    elements.jobClear.addEventListener("click", clearSelectedJob);
    [elements.manualJobNumber, elements.manualJobName].forEach((input) => {
      input.addEventListener("input", () => {
        if (hasManualJobEntry()) {
          selectJob("", { clearManual: false });
        } else {
          renderJobNotesPanel();
        }
      });
    });
    document.addEventListener("pointerdown", (event) => {
      if (!elements.jobPicker.contains(event.target)) {
        closeJobOptions();
      }
    });
    elements.addItemButton.addEventListener("click", () => addMaterialRow());
    elements.jobNotesToggle.addEventListener("click", () => {
      state.jobNotesExpanded = !state.jobNotesExpanded;
      renderJobNotesPanel();
    });
    elements.jobNotesList.addEventListener("click", (event) => {
      const addButton = event.target.closest("[data-po-job-note-add]");
      if (addButton) {
        addJobNoteItemToPo(addButton.dataset.poJobNoteAdd);
      }
    });
    elements.materialList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-remove-item]");
      if (!button) {
        return;
      }
      const rows = elements.materialList.querySelectorAll(".po-material-tile");
      if (rows.length === 1) {
        rows[0].querySelectorAll("input").forEach((input) => { input.value = ""; });
        rows[0].dataset.jobNoteItemId = "";
      } else {
        button.closest(".po-material-tile").remove();
      }
      renderJobNotesPanel();
    });
    elements.materialList.addEventListener("input", (event) => {
      const row = event.target.closest(".po-material-tile");
      if (!row || !row.dataset.jobNoteItemId) {
        return;
      }
      const description = row.querySelector('[data-item-field="description"]');
      const sourceItem = ((state.jobNotes && state.jobNotes.items) || []).find((item) => {
        return String(item.id) === String(row.dataset.jobNoteItemId);
      });
      if (!sourceItem
        || normalizeJobReference(description && description.value) !== normalizeJobReference(sourceItem.item_text)) {
        row.dataset.jobNoteItemId = "";
      }
      renderJobNotesPanel();
    });
    elements.receiptInput.addEventListener("change", handleReceiptChange);
    elements.search.addEventListener("input", renderList);
    elements.statusFilter.addEventListener("change", renderList);
    elements.lookupButton.addEventListener("click", () => {
      openPendingPoByNumber().catch((error) => showNotice(error.message || "Pending PO could not be opened.", "error"));
    });
    elements.lookupNumber.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        elements.lookupButton.click();
      }
    });
    document.querySelectorAll("[data-po-list-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        state.listTab = button.dataset.poListTab;
        document.querySelectorAll("[data-po-list-tab]").forEach((tab) => {
          tab.classList.toggle("active", tab === button);
          tab.classList.toggle("secondary", tab !== button);
        });
        if (window.matchMedia("(max-width: 780px)").matches) {
          button.scrollIntoView({ block: "nearest", inline: "center" });
        }
        renderList();
      });
    });
    elements.list.addEventListener("click", (event) => {
      const openButton = event.target.closest("[data-po-open]");
      const pdfButton = event.target.closest("[data-po-pdf]");
      const cancelButton = event.target.closest("[data-po-cancel]");
      if (openButton) {
        openForm(openButton.dataset.poOpen);
      } else if (pdfButton) {
        handleViewPdf(pdfButton.dataset.poPdf);
      } else if (cancelButton) {
        handleCancel(cancelButton.dataset.poCancel);
      }
    });
    window.addEventListener("online", () => {
      updateNetworkBadge();
      renderJobNotesPanel();
      syncAll();
    });
    window.addEventListener("offline", () => {
      updateNetworkBadge();
      updateSyncBadge();
      renderDeviceState();
      renderJobNotesPanel();
    });
    window.addEventListener("focus", () => {
      if (navigator.onLine && state.initialized) {
        syncAll();
      }
    });
    // Phones return to the app with visibilitychange rather than focus.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && navigator.onLine && state.initialized) {
        syncAll();
      }
    });
    // While POs wait on this phone, keep trying in the background: a weak signal often recovers within minutes.
    window.setInterval(() => {
      const waiting = state.drafts.some((draft) => draft.dirty || draft.assignment_dirty || draft.pending_submit || draft.pending_cancel);
      if (waiting && state.initialized && navigator.onLine && !document.hidden) {
        syncAll();
      }
    }, RETRY_EVERY_MS);
  }

  function captureElements() {
    Object.assign(elements, {
      currentUser: byId("poCurrentUser"),
      networkBadge: byId("poNetworkBadge"),
      syncBadge: byId("poSyncBadge"),
      rangeBadge: byId("poRangeBadge"),
      notice: byId("poNotice"),
      devicePanel: byId("poDevicePanel"),
      deviceTitle: byId("poDeviceTitle"),
      deviceMessage: byId("poDeviceMessage"),
      registerDeviceButton: byId("poRegisterDeviceButton"),
      refreshDeviceButton: byId("poRefreshDeviceButton"),
      newButton: byId("poNewButton"),
      syncButton: byId("poSyncButton"),
      listView: byId("poListView"),
      formView: byId("poFormView"),
      search: byId("poSearch"),
      statusFilter: byId("poStatusFilter"),
      openPendingButton: byId("poOpenPendingButton"),
      lookupPanel: byId("poLookupPanel"),
      lookupNumber: byId("poLookupNumber"),
      lookupButton: byId("poLookupButton"),
      list: byId("poList"),
      form: byId("poForm"),
      id: byId("poId"),
      revision: byId("poRevision"),
      numberDisplay: byId("poNumberDisplay"),
      formStatusBadge: byId("poFormStatusBadge"),
      unsavedEdits: byId("poUnsavedEdits"),
      unsavedEditDetails: byId("poUnsavedEditDetails"),
      closeFormButton: byId("poCloseFormButton"),
      orderDate: byId("poOrderDate"),
      jobPicker: byId("poJobPicker"),
      jobSearch: byId("poJobSearch"),
      jobClear: byId("poJobClear"),
      jobOptions: byId("poJobOptions"),
      job: byId("poJob"),
      manualJobNumber: byId("poManualJobNumber"),
      manualJobName: byId("poManualJobName"),
      supplierName: byId("poSupplierName"),
      notes: byId("poNotes"),
      jobNotesPanel: byId("poJobNotesPanel"),
      jobNotesToggle: byId("poJobNotesToggle"),
      jobNotesSummary: byId("poJobNotesSummary"),
      jobNotesBody: byId("poJobNotesBody"),
      jobNotesStatus: byId("poJobNotesStatus"),
      jobNotesList: byId("poJobNotesList"),
      addItemButton: byId("poAddItemButton"),
      materialList: byId("poMaterialList"),
      receiptInput: byId("poReceiptInput"),
      receiptPreview: byId("poReceiptPreview"),
      saveButton: byId("poSaveButton"),
      submitButton: byId("poSubmitButton"),
      pdfButton: byId("poPdfButton"),
      cancelButton: byId("poCancelButton")
    });
  }

  async function initialize() {
    captureElements();
    bindEvents();
    if (window.JgcPaperPo) state.paper = window.JgcPaperPo.initialize({
      elements, collect: collectFormData, formatDate, selectJob, addRow: addMaterialRow, closeJobOptions,
      author: () => (state.activeId && getRecord(state.activeId)?.po.creator_name) || state.profile?.display_name || "",
      isCurrent: () => Boolean(state.user && state.user.id === state.storageAccountId && state.activeId),
      checkpoint: async () => {
        const record = state.activeId && getRecord(state.activeId);
        if (!record || !state.user || record.po.creator_profile_id !== state.user.id || !EDITABLE_STATUSES.has(record.po.workflow_status) || state.formLocked) return false;
        await saveDraftLocally({ checkpoint: true }); updateSyncBadge(); return true;
      }
    });
    updateIcons();
    updateNetworkBadge();

    state.client = createJgcSupabaseClient();
    state.worker = requireJgcWorker();
    if (!state.client) {
      showNotice("Supabase is not available.", "error");
      return;
    }

    try {
      const sessionResult = await state.client.auth.getSession();
      state.user = sessionResult.data && sessionResult.data.session ? sessionResult.data.session.user : null;
      if (!state.user) {
        window.location.href = "index.html";
        return;
      }
      state.storageAccountId = state.user.id;
      state.client.auth.onAuthStateChange((_event, session) => {
        if (!session || session.user.id !== state.storageAccountId) {
          state.paper?.reset();
          state.user = null;
          state.drafts = [];
          state.serverRecords = [];
          state.pendingReceipt = null;
          state.handoffRecordIds.clear();
          state.initialized = false;
          if (state.db) state.db.close();
          clearReceiptPreview();
          elements.formView.hidden = true;
          elements.list.textContent = "";
          showNotice("Your account changed. Reopen Purchase Orders to continue.", "warning");
        }
      });
      state.db = await openDatabase();
      state.deviceToken = await getOrCreateDeviceToken();
      await loadOfflineState();
      renderIdentity();
      renderReferenceOptions();
      renderDeviceState();
      renderJobNotesPanel();
      renderList();
      updateSyncBadge();

      if (navigator.onLine) {
        await syncAll();
      }

      state.initialized = true;
      const requestedId = new URLSearchParams(window.location.search).get("po");
      if (requestedId && getRecord(requestedId)) {
        await openForm(requestedId);
      }
    } catch (error) {
      showNotice(error.message || "Purchase Orders could not be loaded.", "error");
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize);
  } else {
    initialize();
  }
})();
