import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { AppState, Quote } from "./estimator-data";
import { customerScopeLines, lineSellPrice, proposalSignatoryName, quoteTotals } from "./estimator-data";
import { proposalCostBreakdownRows } from "./proposal-cost-breakdown";
import { proposalTextLines, proposalTextPlain, proposalTextRunLines, proposalTextRuns, type ProposalTextRun } from "./proposal-rich-text";

const PAGE = { width: 612, height: 792, margin: 30 };
const green = rgb(0.07, 0.43, 0.28);
const dark = rgb(0.05, 0.17, 0.14);
const grey = rgb(0.35, 0.42, 0.46);
const line = rgb(0.82, 0.87, 0.89);
const panel = rgb(0.965, 0.978, 0.982);
const bluePanel = rgb(0.955, 0.975, 0.985);
const greenPanel = rgb(0.94, 0.98, 0.96);
// Keep pale fills, but give photocopies a visible edge (matching the 1px preview outline).
const panelBorder = { borderColor: rgb(0.5, 0.5, 0.5), borderWidth: 0.75 };

const quoteWords = /\b(?:quotes?|quoted|quoting|quotations?)\b/gi;
const proposalTerms: Record<string, string> = {
  quote: "proposal",
  quotes: "proposals",
  quoted: "proposed",
  quoting: "proposing",
  quotation: "proposal",
  quotations: "proposals",
};

function proposalWord(word: string) {
  const replacement = proposalTerms[word.toLowerCase()];
  if (word === word.toUpperCase()) return replacement.toUpperCase();
  if (word[0] === word[0].toUpperCase()) return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

function proposalWordingRuns(runs: ProposalTextRun[]) {
  const text = runs.map((run) => run.text).join("");
  const matches = [...text.matchAll(quoteWords)];
  if (!matches.length) return runs;

  // Match the visible text so a word split by rich formatting still changes.
  // The replacement takes the style at the start of that word.
  let runStart = 0;
  let replacedThrough = 0;
  let matchIndex = 0;
  return runs.flatMap((run) => {
    const runEnd = runStart + run.text.length;
    let cursor = Math.max(runStart, replacedThrough);
    let updated = "";
    for (let match = matches[matchIndex]; match && match.index < runEnd; match = matches[++matchIndex]) {
      updated += text.slice(cursor, match.index) + proposalWord(match[0]);
      cursor = match.index + match[0].length;
      replacedThrough = cursor;
    }
    updated += text.slice(cursor, runEnd);
    runStart = runEnd;
    return updated ? [{ ...run, text: updated }] : [];
  });
}

function safeName(value: string) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/\s+/g, " ").trim();
}

function pdfSafeText(value: unknown) {
  return String(value ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "-")
    .replace(/\u00a0/g, " ")
    .normalize("NFKD")
    .replace(/[^\x20-\x7e\n\r\t]/g, "");
}

