import type { AppState, Quote } from "./estimator-data";

function regularQuote(quote: Quote) {
  return quote.documentKind !== "Change Notice";
}

function numberKey(number: string) {
  return number.trim().toUpperCase().replace(/(-\d{4}-)0+(?=\d+$)/, "$1");
}

// The original counter belongs to the pre-rollover workspace. Keep it intact
// when a December draft syncs or is discarded after the new year begins.
export function quoteCounter(settings: AppState["settings"], year: string) {
  return year <= "2026" ? settings.nextQuoteNumber : settings.nextQuoteNumbersByYear?.[year] ?? 1;
}

export function withQuoteCounter(settings: AppState["settings"], year: string, next: number) {
  if (year <= "2026") return { ...settings, nextQuoteNumber: next };
  return { ...settings, nextQuoteNumbersByYear: { ...settings.nextQuoteNumbersByYear, [year]: next } };
}

function findAvailableNumber(stem: string, start: number, used: Set<string>) {
  let sequence = Number.isSafeInteger(start) && start > 0 ? start : 1;
  const width = stem.slice(-5, -1) <= "2026" ? 4 : 3;
  let number = stem + String(sequence).padStart(width, "0");
  while (used.has(numberKey(number))) {
    sequence += 1;
    number = stem + String(sequence).padStart(width, "0");
  }
  return { number, next: sequence + 1 };
}

export function nextAvailableQuoteNumber(state: AppState, date: string) {
  const used = new Set(state.quotes.filter(regularQuote).map(quote => numberKey(quote.number)));
  const stem = state.settings.quotePrefix + "-" + date.slice(0, 4) + "-";
  return findAvailableNumber(stem, quoteCounter(state.settings, date.slice(0, 4)), used);
}

// Published numbers belong to their saved records. Only new, unissued drafts can move.
export function resolveNewDraftQuoteNumbers(saved: AppState, incoming: AppState): AppState {
  const savedIds = new Set(saved.quotes.map(quote => quote.id));
  const newDrafts = incoming.quotes.filter(quote => regularQuote(quote) && !savedIds.has(quote.id)
    && quote.status === "Draft" && !quote.sentAt && !quote.revisions.length);
  const draftIds = new Set(newDrafts.map(quote => quote.id));
  const used = new Set(incoming.quotes.filter(quote => regularQuote(quote) && !draftIds.has(quote.id))
    .map(quote => numberKey(quote.number)));
  const assigned = new Map<string, { previous: string; number: string }>();
  let settings = incoming.settings;

  for (const quote of newDrafts) {
    const key = numberKey(quote.number);
    if (!used.has(key)) {
      used.add(key);
      continue;
    }

    const stem = /^(.*-\d{4}-)\d+$/.exec(quote.number.trim())?.[1];
    if (!stem) continue;
    const year = stem.slice(-5, -1);
    const next = Math.max(quoteCounter(saved.settings, year), quoteCounter(settings, year));
    const replacement = findAvailableNumber(stem, next, used);
    used.add(numberKey(replacement.number));
    settings = withQuoteCounter(settings, year, replacement.next);
    assigned.set(quote.id, { previous: quote.number, number: replacement.number });
  }

  if (!assigned.size) return incoming;
  return {
    ...incoming,
    settings,
    quotes: incoming.quotes.map(quote => {
      const assignment = assigned.get(quote.id);
      return assignment ? { ...quote, number: assignment.number } : quote;
    }),
    activity: incoming.activity.map(item => {
      const assignment = item.quoteId ? assigned.get(item.quoteId) : undefined;
      if (!assignment || !["Quote created", "Quote duplicated"].includes(item.title)) return item;
      return { ...item, detail: item.detail.replace(assignment.previous, assignment.number) };
    }),
  };
}
