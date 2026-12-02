/* Shared calendar presentation and quarter-hour controls. Saved times stay in HH:mm. */
(function () {
  const pickers = new Map();
  let activePicker = null;

  function formatTime(value, compact = false) {
    if (!value) return "";
    const [hour, minute] = String(value).slice(0, 5).split(":").map(Number);
    return (hour % 12 || 12) + (compact && !minute ? "" : ":" + String(minute).padStart(2, "0")) + " " + (hour < 12 ? "AM" : "PM");
  }

  function eventTitle(event, fallback = "Event") {
    const title = String(event.title || "").trim();
    const job = String(event.job_name || "").trim();
    const isWork = !event.event_type || event.event_type === "work";
    return isWork && title && job && title.toLowerCase() !== job.toLowerCase()
      ? title + " — " + job
      : title || job || event.location || fallback;
  }

  function lastDate(event) {
    return event.end_date || event.event_date;
  }

  function includesDate(event, date) {
    return Boolean(event.event_date && event.event_date <= date && date <= lastDate(event));
  }

  function dateRange(event, format) {
    if (!event.event_date) return "";
    const start = format(event.event_date);
    return lastDate(event) === event.event_date ? start : start + " – " + format(lastDate(event));
  }

  function shortDate(value) {
    return new Date(value + "T12:00:00").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
  }

  function eventWhen(event) {
    if (lastDate(event) === event.event_date) {
      return [formatTime(event.start_time), event.end_time && "to " + formatTime(event.end_time)].filter(Boolean).join(" ");
    }
    const start = [shortDate(event.event_date), formatTime(event.start_time)].filter(Boolean).join(", ");
    const end = [shortDate(event.end_date), formatTime(event.end_time)].filter(Boolean).join(", ");
    return start + " – " + end;
  }

  function timeOnDay(event, date) {
    if (date === event.event_date) return formatTime(event.start_time, true);
    return date === event.end_date && event.end_time ? "Until " + formatTime(event.end_time, true) : "";
  }

  function closeTimePicker(restoreFocus = false) {
    if (!activePicker) return false;
    const picker = activePicker;
    picker.panel.hidden = true;
    picker.trigger.setAttribute("aria-expanded", "false");
    activePicker = null;
    if (restoreFocus) picker.trigger.focus({ preventScroll: true });
    return true;
  }

  function setTime(id, value) {
    const input = document.getElementById(id);
    if (!input) return;
    input.dataset.previousTime = input.value;
    input.value = String(value || "").slice(0, 5);
    const picker = pickers.get(id);
    if (picker) picker.trigger.textContent = formatTime(input.value) || "Choose time";
  }

  function linkTimeFields(startId, endId) {
    const start = document.getElementById(startId);
    if (!start || start.dataset.linkedEnd) return;
    start.dataset.linkedEnd = endId;
    start.addEventListener("change", () => {
      const toMinutes = (value) => {
        if (!value) return NaN;
        const [hour, minute] = value.split(":").map(Number);
        return hour * 60 + minute;
      };
      const oldStart = toMinutes(start.dataset.previousTime);
      const newStart = toMinutes(start.value);
      const oldEnd = toMinutes(document.getElementById(endId).value);
      const duration = Number.isFinite(oldEnd - oldStart) ? ((oldEnd - oldStart + 1440) % 1440 || 30) : 30;
      const newEnd = (newStart + duration) % 1440;
      setTime(endId, String(Math.floor(newEnd / 60)).padStart(2, "0") + ":" + String(newEnd % 60).padStart(2, "0"));
    });
  }

  function createTimePicker(id, label) {
    const input = document.getElementById(id);
    if (!input || pickers.has(id)) return;
    input.type = "hidden";
    const wrap = document.createElement("div");
    wrap.className = "schedule-time-picker";
    input.before(wrap);
    wrap.append(input);
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "schedule-time-trigger";
    trigger.id = id + "Button";
    trigger.setAttribute("aria-label", label);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", id + "Picker");
    const panel = document.createElement("div");
    panel.id = id + "Picker";
    panel.className = "schedule-time-popover";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", label + " picker");
    wrap.append(trigger, panel);
    document.querySelector('label[for="' + id + '"]')?.setAttribute("for", trigger.id);
    const picker = { input, trigger, panel, wrap };
    pickers.set(id, picker);

    function render() {
      const [hour, minute] = (input.value || "07:00").split(":").map(Number);
      panel.replaceChildren();
      const heading = document.createElement("strong");
      heading.className = "schedule-time-heading";
      heading.textContent = formatTime(input.value || "07:00");
      panel.append(heading);
      const columns = document.createElement("div");
      columns.className = "schedule-time-columns";
      const values = [
        { name: "Hour", choices: Array.from({ length: 12 }, (_, i) => i + 1), selected: hour % 12 || 12 },
        // Keep an existing off-quarter time until the user deliberately changes it.
        { name: "Minute", choices: [...new Set([0, 15, 30, 45, minute])].sort((a, b) => a - b), selected: minute },
        { name: "Period", choices: ["AM", "PM"], selected: hour < 12 ? "AM" : "PM" }
      ];
      values.forEach(({ name, choices, selected }) => {
        const group = document.createElement("div");
        group.className = "schedule-time-group schedule-time-" + name.toLowerCase();
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", name);
        const caption = document.createElement("span");
        caption.textContent = name;
        group.append(caption);
        choices.forEach((choice) => {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = name === "Minute" ? String(choice).padStart(2, "0") : choice;
          button.setAttribute("aria-pressed", String(choice === selected));
          button.addEventListener("click", () => {
            let nextHour = hour;
            let nextMinute = minute;
            if (name === "Hour") nextHour = choice % 12 + (hour >= 12 ? 12 : 0);
            if (name === "Minute") nextMinute = choice;
            if (name === "Period") nextHour = hour % 12 + (choice === "PM" ? 12 : 0);
            setTime(id, String(nextHour).padStart(2, "0") + ":" + String(nextMinute).padStart(2, "0"));
            input.dispatchEvent(new Event("change", { bubbles: true }));
            render();
            const nextGroup = panel.querySelector('[aria-label="' + name + '"]');
            nextGroup.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
          });
          group.append(button);
        });
        columns.append(group);
      });
      panel.append(columns);
      const done = document.createElement("button");
      done.type = "button";
      done.className = "schedule-time-done";
      done.textContent = "Done";
      done.addEventListener("click", () => closeTimePicker(true));
      panel.append(done);
    }

    trigger.addEventListener("click", () => {
      if (activePicker === picker) { closeTimePicker(); return; }
      closeTimePicker();
      activePicker = picker;
      render();
      panel.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      panel.classList.toggle("align-right", wrap.getBoundingClientRect().left + 280 > document.documentElement.clientWidth - 12);
      panel.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
    });
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeTimePicker(true);
      }
    });
    input.addEventListener("change", () => { trigger.textContent = formatTime(input.value) || "Choose time"; });
    setTime(id, input.value);
  }

  document.addEventListener("pointerdown", (event) => {
    if (activePicker && !activePicker.wrap.contains(event.target)) closeTimePicker();
  });
  document.addEventListener("focusin", (event) => {
    if (activePicker && !activePicker.wrap.contains(event.target)) closeTimePicker();
  });
  function getSavedScheduleWorkers(event, activeAccounts) {
    if (!event) return [];
    const aliases = new Set(activeAccounts.flatMap((account) =>
      [account.id, account.profile_id, account.worker_key, account.display_name, account.email]
        .map(normalizeWorkerName).filter(Boolean)
    ));
    const { employee_names: names = [], employee_keys: keys = [], employee_emails: emails = [] } = event;
    const savedNames = names || [], savedKeys = keys || [], savedEmails = emails || [];
    return Array.from({ length: Math.max(savedNames.length, savedKeys.length, savedEmails.length) }, (_, index) => ({
      display_name: savedNames[index] || "",
      worker_key: savedKeys[index] || "",
      email: savedEmails[index] || ""
    })).filter((worker) => {
      const workerAliases = Object.values(worker).map(normalizeWorkerName).filter(Boolean);
      return workerAliases.length && !workerAliases.some((alias) => aliases.has(alias));
    });
  }

  function showSavedScheduleWorkers(elementId, event, activeAccounts) {
    const note = document.getElementById(elementId);
    const saved = getSavedScheduleWorkers(event, activeAccounts);
    note.textContent = saved.length
      ? "Previously recorded: " + saved.map((worker) => worker.display_name || worker.worker_key || worker.email).join(", ")
      : "";
    note.hidden = !saved.length;
  }

  function scheduleEmployeeFields(selected, saved) {
    return {
      employee_names: selected.map((worker) => worker.display_name || worker.worker_key || worker.email || "Employee").concat(saved.map((worker) => worker.display_name)),
      employee_keys: selected.map((worker) => worker.worker_key || worker.display_name || worker.email || "").concat(saved.map((worker) => worker.worker_key)),
      employee_emails: selected.concat(saved).map((worker) => worker.email || "")
    };
  }

  window.JgcScheduleUI = { createTimePicker, setTime, linkTimeFields, closeTimePicker, formatTime, eventTitle, lastDate, includesDate, dateRange, eventWhen, timeOnDay, getSavedScheduleWorkers, showSavedScheduleWorkers, scheduleEmployeeFields };
})();
