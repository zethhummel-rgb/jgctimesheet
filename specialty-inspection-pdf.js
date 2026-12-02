/* Shared report model for downloads and emailed inspection attachments. */
window.JGCSpecialtyInspectionPdf = (() => {
    const reports = {
        harness: { title: "Harness inspection", category: "Fall protection", file: "harness", count: 15 },
        "aerial lifts": { title: "Aerial lift inspection", category: "Pre-use inspection", file: "aerial-lifts", count: 21, warning: "If the aerial lift fails any part of this inspection, remove the key and report the problem to your supervisor. Do not operate. If anything has been jerry-rigged, notify your supervisor at once." },
        "fork lift": { title: "Forklift inspection", category: "Pre-use inspection", file: "forklift", count: 26 },
        "tele handler": { title: "Telehandler inspection", category: "Pre-use inspection", file: "tele-handler", count: 16, warning: "Carry out all checks in line with the manufacturer's operator's manual." }
    };
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const format = record => reports[String(record?.inspection_type || "").trim().toLowerCase()];
    const str = value => String(value ?? "").trim();
    const hasNumber = value => /^\d+$/.test(value);
    const text = value => str(value) || "Not recorded";
    const compactStatus = outcome => /^(Pass|Fail|N\/A|Confirmed)$/.test(outcome);

    function result(value) {
        const label = str(value);
        if (/^(p|pass|sat|satisfactory|ok|okay)$/i.test(label)) return "Pass";
        if (/^(f|fail|failed|uns|unsatisfactory|defect|defective)$/i.test(label)) return "Fail";
        if (/^(na|n\/a|not applicable)$/i.test(label)) return "N/A";
        return label ? "Recorded: " + label : "Not recorded";
    }

    function choices(values, labels) {
        const marked = values.map((value, index) => /^(x|on|yes|checked|selected|true|1)$/i.test(value)
            ? labels[index] || value : result(value)).filter((_, index) => values[index]);
        return marked.length > 1 ? marked.join(" / ") : marked[0] || "Not recorded";
    }

    function check(item, outcome, condition = "") {
        return { item, condition, outcome };
    }

    function model(record) {
        const report = format(record);
        const kind = report.file;
        const form = record.form_data || {};
        const fields = Array.isArray(form.fields) ? form.fields.filter(field => field && str(field.value)) : [];
        const used = new Set();
        const rows = (Array.isArray(form.rows) ? form.rows : [])
            .filter(row => Array.isArray(row?.cells)).map(row => row.cells.map(str));
        const take = pattern => {
            const field = fields.find(entry => !used.has(entry) && pattern.test(str(entry.label)));
            if (field) used.add(field);
            return str(field?.value);
        };
        const group = (heading, items) => ({ heading, items });
        const numbered = (cells, start, outcome) => check(cells[start] + ". " + cells[start + 1], outcome);
        const job = form.job_context || {};
        const project = take(/^(project(?: \/ site| \/ job)?|job(?: number)?|location of use|site location)$/i)
            || str(job.project || job.location || record.project || record.location);
        const date = take(kind === "harness" ? /^date of inspection$/i : /^(date|date of inspection)$/i) || str(record.inspection_date);
        const submittedBy = str(record.worker_display_name || record.summary?.completed_by || record.worker_name);
        const fieldsOut = [["Inspection date", date], [kind === "aerial-lifts" ? "Location of use" : "Project / site", project]];
        const notes = [];
        const signoff = [];
        let columns;
        let weekly = [];
        let precautions = [];
        const checklistLabels = new Set();

        if (kind === "harness") {
            const inspector = take(/^inspector(?: name)?$/i);
            fieldsOut.push(["Harness serial no.", take(/serial number/i)], ["Inspector", inspector]);
            signoff.push(["Inspector signature", take(/^signature$/i)], ["Date signed", take(/^date$/i)]);
            notes.push(["Further action", take(/further action/i)]);
            const components = new Map();
            rows.filter(cells => cells.length >= 4 && cells[0] && cells[1] && !/^possible defect$/i.test(cells[1]))
                .forEach(([part, defect, condition, answer]) => {
                    if (!components.has(part)) components.set(part, []);
                    components.get(part).push(check(defect, result(answer), condition));
                    checklistLabels.add(defect.toLowerCase());
                });
            const groups = Array.from(components, ([part, items]) => group(part, items));
            const split = groups.length === 4 ? 2 : Math.ceil(groups.length / 2);
            columns = [groups.slice(0, split), groups.slice(split)];
        } else if (kind === "aerial-lifts") {
            const operator = take(/operator.*name|^inspector$/i);
            fieldsOut.push(["Lift ID", take(/lift id/i)], ["Unit type", take(/unit type/i)],
                ["Unit hours", take(/current unit hours|machine hours/i)], ["Operator", operator]);
            const operating = [];
            const equipment = [];
            rows.forEach(cells => {
                if (hasNumber(cells[0]) && cells[1]) {
                    checklistLabels.add(cells[1].toLowerCase());
                    const item = numbered(cells, 0, choices(cells.slice(2), ["Pass", "Fail", "N/A"]));
                    if (Number(cells[0]) > 21) precautions.push(item);
                    else (Number(cells[0]) <= 11 ? operating : equipment).push(item);
                } else if (cells.length === 2 && cells[0] && !/^safety item$/i.test(cells[0])) {
                    checklistLabels.add(cells[0].toLowerCase());
                    const outcome = /^(yes|checked|x|true|1)$/i.test(cells[1]) ? "Confirmed"
                        : /^(no|false|0)?$/i.test(cells[1]) ? "Not confirmed" : result(cells[1]);
                    precautions.push(check(cells[0], outcome));
                }
            });
            const comments = take(/^(comments?|notes|corrective action)$/i);
            if (comments) notes.push(["Comments / corrective action", comments]);
            signoff.push(["Operator / inspector", operator]);
            const signature = take(/signature/i);
            if (signature) signoff.push(["Recorded signature", signature]);
            columns = [[group("Controls & alarms", operating)], [group("Platform & equipment", equipment)]];
        } else if (kind === "forklift") {
            const equipment = take(/^(forklift|equipment)$/i);
            const brand = take(/^brand$/i);
            const time = take(/^time$/i);
            if (time) fieldsOut[0] = ["Inspection date / time", [date, time].filter(Boolean).join(" / ")];
            const operator = take(/operator.*name|^inspector$/i);
            const supervisor = take(/supervisor.*name/i);
            fieldsOut.push(["Forklift", equipment || brand], ["Identification", take(/^identification$/i)],
                ["Rated capacity", take(/^capacity$/i)], ["Hours / mileage", take(/hours\s*\/\s*mileage/i)]);
            if (brand && equipment && equipment !== brand) fieldsOut.push(["Brand", brand]);
            notes.push(["Comments", take(/^comments?$/i)]);
            signoff.push(["Operator name / signature", operator], ["Supervisor name / signature", supervisor]);
            const visual = [];
            const operational = [];
            rows.forEach(cells => {
                if (hasNumber(cells[0]) && cells[1]) {
                    checklistLabels.add(cells[1].toLowerCase());
                    (Number(cells[0]) <= 13 ? visual : operational).push(numbered(cells, 0, choices(cells.slice(2), ["Pass", "Fail", "N/A"])));
                } else {
                    [0, 4].forEach(start => {
                        const item = cells[start] || "";
                        if (!/^\d+\./.test(item)) return;
                        checklistLabels.add(item.toLowerCase());
                        (start === 0 ? visual : operational).push(check(item, choices(cells.slice(start + 1, start + 4), ["Pass", "Fail", "N/A"])));
                    });
                }
            });
            columns = [[group("Visual inspection", visual)], [group("Operational inspection", operational)]];
        } else {
            const operator = take(/^(operator name|inspector)$/i);
            fieldsOut.push(["Telehandler", take(/^(telehandler|make and model|equipment)$/i)],
                ["Plant or serial no.", take(/plant or serial no/i)], ["Machine hours", take(/machine hours/i)], ["Operator", operator]);
            const week = take(/week commencing/i);
            if (week) fieldsOut.push(["Week commencing", week]);
            notes.push(["Comments", take(/^comments?$/i)]);
            signoff.push(["Operator signature", take(/^signature$/i)]);
            const walkaround = [];
            const controls = [];
            rows.forEach(cells => {
                if (hasNumber(cells[0]) && cells[1]) {
                    checklistLabels.add(cells[1].toLowerCase());
                    (Number(cells[0]) <= 9 ? walkaround : controls).push(numbered(cells, 0, choices(cells.slice(2), ["Pass", "Fail", "N/A"])));
                } else if (cells.length >= 15 && cells[0] && !/^inspection (?:item|check)/i.test(cells[0])) {
                    weekly.push({ item: cells[0], outcomes: days.map((_, index) => choices(cells.slice(1 + index * 2, 3 + index * 2), ["Fail", "Pass"])) });
                    checklistLabels.add(cells[0].toLowerCase());
                }
            });
            columns = [[group("Walkaround", walkaround)], [group("Cab & operating checks", controls)]];
        }

        const company = take(/^company$/i) || str(record.summary?.company);
        if (company) fieldsOut.push(["Inspector company", company]);
        if (submittedBy && ![...fieldsOut, ...signoff].some(([, value]) => value === submittedBy)) {
            fieldsOut.push(["Submitted by", submittedBy]);
        }
        fields.forEach(field => {
            const label = str(field.label);
            if (used.has(field) || checklistLabels.has(label.toLowerCase())) return;
            if (/^(p|pass|f|fail|sat|uns|n\/?a|radio|text|select|checkbox)?$/i.test(label)
                && rows.length && (!label || /^(p|pass|f|fail|sat|uns|n\/?a|on|selected|yes|no)$/i.test(str(field.value)))) return;
            (/comment|further action|notes|corrective action/i.test(label) ? notes : /signature|sign.?off/i.test(label) ? signoff : fieldsOut)
                .push([label || "Saved field", str(field.value)]);
        });

        const outcomes = columns.flat().flatMap(section => section.items.map(row => row.outcome))
            .concat(weekly.flatMap(row => row.outcomes));
        const passed = outcomes.filter(value => value === "Pass").length;
        const failed = outcomes.filter(value => /(?:^| \/ )Fail(?: \/ |$)/.test(value)).length;
        const na = outcomes.filter(value => value === "N/A").length;
        const entered = outcomes.filter(value => value !== "Not recorded").length;
        const missing = outcomes.length - passed - na - failed;
        const incomplete = missing > 0 || outcomes.length < report.count || weekly.length > 0;
        const allPrecautions = precautions.length >= 9 && precautions.every(row => row.outcome === "Confirmed" || row.outcome === "Pass" || row.outcome === "N/A");
        let status = [weekly.length ? "Weekly record" : "Incomplete checks", "neutral"];
        if (failed || precautions.some(row => /^(Fail|Fail \/)/.test(row.outcome))) status = ["Defect recorded", "fail"];
        else if (!incomplete && passed) {
            if (kind === "aerial-lifts" && !allPrecautions) status = ["Review precautions", "neutral"];
            else status = [kind === "harness" ? "Fit for service" : kind === "forklift" ? "Satisfactory" : "Checks passed", "pass"];
        } else if (!incomplete) status = ["No applicable results", "neutral"];
        if (kind === "harness" && failed) notes.push(["Service status", "Remove from service."]);
        if (weekly.length && !failed) status = ["Weekly record", "neutral"];

        return {
            ...report, fields: fieldsOut, notes, signoff, columns, weekly, precautions, status,
            metrics: [["Checks recorded", entered], ["Pass", passed], ["Fail", failed], ["N/A", na]],
            notice: report.warning || "",
            filename: report.file + "-" + (str(record.inspection_date).match(/^\d{4}-\d{2}-\d{2}$/) ? record.inspection_date : "inspection") + ".pdf"
        };
    }

    const palette = {
        ink: "#13291f", forest: "#124232", green: "#146849", sage: "#edf4ef", line: "#cddbd1", muted: "#4a6054",
        pass: "#176144", passFill: "#e2f1e7", fail: "#942d36", failFill: "#fae8e9",
        neutral: "#344e64", neutralFill: "#eaf0f5", white: "#ffffff"
    };
    const statusTone = outcome => /(?:^| \/ )Fail(?: \/ |$)/.test(outcome) ? "fail"
        : /^(Pass|Confirmed)$/.test(outcome) ? "pass" : "neutral";

    let logoPromise;
    function loadLogo() {
        if (!logoPromise) logoPromise = new Promise(resolve => {
            const logo = new Image();
            logo.onload = () => {
                const canvas = document.createElement("canvas");
                canvas.width = 400;
                canvas.height = Math.round(canvas.width * logo.naturalHeight / logo.naturalWidth);
                try {
                    canvas.getContext("2d").drawImage(logo, 0, 0, canvas.width, canvas.height);
                    resolve({ data: canvas.toDataURL("image/png"), ratio: canvas.height / canvas.width });
                } catch {
                    resolve(null);
                }
            };
            logo.onerror = () => resolve(null);
            logo.src = "logo.webp";
        });
        return logoPromise;
    }

    function renderPdf(doc, report, logo) {
        const p = palette;
        const left = 32;
        const right = 580;
        const width = right - left;
        const bottom = 749;
        const gap = 12;
        const half = (width - gap) / 2;
        let y = 0;

        function write(value, x, baseline, size = 9, colour = p.ink, bold = false, align = "left") {
            doc.setFont("helvetica", bold ? "bold" : "normal");
            doc.setFontSize(size);
            doc.setTextColor(colour);
            doc.text(value, x, baseline, { align });
        }
        function wrap(value, lineWidth, size = 9, bold = false) {
            doc.setFont("helvetica", bold ? "bold" : "normal");
            doc.setFontSize(size);
            return doc.splitTextToSize(value, lineWidth);
        }
        function block(lines, x, firstBaseline, size, colour, bold) {
            lines.forEach((line, index) => write(line, x, firstBaseline + index * (size + 2), size, colour, bold));
        }
        function line(x1, x2, at, color = p.line, weight = 0.45) {
            doc.setDrawColor(color);
            doc.setLineWidth(weight);
            doc.line(x1, at, x2, at);
        }
        function box(x, top, w, h, fill, rounded = 0) {
            doc.setFillColor(fill);
            doc.roundedRect(x, top, w, h, rounded, rounded, "F");
        }
        function outline(x, top, w, h) {
            doc.setDrawColor(p.line);
            doc.setLineWidth(0.45);
            doc.roundedRect(x, top, w, h, 4, 4, "S");
        }
        function heading(label, detail = "") {
            ensure(29);
            write(label, left, y + 11, 11, p.forest, true);
            if (detail) write(detail, right, y + 11, 8, p.muted, false, "right");
            y += 17;
        }
        function newPage() {
            doc.addPage();
            write(report.title, left, 35, 13, p.forest, true);
            write("CONTINUED", right, 35, 8, p.muted, true, "right");
            line(left, right, 44, p.green, 0.7);
            y = 55;
        }
        function ensure(height) {
            if (y + height > bottom) newPage();
        }
        function band(entries, columns, fill) {
            const w = width / columns;
            for (let index = 0; index < entries.length; index += columns) {
                const batch = entries.slice(index, index + columns);
                const values = batch.map(([, value]) => wrap(text(value), w - 20, 9.5, true));
                if (Math.max(...values.map(lines => lines.length)) > 8) {
                    batch.forEach(([label, value]) => panel(label, text(value), fill));
                    continue;
                }
                const height = 21 + Math.max(...values.map(lines => lines.length)) * 12;
                ensure(height);
                box(left, y, width, height, fill, 5);
                outline(left, y, width, height);
                batch.forEach(([label], i) => {
                    const x = left + i * w + 10;
                    write(label.toUpperCase(), x, y + 12, 7.2, p.muted, true);
                    block(values[i], x, y + 24, 9.5, p.ink, true);
                });
                y += height + 3;
            }
        }
        function panel(label, value, fill) {
            const lines = wrap(text(value), width - 20, 9);
            let offset = 0;
            while (offset < lines.length) {
                ensure(43);
                const pageLines = lines.slice(offset, offset + Math.floor((bottom - y - 25) / 11));
                box(left, y, width, 25 + pageLines.length * 11, fill, 5);
                outline(left, y, width, 25 + pageLines.length * 11);
                write(offset ? label + " (continued)" : label, left + 10, y + 13, 9, p.forest, true);
                block(pageLines, left + 10, y + 25, 9, p.ink, false);
                y += 31 + pageLines.length * 11;
                offset += pageLines.length;
            }
        }
        function checklistColumn(sections, x, w, condition = false) {
            const resultW = condition ? 60 : 68;
            const conditionW = condition ? 102 : 0;
            sections.forEach(({ heading: label, items }) => {
                if (!items.length) return;
                const rowHeading = () => {
                    box(x, y, w, 17, p.sage, 3);
                    outline(x, y, w, 17);
                    write(label, x + 7, y + 12, 8.6, p.forest, true);
                    y += 17;
                };
                ensure(37);
                rowHeading();
                items.forEach(({ item, condition: conditionText, outcome }) => {
                    const cells = [
                        wrap(item, w - resultW - conditionW - 14, 8.2),
                        condition ? wrap(conditionText || "-", conditionW - 10, 8.2) : [],
                        wrap(outcome, resultW - 10, 7.9, true)
                    ];
                    const length = Math.max(...cells.map(lines => lines.length));
                    const tone = statusTone(outcome);
                    let offset = 0;
                    while (offset < length) {
                        if (y + 23 > bottom || (offset === 0 && length < 8 && y + length * 10.2 + 6 > bottom)) {
                            newPage();
                            rowHeading();
                        }
                        const count = Math.min(length - offset, Math.floor((bottom - y - 6) / 10.2));
                        const height = Math.max(16, 5 + count * 10.2);
                        box(x, y, w, height, tone === "fail" ? p.failFill : p.white);
                        block(cells[0].slice(offset, offset + count), x + 7, y + 12, 8.2, p.ink, false);
                        block(cells[1].slice(offset, offset + count), x + w - resultW - conditionW + 5, y + 12, 8.2, p.muted, false);
                        const resultX = x + w - resultW + 5;
                        if (offset === 0 && compactStatus(outcome)) {
                            const chipWidth = outcome === "Confirmed" ? 51 : 29;
                            box(resultX, y + 2.5, chipWidth, 11, tone === "fail" ? p.white : p[tone + "Fill"], 2.5);
                            write(outcome, resultX + chipWidth / 2, y + 10.5, 7.4, p[tone], true, "center");
                        } else {
                            block(cells[2].slice(offset, offset + count), resultX, y + 11.5, 7.9, p[tone], true);
                        }
                        y += height;
                        line(x, x + w, y);
                        offset += count;
                    }
                });
                y += 7;
            });
        }
        function paired(columns, condition) {
            const startY = y;
            const startPage = doc.getCurrentPageInfo().pageNumber;
            checklistColumn(columns[0], left, half, condition);
            const endPage = doc.getCurrentPageInfo().pageNumber;
            if (endPage !== startPage) {
                y += 6;
                checklistColumn(columns[1], left, width, condition);
                return;
            }
            const leftEnd = y;
            y = startY;
            checklistColumn(columns[1], left + half + gap, half, condition);
            if (doc.getCurrentPageInfo().pageNumber === startPage) y = Math.max(leftEnd, y);
        }

        if (logo) {
            const logoWidth = Math.min(127, 61 / logo.ratio);
            doc.addImage(logo.data, "PNG", left - 9, 14, logoWidth, logoWidth * logo.ratio, undefined, "FAST");
        }
        else write("John Gordon Construction", left, 56, 15, p.forest, true);
        line(left, right, 77, p.green, 1.4);
        write(report.category.toUpperCase(), left, 96, 8.4, p.green, true);
        write(report.title, left, 122, 25, p.ink, true);
        const [status, tone] = report.status;
        box(right - 121, 98, 121, 24, p[tone + "Fill"], 5);
        write(status, right - 60.5, 113.5, 9, p[tone], true, "center");
        y = 135;
        band(report.fields, report.file === "harness" ? 2 : 3, p.sage);
        y += 7;
        ensure(40);
        const metricWidth = width / 4;
        outline(left, y, width, 32);
        report.metrics.forEach(([label, value], index) => {
            const x = left + index * metricWidth;
            if (index) {
                doc.setDrawColor(p.line);
                doc.line(x, y, x, y + 32);
            }
            if (index === 2 && value > 0) box(x + 2, y + 2, metricWidth - 4, 28, p.failFill, 3);
            write(String(value), x + 9, y + 22, 15, index === 2 && value > 0 ? p.fail : p.forest, true);
            write(label, x + 31, y + 21, 8.5, p.muted, true);
        });
        y += 43;

        if (report.columns.flat().some(group => group.items.length)) {
            heading("Inspection checklist", report.file === "harness" ? "Condition and result" : "Result");
            paired(report.columns, report.file === "harness");
        }
        if (report.weekly.length) {
            heading("Weekly inspection checklist");
            checklistColumn([{
                heading: days.join("  /  "),
                items: report.weekly.map(row => check(row.item + "   |   " + row.outcomes.map((outcome, i) => days[i] + ": " + outcome).join("  /  "), ""))
            }], left, width);
        }
        if (report.precautions.length) {
            heading("Safety precautions");
            const mid = Math.ceil(report.precautions.length / 2);
            paired([[{ heading: "Site precautions", items: report.precautions.slice(0, mid) }],
                [{ heading: "Site precautions (continued)", items: report.precautions.slice(mid) }]], false);
        }
        if (report.notice) panel("Inspection instructions", report.notice, p.sage);
        report.notes.forEach(([label, value]) => panel(label, value, tone === "fail" ? p.failFill : p.sage));
        if (report.signoff.length) {
            ensure(53);
            heading("Sign-off");
            band(report.signoff, 2, p.sage);
        }
        const pages = doc.getNumberOfPages();
        for (let page = 1; page <= pages; page++) {
            doc.setPage(page);
            line(left, right, 763);
            write("JOHN GORDON CONSTRUCTION  /  INSPECTION RECORD", left, 776, 7.2, p.muted, true);
            write(page + " / " + pages, right, 776, 7.2, p.muted, false, "right");
        }
    }

    const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
    const multiline = value => esc(text(value)).replace(/\r?\n/g, "<br>");

    async function html(record) {
        const report = model(record);
        const logo = await loadLogo();
        const [status, tone] = report.status;
        const p = palette;
        const band = (entries, columns) => {
            const rows = [];
            for (let i = 0; i < entries.length; i += columns) {
                rows.push("<tr>" + entries.slice(i, i + columns).map(([label, value]) => '<td width="' + (100 / columns) + '%" style="background:' + p.sage + ';padding:6px 8px;"><small>' + esc(label.toUpperCase()) + "</small><br><b>" + multiline(value) + "</b></td>").join("") + "</tr>");
            }
            return '<table width="100%" cellspacing="3" style="margin:6px 0;">' + rows.join("") + "</table>";
        };
        const groups = sections => sections.filter(section => section.items.length).map(({ heading, items }) =>
            '<table width="100%" cellspacing="0" cellpadding="3" style="margin:0 0 5px"><thead><tr><th colspan="3" align="left" bgcolor="' + p.sage + '" style="color:' + p.forest + '">' + esc(heading) + "</th></tr></thead><tbody>" +
            items.map(({ item, condition, outcome }) => {
                const tone = statusTone(outcome);
                const label = compactStatus(outcome)
                    ? '<span style="border-radius:3px;padding:1px 4px;background:' + p[tone + "Fill"] + '">' + esc(outcome) + "</span>"
                    : esc(outcome);
                return '<tr bgcolor="' + (tone === "fail" ? p.failFill : p.white) + '"><td>' + esc(item) + "</td><td>" +
                    (condition ? multiline(condition) : "") + '</td><td style="color:' + p[tone] + '"><b>' + label + "</b></td></tr>";
            }).join("") + "</tbody></table>").join("");
        const paired = columns => '<table width="100%" cellspacing="5"><tr>' + columns.map(column =>
            '<td width="50%" valign="top">' + groups(column) + "</td>").join("") + "</tr></table>";
        const panel = (label, value) => '<p style="background:' + p.sage + ';padding:8px;"><b>' + esc(label) + "</b><br>" + multiline(value) + "</p>";
        const weekly = report.weekly.length ? "<h2>Weekly inspection checklist</h2><table width=\"100%\" cellpadding=\"4\"><tr><th>Item</th>" +
            days.map(day => "<th>" + day + "</th>").join("") + "</tr>" + report.weekly.map(row =>
                "<tr><td>" + esc(row.item) + "</td>" + row.outcomes.map(outcome => "<td>" + esc(outcome) + "</td>").join("") + "</tr>").join("") + "</table>" : "";
        const mid = Math.ceil(report.precautions.length / 2);
        const precautions = mid ? "<h2>Safety precautions</h2>" + paired([
            [{heading: "Site precautions", items: report.precautions.slice(0, mid)}],
            [{heading: "Site precautions (continued)", items: report.precautions.slice(mid)}]]) : "";
        return '<!doctype html><html lang="en"><meta charset="utf-8"><style>body{font:9pt Arial,sans-serif;color:' + p.ink +
            ';margin:24px}h1{font-size:24pt;margin:3px 0}h2{font-size:12pt;margin:8px 0 3px}td{border-bottom:1px solid ' + p.line +
            ';overflow-wrap:anywhere}tr{break-inside:avoid}small{color:' + p.muted + '}</style><body>' +
            (logo ? '<img width="166" src="' + logo.data + '" alt="John Gordon Construction">' : "<b>John Gordon Construction</b>") +
            '<hr color="' + p.green + '"><p><b>' + esc(report.category.toUpperCase()) + '</b></p><table width="100%"><tr><td><h1>' +
            esc(report.title) + '</h1></td><td align="center" bgcolor="' + p[tone + "Fill"] + '" style="color:' + p[tone] + ';padding:7px"><b>' +
            esc(status) + "</b></td></tr></table>" + band(report.fields, report.file === "harness" ? 2 : 3) + band(report.metrics, 4) +
            (report.columns.flat().some(group => group.items.length) ? "<h2>Inspection checklist</h2>" + paired(report.columns) : "") +
            weekly + precautions + (report.notice ? panel("Inspection instructions", report.notice) : "") +
            report.notes.map(([label, value]) => panel(label, value)).join("") + (report.signoff.length ? "<h2>Sign-off</h2>" + band(report.signoff, 2) : "") +
            "<hr><small>JOHN GORDON CONSTRUCTION / INSPECTION RECORD</small></body></html>";
    }

    async function download(record) {
        const report = model(record);
        const doc = new window.jspdf.jsPDF({ unit: "pt", format: "letter", compress: true, putOnlyUsedFonts: true });
        doc.setProperties({ title: report.title, author: "John Gordon Construction" });
        renderPdf(doc, report, await loadLogo());
        doc.save(report.filename);
    }

    return { supports: record => Boolean(format(record)), download, html };
})();