function money(value: number) {
  const amount = Number.isFinite(value) ? value : 0;
  return `$${amount.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dollarsInWords(value: number): string {
  const belowTwenty = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const underThousand = (amount: number): string => {
    if (amount < 20) return belowTwenty[amount];
    if (amount < 100) return `${tens[Math.floor(amount / 10)]}${amount % 10 ? `-${belowTwenty[amount % 10]}` : ""}`;
    return `${belowTwenty[Math.floor(amount / 100)]} Hundred${amount % 100 ? ` ${underThousand(amount % 100)}` : ""}`;
  };
  const whole = Math.max(0, Math.round(value));
  if (whole < 1000) return underThousand(whole);
  if (whole < 1_000_000) return `${underThousand(Math.floor(whole / 1000))} Thousand${whole % 1000 ? ` ${underThousand(whole % 1000)}` : ""}`;
  return `${underThousand(Math.floor(whole / 1_000_000))} Million${whole % 1_000_000 ? ` ${dollarsInWords(whole % 1_000_000)}` : ""}`;
}

function wrap(text: string, font: PDFFont, size: number, width: number) {
  const result: string[] = [];
  for (const paragraph of pdfSafeText(text).split(/\r?\n/)) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= width || !current) current = candidate;
      else { result.push(current); current = word; }
    }
    if (current) result.push(current);
  }
  return result;
}

export async function createProposalPdf(state: AppState, quote: Quote, logoBytes?: Uint8Array | null) {
  const pdf = await PDFDocument.create();
  const changeNotice = quote.documentKind === "Change Notice";
  const documentWording = (value: string) => changeNotice ? value : value.replace(quoteWords, proposalWord);
  const wrapWording = (value: string, font: PDFFont, size: number, width: number) =>
    wrap(documentWording(value), font, size, width);
  const approvedChange = changeNotice && quote.status === "Won" && Boolean(quote.changeOrder);
  const documentTitle = approvedChange ? "Change Order" : changeNotice ? "Contemplated Change Notice" : quote.customerQuoteType === "Budget Quote" ? "Budget Proposal" : "Proposal";
  const documentEyebrow = approvedChange ? "APPROVED CHANGE ORDER" : changeNotice ? "CHANGE PROPOSAL" : "";
  const documentNumber = approvedChange ? quote.changeOrder?.coNumber || quote.number : quote.number;
  const documentNumberLabel = approvedChange ? "CHANGE ORDER NUMBER" : changeNotice ? "CCN NUMBER" : "PROPOSAL NUMBER";
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const italic = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const boldItalic = await pdf.embedFont(StandardFonts.HelveticaBoldOblique);
  let page: PDFPage = pdf.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - PAGE.margin;
  const newPage = () => {
    page = pdf.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - PAGE.margin;
    return page;
  };
  const ensure = (height: number) => { if (y - height < PAGE.margin) newPage(); };
  const text = (value: string, x: number, size = 9, font = regular, color = dark) => {
    page.drawText(pdfSafeText(value), { x, y, size, font, color });
  };
  const paragraph = (value: string, options: { x?: number; width?: number; size?: number; font?: PDFFont; gap?: number } = {}) => {
    const x = options.x ?? PAGE.margin;
    const width = options.width ?? PAGE.width - PAGE.margin * 2;
    const size = options.size ?? 9;
    const font = options.font ?? regular;
    const wrapped = wrapWording(value, font, size, width);
    ensure(wrapped.length * (size + 3) + (options.gap ?? 7));
    wrapped.forEach((line) => { text(line, x, size, font); y -= size + 3; });
    y -= options.gap ?? 7;
  };
  type RichRow = { runs: ProposalTextRun[]; size: number; height: number; gap: number; last: boolean; bullet?: boolean; placeholder?: boolean };
  const fontFor = (run: ProposalTextRun) => run.style.bold && run.style.italic ? boldItalic : run.style.bold ? bold : run.style.italic ? italic : regular;
  const sizeFor = (run: ProposalTextRun, baseSize: number) => baseSize * (run.style.size === "large" ? 1.22 : run.style.size === "small" ? 0.82 : 1);
  const layoutRichRuns = (sourceRuns: ProposalTextRun[], options: { width?: number; size?: number; gap?: number; prefix?: string; forceBold?: boolean } = {}): RichRow[] => {
    const width = options.width ?? PAGE.width - PAGE.margin * 2;
    const baseSize = options.size ?? 9;
    const documentRuns = changeNotice ? sourceRuns : proposalWordingRuns(sourceRuns);
    const runs: ProposalTextRun[] = [
      ...(options.prefix ? [{ text: options.prefix, style: { bold: options.forceBold ?? false, italic: false, underline: false, size: "normal" as const } }] : []),
      ...documentRuns.map((run) => ({ ...run, text: pdfSafeText(run.text), style: { ...run.style, bold: options.forceBold || run.style.bold } })),
    ];
    const rows: ProposalTextRun[][] = [[]];
    let rowWidth = 0;
    const pushRow = () => { if (rows.at(-1)?.length || rows.length === 0) rows.push([]); rowWidth = 0; };
    runs.forEach((run) => {
      run.text.split(/(\n|\s+)/).filter((piece) => piece !== "").forEach((piece) => {
        if (piece === "\n") { pushRow(); return; }
        const pieceRun = { ...run, text: piece };
        const pieceWidth = fontFor(pieceRun).widthOfTextAtSize(piece, sizeFor(pieceRun, baseSize));
        const isOnlySpace = /^\s+$/.test(piece);
        if (!isOnlySpace && rowWidth > 0 && rowWidth + pieceWidth > width) pushRow();
        if (!(isOnlySpace && rowWidth === 0)) {
          // Long references/URLs must stay inside the column too.
          if (!isOnlySpace && pieceWidth > width) {
            for (const character of piece) {
              const characterWidth = fontFor(pieceRun).widthOfTextAtSize(character, sizeFor(pieceRun, baseSize));
              if (rowWidth + characterWidth > width) pushRow();
              rows.at(-1)?.push({ ...pieceRun, text: character });
              rowWidth += characterWidth;
            }
          } else {
            rows.at(-1)?.push(pieceRun);
            rowWidth += pieceWidth;
          }
        }
      });
    });
    while (rows.length > 1 && rows.at(-1)?.length === 0) rows.pop();
    return rows.map((runs, index) => ({ runs, size: baseSize, height: Math.max(baseSize + 3, ...runs.map((run) => sizeFor(run, baseSize) + 3)), gap: index === rows.length - 1 ? options.gap ?? 7 : 0, last: index === rows.length - 1 }));
  };
  const drawRichRow = (row: RichRow, x: number, baseline: number) => {
      let currentX = x;
      const placedRuns = row.runs.map((run) => {
        const runFont = fontFor(run);
        const runSize = sizeFor(run, row.size);
        const runWidth = runFont.widthOfTextAtSize(run.text, runSize);
        const placedRun = { run, runFont, runSize, runWidth, x: currentX };
        currentX += runWidth;
        return placedRun;
      });
      placedRuns.forEach(({ run, runFont, runSize, runWidth, x: runX }) => {
        if (!run.style.highlight) return;
        const fullFontHeight = runFont.heightAtSize(runSize, { descender: true });
        const ascenderHeight = runFont.heightAtSize(runSize, { descender: false });
        const descenderHeight = Math.max(0, fullFontHeight - ascenderHeight);
        const verticalPadding = Math.max(1, runSize * 0.18);
        page.drawRectangle({
          x: runX - 1,
          y: baseline - descenderHeight - verticalPadding,
          width: runWidth + 2,
          height: fullFontHeight + verticalPadding * 2,
          color: run.style.highlight === "green" ? rgb(0.78, 0.94, 0.84) : rgb(1, 0.94, 0.45),
        });
      });
      placedRuns.forEach(({ run, runFont, runSize, runWidth, x: runX }) => {
        page.drawText(run.text, { x: runX, y: baseline, size: runSize, font: runFont, color: row.placeholder ? grey : dark });
        if (run.style.underline && run.text.trim()) page.drawLine({ start: { x: runX, y: baseline - 1.5 }, end: { x: runX + runWidth, y: baseline - 1.5 }, thickness: 0.65, color: dark });
      });
  };
  const richRunsParagraph = (sourceRuns: ProposalTextRun[], options: { x?: number; width?: number; size?: number; gap?: number; prefix?: string; forceBold?: boolean } = {}) => {
    const rows = layoutRichRuns(sourceRuns, options);
    ensure(rows.reduce((sum, row) => sum + row.height + row.gap, 0));
    rows.forEach((row) => { drawRichRow(row, options.x ?? PAGE.margin, y); y -= row.height + row.gap; });
  };
  const richParagraph = (value: string, options: { x?: number; width?: number; size?: number; gap?: number; prefix?: string; forceBold?: boolean } = {}) => {
    richRunsParagraph(proposalTextRuns(value), options);
  };
  const rightText = (value: string, right: number, baseline: number, size = 9, font = regular, color = dark) => {
    const safeValue = pdfSafeText(value);
    page.drawText(safeValue, { x: right - font.widthOfTextAtSize(safeValue, size), y: baseline, size, font, color });
  };
  const formatDate = (value: string) => {
    if (!value) return "Not recorded";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric" });
  };
  const sectionHeader = (number: string, eyebrow: string, title: string) => {
    ensure(34);
    page.drawRectangle({ x: PAGE.margin, y: y - 25, width: 25, height: 25, color: dark });
    page.drawText(number, { x: PAGE.margin + 7, y: y - 16, size: 7, font: bold, color: rgb(1, 1, 1) });
    page.drawText(eyebrow, { x: PAGE.margin + 35, y: y - 8, size: 6.2, font: bold, color: green });
    page.drawText(title, { x: PAGE.margin + 35, y: y - 23, size: 12, font: bold, color: dark });
    y -= 34;
  };

  let logoDrawn = false;
  try {
    let resolvedLogoBytes = logoBytes ?? null;
    if (!resolvedLogoBytes && typeof fetch !== "undefined") {
      const response = await fetch("./jgc-logo-transparent.png");
      if (response.ok) resolvedLogoBytes = new Uint8Array(await response.arrayBuffer());
    }
    if (resolvedLogoBytes) {
      let logo;
      try {
        logo = await pdf.embedPng(resolvedLogoBytes);
      } catch {
        logo = await pdf.embedJpg(resolvedLogoBytes);
      }
      const scale = Math.min(165 / logo.width, 45 / logo.height);
      const logoWidth = logo.width * scale;
      const logoHeight = logo.height * scale;
      page.drawImage(logo, { x: (PAGE.width - logoWidth) / 2, y: y - logoHeight, width: logoWidth, height: logoHeight });
      y -= logoHeight + 8;
      logoDrawn = true;
    }
  } catch { /* The text company name below remains if the image is unavailable. */ }
  if (!logoDrawn) {
    const companyName = state.settings.companyName || "John Gordon Construction";
    page.drawText(companyName, { x: (PAGE.width - bold.widthOfTextAtSize(companyName, 14)) / 2, y: y - 14, size: 14, font: bold, color: dark });
    y -= 28;
  }

  const phone = state.settings.companyPhone || "(613) 932-1293";
  const fax = state.settings.companyFax || "(613) 937-3656";
  const companyAddress = state.settings.companyAddress || "830 Campbell St. Unit 3";
  const companyLocation = [state.settings.companyCity || "Cornwall, Ontario", state.settings.companyPostalCode || "K6H 6L7"].filter(Boolean).join(" ");
  page.drawText("GENERAL CONTRACTOR", { x: PAGE.margin, y: y - 6, size: 5.5, font: bold, color: green });
  const phoneBlockX = PAGE.width / 2 - 52;
  page.drawText(phone, { x: phoneBlockX, y: y - 4, size: 6.5, font: bold, color: dark });
  page.drawText("PHONE", { x: phoneBlockX + 8, y: y - 12, size: 4.5, font: bold, color: grey });
  page.drawText(fax, { x: phoneBlockX + 66, y: y - 4, size: 6.5, font: bold, color: dark });
  page.drawText("FAX", { x: phoneBlockX + 82, y: y - 12, size: 4.5, font: bold, color: grey });
  rightText(companyAddress, PAGE.width - PAGE.margin, y - 3, 5.5, regular, grey);
  rightText(companyLocation, PAGE.width - PAGE.margin, y - 12, 5.5, regular, grey);
  y -= 22;
  page.drawLine({ start: { x: PAGE.margin, y }, end: { x: PAGE.width - PAGE.margin, y }, thickness: 2.2, color: dark });

  const titleHeight = changeNotice ? 49 : 44;
  if (documentEyebrow) page.drawText(documentEyebrow, { x: PAGE.margin, y: y - 15, size: 5.8, font: bold, color: green });
  page.drawText(documentTitle, { x: PAGE.margin, y: y - (changeNotice ? 34 : 26), size: changeNotice ? 17 : 13, font: bold, color: dark });
  const quoteCardWidth = 126;
  page.drawRectangle({ x: PAGE.width - PAGE.margin - quoteCardWidth, y: y - 39, width: quoteCardWidth, height: 34, color: panel, ...panelBorder });
  page.drawRectangle({ x: PAGE.width - PAGE.margin - quoteCardWidth, y: y - 39, width: 3, height: 34, color: green });
  page.drawText(documentNumberLabel, { x: PAGE.width - PAGE.margin - quoteCardWidth + 11, y: y - 15, size: 5.2, font: bold, color: grey });
  page.drawText(documentNumber, { x: PAGE.width - PAGE.margin - quoteCardWidth + 11, y: y - 26, size: 7.8, font: bold, color: dark });
  page.drawText(`${approvedChange ? `${quote.number} · ` : ""}Revision ${quote.revision}`, { x: PAGE.width - PAGE.margin - quoteCardWidth + 11, y: y - 35, size: 5.5, font: regular, color: grey });
  y -= titleHeight;
  page.drawLine({ start: { x: PAGE.margin, y }, end: { x: PAGE.width - PAGE.margin, y }, thickness: 0.65, color: line });
  y -= 12;

  const client = state.clients.find((item) => item.id === quote.clientId);
  const projectAddress = quote.address?.trim() || client?.sites.find((site) => site.label.trim().toLocaleLowerCase() === quote.site.trim().toLocaleLowerCase())?.address?.trim() || "";
  const metaX = PAGE.margin;
  const metaWidth = PAGE.width - PAGE.margin * 2;
  const metaColumns = [0.38, 0.45, 0.17];
  const meta = [
    { label: "PREPARED FOR", strong: client?.name || "Client not selected", size: 12, detail: "", clientDetails: [
      { value: quote.site?.trim() || "", size: 10, font: bold, color: dark },
      { value: projectAddress, size: 9, font: regular, color: dark },
      { value: quote.proposalAttention || client?.contact ? `Attention: ${quote.proposalAttention || client?.contact}` : "", size: 7.5, font: regular, color: grey },
    ] },
    { label: "PROJECT", strong: quote.project || "Project not named", size: 12, detail: [changeNotice ? `Change: ${quote.changeTitle || "Change not named"}` : "", quote.reference ? `Reference: ${quote.reference}` : ""].filter(Boolean).join("\n") },
    { label: changeNotice ? approvedChange ? "APPROVED DATE" : "CCN DATE" : "PROPOSAL DATE", strong: formatDate(approvedChange ? quote.changeOrder?.approvedDate || quote.quoteDate : quote.quoteDate), size: 6.5, detail: approvedChange ? `Approved by ${quote.changeOrder?.approvedBy || "Not recorded"}` : changeNotice && quote.changeRequestedBy ? `Requested by ${quote.changeRequestedBy}` : `Valid until ${formatDate(quote.validUntil)}` },
  ].map((item, index) => {
    const width = metaWidth * metaColumns[index];
    const details = item.clientDetails ?? [{ value: item.detail, size: 5.8, font: regular, color: grey }];
    const detailLines = details.flatMap(({ value, size, font, color }) => wrap(value, font, size, width - 20).map((value) => ({ value, size, font, color, height: size + 2.5 })));
    return { ...item, width, strongLines: wrap(item.strong, bold, item.size, width - 20), detailLines };
  });
  const metaHeight = Math.max(62, ...meta.map((item) => 26 + item.strongLines.length * (item.size + 2) + item.detailLines.reduce((height, detail) => height + detail.height, 0) + 8));
  page.drawRectangle({ x: metaX, y: y - metaHeight, width: metaWidth, height: metaHeight, color: panel, ...panelBorder });
  let metaOffset = 0;
  meta.forEach((item, index) => {
    const columnX = metaX + metaOffset + 10;
    if (index > 0) page.drawLine({ start: { x: metaX + metaOffset, y: y - 10 }, end: { x: metaX + metaOffset, y: y - metaHeight + 10 }, thickness: 0.6, color: line });
    page.drawText(item.label, { x: columnX, y: y - 14, size: 5.2, font: bold, color: green });
    item.strongLines.forEach((value, lineIndex) => page.drawText(value, { x: columnX, y: y - 29 - lineIndex * (item.size + 2), size: item.size, font: bold, color: dark }));
    let detailY = y - 30 - item.strongLines.length * (item.size + 2);
    item.detailLines.forEach(({ value, size, font, color, height }) => {
      page.drawText(value, { x: columnX, y: detailY, size, font, color });
      detailY -= height;
    });
    metaOffset += item.width;
  });
  y -= metaHeight + 13;

  paragraph(changeNotice ? approvedChange ? "This Change Order confirms the approved adjustment to the work and contract value described below." : "We are pleased to submit our price for the contemplated change described below. This work is separate from the original contract until approved in writing." : state.settings.proposalIntro, { x: PAGE.margin + 2, width: metaWidth - 4, size: 7.2, gap: 9 });

  sectionHeader("01", "PROJECT SCOPE", "Scope of Work");
  const scope = customerScopeLines(quote);
  scope.forEach((item, index) => {
    const itemLines = Math.max(1, wrapWording(proposalTextPlain(item), regular, 8.2, metaWidth - 46).length);
    const rowHeight = Math.max(28, itemLines * 10 + 14);
    ensure(rowHeight);
    const rowTop = y;
    const contentBaseline = rowTop - 9;
    page.drawCircle({ x: PAGE.margin + 13, y: rowTop - 7, size: 8, color: bluePanel });
    const number = String(index + 1);
    page.drawText(number, { x: PAGE.margin + 13 - bold.widthOfTextAtSize(number, 6.2) / 2, y: contentBaseline - 0.5, size: 6.2, font: bold, color: green });
    y = contentBaseline;
    richParagraph(item, { x: PAGE.margin + 32, width: metaWidth - 40, size: 8.2, gap: 3 });
    y = Math.min(y, rowTop - rowHeight);
    page.drawLine({ start: { x: PAGE.margin + 32, y }, end: { x: PAGE.width - PAGE.margin, y }, thickness: 0.55, color: line });
  });
  y -= 8;

  const notes = proposalTextLines(quote.proposalNotes ?? "");
  const inclusionLines = proposalTextRunLines(quote.inclusions);
  const exclusionLines = proposalTextRunLines(quote.exclusions);
  const clarificationWidth = (metaWidth - 52) / 2;
  const noteRows = notes.length
    ? notes.flatMap((item) => layoutRichRuns(proposalTextRuns(item), { width: metaWidth - 44, size: 7.2, gap: 1.5 }).map((row, index) => ({ ...row, bullet: index === 0 })))
    : layoutRichRuns(proposalTextRuns("No additional project notes recorded."), { width: metaWidth - 44, size: 7, gap: 2 }).map((row) => ({ ...row, placeholder: true }));
  const includedRows = inclusionLines.flatMap((runs) => layoutRichRuns(runs, { width: clarificationWidth, size: 6.8, gap: 1 }));
  const excludedRows = exclusionLines.flatMap((runs) => layoutRichRuns(runs, { width: clarificationWidth, size: 6.8, forceBold: true, gap: 1 }));
  // Prefer breaks between entries. An entry taller than the available page
  // can still continue at a wrapped line, so no text is lost or clipped.
  const takeRows = (rows: RichRow[], start: number, available: number) => {
    let end = start;
    let height = 0;
    let completeEnd = start;
    let completeHeight = 0;
    while (end < rows.length && height + rows[end].height + rows[end].gap <= available) {
      height += rows[end].height + rows[end].gap;
      if (rows[end].last) { completeEnd = end + 1; completeHeight = height; }
      end += 1;
    }
    if (end < rows.length && end > start && !rows[end - 1].last && completeEnd > start) {
      end = completeEnd;
      height = completeHeight;
    }
    return { rows: rows.slice(start, end), end, height };
  };
  let noteIndex = 0;
  let includedIndex = 0;
  let excludedIndex = 0;
  let continued = false;
  while (noteIndex < noteRows.length || includedIndex < includedRows.length || excludedIndex < excludedRows.length) {
    const headerHeight = continued ? 29 : 34;
    const bottomPadding = 10;
    const clarificationHeadingHeight = 24;
    const firstRowHeight = noteIndex < noteRows.length
      ? noteRows[noteIndex].height + noteRows[noteIndex].gap
      : clarificationHeadingHeight + Math.max(includedRows[includedIndex]?.height ?? 0, excludedRows[excludedIndex]?.height ?? 0) + 1;
    ensure(headerHeight + firstRowHeight + bottomPadding);
    const panelTop = y;
    const available = panelTop - PAGE.margin - headerHeight - bottomPadding;
    const notePart = takeRows(noteRows, noteIndex, available);
    const columnsAvailable = available - notePart.height - clarificationHeadingHeight;
    const canDrawColumns = notePart.end === noteRows.length && columnsAvailable >= Math.max(includedRows[includedIndex]?.height ?? 0, excludedRows[excludedIndex]?.height ?? 0) + 1;
    const includedPart = takeRows(includedRows, includedIndex, canDrawColumns ? columnsAvailable : 0);
    const excludedPart = takeRows(excludedRows, excludedIndex, canDrawColumns ? columnsAvailable : 0);
    const hasColumns = includedPart.rows.length > 0 || excludedPart.rows.length > 0;
    const contentHeight = notePart.height + (hasColumns ? clarificationHeadingHeight + Math.max(includedPart.height, excludedPart.height) : 0);
    const panelHeight = Math.min(panelTop - PAGE.margin, Math.max(67, headerHeight + contentHeight + bottomPadding));
    page.drawRectangle({ x: PAGE.margin, y: panelTop - panelHeight, width: metaWidth, height: panelHeight, color: panel, ...panelBorder });
    page.drawRectangle({ x: PAGE.margin, y: panelTop - panelHeight, width: 3, height: panelHeight, color: green });
    if (continued) {
      page.drawText(noteIndex < noteRows.length ? "NOTES & CLARIFICATIONS - CONTINUED" : "INCLUSIONS / EXCLUSIONS - CONTINUED", { x: PAGE.margin + 17, y: panelTop - 16, size: 8, font: bold, color: dark });
      rightText(`${documentNumber} / Rev ${quote.revision}`, PAGE.width - PAGE.margin - 17, panelTop - 16, 6, regular, grey);
      y -= headerHeight;
    } else sectionHeader("02", "ASSUMPTIONS & CLARIFICATIONS", "Notes");
    notePart.rows.forEach((row) => {
      if (row.bullet) page.drawCircle({ x: PAGE.margin + 18, y: y + 3, size: 2.3, color: green });
      drawRichRow(row, PAGE.margin + (row.placeholder ? 17 : 30), y);
      y -= row.height + row.gap;
    });
    if (hasColumns) {
      y -= 3;
      page.drawLine({ start: { x: PAGE.margin + 17, y }, end: { x: PAGE.width - PAGE.margin - 17, y }, thickness: 0.55, color: line });
      y -= 11;
      const labelY = y;
      const drawColumn = (rows: RichRow[], x: number, label: string, color: ReturnType<typeof rgb>) => {
        if (!rows.length) return;
        page.drawText(label, { x, y: labelY, size: 5.5, font: bold, color });
        let baseline = labelY - 10;
        rows.forEach((row) => { drawRichRow(row, x, baseline); baseline -= row.height + row.gap; });
      };
      drawColumn(includedPart.rows, PAGE.margin + 17, "INCLUDED", green);
      drawColumn(excludedPart.rows, PAGE.margin + 31 + clarificationWidth, "EXCLUDED", dark);
    }
    noteIndex = notePart.end;
    includedIndex = includedPart.end;
    excludedIndex = excludedPart.end;
    y = panelTop - panelHeight - 12;
    if (noteIndex < noteRows.length || includedIndex < includedRows.length || excludedIndex < excludedRows.length) {
      newPage();
      continued = true;
    }
  }

  const totals = quoteTotals(quote);
  const optional = quote.lines.filter((item) => item.classification === "Optional" && !item.included);
  if (optional.length) {
    const optionalHeight = 30 + optional.reduce((sum, item) => sum + Math.max(20, wrapWording(item.description, regular, 7.5, metaWidth - 125).length * 9 + 7), 0);
    ensure(optionalHeight + 12);
    const optionalTop = y;
    page.drawRectangle({ x: PAGE.margin, y: y - optionalHeight, width: metaWidth, height: optionalHeight, color: panel, ...panelBorder });
    page.drawText("OPTIONAL WORK — NOT INCLUDED", { x: PAGE.margin + 14, y: y - 18, size: 7.5, font: bold, color: green });
    y -= 31;
    optional.forEach((item) => {
      const itemTop = y;
      wrapWording(item.description, regular, 7.5, metaWidth - 125).forEach((value, lineIndex) => page.drawText(value, { x: PAGE.margin + 14, y: itemTop - lineIndex * 9, size: 7.5, font: regular, color: dark }));
      rightText(money(lineSellPrice(item, quote.defaultMarkup)), PAGE.width - PAGE.margin - 14, y, 7.5, bold, dark);
      y -= Math.max(20, wrapWording(item.description, regular, 7.5, metaWidth - 125).length * 9 + 7);
    });
    y = Math.min(y, optionalTop - optionalHeight - 12);
  }

  const costBreakdownRows = proposalCostBreakdownRows(state, quote);
  const customerDocumentSubtotal = approvedChange ? quote.changeOrder?.approvedAmount ?? totals.subtotal : totals.subtotal;
  if (quote.proposalShowCostBreakdown && costBreakdownRows.length) {
    const drawBreakdownHeading = (continued = false) => {
      ensure(55);
      page.drawRectangle({ x: PAGE.margin, y: y - 30, width: metaWidth, height: 30, color: panel, ...panelBorder });
      page.drawText(continued ? "COST BREAKDOWN - CONTINUED" : "COST BREAKDOWN", { x: PAGE.margin + 14, y: y - 19, size: 9.5, font: bold, color: dark });
      y -= 39;
    };
    drawBreakdownHeading();
    costBreakdownRows.forEach((row) => {
      const labelLines = wrapWording(row.label, regular, 7.5, metaWidth - 125);
      const descriptionLines = row.quoteDescription ? wrapWording(row.quoteDescription, regular, 6.8, metaWidth - 125) : [];
      const rowHeight = Math.max(18, labelLines.length * 9 + descriptionLines.length * 9 + 6);
      if (y - Math.min(rowHeight, 100) < PAGE.margin + 30) { newPage(); drawBreakdownHeading(true); }
      rightText(money(row.amount), PAGE.width - PAGE.margin - 14, y, 7.5, bold, dark);
      [...labelLines.map((value) => ({ value, size: 7.5, color: dark })), ...descriptionLines.map((value) => ({ value, size: 6.8, color: grey }))].forEach(({ value, size, color }) => {
        if (y - 12 < PAGE.margin) { newPage(); drawBreakdownHeading(true); }
        page.drawText(value, { x: PAGE.margin + 14, y, size, font: regular, color });
        y -= 9;
      });
      y -= 9;
    });
    ensure(35);
    page.drawLine({ start: { x: PAGE.margin + 14, y: y + 4 }, end: { x: PAGE.width - PAGE.margin - 14, y: y + 4 }, thickness: 1.5, color: green });
    page.drawText(changeNotice ? "Change total" : "Proposal total", { x: PAGE.margin + 14, y: y - 10, size: 8.5, font: bold, color: dark });
    rightText(money(customerDocumentSubtotal), PAGE.width - PAGE.margin - 14, y - 10, 8.5, bold, dark);
    y -= 35;
  }

  const lumpSumHeight = 67;
  ensure(lumpSumHeight + 13);
  page.drawRectangle({ x: PAGE.margin, y: y - lumpSumHeight, width: metaWidth, height: lumpSumHeight, color: greenPanel, ...panelBorder });
  page.drawRectangle({ x: PAGE.margin, y: y - lumpSumHeight, width: 4, height: lumpSumHeight, color: green });
  page.drawText(changeNotice ? approvedChange ? "APPROVED CHANGE ORDER" : "LUMP SUM CHANGE PROPOSAL" : "LUMP SUM PROPOSAL", { x: PAGE.margin + 17, y: y - 19, size: 7.2, font: bold, color: green });
  page.drawText(changeNotice ? "Complete the changed Scope of Work above in a good and workmanlike manner." : "Complete the Scope of Work above in a good and workmanlike manner.", { x: PAGE.margin + 17, y: y - 36, size: 7, font: regular, color: dark });
  const words = `${dollarsInWords(customerDocumentSubtotal)} Dollars`;
  wrap(words, regular, 5.8, metaWidth - 185).slice(0, 2).forEach((value, index) => page.drawText(value, { x: PAGE.margin + 17, y: y - 51 - index * 7, size: 5.8, font: regular, color: grey }));
  rightText(money(customerDocumentSubtotal), PAGE.width - PAGE.margin - 17, y - 29, 17, bold, dark);
  rightText("HST EXTRA", PAGE.width - PAGE.margin - 17, y - 46, 7, bold, green);
  y -= lumpSumHeight + 13;

  const termsPlain = proposalTextPlain(quote.terms || "");
  const termsHeight = Math.max(48, 28 + Math.max(1, wrapWording(termsPlain, regular, 6.6, metaWidth - 28).length) * 8);
  ensure(termsHeight + 12);
  const termsTop = y;
  page.drawRectangle({ x: PAGE.margin, y: y - termsHeight, width: metaWidth, height: termsHeight, color: panel, ...panelBorder });
  page.drawText("Terms", { x: PAGE.margin + 14, y: y - 17, size: 7.5, font: bold, color: dark });
  y -= 30;
  richParagraph(quote.terms, { x: PAGE.margin + 14, width: metaWidth - 28, size: 6.6, gap: 0 });
  y = Math.min(y, termsTop - termsHeight - 11);

  // Keep the signoff and customer acceptance block together. If a longer
  // proposal needs another page, it should not leave the signoff orphaned.
  ensure(43 + 67 + 16);
  const signoffTop = y;
  page.drawText("Respectfully submitted,", { x: PAGE.width - PAGE.margin - 135, y: y - 7, size: 5.8, font: regular, color: grey });
  page.drawText(proposalSignatoryName(state, quote), { x: PAGE.width - PAGE.margin - 135, y: y - 19, size: 6.8, font: bold, color: dark });
  page.drawText("John Gordon Construction", { x: PAGE.width - PAGE.margin - 135, y: y - 28, size: 5.5, font: regular, color: green });
  page.drawLine({ start: { x: PAGE.width - PAGE.margin - 135, y: y - 32 }, end: { x: PAGE.width - PAGE.margin, y: y - 32 }, thickness: 0.6, color: grey });
  y = signoffTop - 43;

  const acceptanceHeight = 67;
  ensure(acceptanceHeight + 16);
  const acceptanceTop = y;
  page.drawRectangle({ x: PAGE.margin, y: y - acceptanceHeight, width: metaWidth, height: acceptanceHeight, color: bluePanel, ...panelBorder });
  const acceptanceTitle = approvedChange ? "APPROVAL RECORD" : "ACCEPTANCE";
  page.drawText(acceptanceTitle, { x: (PAGE.width - bold.widthOfTextAtSize(acceptanceTitle, 9)) / 2, y: y - 17, size: 9, font: bold, color: dark });
  const acceptanceCopy = changeNotice
    ? approvedChange
      ? `Approved by ${quote.changeOrder?.approvedBy || "the customer"} on ${formatDate(quote.changeOrder?.approvedDate || quote.quoteDate)}${quote.changeOrder?.customerReference ? ` under reference ${quote.changeOrder.customerReference}` : ""}.`
      : "By signing below, the undersigned authorizes John Gordon Construction Inc. to proceed with this change and agrees that the amount stated will be added to or deducted from the contract according to the terms herein."
    : "You are hereby authorized to furnish all materials and labour to complete the work mentioned in the above proposal. The undersigned agrees to pay the amount stated in this proposal according to the terms herein.";
  wrap(acceptanceCopy, regular, 5.8, metaWidth - 28).slice(0, 2).forEach((value, index) => page.drawText(value, { x: PAGE.margin + 14, y: y - 29 - index * 7, size: 5.8, font: regular, color: grey }));
  const fieldY = y - 58;
  const fieldGap = 16;
  const fieldWidths = [220, 180, metaWidth - 220 - 180 - fieldGap * 2 - 28];
  const fieldXs = [PAGE.margin + 14, PAGE.margin + 14 + fieldWidths[0] + fieldGap, PAGE.margin + 14 + fieldWidths[0] + fieldGap + fieldWidths[1] + fieldGap];
  if (!approvedChange) ["SIGNATURE", "PRINT NAME", "DATE"].forEach((label, index) => {
    page.drawLine({ start: { x: fieldXs[index], y: fieldY }, end: { x: fieldXs[index] + fieldWidths[index], y: fieldY }, thickness: 0.6, color: grey });
    page.drawText(label, { x: fieldXs[index], y: fieldY - 7, size: 4.8, font: regular, color: grey });
  });

  // The three visible lines are also real AcroForm fields, so customers can
  // type into the same acceptance area on desktop or mobile PDF readers.
  if (!approvedChange) {
    const acceptanceFieldKey = String(quote.id || quote.number || "quote").replace(/[^a-zA-Z0-9_-]/g, "_");
    const form = pdf.getForm();
    const addAcceptanceField = (name: string, index: number, maxLength: number) => {
      const field = form.createTextField(`${name}_${acceptanceFieldKey}`);
      field.setMaxLength(maxLength);
      field.addToPage(page, {
        x: fieldXs[index],
        y: fieldY + 2,
        width: fieldWidths[index],
        height: 13,
        font: regular,
        textColor: dark,
        backgroundColor: rgb(1, 1, 1),
        borderWidth: 0,
      });
      field.setFontSize(8);
      field.updateAppearances(regular);
      return field;
    };
    addAcceptanceField("jgc_acceptance_signature", 0, 100);
    addAcceptanceField("jgc_acceptance_print_name", 1, 100);
    addAcceptanceField("jgc_acceptance_date", 2, 24);
  }
  y = acceptanceTop - acceptanceHeight - 12;

  ensure(12);
  page.drawLine({ start: { x: PAGE.margin, y }, end: { x: PAGE.width - PAGE.margin, y }, thickness: 0.5, color: line });
  y -= 9;
  page.drawText("John Gordon Construction Inc.", { x: PAGE.margin, y, size: 5.2, font: bold, color: dark });
  const preparedBy = `Prepared by ${quote.preparedBy || "JGC Estimating"}`;
  page.drawText(preparedBy, { x: (PAGE.width - regular.widthOfTextAtSize(preparedBy, 5.2)) / 2, y, size: 5.2, font: regular, color: grey });
  rightText(`${changeNotice ? approvedChange ? "CO" : "CCN" : "Proposal"} ${documentNumber} · Rev ${quote.revision}`, PAGE.width - PAGE.margin, y, 5.2, regular, grey);

  return pdf.save();
}

export async function downloadProposalPdf(state: AppState, quote: Quote, requestedFilename?: string) {
  const bytes = await createProposalPdf(state, quote);
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "application/pdf" });
  const defaultFilename = `${quote.status === "Won" && quote.changeOrder ? quote.changeOrder.coNumber : quote.number} - Rev ${quote.revision} - ${quote.changeTitle || quote.project || "Proposal"}`;
  const filenameBase = (requestedFilename?.trim() || defaultFilename).replace(/\.pdf$/i, "");
  const filename = `${safeName(filenameBase) || safeName(defaultFilename)}.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename; link.rel = "noopener";
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
