const fs = require("node:fs");
const { test, expect } = require("@playwright/test");

const forms = [
    { type: "Harness", file: "harness", form: "harness.html", count: 15, expected: ["HRN-0042", "Frayed edge near stitching", "Inspector SIGNED", "Further action", "Remove from service"] },
    { type: "Aerial Lifts", file: "aerial-lifts", form: "aerial-lifts.html", count: 21, expected: ["AL-018", "684.3", "Outriggers and alarms", "Traffic control / barricades", "Load capacity verified", "Not confirmed", "Do not operate"] },
    { type: "Fork Lift", file: "forklift", form: "forklift.html", count: 26, expected: ["FL-006", "5000 lb", "1284.2", "07:10", "Reverse alarm", "Operator SIGNED", "Supervisor SIGNED"] },
    { type: "Tele Handler", file: "tele-handler", form: "tele-handler.html", count: 16, expected: ["TH-009", "912.6", "Rated Capacity Plate Readable", "Operator SIGNED", "Camera service booked"] }
];

async function prepare(context) {
    await context.addInitScript(() => {
        localStorage.setItem("currentWorker", "qa.worker");
        localStorage.setItem("currentWorkerDisplay", "QA Inspector");
    });
    await context.route(/https?:\/\/(?!127\.0\.0\.1)/, route => route.fulfill({ json: [] }));
}

async function collectRecord(page, { form, type, file }) {
    await page.goto("/" + form, { waitUntil: "domcontentloaded" });
    return page.evaluate(({ type, file }) => {
        const values = {
            "Project / Site": "26142 - Synthetic project",
            "Site Location": "26142 - Synthetic project",
            "Location of Use": "26142 - Synthetic project",
            "Date of Inspection": "2026-12-02",
            "Date": "2026-12-02",
            "Time": "07:10",
            "Serial Number": "HRN-0042",
            "Lift ID #": "AL-018",
            "Current Unit Hours": "684.3",
            "Forklift": "Electric forklift",
            "Identification": "FL-006",
            "Capacity": "5000 lb",
            "Hours/Mileage": "1284.2",
            "Telehandler": "Telehandler QA unit",
            "Plant or Serial No.": "TH-009",
            "Machine Hours": "912.6",
            "Inspector": "QA Inspector",
            "Operator Name": "QA Inspector",
            "Signature": file === "harness" ? "Inspector SIGNED" : "Operator SIGNED",
            "Operator name and signature": "Operator SIGNED",
            "Supervisor name and signature": "Supervisor SIGNED",
            "Further Actions to be Taken": "Remove harness from service for repairs.",
            "Comments": "Camera service booked"
        };
        document.querySelectorAll("input:not([type=radio]), textarea").forEach(field => {
            const label = getFieldLabel(field);
            if (Object.hasOwn(values, label)) field.value = values[label];
        });
        if (file === "harness") {
            document.querySelectorAll('table input[type="hidden"]').forEach((field, index) => {
                field.value = ["FAIL", "NA"][index] || "PASS";
            });
            document.querySelector('table input[type="text"]').value = "Frayed edge near stitching";
        } else {
            const groups = new Map();
            document.querySelectorAll("table input[type=radio]").forEach(radio => {
                if (!groups.has(radio.name)) groups.set(radio.name, []);
                groups.get(radio.name).push(radio);
            });
            Array.from(groups.values()).forEach((options, index) => {
                options[index === 0 ? 1 : index === 1 ? 2 : 0].checked = true;
            });
            if (file === "aerial-lifts") {
                document.querySelectorAll("table input[type=checkbox]").forEach((checkbox, index) => { checkbox.checked = index !== 1; });
            }
        }
        return {
            id: "qa-" + file, inspection_type: type, inspection_date: "2026-12-02",
            worker_display_name: "QA Inspector",
            form_data: { fields: collectFields(), rows: collectTableRows() }
        };
    }, { type, file });
}

async function downloadFrom(page, record, destination) {
    await page.evaluate(record => {
        inspectionRecords = [record];
    }, record);
    const pending = page.waitForEvent("download");
    await page.evaluate(id => downloadInspectionPdf(id), record.id);
    const download = await pending;
    await download.saveAs(destination);
    const bytes = fs.readFileSync(destination);
    return {
        filename: download.suggestedFilename(),
        pages: await page.evaluate(async base64 => {
            const pdfjs = await import("/vendor/pdfjs/pdf.min.mjs");
            pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
            const task = pdfjs.getDocument({ data: Uint8Array.from(atob(base64), char => char.charCodeAt(0)) });
            const pdf = await task.promise;
            const pages = [];
            for (let page = 1; page <= pdf.numPages; page++) {
                const { items } = await (await pdf.getPage(page)).getTextContent();
                pages.push(items.map(item => item.str).join(" ").replace(/\s+/g, " "));
            }
            await task.destroy();
            return pages;
        }, bytes.toString("base64"))
    };
}

