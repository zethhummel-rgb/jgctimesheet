function splitCertificateRenewals(records) {
    const ordered = [...records].sort((a, b) =>
        ((Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
        || String(b.id).localeCompare(String(a.id))
    );
    const seen = new Set();
    const current = [];
    const history = [];
    for (const record of ordered) {
        const worker = normalizeWorkerName(record.worker_name);
        const title = String(record.certificate_name || "").trim().replace(/\s+/g, " ").toLowerCase();
        const key = JSON.stringify([worker, title]);
        if (worker && title && seen.has(key)) {
            history.push(record);
        } else {
            seen.add(key);
            current.push(record);
        }
    }
    return { current, history };
}

function getInactiveCertificateWorkerKeys(profiles) {
    const inactive = new Set();
    const active = new Set();
    for (const profile of profiles) {
        const keys = profile.account_status === "inactive" ? inactive : active;
        for (const value of [profile.worker_key, profile.display_name, profile.email]) {
            const key = normalizeWorkerName(value);
            if (key) keys.add(key);
        }
    }
    for (const key of active) inactive.delete(key);
    return inactive;
}