for (const config of forms) {
    test(config.type + " downloads and email use recorded inspection data", async ({ context, page }, info) => {
        await prepare(context);
        const record = await collectRecord(page, config);
        await page.goto(config.file === "aerial-lifts" || config.file === "tele-handler"
            ? "/previous-inspections.html" : "/todays-inspections.html", { waitUntil: "domcontentloaded" });
        const result = await downloadFrom(page, record, info.outputPath(config.file + ".pdf"));
        expect(result.filename).toBe(config.file + "-2026-12-02.pdf");
        const pdf = result.pages.join(" ");
        expect(pdf).toContain("26142 - Synthetic project");
        expect(pdf).toContain(config.count + " Checks recorded");
        expect(pdf).toContain("Defect recorded");
        expect(pdf).toContain("N/A");
        expect(pdf).toContain("QA Inspector");
        for (const value of config.expected) expect(pdf).toContain(value);

        let request;
        await context.route("https://script.google.com/macros/s/**", route => {
            request = route.request().postDataJSON();
            return route.fulfill({ body: "ok" });
        });
        await page.evaluate(record => emailInspectionRecord(record, { silent: true }), record);
        expect(request.pdfHtml).toContain("Defect recorded");
        expect(request.pdfHtml).toContain("data:image/png;base64,");
        for (const value of config.expected) expect(request.pdfHtml).toContain(value);
    });
}

test("QR results, legacy weekdays and incomplete and long harness records keep their data", async ({ context, page }, info) => {
    await prepare(context);
    const harness = await collectRecord(page, forms[0]);
    await page.goto("/previous-inspections.html", { waitUntil: "domcontentloaded" });

    const old = {
        id: "legacy", inspection_type: "Tele Handler", inspection_date: "2026-10-01",
        form_data: {
            fields: [
                { label: "Week Commencing", value: "2026-09-28" },
                { label: "Make and Model", value: "Legacy model" },
                { label: "Signature", value: "Legacy signature" }
            ],
            rows: [{ cells: ["Legacy brakes", "", "X", "X", "", "", "", "", "", "", "", "", "", "", "X"] }]
        }
    };
    const { pages } = await downloadFrom(page, old, info.outputPath("legacy-telehandler.pdf"));
    for (const text of ["Week commencing", "Legacy model", "Legacy signature", "Mon: Pass", "Tue: Fail", "Sun: Pass"]) {
        expect(pages.join(" ").toLowerCase()).toContain(text.toLowerCase());
    }

    const qr = {
        id: "qr", inspection_type: "Fork Lift", inspection_date: "2026-12-02",
        form_data: {
            fields: [{ label: "Inspector", value: "QR Operator" }, { label: "Company", value: "Equipment Rentals" }],
            rows: [{ cells: ["1", "QR visual check", "NA"] }, { cells: ["26", "QR operational check", "FAIL"] }]
        }
    };
    const qrPdf = (await downloadFrom(page, qr, info.outputPath("qr-forklift.pdf"))).pages.join(" ");
    for (const text of ["QR Operator", "Equipment Rentals", "QR visual check", "QR operational check", "N/A", "Fail"]) expect(qrPdf).toContain(text);

    harness.form_data.rows.forEach(row => { row.cells[3] = ""; });
    harness.form_data.rows[0].cells[2] = "Long condition details ".repeat(280) + "End of condition";
    harness.form_data.fields.find(field => field.label === "Further Actions to be Taken").value =
        "Corrective action recorded. ".repeat(310) + "End of corrective action";
    const longPdf = await downloadFrom(page, harness, info.outputPath("long-harness.pdf"));
    expect(longPdf.pages.length).toBeGreaterThan(2);
    const longText = longPdf.pages.join(" ");
    for (const text of ["Incomplete checks", "Not recorded", "End of condition", "End of corrective action", "Inspector SIGNED"]) expect(longText).toContain(text);
    expect(longText).not.toContain("Fit for service");
});
