import { torontoDate } from "../lib/toronto-date";
import { closedJobDate } from "../lib/job-accounting-export";
import { JobProgressBilling, requestProgressBilling } from "./job-progress-billing";
import { JobDrawings } from "./job-drawings";
import type { DrawingDetail } from "../lib/drawing-detail";
import { permanentlyDeleteDrawing } from "../src/drawing-deletion";
import { JobSafety } from "./job-safety";
import { JobWarrantyPage } from "./job-warranty";
import { JobLabourCostBreakdown, JobTmExtras } from "./job-tm-extras";
import { JobRfis } from "./job-rfis";
import { JobSchedule } from "./job-schedule";
import { ShopDrawingTransmittal } from "./shop-drawing-transmittal";
import { ShopDrawingHistory, ShopDrawingRevisionLog } from "./shop-drawing-history";
import { approvedDrawingFile, drawingHistory, drawingSnapshot, shopDrawingNumberLocked, shopDrawingRevisionLabel, validateDrawing } from "../lib/shop-drawing-workflow";
import type { JobCreationDraft } from "../lib/job-creation";
import { EXCEL_JOB_IMPORT_ENABLED } from "../src/portal-api";
"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ClearableNumberInput } from "./clearable-number-input";
import { JobImportPanel } from "./job-import-panel";
import { JobAccountingPanel } from "./job-accounting-panel";
import { JobCreatePreview } from "./job-create-preview";
import { jobManagerIdentity } from "../lib/job-manager-names";
import { jobNumberYear } from "../lib/job-number-year";
import { SupplierCatalogSection, SupplierPriceImportModal } from "./supplier-price-import";
import type { SupplierCatalogItemRecord, SupplierCatalogSearchResponse } from "../lib/supplier-catalog-types";
import { portalJobs, synchronizePortalJobs, type PortalJobOption, type PortalJobStatistics, type PortalLabourActual } from "../src/portal-api";
import {
  defaultClosingProposalScopeLine,
  isDefaultClosingProposalScopeLine,
  proposalFormatTokens,
  proposalTextHtml,
  proposalTextHtmlLines,
  proposalTextLines,
  proposalTextPlain,
  proposalWording,
  type ProposalFormatCommand,
} from "../lib/proposal-rich-text";
import {
  buildUpItemTotal,
  createDefaultState,
  customerScopeLines,
  defaultProposalCostBreakdownCategories,
  effectiveUnitCost,
  lineBuildUpTotals,
  lineDirectCost,
  lineSellPrice,
  normalizeAppState,
  preciseLineDirectCost,
  proposalSignatoryName,
  quoteTotals,
  roundMoney,
  subcontractorActualDirectCost,
  subcontractorActualUnitCost,
  type AppState,
  type Client,
  type ClientContact,
  type ChangeApprovalMethod,
  type ChangeOrderApproval,
  type ChangeNoticeStatus,
  type CostType,
  type Job,
  type JobCostEntry,
  type PriceBookItem,
  type ProposalCostBreakdownCategory,
  type ProposalStyle,
  type PurchaseOrder,
  type Quote,
  type QuoteClass,
  type QuoteCostBuildUpItem,
  type QuoteLine,
  type QuoteStatus,
  type ShopDrawing,
  type ShopDrawingResponsibility,
  type ShopDrawingStatus,
  type Vendor,
  type VendorContact,
  type ViewKey,
} from "../lib/estimator-data";
import { proposalCostBreakdownLineOptions, proposalCostBreakdownRows, selectedProposalCostBreakdownCategories, selectedProposalCostBreakdownLineIds } from "../lib/proposal-cost-breakdown";
import { mergeConcurrentEstimatorState, sameQuoteContent, sameWorkspaceContent } from "../lib/estimator-state-sync";
import { nextAvailableQuoteNumber, quoteCounter, withQuoteCounter } from "../lib/quote-numbering";
import { nextSubcontractPurchaseOrderNumber } from "../lib/subcontract-po-numbering";
import { purchaseOrderVendorAddress } from "../lib/purchase-order-vendor";
import { DeskHeaderContext, DeskTile, useDeskHeader, useIsPhone, type DeskHeader } from "./desk-shell";

// Start loading the PDF maker with the workspace so a later site update cannot
// leave an already-open quote pointing at an old, removed download file.
const quoteBackupPdfModule = import("../lib/quote-backup-pdf");
const proposalPdfModule = import("../lib/proposal-pdf");
const purchaseOrderPdfModule = import("../lib/purchase-order-pdf");

const moneyFormatter = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  minimumFractionDigits: 2,
});

const compactMoneyFormatter = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  notation: "compact",
  maximumFractionDigits: 1,
});

const numberFormatter = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });

const costTypeOptions: CostType[] = ["Labour", "Material", "Labour & Materials", "Sub / Vendor", "Equipment / Other"];
const estimateCostTypeOrder: CostType[] = ["Sub / Vendor", "Labour & Materials", "Labour", "Material", "Equipment / Other"];

const constructionDivisions = [
  "Div 01 – General Requirements",
  "Division 02 – Existing Conditions/Demo",
  "Division 03 – Concrete",
  "Division 04 – Masonry",
  "Division 05 – Metals",
  "Division 06 – Wood, Plastics and Composites",
  "Division 07 – Thermal and Moisture Protection",
  "Division 08 – Openings",
  "Division 09 – Finishes",
  "Division 10 – Specialties",
  "Division 11 – Equipment",
  "Division 12 – Furnishings",
  "Division 13 – Special Construction",
  "Division 14 – Conveying Equipment",
  "Division 21 – Fire Suppression",
  "Division 22 – Plumbing",
  "Division 23 – Heating, Ventilating and Air-Conditioning (HVAC)",
  "Division 25 – Integrated Automation",
  "Division 26 – Electrical",
  "Division 27 – Communications",
  "Division 28 – Electronic Safety and Security",
  "Division 31 – Earthwork",
  "Division 32 – Exterior Improvements",
  "Division 33 – Utilities",
  "Division 34 – Transportation",
  "Division 35 – Waterway and Marine Construction",
  "Division 42 – Process Heating, Cooling and Drying Equipment",
  "Division 44 – Pollution Control Equipment",
];

function detectConstructionDivision(description: string): string | null {
  const value = description.toLocaleLowerCase();
  const rules: Array<[RegExp, string]> = [
    [/\b(concrete|cement|rebar|forming|formwork|coring)\b/, "Division 03 – Concrete"],
    [/\b(masonry|brick|block|mortar)\b/, "Division 04 – Masonry"],
    [/\b(metal|steel|structural steel|welding)\b/, "Division 05 – Metals"],
    [/\b(wood|carpentry|framing|lumber|millwork)\b/, "Division 06 – Wood, Plastics and Composites"],
    [/\b(roof|roofing|waterproof|insulation|vapou?r barrier|caulking)\b/, "Division 07 – Thermal and Moisture Protection"],
    [/\b(door|frame|hardware|window|glazing)\b/, "Division 08 – Openings"],
    [/\b(drywall|gypsum|flooring|painting|paint|ceiling|tile|finishes)\b/, "Division 09 – Finishes"],
    [/\b(plumb|plumbing|toilet|sink|faucet|drain)\b/, "Division 22 – Plumbing"],
    [/\b(hvac|mechanical|duct|ventilation|heating|cooling)\b/, "Division 23 – Heating, Ventilating and Air-Conditioning (HVAC)"],
    [/\b(electric|electrical|wiring|lighting|panel|receptacle)\b/, "Division 26 – Electrical"],
  ];
  return rules.find(([pattern]) => pattern.test(value))?.[1] ?? null;
}

const unitPricingOptions = [
  { value: "LS", label: "LS — Lump sum for the complete item" },
  { value: "Sq.Ft.", label: "Sq.Ft. — Square foot of area" },
  { value: "Ln.Ft.", label: "Ln.Ft. — Linear foot of length" },
  { value: "Sq.Yd.", label: "Sq.Yd. — Square yard of area" },
  { value: "Cu.Yd.", label: "Cu.Yd. — Cubic yard of volume" },
  { value: "m", label: "m — Linear metre" },
  { value: "m²", label: "m² — Square metre of area" },
  { value: "m³", label: "m³ — Cubic metre of volume" },
  { value: "Each", label: "Each — One complete item" },
  { value: "Unit", label: "Unit — One complete unit" },
  { value: "Piece", label: "Piece — One individual piece" },
  { value: "Hour", label: "Hour — Labour or equipment hour" },
  { value: "Day", label: "Day — Daily labour, rental or service" },
  { value: "Week", label: "Week — Weekly rental or service" },
  { value: "Month", label: "Month — Monthly rental or service" },
  { value: "/hole", label: "/hole — Each drilled or cored hole" },
  { value: "/opening", label: "/opening — Each opening" },
  { value: "/room", label: "/room — Each room or space" },
  { value: "/door", label: "/door — Each door assembly" },
  { value: "Sheet", label: "Sheet — Each sheet of material" },
  { value: "Person-day", label: "Person-day — One person for one day" },
  { value: "Tonne", label: "Tonne — Metric tonne" },
  { value: "kg", label: "kg — Kilogram" },
  { value: "L", label: "L — Litre" },
] as const;

function unitPricingChoice(unit: string) {
  return unitPricingOptions.some((option) => option.value === unit) ? unit : "__custom__";
}

// Quotes turn into Jobs, so the two sit together. Each shows its coloured tile (desk-shell.tsx).
const navItems: { key: ViewKey; label: string }[] = [
  { key: "dashboard", label: "Overview" },
  { key: "quotes", label: "Quotes" },
  { key: "jobs", label: "Jobs" },
  { key: "clients", label: "Clients" },
  { key: "pricebook", label: "Price Book" },
  { key: "vendors", label: "Vendors" },
];
// Phones: the everyday sections in a bottom tab bar; the ☰ menu keeps the rest.
const tabBarItems = navItems.slice(0, 4);

type QuoteTab = "details" | "estimate" | "breakdown" | "review" | "divisions" | "proposal" | "purchase-orders" | "history";
type JobTab = "progress-billing" | "tm-extras" | "summary" | "schedule" | "purchase-orders" | "changes" | "shop-drawings" | "rfis" | "statistics" | "drawings" | "job-board" | "warranty";
const jobTabs: readonly { key: JobTab; label: string }[] = [
  { key: "summary", label: "Summary" },
  { key: "purchase-orders", label: "Purchase Orders" },
  { key: "drawings", label: "Drawings" },
  { key: "shop-drawings", label: "Shop Drawings" },
  { key: "schedule", label: "Schedule" },
  { key: "changes", label: "CCNs / Change Orders" },
  { key: "tm-extras", label: "T&M Extras" },
  { key: "rfis", label: "RFIs" },
  { key: "job-board", label: "Safety" },
  { key: "progress-billing", label: "Progress Billing" },
  { key: "warranty", label: "Warranty" },
  { key: "statistics", label: "Statistics / Other" },
];
type SaveStatus = "loading" | "saved" | "saving" | "offline" | "error";
function initialJobTab(job: Job | undefined): JobTab {
  const kind = (job?.jobType ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return ["tm", "timeandmaterials", "timeandmaterial", "timematerials", "timematerial"].includes(kind) ? "statistics" : "summary";
}
type ModalState =
  | null
  | { kind: "client" }
  | { kind: "vendor" }
  | { kind: "pricebook" }
  | { kind: "jobCost"; jobId: string };

type QuoteClientQuickAddMode = "client" | "site" | "attention";

interface QuoteClientQuickAddState {
  mode: QuoteClientQuickAddMode;
  clientName: string;
  siteName: string;
  address: string;
  attentionName: string;
}

type PurchaseOrderEditorState =
  | null
  | { jobId: string; quoteId?: string; lineId?: string; purchaseOrderId?: never }
  | { jobId: string; purchaseOrderId: string; lineId?: never };

interface ChangeNoticeDraft {
  title: string;
  requestedBy: string;
  requestedDate: string;
  dueDate: string;
  reference: string;
}

interface ChangeOrderApprovalDraft {
  coNumber: string;
  approvedDate: string;
  approvedAmount: number;
  approvedBy: string;
  approvalMethod: ChangeApprovalMethod;
  customerReference: string;
  notes: string;
}

function uid(prefix: string) {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${prefix}-${random}`;
}

function formatPhoneNumber(value: string) {
  const typedDigits = value.replace(/\D/g, "");
  if (!typedDigits) return "";

  const nationalDigits = (typedDigits.startsWith("1") ? typedDigits.slice(1) : typedDigits).slice(0, 10);
  const sections = [nationalDigits.slice(0, 3), nationalDigits.slice(3, 6), nationalDigits.slice(6, 10)].filter(Boolean);
  return ["1", ...sections].join("-");
}

function purchaseOrderLineFromQuoteLine(line: QuoteLine): PurchaseOrder["lines"][number] {
  return {
    id: uid("po-line"),
    quoteLineId: line.id,
    description: line.description,
    quantity: line.quantity,
    unit: line.unit,
    unitCost: subcontractorActualUnitCost(line),
    amount: subcontractorActualDirectCost(line),
    sourceReference: line.vendorReference,
  };
}

function quoteLineVendorKey(state: AppState, line: QuoteLine) {
  const savedVendor = line.vendorId ? state.vendors.find((vendor) => vendor.id === line.vendorId) : null;
  const vendorName = (savedVendor?.name ?? line.vendorName ?? "").trim().toLocaleLowerCase();
  if (vendorName) return `name:${vendorName}`;
  if (line.vendorId) return `id:${line.vendorId}`;
  return `line:${line.id}`;
}

function formatPhoneExtension(value: string) {
  return value.replace(/\D/g, "").slice(0, 8);
}

function phoneWithExtension(phone: string, extension?: string) {
  const cleanExtension = formatPhoneExtension(extension ?? "");
  return cleanExtension ? `${phone} Ext. ${cleanExtension}` : phone;
}

function defaultProposalNotes() {
  return "Price based on easy access to the job site for labour, materials and equipment\nAll work to be completed during regular business hours\nAll inspections and permits by others";
}

function quoteSequenceNumber(quote: Quote, quotePrefix: string) {
  const match = new RegExp(`^${quotePrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{4}-(\\d+)$`).exec(quote.number);
  return match ? Number(match[1]) : null;
}

function isUntouchedDraftQuote(quote: Quote, state: AppState) {
  const defaultScope = `\n${defaultClosingProposalScopeLine}`;
  return quote.status === "Draft"
    && quote.revision === 0
    && !quote.demo
    && (!quote.documentKind || quote.documentKind === "Quote")
    && !quote.jobId
    && !state.jobs.some((job) => job.quoteId === quote.id)
    && !quote.clientId
    && !quote.site.trim()
    && !(quote.address ?? "").trim()
    && !quote.project.trim()
    && !quote.reference.trim()
    && !(quote.proposalAttention ?? "").trim()
    && !(quote.proposalAttentionContactId ?? "").trim()
    && !quote.customerPo.trim()
    && !quote.scopeSummary.trim()
    && !quote.inclusions.trim()
    && !quote.exclusions.trim()
    && !quote.internalNotes.trim()
    && quote.proposalScope === defaultScope
    && quote.proposalClosingScopeRemoved === false
    && (quote.proposalNotes ?? "") === defaultProposalNotes()
    && quote.terms === state.settings.proposalTerms
    && !quote.sentAt
    && !quote.wonAt
    && !quote.acceptedBy
    && !quote.lostReason
    && (!quote.ownerName || quote.preparedBy === quote.ownerName)
    && quote.quoteDate === torontoDate(new Date(quote.createdAt))
    && Number.isFinite(Date.parse(quote.quoteDate))
    && Number.isFinite(state.settings.defaultValidityDays)
    && quote.validUntil === addDays(quote.quoteDate, state.settings.defaultValidityDays)
    && quote.quoteType === "Fixed Price"
    && (quote.customerQuoteType ?? "Proposal Quote") === "Proposal Quote"
    && quote.taxName === state.settings.taxName
    && quote.taxRate === state.settings.taxRate
    && quote.defaultMarkup === state.settings.defaultMarkup
    && quote.targetMargin === state.settings.targetMargin
    && quote.depositPercent === 0
    && (quote.proposalStyle ?? "jgc-classic") === (state.settings.defaultProposalStyle ?? "jgc-classic")
    && (quote.proposalTaxDisplay ?? "extra") === (state.settings.defaultProposalTaxDisplay ?? "extra")
    && !quote.proposalShowCostBreakdown
    && quote.lines.length === 0
    && quote.revisions.length === 0;
}

function removeUntouchedDraftQuote(state: AppState, quoteId: string) {
  const quote = state.quotes.find((item) => item.id === quoteId);
  if (!quote || !isUntouchedDraftQuote(quote, state)) return state;
  const sequence = quoteSequenceNumber(quote, state.settings.quotePrefix);
  const year = quote.number.trim().split("-").at(-2)!;
  const shouldReuseNumber = sequence !== null
    && quoteCounter(state.settings, year) === sequence + 1
    && !state.quotes.some((item) => item.id !== quote.id && item.number === quote.number);
  return {
    ...state,
    settings: shouldReuseNumber ? withQuoteCounter(state.settings, year, sequence) : state.settings,
    quotes: state.quotes.filter((item) => item.id !== quoteId),
    activity: state.activity.filter((item) => item.quoteId !== quoteId),
  };
}

async function copyPlainText(value: string) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("The email address could not be copied.");
}

function internalPriceBookCode(name: string, items: PriceBookItem[]) {
  const base = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36) || "PRICE-ITEM";
  const used = new Set(items.map((item) => item.code.toUpperCase()));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

const today = torontoDate;

function isChangeNotice(quote: Quote) {
  return quote.documentKind === "Change Notice";
}

function changeNoticeStatus(quote: Quote): ChangeNoticeStatus {
  if (quote.changeStatus) return quote.changeStatus;
  if (quote.status === "Won") return "Approved";
  if (quote.status === "Lost") return "Rejected";
  if (quote.status === "Finished") return "Ready";
  return "Pricing";
}

function changeStatusLabel(quote: Quote) {
  if (quote.changeOrder && quote.status === "Draft") return "CO revision in progress";
  if (quote.changeOrder && quote.status === "Finished") return changeNoticeStatus(quote) === "Submitted" ? "CO revision submitted" : "CO revision ready";
  return changeNoticeStatus(quote);
}

type ApprovedChange = Quote & { changeOrder: ChangeOrderApproval };

function hasApprovedChange(quote: Quote): quote is ApprovedChange {
  return Boolean(quote.changeOrder);
}

function approvedChangesForJob(quotes: Quote[], jobId: string) {
  return quotes.filter((quote): quote is ApprovedChange => isChangeNotice(quote) && quote.jobId === jobId && hasApprovedChange(quote));
}

function approvedChangeTotals(changes: readonly ApprovedChange[]) {
  return changes.reduce((totals, quote) => ({
    revenue: roundMoney(totals.revenue + quote.changeOrder.approvedAmount),
    cost: roundMoney(totals.cost + quote.changeOrder.approvedCost),
  }), { revenue: 0, cost: 0 });
}

function addDays(date: string, days: number) {
  const value = new Date(date + "T12:00:00Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function money(value: number) {
  return moneyFormatter.format(Number.isFinite(value) ? value : 0);
}

function compactMoney(value: number) {
  return compactMoneyFormatter.format(Number.isFinite(value) ? value : 0);
}

async function downloadQuoteBackup(state: AppState, quote: Quote) {
  try {
    const { downloadQuoteBackupPdf } = await quoteBackupPdfModule;
    await downloadQuoteBackupPdf({ state, quote, review: quoteReadiness(quote, state.vendors) });
  } catch (error) {
    console.error("Unable to create quote backup PDF", error);
    window.alert("The PDF backup could not be created. Your quote is still safely saved. Refresh this page and try the download again.");
  }
}

async function downloadCustomerProposal(state: AppState, quote: Quote, filename?: string) {
  try {
    const { downloadProposalPdf } = await proposalPdfModule;
    await downloadProposalPdf(state, quote, filename);
    return true;
  } catch (error) {
    console.error("Unable to create proposal PDF", error);
    window.alert("The proposal PDF could not be created. Please try again.");
    return false;
  }
}

async function downloadEstimateOnly(state: AppState, quote: Quote, filename?: string) {
  try {
    const { downloadEstimatePdf } = await quoteBackupPdfModule;
    await downloadEstimatePdf({ state, quote }, filename);
    return true;
  } catch (error) {
    console.error("Unable to create estimate PDF", error);
    window.alert("The Estimate PDF could not be created. Please refresh and try again.");
    return false;
  }
}

async function downloadBreakdownOnly(state: AppState, quote: Quote, filename?: string) {
  try {
    const { downloadBreakdownPdf } = await quoteBackupPdfModule;
    await downloadBreakdownPdf({ state, quote }, filename);
    return true;
  } catch (error) {
    console.error("Unable to create breakdown PDF", error);
    window.alert("The Breakdown PDF could not be created. Please refresh and try again.");
    return false;
  }
}

async function downloadPurchaseOrder(state: AppState, job: Job, purchaseOrder: PurchaseOrder) {
  try {
    const { downloadPurchaseOrderPdf } = await purchaseOrderPdfModule;
    await downloadPurchaseOrderPdf({ state, job, purchaseOrder });
    return true;
  } catch (error) {
    console.error("Unable to create purchase order PDF", error);
    window.alert("The purchase order PDF could not be created. The PO is still safely saved. Refresh this page and try again.");
    return false;
  }
}

function frozenQuoteSnapshot(quote: Quote) {
  return JSON.stringify({
    ...quote,
    status: "Finished" as const,
    revisions: [],
  });
}

function purchaseOrderSubtotal(purchaseOrder: PurchaseOrder) {
  return Math.round(purchaseOrder.lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) * 100) / 100;
}

function frozenPurchaseOrderSnapshot(purchaseOrder: PurchaseOrder) {
  return JSON.stringify({
    ...purchaseOrder,
    status: "Issued" as const,
    revisions: [],
  });
}

function savedPurchaseOrderSnapshot(snapshot: string): PurchaseOrder | null {
  try {
    const parsed = JSON.parse(snapshot) as PurchaseOrder;
    return parsed && Array.isArray(parsed.lines) ? parsed : null;
  } catch {
    return null;
  }
}

function purchaseOrderEditableFingerprint(purchaseOrder: PurchaseOrder) {
  const {
    revision: _revision,
    status: _status,
    revisions: _revisions,
    finalizedAt: _finalizedAt,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...editablePurchaseOrder
  } = purchaseOrder;
  return JSON.stringify(editablePurchaseOrder);
}

function purchaseOrderStatusLabel(purchaseOrder: PurchaseOrder) {
  if (purchaseOrder.status === "Issued") return "Final";
  if (purchaseOrder.status === "Draft") return `Revision ${purchaseOrder.revision} in progress`;
  return "Void";
}

function percent(value: number, digits = 1) {
  return `${(value * 100).toFixed(digits)}%`;
}

function shortDate(value: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", year: "numeric" }).format(
    new Date(`${value.slice(0, 10)}T12:00:00`),
  );
}

function proposalStyle(quote: Quote): ProposalStyle {
  return quote.proposalStyle ?? "jgc-classic";
}

function nonBlankLines(value?: string) {
  return (value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function serializeProposalEditorNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof HTMLElement)) return Array.from(node.childNodes).map(serializeProposalEditorNode).join("");
  if (node.tagName === "BR") return "\n";
  const content = Array.from(node.childNodes).map(serializeProposalEditorNode).join("");
  let wrapped = content;
  if (node.matches("strong, b")) wrapped = `[b]${wrapped}[/b]`;
  else if (node.matches("em, i")) wrapped = `[i]${wrapped}[/i]`;
  else if (node.tagName === "U") wrapped = `[u]${wrapped}[/u]`;
  else if (node.matches("mark.proposal-highlight-green")) wrapped = `[hg]${wrapped}[/hg]`;
  else if (node.tagName === "MARK") wrapped = `[hy]${wrapped}[/hy]`;
  else if (node.matches("span.proposal-font-small")) wrapped = `[sm]${wrapped}[/sm]`;
  else if (node.matches("span.proposal-font-large")) wrapped = `[lg]${wrapped}[/lg]`;
  if (/^(DIV|P)$/.test(node.tagName)) {
    const previousTag = node.previousSibling instanceof HTMLElement ? node.previousSibling.tagName : "";
    if (node.previousSibling && !/^(BR|DIV|P)$/.test(previousTag)) wrapped = `\n${wrapped}`;
    if (node.nextSibling) wrapped += "\n";
  }
  return wrapped;
}

function proposalEditorValue(root: HTMLElement | DocumentFragment) {
  return Array.from(root.childNodes).map(serializeProposalEditorNode).join("").replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n");
}

function activeProposalEditor(scope?: HTMLElement | null) {
  const selection = window.getSelection();
  const anchor = selection?.anchorNode;
  const editor = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest<HTMLElement>("[data-proposal-rich-editor]") ?? null;
  return editor && (!scope || scope.contains(editor)) ? editor : null;
}

function applyProposalFormat(command: ProposalFormatCommand | "clear", scope?: HTMLElement | null) {
  const editor = activeProposalEditor(scope);
  const selection = window.getSelection();
  if (!editor || !selection || selection.rangeCount === 0) return;
  editor.focus();
  if (command === "clear") {
    const range = selection.getRangeAt(0);
    if (!range.collapsed) {
      const plain = document.createTextNode(range.extractContents().textContent ?? "");
      range.insertNode(plain);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(plain);
      selection.removeAllRanges();
      selection.addRange(nextRange);
    }
  } else if (command === "bold" || command === "italic" || command === "underline") {
    document.execCommand(command);
  } else {
    const range = selection.getRangeAt(0);
    const [openToken] = proposalFormatTokens[command];
    const element = openToken === "[hy]" || openToken === "[hg]" ? document.createElement("mark") : document.createElement("span");
    if (openToken === "[hy]") element.className = "proposal-highlight-yellow";
    if (openToken === "[hg]") element.className = "proposal-highlight-green";
    if (openToken === "[sm]") element.className = "proposal-font-small";
    if (openToken === "[lg]") element.className = "proposal-font-large";
    if (range.collapsed) {
      element.textContent = "important text";
      range.insertNode(element);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(element);
      selection.removeAllRanges();
      selection.addRange(nextRange);
    } else {
      element.appendChild(range.extractContents());
      range.insertNode(element);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(element);
      selection.removeAllRanges();
      selection.addRange(nextRange);
    }
  }
  editor.dispatchEvent(new Event("input", { bubbles: true }));
}

function ProposalFormattingToolbar({ scopeRef, compact = false }: { scopeRef?: React.RefObject<HTMLElement | null>; compact?: boolean }) {
  const button = (command: ProposalFormatCommand | "clear", label: string, title: string, className = "") => (
    <button type="button" className={className} title={title} aria-label={title} onMouseDown={(event) => { event.preventDefault(); applyProposalFormat(command, scopeRef?.current); }}>{label}</button>
  );
  return (
    <div className={`proposal-format-toolbar${compact ? " compact" : ""}`} aria-label="Proposal text formatting">
      {button("bold", "B", "Bold", "format-bold")}
      {button("italic", "I", "Italic", "format-italic")}
      {button("underline", "U", "Underline", "format-underline")}
      <span className="format-divider" />
      {button("highlight-yellow", "", "Yellow highlight", "format-highlight yellow")}
      {button("highlight-green", "", "Green highlight", "format-highlight green")}
      <span className="format-divider" />
      {button("small", "A−", "Smaller text")}
      {button("large", "A+", "Larger text")}
      {button("clear", "Clear", "Clear formatting", "format-clear")}
    </div>
  );
}

function ProposalRichEditor({ value, disabled, onChange, label, placeholder, rows = 4 }: {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  rows?: number;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const localValueRef = useRef(value);
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const isLocalUpdate = value === localValueRef.current;
    if (document.activeElement === editor && isLocalUpdate) return;
    const html = proposalTextHtml(value);
    if (editor.innerHTML !== html) editor.innerHTML = html;
    localValueRef.current = value;
  }, [value]);
  return (
    <div ref={shellRef} className="proposal-rich-shell">
      {!disabled && <ProposalFormattingToolbar scopeRef={shellRef} />}
      <div
        ref={editorRef}
        className="proposal-rich-editor"
        data-proposal-rich-editor
        contentEditable={!disabled}
        role="textbox"
        aria-label={label}
        aria-multiline="true"
        data-placeholder={placeholder ?? ""}
        style={{ minHeight: `${Math.max(3, rows) * 22}px` }}
        suppressContentEditableWarning
        onInput={(event) => {
          const nextValue = proposalEditorValue(event.currentTarget);
          localValueRef.current = nextValue;
          onChange(nextValue);
        }}
        onPaste={(event) => {
          event.preventDefault();
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}

function ProposalRichText({ value, useProposalWording }: { value?: string; useProposalWording: boolean }) {
  return <span className="proposal-rich-output" dangerouslySetInnerHTML={{ __html: proposalTextHtml(value, useProposalWording) }} />;
}

function ProposalClarificationLines({ value, useProposalWording }: { value?: string; useProposalWording: boolean }) {
  return (
    <div className="proposal-clarification-lines">
      {proposalTextHtmlLines(value, useProposalWording).map((html, index) => (
        <p className="proposal-clarification-line" key={index} dangerouslySetInnerHTML={{ __html: html }} />
      ))}
    </div>
  );
}

function splitProposalRichEditor(editor: HTMLElement) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return [proposalEditorValue(editor), ""] as const;
  const selectionRange = selection.getRangeAt(0);
  if (!editor.contains(selectionRange.startContainer) || !editor.contains(selectionRange.endContainer)) return [proposalEditorValue(editor), ""] as const;
  const before = document.createRange();
  before.selectNodeContents(editor);
  before.setEnd(selectionRange.startContainer, selectionRange.startOffset);
  const after = document.createRange();
  after.selectNodeContents(editor);
  after.setStart(selectionRange.endContainer, selectionRange.endOffset);
  return [proposalEditorValue(before.cloneContents()), proposalEditorValue(after.cloneContents())] as const;
}

function placeProposalEditorCaret(editor: HTMLElement, edge: "start" | "end") {
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(edge === "start");
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function NumberedScopeEditor({ value, disabled, pinnedLastLine, onChange, onDeletePinnedLine }: {
  value: string;
  disabled: boolean;
  pinnedLastLine?: string;
  onChange: (value: string) => void;
  onDeletePinnedLine?: (value: string) => void;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const dragLinesRef = useRef<string[]>([]);
  const dragIndexRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const lines = value.split(/\r?\n/);
  const pinnedLineIndex = pinnedLastLine ? lines.findIndex((line) => isDefaultClosingProposalScopeLine(line)) : -1;
  const keepPinnedLineLast = (candidateLines: string[]) => {
    if (!pinnedLastLine) return candidateLines;
    const remaining = candidateLines.filter((line) => !isDefaultClosingProposalScopeLine(line));
    return [...remaining, pinnedLastLine];
  };
  const commitLines = (candidateLines: string[]) => onChange(keepPinnedLineLast(candidateLines).join("\n"));
  useEffect(() => () => dragCleanupRef.current?.(), []);
  const focusLine = (index: number, edge: "start" | "end" = "start") => {
    window.requestAnimationFrame(() => {
      const input = editorRef.current?.querySelector<HTMLElement>(`[data-scope-line="${index}"]`);
      if (input) placeProposalEditorCaret(input, edge);
    });
  };
  const replaceLine = (index: number, nextValue: string) => {
    const replacements = nextValue.replace(/\r/g, "").split("\n");
    const nextLines = [...lines];
    nextLines.splice(index, 1, ...replacements);
    commitLines(nextLines);
    if (replacements.length > 1) focusLine(index + replacements.length - 1, "end");
  };
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>, index: number) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const [before, after] = splitProposalRichEditor(event.currentTarget);
      const nextLines = [...lines];
      nextLines.splice(index, 1, before, after);
      commitLines(nextLines);
      focusLine(index + 1);
      return;
    }
    if (event.key === "Backspace" && window.getSelection()?.isCollapsed && index > 0 && proposalTextPlain(splitProposalRichEditor(event.currentTarget)[0]).length === 0) {
      event.preventDefault();
      const previous = lines[index - 1] ?? "";
      const nextLines = [...lines];
      nextLines.splice(index - 1, 2, previous + (lines[index] ?? ""));
      commitLines(nextLines);
      focusLine(index - 1, "end");
    }
  };
  const moveLine = (fromIndex: number, toIndex: number, sourceLines = lines) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= sourceLines.length || toIndex >= sourceLines.length) return sourceLines;
    const nextLines = [...sourceLines];
    const [movedLine] = nextLines.splice(fromIndex, 1);
    nextLines.splice(toIndex, 0, movedLine);
    const normalizedLines = keepPinnedLineLast(nextLines);
    onChange(normalizedLines.join("\n"));
    return normalizedLines;
  };
  const deleteLine = (index: number) => {
    const nextLines = lines.length > 1 ? lines.filter((_, lineIndex) => lineIndex !== index) : [""];
    if (index === pinnedLineIndex && onDeletePinnedLine) onDeletePinnedLine(nextLines.join("\n"));
    else commitLines(nextLines);
    focusLine(Math.min(index, nextLines.length - 1));
  };
  const startDragging = (event: React.PointerEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    event.preventDefault();
    dragCleanupRef.current?.();
    dragLinesRef.current = [...lines];
    dragIndexRef.current = index;
    setDraggingIndex(index);
    const pointerId = event.pointerId;
    const handlePointerMove = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      pointerEvent.preventDefault();
      const row = document.elementFromPoint(pointerEvent.clientX, pointerEvent.clientY)?.closest<HTMLElement>("[data-scope-row-index]");
      const targetIndex = Number(row?.dataset.scopeRowIndex);
      const currentIndex = dragIndexRef.current;
      if (currentIndex === null || !Number.isInteger(targetIndex) || currentIndex === targetIndex) return;
      dragLinesRef.current = moveLine(currentIndex, targetIndex, dragLinesRef.current);
      dragIndexRef.current = targetIndex;
      setDraggingIndex(targetIndex);
    };
    const finishDragging = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId !== pointerId) return;
      dragCleanupRef.current?.();
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishDragging);
      window.removeEventListener("pointercancel", finishDragging);
      dragCleanupRef.current = null;
      dragIndexRef.current = null;
      setDraggingIndex(null);
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove, { passive: false });
    window.addEventListener("pointerup", finishDragging);
    window.addEventListener("pointercancel", finishDragging);
  };
  return (
    <div ref={editorRef} className="numbered-scope-editor" role="group" aria-labelledby="proposal-scope-label">
      {!disabled && <ProposalFormattingToolbar scopeRef={editorRef} compact />}
      <div className="numbered-scope-list">
        {lines.map((line, index) => <NumberedScopeLine key={index} index={index} value={line} disabled={disabled} pinned={index === pinnedLineIndex} dragging={draggingIndex === index} onChange={(nextValue) => replaceLine(index, nextValue)} onKeyDown={(event) => handleKeyDown(event, index)} onMove={(toIndex) => { moveLine(index, toIndex); focusLine(toIndex); }} onDragStart={(event) => startDragging(event, index)} onDelete={() => deleteLine(index)} lineCount={lines.length} />)}
      </div>
      {!disabled && <button type="button" className="numbered-scope-add" onClick={() => {
        const nextLines = pinnedLineIndex >= 0 ? [...lines.slice(0, pinnedLineIndex), "", ...lines.slice(pinnedLineIndex)] : [...lines, ""];
        onChange(nextLines.join("\n"));
        focusLine(pinnedLineIndex >= 0 ? pinnedLineIndex : lines.length);
      }}>＋ Add scope item</button>}
    </div>
  );
}

function NumberedScopeLine({ index, value, disabled, pinned, dragging, onChange, onKeyDown, onMove, onDragStart, onDelete, lineCount }: {
  index: number;
  value: string;
  disabled: boolean;
  pinned: boolean;
  dragging: boolean;
  onChange: (value: string) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  onMove: (toIndex: number) => void;
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onDelete: () => void;
  lineCount: number;
}) {
  const inputRef = useRef<HTMLDivElement>(null);
  const localValueRef = useRef(value);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const isLocalUpdate = value === localValueRef.current;
    if (document.activeElement === input && isLocalUpdate) return;
    const html = proposalTextHtml(value);
    if (input.innerHTML !== html) input.innerHTML = html;
    localValueRef.current = value;
  }, [value]);
  return (
    <div className={`numbered-scope-row${pinned ? " pinned" : ""}${dragging ? " dragging" : ""}`} data-scope-row-index={index}>
      {!disabled && <button type="button" className="numbered-scope-drag" aria-label={pinned ? "Closing proposal scope item stays last" : `Move proposal scope item ${index + 1}`} title={pinned ? "Closing scope item stays last" : "Drag to reorder"} disabled={pinned} onPointerDown={onDragStart} onKeyDown={(event) => {
        if (event.key === "ArrowUp" && index > 0) { event.preventDefault(); onMove(index - 1); }
        if (event.key === "ArrowDown" && index < lineCount - 1) { event.preventDefault(); onMove(index + 1); }
      }}>⠿</button>}
      <span className="numbered-scope-number" aria-hidden="true">{index + 1}.</span>
      <div
        ref={inputRef}
        className="numbered-scope-input"
        data-proposal-rich-editor
        data-scope-line={index}
        contentEditable={!disabled && !pinned}
        role="textbox"
        aria-label={`Proposal scope item ${index + 1}`}
        aria-disabled={disabled}
        aria-readonly={pinned || disabled}
        title={pinned ? "Default closing scope item. Delete it if it is not needed." : undefined}
        data-placeholder={index === 0 ? "Supply labour and materials to complete…" : "Next scope item…"}
        suppressContentEditableWarning
        onInput={(event) => {
          const nextValue = proposalEditorValue(event.currentTarget);
          localValueRef.current = nextValue;
          onChange(nextValue);
        }}
        onKeyDown={onKeyDown}
        onPaste={(event) => { event.preventDefault(); document.execCommand("insertText", false, event.clipboardData.getData("text/plain")); }}
      />
      {!disabled && <button type="button" className="numbered-scope-delete" aria-label={`Delete proposal scope item ${index + 1}`} title="Delete scope item" onClick={onDelete}>×</button>}
    </div>
  );
}

function lineInternalDetails(line: QuoteLine) {
  if (!line.internalScope) return line.internalNote;
  if (!line.internalNote) return line.internalScope;
  return `${line.internalScope}\n\n${line.internalNote}`;
}

function sectionSummaries(quote: Quote) {
  const groups = new Map<string, { descriptions: string[]; total: number }>();
  quote.lines
    .filter((line) => line.description.trim() && line.included)
    .forEach((line) => {
      const key = line.section.trim() || "General";
      const current = groups.get(key) ?? { descriptions: [], total: 0 };
      current.descriptions.push(line.description.trim());
      current.total += lineSellPrice(line, quote.defaultMarkup);
      groups.set(key, current);
    });
  return [...groups.entries()].map(([section, value]) => ({ section, ...value }));
}

function divisionSummaries(quote: Quote) {
  const included = quote.lines.filter((line) => line.included);
  const extras = Array.from(new Set(included.map((line) => line.division?.trim()).filter((division): division is string => Boolean(division && !constructionDivisions.includes(division)))));
  const total = quoteTotals(quote).subtotal;
  return [...constructionDivisions, ...extras].map((division) => {
    const lines = included.filter((line) => (line.division?.trim() || "Div 01 – General Requirements") === division);
    const directCost = lines.reduce((sum, line) => sum + lineDirectCost(line), 0);
    const bidPrice = lines.reduce((sum, line) => sum + lineSellPrice(line, quote.defaultMarkup), 0);
    return { division, lineCount: lines.length, directCost, profit: bidPrice - directCost, bidPrice, share: total > 0 ? bidPrice / total : 0 };
  });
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

function timeAgo(value: string) {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.max(0, Math.floor(diff / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return shortDate(value);
}

function quoteDisplayStatus(quote: Quote): QuoteStatus | "Expired" {
  if ((quote.status === "Finished" || quote.status === "Sent") && quote.validUntil && quote.validUntil < today()) return "Expired";
  return quote.status;
}

function quoteStatusLabel(status: QuoteStatus | "Expired" | "Active" | "Archived" | "Cancelled" | "Discuss invoice") {
  return status === "Sent" ? "Finished" : status === "Archived" ? "Inactive" : status;
}

function clientName(state: AppState, clientId: string) {
  return state.clients.find((client) => client.id === clientId)?.name ?? "Client not selected";
}

const displayNameCollator = new Intl.Collator("en-CA", { sensitivity: "base", numeric: true });

function alphabeticalByName<T extends { name: string }>(items: readonly T[]) {
  return [...items].sort((left, right) => displayNameCollator.compare(left.name.trim(), right.name.trim()));
}

function isSubcontractor(vendor: Vendor) {
  return (vendor.category ?? (vendor.trade === "Material Supplier" ? "Supplier" : "Subcontractor")) === "Subcontractor";
}

function activeSubcontractors(vendors: Vendor[]) {
  return alphabeticalByName(vendors.filter((vendor) => vendor.status === "Active" && isSubcontractor(vendor)));
}

function quoteReadiness(quote: Quote, vendors: Vendor[]) {
  const blockers: { key: string; message: string }[] = [];
  const warnings: { key: string; message: string }[] = [];
  const recommendations: { key: string; message: string }[] = [];
  const included = quote.lines.filter((line) => line.included);

  if (!quote.clientId) blockers.push({ key: "client", message: "Select a client." });
  if (!quote.project.trim()) blockers.push({ key: "project", message: "Enter the project name." });
  if (isChangeNotice(quote) && !quote.changeTitle?.trim()) blockers.push({ key: "change-title", message: "Enter the change title." });
  if (!included.length) blockers.push({ key: "included-work", message: "Add at least one included line." });

  included.forEach((line, index) => {
    const label = line.description || `Line ${index + 1}`;
    if (line.costType !== "Sub / Vendor" && !line.description.trim()) blockers.push({ key: `${line.id}-description`, message: `Line ${index + 1} needs a description.` });
    if (!(line.quantity > 0)) blockers.push({ key: `${line.id}-quantity`, message: `${label} needs a quantity above zero.` });
    if (!line.unit.trim()) blockers.push({ key: `${line.id}-unit`, message: `${label} needs a unit.` });
    if (!(effectiveUnitCost(line) > 0)) blockers.push({ key: `${line.id}-cost`, message: `${label} has no usable direct cost.` });
    if (line.costType === "Sub / Vendor" && !line.vendorId && !line.vendorName?.trim()) {
      blockers.push({ key: `${line.id}-vendor`, message: `${label} needs a subcontractor.` });
    }
    if (line.vendorId && !vendors.some((vendor) => vendor.id === line.vendorId)) {
      blockers.push({ key: `${line.id}-vendor-missing`, message: `${label} references a vendor that no longer exists.` });
    }
    if (line.costBuildUp) {
      const activeCostItems = line.costBuildUp.items.filter((item) => item.description.trim() || item.unitCost > 0);
      activeCostItems.forEach((item, itemIndex) => {
        const itemLabel = item.description.trim() || `${item.kind} row ${itemIndex + 1}`;
        if (!item.description.trim()) blockers.push({ key: `${item.id}-description`, message: `${label}: ${item.kind.toLowerCase()} row ${itemIndex + 1} needs a description.` });
        if (!(item.quantity > 0)) blockers.push({ key: `${item.id}-quantity`, message: `${label}: ${itemLabel} needs a quantity above zero.` });
        if (!item.unit.trim()) blockers.push({ key: `${item.id}-unit`, message: `${label}: ${itemLabel} needs a unit.` });
        if (!(item.unitCost > 0)) blockers.push({ key: `${item.id}-cost`, message: `${label}: ${itemLabel} needs a unit cost.` });
      });
    }

    if (line.priceOverride !== null) warnings.push({ key: `${line.id}-price-override`, message: `${label} uses a legacy customer-price override. Edit its Direct unit cost to replace it.` });
    if (line.vendorQuoteExpiry) {
      const twoWeeks = addDays(today(), 14);
      if (line.vendorQuoteExpiry <= twoWeeks) {
        warnings.push({ key: `${line.id}-quote-expiry`, message: `${label} has an expired or soon-expiring vendor quote.` });
      }
    }
  });

  const totals = quoteTotals(quote);
  if (totals.subtotal > 0 && totals.margin < quote.targetMargin) {
    warnings.push({ key: "target-margin", message: `Gross margin ${percent(totals.margin)} is below the ${percent(quote.targetMargin)} target.` });
  }
  if (!customerScopeLines(quote).length) warnings.push({ key: "scope", message: "Add at least one Proposal Scope Line." });
  if (!quote.exclusions.trim()) recommendations.push({ key: "exclusions", message: "Add exclusions or state that there are none." });
  if (!quote.terms.trim()) warnings.push({ key: "terms", message: "Add proposal terms." });

  const unresolvedWarnings = warnings.filter((warning) => !quote.acknowledgedWarnings[warning.key]);
  return { blockers, warnings, unresolvedWarnings, recommendations };
}

function newLine(section = "General"): QuoteLine {
  return {
    id: uid("line"),
    section,
    division: "Div 01 – General Requirements",
    priceBookCode: null,
    description: "",
    internalScope: "",
    classification: "Required",
    included: true,
    costType: "Equipment / Other",
    quantity: 1,
    unit: "LS",
    catalogCost: null,
    projectCost: null,
    markupOverride: null,
    priceOverride: null,
    vendorId: null,
    vendorName: "",
    vendorReference: "",
    vendorQuoteDate: "",
    vendorQuoteExpiry: "",
    vendorPricingMode: "Budget",
    liveQuote: false,
    confidence: "Project-specific",
    low: null,
    high: null,
    sourceNote: "",
    customerNote: "",
    internalNote: "",
  };
}

function newBuildUpItem(kind: QuoteCostBuildUpItem["kind"], patch: Partial<QuoteCostBuildUpItem> = {}): QuoteCostBuildUpItem {
  return {
    id: uid("cost"),
    kind,
    description: "",
    quantity: 0,
    unit: kind === "Labour" ? "hr" : kind === "Subcontractor" || kind === "Other" ? "LS" : "Each",
    unitCost: 0,
    source: "",
    ...patch,
  };
}

function newBuiltUpLine(section = "General"): QuoteLine {
  return {
    ...newLine(section),
    costType: "Labour & Materials",
    quantity: 1,
    unit: "LS",
    sourceNote: "Detailed labour and material cost build-up.",
    costBuildUp: {
      items: [
        newBuildUpItem("Labour"),
        newBuildUpItem("Material"),
      ],
    },
  };
}

function newSubcontractorLine(section = "General"): QuoteLine {
  return {
    ...newLine(section),
    costType: "Sub / Vendor",
    quantity: 1,
    unit: "LS",
    liveQuote: true,
    vendorPricingMode: "Quoted",
    vendorActualCost: null,
    vendorOverrideCost: null,
    confidence: "Project-specific",
    sourceNote: "Current subcontractor quote.",
  };
}

export interface CurrentEstimator {
  id: string;
  name: string;
  isAdmin: boolean;
}

type JobCostingStatus = "idle" | "loading" | "ready" | "restricted" | "error" | "unavailable";

const SAVE_IDLE_DELAY = 1500;
const SAVE_MAX_DELAY = 6000;
type PendingWorkspaceSave = { state: AppState; startedAt: number; dueAt: number };

export default function EstimateDesk({ currentEstimator = { id: "", name: "Zeth", isAdmin: true } }: { currentEstimator?: CurrentEstimator }) {
  const [state, setState] = useState<AppState>(() => createDefaultState());
  const [ready, setReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("loading");
  const [drawingSaveStatus,setDrawingSaveStatus] = useState<SaveStatus>("saved");
  useEffect(()=>{const listener=(event:Event)=>setDrawingSaveStatus((event as CustomEvent<SaveStatus>).detail);window.addEventListener("jgc-drawing-save-status",listener);return()=>window.removeEventListener("jgc-drawing-save-status",listener);},[]);
  const displaySaveStatus = saveStatus === "saved" ? drawingSaveStatus : saveStatus;
  const [lastSaved, setLastSaved] = useState("");
  const [saveErrorMessage, setSaveErrorMessage] = useState("");
  const [view, setView] = useState<ViewKey>(() => {
    const requested = new URLSearchParams(window.location.search).get("view");
    return navItems.find((item) => item.key === requested)?.key ?? (requested === "settings" ? "settings" : "dashboard");
  });
  const [pageHeader, setPageHeader] = useState<DeskHeader | null>(null);
  const [newJobOpen, setNewJobOpen] = useState(() => new URLSearchParams(window.location.search).get("newJob") === "1");
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [jobDirectoryActionTarget, setJobDirectoryActionTarget] = useState<HTMLSpanElement | null>(null);
  const [quoteTab, setQuoteTab] = useState<QuoteTab>("estimate");
  const [jobTab, setJobTab] = useState<JobTab>("summary");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [search, setSearch] = useState("");
  const [quoteStatusFilter, setQuoteStatusFilter] = useState("All");
  const [priceCategory, setPriceCategory] = useState("All");
  const [expandedLineId, setExpandedLineId] = useState<string | null>(null);
  const [catalogToAdd, setCatalogToAdd] = useState("");
  const [expandedPriceId, setExpandedPriceId] = useState<string | null>(null);
  const [supplierImportOpen, setSupplierImportOpen] = useState(false);
  const [supplierCatalogRefresh, setSupplierCatalogRefresh] = useState(0);
  const [pendingDeleteQuoteId, setPendingDeleteQuoteId] = useState<string | null>(null);
  const [pendingFinishQuoteId, setPendingFinishQuoteId] = useState<string | null>(null);
  const [pendingCreateJobQuoteId, setPendingCreateJobQuoteId] = useState<string | null>(null);
  const [pendingJobNavigationId, setPendingJobNavigationId] = useState<string | null>(null);
  const [pendingChangeNoticeJobId, setPendingChangeNoticeJobId] = useState<string | null>(null);
  const [pendingApproveChangeQuoteId, setPendingApproveChangeQuoteId] = useState<string | null>(null);
  const [purchaseOrderEditor, setPurchaseOrderEditor] = useState<PurchaseOrderEditorState>(null);
  const [portalLabourActuals, setPortalLabourActuals] = useState<PortalLabourActual[]>([]);
  const [jobCostingStatus, setJobCostingStatus] = useState<JobCostingStatus>("idle");
  const [jobCostingMessage, setJobCostingMessage] = useState("");
  const saveTimer = useRef<number | null>(null);
  const saveInFlight = useRef<Promise<boolean> | null>(null);
  const savingState = useRef<AppState | null>(null);
  const pendingSave = useRef<PendingWorkspaceSave | null>(null);
  const lastSavedState = useRef<AppState | null>(null);
  const workspaceConfirmed = useRef(false);
  const saveFailed = useRef(false);
  const savedQuoteNumbers = useRef(new Map<string, string>());
  const savedPurchaseOrderNumbers = useRef(new Map<string, string>());
  const isQuoteNumberConfirmed = (quote: Quote) => !currentEstimator.id || currentEstimator.id === "local-qa"
    || isChangeNotice(quote) || savedQuoteNumbers.current.get(quote.id) === quote.number;
  const latestState = useRef(state);
  latestState.current = state;
  const workspacePage = view === "quotes" && selectedQuoteId ? "quote/" + selectedQuoteId + "/" + quoteTab
    : view === "jobs" && selectedJobId ? "job/" + selectedJobId + "/" + jobTab : view;
  const previousWorkspacePage = useRef(workspacePage);

  const refreshJobCosting = useCallback(async () => {
    setJobCostingStatus("loading");
    setJobCostingMessage("");
    try {
      const response = await fetch("/api/job-costing", { cache: "no-store" });
      const payload = await response.json().catch(() => ({})) as { actuals?: PortalLabourActual[]; error?: string; restricted?: boolean };
      if (!response.ok) {
        setJobCostingStatus(payload.restricted || response.status === 403 ? "restricted" : response.status === 404 ? "unavailable" : "error");
        setJobCostingMessage(payload.error || "Portal labour costs could not be loaded.");
        return;
      }
      setPortalLabourActuals(Array.isArray(payload.actuals) ? payload.actuals : []);
      setJobCostingStatus("ready");
    } catch (error) {
      setJobCostingStatus("error");
      setJobCostingMessage(error instanceof Error ? error.message : "Portal labour costs could not be loaded.");
    }
  }, []);

  const clearSaveTimer = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }, []);

  const confirmWorkspaceState = useCallback((saved: AppState, updatedAt?: string) => {
    lastSavedState.current = saved;
    workspaceConfirmed.current = true;
    savedPurchaseOrderNumbers.current = new Map(saved.jobs.flatMap(job => (job.purchaseOrders ?? []).map(order => [order.id, order.number] as const)));
    savedQuoteNumbers.current = new Map(saved.quotes.map(quote => [quote.id, quote.number]));
    if (updatedAt) setLastSaved(updatedAt);
  }, []);

  const flushPendingSave = useCallback(function flush(retry = false): Promise<boolean> {
    clearSaveTimer();
    if (saveInFlight.current) return saveInFlight.current;
    if (saveFailed.current && !retry) return Promise.resolve(false);
    const queued = pendingSave.current;
    if (!queued) return Promise.resolve(true);
    const stateToSave = queued.state;
    pendingSave.current = null;
    savingState.current = stateToSave;
    saveFailed.current = false;
    setSaveStatus("saving");
    setSaveErrorMessage("");

    const sending = Promise.resolve().then(async () => {
      try {
        const response = await fetch("/api/state", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: stateToSave }),
        });
        const result = await response.json().catch(() => ({})) as {
          error?: string; saved?: boolean; updatedAt?: string; merged?: boolean; state?: AppState;
        };
        if (!response.ok || result.saved !== true) throw new Error(result.error || "The estimate could not be saved.");

        const saved = result.merged && result.state ? normalizeAppState(result.state) : stateToSave;
        confirmWorkspaceState(saved, result.updatedAt);
        const pending = pendingSave.current;
        if (saved !== stateToSave) {
          if (pending) {
            const rebased = mergeConcurrentEstimatorState(stateToSave, pending.state, saved);
            if (!rebased.state) throw new Error("New changes overlap with another browser. Tap the save warning to retry your current values.");
            pending.state = rebased.state;
            setState(rebased.state);
          } else {
            setState(saved);
          }
        }
        if (pending && sameWorkspaceContent(pending.state, saved)) pendingSave.current = null;
        return true;
      } catch (error) {
        if (!pendingSave.current) pendingSave.current = queued;
        saveFailed.current = true;
        setSaveErrorMessage(error instanceof Error ? error.message : "The estimate could not be saved.");
        setSaveStatus("error");
        return false;
      } finally {
        savingState.current = null;
        saveInFlight.current = null;
        if (!saveFailed.current) {
          clearSaveTimer();
          const pending = pendingSave.current;
          if (pending) {
            saveTimer.current = window.setTimeout(() => void flush(), Math.max(0, pending.dueAt - performance.now()));
          } else {
            setSaveStatus("saved");
          }
        }
      }
    });
    saveInFlight.current = sending;
    return sending;
  }, [clearSaveTimer, confirmWorkspaceState]);

  useEffect(() => {
    let active = true;
    fetch("/api/state", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Save service unavailable");
        return response.json() as Promise<{ state: AppState; updatedAt: string }>;
      })
      .then((payload) => {
        if (!active) return;
        const loadedState = normalizeAppState(payload.state);
        confirmWorkspaceState(loadedState, payload.updatedAt);
        setState(loadedState);
        setSaveStatus("saved");
        setReady(true);
      })
      .catch(() => {
        if (!active) return;
        lastSavedState.current = latestState.current;
        setSaveStatus("offline");
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, [confirmWorkspaceState]);

  useEffect(() => {
    const preventNumberStepping = (event: KeyboardEvent) => {
      const input = event.target instanceof HTMLInputElement ? event.target : null;
      if (input?.type !== "number" || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
    };
    const releaseNumberInputBeforeWheel = (event: WheelEvent) => {
      const input = event.target instanceof HTMLInputElement ? event.target : null;
      if (input?.type === "number" && document.activeElement === input) input.blur();
    };

    document.addEventListener("keydown", preventNumberStepping, true);
    document.addEventListener("wheel", releaseNumberInputBeforeWheel, { capture: true, passive: true });
    return () => {
      document.removeEventListener("keydown", preventNumberStepping, true);
      document.removeEventListener("wheel", releaseNumberInputBeforeWheel, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (!ready) return;
    const leavingPage = workspacePage !== previousWorkspacePage.current;
    previousWorkspacePage.current = workspacePage;
    const baseline = savingState.current ?? lastSavedState.current;
    if (!saveFailed.current && baseline && sameWorkspaceContent(baseline, state)) {
      if (!pendingSave.current) return;
      pendingSave.current = null;
      clearSaveTimer();
      if (!saveInFlight.current) setSaveStatus(workspaceConfirmed.current ? "saved" : "offline");
      return;
    }

    const now = performance.now();
    let pending = pendingSave.current;
    if (!pending || !sameWorkspaceContent(pending.state, state)) {
      const startedAt = pending?.startedAt ?? now;
      pending = { state, startedAt, dueAt: Math.min(now + SAVE_IDLE_DELAY, startedAt + SAVE_MAX_DELAY) };
      pendingSave.current = pending;
    }
    if (saveFailed.current) return;
    setSaveStatus("saving");
    clearSaveTimer();
    if (leavingPage) {
      pending.dueAt = now;
      void flushPendingSave();
    } else if (!saveInFlight.current) {
      saveTimer.current = window.setTimeout(() => void flushPendingSave(), Math.max(0, pending.dueAt - now));
    }
  }, [state, ready, workspacePage, flushPendingSave, clearSaveTimer]);

  useEffect(() => clearSaveTimer, [clearSaveTimer]);

  useEffect(() => {
    if (saveStatus !== "saving" && saveStatus !== "error") return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      if (!pendingSave.current && !saveInFlight.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [saveStatus]);

  const saveBeforeFollowingLink = async (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      || (!pendingSave.current && !saveInFlight.current)) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
    event.preventDefault();
    while (pendingSave.current || saveInFlight.current) {
      if (!await flushPendingSave()) return;
    }
    window.location.assign(url.href);
  };

  useEffect(() => {
    if (!ready) return;
    void refreshJobCosting();
  }, [ready, refreshJobCosting]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [sidebarOpen]);

  useLayoutEffect(() => {
    if (!sidebarOpen) return;

    const root = document.documentElement;
    const body = document.body;
    const scrollTop = window.scrollY;
    const previousBodyStyles = {
      position: body.style.position,
      top: body.style.top,
      right: body.style.right,
      bottom: body.style.bottom,
      left: body.style.left,
      width: body.style.width,
      overflow: body.style.overflow,
    };

    const syncVisualViewport = () => {
      const viewport = window.visualViewport;
      root.style.setProperty("--estimator-viewport-top", `${viewport?.offsetTop ?? 0}px`);
      root.style.setProperty("--estimator-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
    };

    syncVisualViewport();
    root.classList.add("estimator-nav-open");
    body.style.position = "fixed";
    body.style.top = `-${scrollTop}px`;
    body.style.right = "0";
    body.style.bottom = "0";
    body.style.left = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    window.visualViewport?.addEventListener("resize", syncVisualViewport);
    window.visualViewport?.addEventListener("scroll", syncVisualViewport);

    return () => {
      window.visualViewport?.removeEventListener("resize", syncVisualViewport);
      window.visualViewport?.removeEventListener("scroll", syncVisualViewport);
      root.classList.remove("estimator-nav-open");
      root.style.removeProperty("--estimator-viewport-top");
      root.style.removeProperty("--estimator-viewport-height");
      Object.assign(body.style, previousBodyStyles);
      window.scrollTo(0, scrollTop);
    };
  }, [sidebarOpen]);

  const deepLinkHandled = useRef(false);
  useEffect(() => {
    if (!ready || deepLinkHandled.current) return;
    deepLinkHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("newQuote") === "1") {
      if (!currentEstimator.isAdmin) return;
      const url = new URL(window.location.href); url.searchParams.delete("newQuote"); window.history.replaceState(null, "", url);
      createQuote(); return;
    }
    const number = params.get("job");
    const quoteId = params.get("quote");
    const target = number ? state.jobs.find((item) => item.jobNumber === number || item.portalJobId === number || item.id === number) : quoteId ? state.jobs.find((item) => item.quoteId === quoteId) : undefined;
    if (target) { setSelectedJobId(target.id); setJobTab("summary"); setView("jobs"); }
    else if (quoteId && state.quotes.some((item) => item.id === quoteId)) { setSelectedQuoteId(quoteId); setView("quotes"); }
  }, [ready, state.jobs, state.quotes]);

  const selectedQuote = selectedQuoteId ? state.quotes.find((quote) => quote.id === selectedQuoteId) ?? null : null;
  const selectedJob = selectedJobId ? state.jobs.find((job) => job.id === selectedJobId) ?? null : null;

  useLayoutEffect(() => {
    if (!pendingJobNavigationId || !state.jobs.some((job) => job.id === pendingJobNavigationId)) return;
    setSelectedJobId(pendingJobNavigationId);
    setJobTab(initialJobTab(state.jobs.find((job) => job.id === pendingJobNavigationId)));
    setView("jobs");
    setSidebarOpen(false);
    setSearch("");
    setPendingJobNavigationId(null);
  }, [pendingJobNavigationId, state.jobs]);

  const openView = (nextView: ViewKey) => {
    if (selectedQuote && isUntouchedDraftQuote(selectedQuote, state)) {
      setState((current) => removeUntouchedDraftQuote(current, selectedQuote.id));
      setSelectedQuoteId(null);
    }
    setView(nextView);
    setSidebarOpen(false);
    setSearch("");
    if (nextView === "quotes") setSelectedQuoteId(null);
    if (nextView === "jobs") setSelectedJobId(null);
  };

  const addActivity = (draft: AppState, quoteId: string | null, title: string, detail: string) => ({
    ...draft,
    activity: [
      { id: uid("activity"), quoteId, title, detail, createdAt: new Date().toISOString() },
      ...draft.activity,
    ].slice(0, 100),
  });

  const mutateQuote = (
    quoteId: string,
    updater: (quote: Quote) => Quote,
    activity?: { title: string; detail: string },
    allowLocked = false,
  ) => {
    setState((current) => {
      let changed = false;
      const quotes = current.quotes.map((quote) => {
        if (quote.id !== quoteId || (!allowLocked && quote.status !== "Draft")) return quote;
        const updated = updater(quote);
        if (sameQuoteContent(quote, updated)) return quote;
        changed = true;
        return { ...updated, updatedAt: new Date().toISOString() };
      });
      if (!changed) return current;
      const next = { ...current, quotes };
      return activity ? addActivity(next, quoteId, activity.title, activity.detail) : next;
    });
  };

  const createQuote = () => {
    const reusableBlankDraft = state.quotes.find((quote) =>
      quoteBelongsToEstimator(quote, currentEstimator) && isUntouchedDraftQuote(quote, state)
    );
    if (reusableBlankDraft) {
      setSelectedQuoteId(reusableBlankDraft.id);
      setQuoteTab("details");
      setView("quotes");
      return;
    }

    const date = today();
    const year = date.slice(0, 4);
    const allocation = nextAvailableQuoteNumber(state, date);
    const quote: Quote = {
      id: uid("quote"),
      number: allocation.number,
      revision: 0,
      status: "Draft",
      clientId: "",
      site: "",
      address: "",
      project: "",
      reference: "",
      preparedBy: currentEstimator.name,
      ownerUserId: currentEstimator.id,
      ownerName: currentEstimator.name,
      quoteDate: date,
      validUntil: addDays(date, state.settings.defaultValidityDays),
      quoteType: "Fixed Price",
      customerQuoteType: "Proposal Quote",
      taxName: state.settings.taxName,
      taxRate: state.settings.taxRate,
      defaultMarkup: state.settings.defaultMarkup,
      targetMargin: state.settings.targetMargin,
      depositPercent: 0,
      proposalStyle: state.settings.defaultProposalStyle ?? "jgc-classic",
      proposalTaxDisplay: state.settings.defaultProposalTaxDisplay ?? "extra",
      proposalScope: `\n${defaultClosingProposalScopeLine}`,
      proposalClosingScopeRemoved: false,
      proposalNotes: defaultProposalNotes(),
      proposalAttention: "",
      proposalAttentionContactId: "",
      proposalShowCostBreakdown: false,
      proposalBreakdownCategories: [...defaultProposalCostBreakdownCategories],
      proposalBreakdownLineIds: [],
      proposalBreakdownIncludesMarkup: true,
      scopeSummary: "",
      inclusions: "",
      exclusions: "",
      terms: state.settings.proposalTerms,
      internalNotes: "",
      lines: [],
      acknowledgedWarnings: {},
      revisions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sentAt: "",
      wonAt: "",
      acceptedBy: "",
      customerPo: "",
      lostReason: "",
    };
    setState((current) =>
      addActivity(
        {
          ...current,
          settings: withQuoteCounter(current.settings, year, Math.max(quoteCounter(current.settings, year), allocation.next)),
          quotes: [quote, ...current.quotes],
        },
        quote.id,
        "Quote created",
        `${quote.number} started as a new draft.`,
      ),
    );
    setSelectedQuoteId(quote.id);
    setQuoteTab("details");
    setView("quotes");
  };

  const openQuote = (quoteId: string, tab: QuoteTab = "estimate") => {
    if (selectedQuote && selectedQuote.id !== quoteId && isUntouchedDraftQuote(selectedQuote, state)) {
      setState((current) => removeUntouchedDraftQuote(current, selectedQuote.id));
    }
    setSelectedQuoteId(quoteId);
    setQuoteTab(tab);
    setView("quotes");
  };

  const openJob = (jobId: string, tab?: JobTab) => {
    if (selectedQuote && isUntouchedDraftQuote(selectedQuote, state)) {
      setState((current) => removeUntouchedDraftQuote(current, selectedQuote.id));
      setSelectedQuoteId(null);
    }
    setSelectedJobId(jobId);
    setJobTab(tab ?? initialJobTab(state.jobs.find((job) => job.id === jobId)));
    setView("jobs");
  };

  const duplicateQuote = (quote: Quote) => {
    const date = today();
    const year = date.slice(0, 4);
    const allocation = nextAvailableQuoteNumber(state, date);
    const copy: Quote = {
      ...quote,
      id: uid("quote"),
      number: allocation.number,
      revision: 0,
      status: "Draft",
      preparedBy: currentEstimator.name,
      ownerUserId: currentEstimator.id,
      ownerName: currentEstimator.name,
      quoteDate: date,
      validUntil: addDays(date, state.settings.defaultValidityDays),
      project: `${quote.project} — copy`,
      lines: quote.lines.map((line) => ({
        ...line,
        id: uid("line"),
        costBuildUp: line.costBuildUp
          ? { items: line.costBuildUp.items.map((item) => ({ ...item, id: uid("cost") })) }
          : undefined,
      })),
      acknowledgedWarnings: {},
      revisions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sentAt: "",
      wonAt: "",
      acceptedBy: "",
      customerPo: "",
      lostReason: "",
      demo: false,
    };
    setState((current) =>
      addActivity(
        {
          ...current,
          settings: withQuoteCounter(current.settings, year, Math.max(quoteCounter(current.settings, year), allocation.next)),
          quotes: [copy, ...current.quotes],
        },
        copy.id,
        "Quote duplicated",
        `${copy.number} was copied from ${quote.number}.`,
      ),
    );
    setSelectedQuoteId(copy.id);
    setQuoteTab("details");
  };

  const createRevision = (quote: Quote) => {
    if (quote.status !== "Finished" && quote.status !== "Won") return;
    mutateQuote(
      quote.id,
      (current) => {
        if (current.status !== "Finished" && current.status !== "Won") return current;
        const frozenRevisions = current.revisions.some((revision) => revision.revision === current.revision)
          ? current.revisions
          : [
              ...current.revisions,
              {
                id: uid("revision"),
                revision: current.revision,
                status: current.status,
                issuedAt: current.sentAt || current.wonAt || new Date().toISOString(),
                total: quoteTotals(current).total,
                snapshot: frozenQuoteSnapshot(current),
              },
            ];
        return {
          ...current,
          revision: current.revision + 1,
          status: "Draft",
          changeStatus: isChangeNotice(current) && !current.changeOrder ? "Pricing" : current.changeStatus,
          sentAt: "",
          acknowledgedWarnings: {},
          revisions: frozenRevisions,
        };
      },
      { title: isChangeNotice(quote) ? "Change revision created" : "Editable revision created", detail: `Revision ${quote.revision + 1} was opened for changes. Revision ${quote.revision} remains frozen in History.` },
      true,
    );
    setQuoteTab("estimate");
  };

  const completeFinishQuote = (quote: Quote) => {
    if (!isQuoteNumberConfirmed(quote)) return;
    const sentAt = new Date().toISOString();
    const siteName = quote.site.trim();
    const attentionName = quote.proposalAttention?.trim() ?? "";
    setState((current) => {
      const next = {
        ...current,
        clients: siteName || attentionName
          ? current.clients.map((client) => {
              if (client.id !== quote.clientId) return client;
              const siteAlreadySaved = client.sites.some(
                (site) => site.label.trim().toLocaleLowerCase() === siteName.toLocaleLowerCase(),
              );
              const sites = !siteName ? client.sites : siteAlreadySaved
                ? client.sites.map((site) => site.label.trim().toLocaleLowerCase() === siteName.toLocaleLowerCase() && quote.address?.trim() ? { ...site, address: quote.address.trim() } : site)
                : [...client.sites, { id: uid("site"), label: siteName, address: quote.address?.trim() ?? "" }];
              const contacts = client.contacts ?? [];
              const attentionAlreadySaved = attentionName && contacts.some((contact) => contact.name.trim().toLocaleLowerCase() === attentionName.toLocaleLowerCase());
              return { ...client, sites, contacts: attentionName && !attentionAlreadySaved ? [...contacts, { id: uid("client-contact"), name: attentionName, role: "", email: "", phone: "", extension: "" }] : contacts };
            })
          : current.clients,
        quotes: current.quotes.map((item) =>
          item.id === quote.id
            ? { ...item, site: siteName, status: "Finished" as const, changeStatus: isChangeNotice(item) ? "Ready" as const : item.changeStatus, sentAt, updatedAt: sentAt }
            : item,
        ),
      };
      return addActivity(
        next,
        quote.id,
        isChangeNotice(quote) ? "Change Notice ready" : "Quote finished and locked",
        isChangeNotice(quote)
          ? `${quote.number} Rev ${quote.revision} was finished and locked, ready to submit or approve.`
          : `${quote.number} Rev ${quote.revision} was marked Finished and locked. Re-open Quote will preserve it before creating the next revision.`,
      );
    });
    setPendingFinishQuoteId(null);
  };

  const finalizeQuote = (quote: Quote) => {
    if (!isQuoteNumberConfirmed(quote)) return;
    const readiness = quoteReadiness(quote, state.vendors);
    if (readiness.blockers.length) {
      setQuoteTab("review");
      return;
    }
    if (readiness.unresolvedWarnings.length) {
      setPendingFinishQuoteId(quote.id);
      return;
    }
    completeFinishQuote(quote);
  };

  const requestCreateJob = (quote: Quote) => {
    if (currentEstimator.isAdmin && !state.jobs.some((job) => job.quoteId === quote.id)) setPendingCreateJobQuoteId(quote.id);
  };

  const createPortalJob = async (requestId: string, draft: JobCreationDraft, client: Client) => {
    if (!currentEstimator.isAdmin || saveStatus !== "saved" || saveInFlight.current || pendingSave.current) throw new Error("Wait until the current changes are saved before creating the job.");
    const response = await fetch("/api/job-create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, draft, client }) });
    const result = await response.json();
    if (!response.ok || !result.state || !result.jobId) throw new Error(result.error || "The job could not be confirmed. Retry Create job to safely check the same request.");
    const savedState = normalizeAppState(result.state);
    confirmWorkspaceState(savedState, result.updatedAt);
    pendingSave.current = null;
    setState(savedState);
    setSaveStatus("saved");
    setPendingCreateJobQuoteId(null);
    setNewJobOpen(false);
    setSelectedQuoteId(null);
    setView("jobs");
    setPendingJobNavigationId(result.jobId);
    const url = new URL(window.location.href); url.searchParams.delete("newJob"); window.history.replaceState(null, "", url);
  };

  const createChangeNotice = (job: Job, draft: ChangeNoticeDraft) => {
    const baseQuote = state.quotes.find((quote) => quote.id === job.quoteId);
    if (!baseQuote || !draft.title.trim()) return;
    const nextSequence = Math.max(0, ...state.quotes
      .filter((quote) => isChangeNotice(quote) && quote.jobId === job.id)
      .map((quote) => Number(quote.changeSequence) || 0)) + 1;
    const date = today();
    const ccnNumber = `${job.jobNumber}-CCN-${String(nextSequence).padStart(3, "0")}`;
    const changeQuote: Quote = {
      id: uid("change"),
      number: ccnNumber,
      revision: 0,
      status: "Draft",
      clientId: job.clientId,
      site: baseQuote.site,
      address: baseQuote.address ?? "",
      project: job.project,
      reference: draft.reference.trim() || baseQuote.reference,
      preparedBy: currentEstimator.name,
      ownerUserId: currentEstimator.id,
      ownerName: currentEstimator.name,
      quoteDate: date,
      validUntil: addDays(date, state.settings.defaultValidityDays),
      quoteType: "Fixed Price",
      customerQuoteType: "Proposal Quote",
      taxName: baseQuote.taxName || state.settings.taxName,
      taxRate: baseQuote.taxRate,
      defaultMarkup: baseQuote.defaultMarkup,
      targetMargin: baseQuote.targetMargin,
      depositPercent: 0,
      proposalStyle: baseQuote.proposalStyle ?? state.settings.defaultProposalStyle ?? "jgc-classic",
      proposalTaxDisplay: baseQuote.proposalTaxDisplay ?? "extra",
      proposalScope: `\n${defaultClosingProposalScopeLine}`,
      proposalClosingScopeRemoved: false,
      proposalNotes: baseQuote.proposalNotes ?? "",
      proposalAttention: baseQuote.proposalAttention ?? "",
      proposalAttentionContactId: baseQuote.proposalAttentionContactId ?? "",
      proposalShowCostBreakdown: false,
      proposalBreakdownCategories: [...defaultProposalCostBreakdownCategories],
      proposalBreakdownLineIds: [],
      proposalBreakdownIncludesMarkup: true,
      scopeSummary: draft.title.trim(),
      inclusions: "",
      exclusions: "",
      terms: baseQuote.terms || state.settings.proposalTerms,
      internalNotes: `Change requested by ${draft.requestedBy.trim() || "not recorded"}.`,
      lines: [],
      acknowledgedWarnings: {},
      revisions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      sentAt: "",
      wonAt: "",
      acceptedBy: "",
      customerPo: "",
      lostReason: "",
      documentKind: "Change Notice",
      jobId: job.id,
      changeSequence: nextSequence,
      changeTitle: draft.title.trim(),
      changeStatus: "Pricing",
      changeRequestedBy: draft.requestedBy.trim(),
      changeRequestedDate: draft.requestedDate || date,
      changeDueDate: draft.dueDate,
      changeOrder: null,
      changeOrderHistory: [],
    };
    setState((current) => addActivity({ ...current, quotes: [changeQuote, ...current.quotes] }, changeQuote.id, "Change Notice created", `${ccnNumber} was started for job ${job.jobNumber}.`));
    setPendingChangeNoticeJobId(null);
    setSelectedQuoteId(changeQuote.id);
    setQuoteTab("details");
    setView("quotes");
  };

  const markChangeSubmitted = (quote: Quote) => {
    if (!isChangeNotice(quote) || quote.status !== "Finished") return;
    const submittedAt = new Date().toISOString();
    mutateQuote(
      quote.id,
      (current) => ({ ...current, changeStatus: "Submitted", sentAt: submittedAt }),
      { title: "Change Notice submitted", detail: `${quote.number} Rev ${quote.revision} was marked submitted to the customer.` },
      true,
    );
  };

  const closeChangeNotice = (quote: Quote, status: "Rejected" | "Cancelled") => {
    if (!isChangeNotice(quote) || quote.changeOrder) return;
    const reason = window.prompt(`Optional: record why this Change Notice was ${status.toLocaleLowerCase()}.`, quote.lostReason);
    if (reason === null) return;
    mutateQuote(
      quote.id,
      (current) => ({ ...current, status: "Lost", changeStatus: status, lostReason: reason }),
      { title: `Change Notice ${status.toLocaleLowerCase()}`, detail: reason || `${quote.number} was marked ${status.toLocaleLowerCase()}.` },
      true,
    );
  };

  const approveChangeOrder = (quote: Quote, draft: ChangeOrderApprovalDraft) => {
    if (!isChangeNotice(quote) || !quote.jobId || quote.status !== "Finished") return;
    const approvedAt = new Date().toISOString();
    setState((current) => {
      const currentQuote = current.quotes.find((item) => item.id === quote.id);
      if (!currentQuote || !currentQuote.jobId) return current;
      const oldApproval = currentQuote.changeOrder ?? null;
      const approval: ChangeOrderApproval = {
        id: uid("change-order"),
        coNumber: draft.coNumber.trim(),
        approvedDate: draft.approvedDate,
        approvedAmount: roundMoney(Math.max(0, draft.approvedAmount)),
        approvedCost: quoteTotals(currentQuote).directCost,
        approvedBy: draft.approvedBy.trim(),
        approvalMethod: draft.approvalMethod,
        customerReference: draft.customerReference.trim(),
        notes: draft.notes.trim(),
        quoteRevision: currentQuote.revision,
        approvedAt,
      };
      const nextQuotes = current.quotes.map((item) => item.id === currentQuote.id ? {
        ...item,
        status: "Won" as const,
        changeStatus: "Approved" as const,
        changeOrder: approval,
        changeOrderHistory: oldApproval ? [...(item.changeOrderHistory ?? []), oldApproval] : (item.changeOrderHistory ?? []),
        wonAt: approvedAt,
        acceptedBy: approval.approvedBy,
        customerPo: approval.customerReference,
        updatedAt: approvedAt,
        revisions: item.revisions.some((revision) => revision.revision === item.revision)
          ? item.revisions
          : [...item.revisions, { id: uid("revision"), revision: item.revision, status: "Finished" as const, issuedAt: item.sentAt || approvedAt, total: quoteTotals(item).total, snapshot: frozenQuoteSnapshot(item) }],
      } : item);
      const changeTotals = approvedChangeTotals(approvedChangesForJob(nextQuotes, currentQuote.jobId));
      const costDelta = approval.approvedCost - (oldApproval?.approvedCost ?? 0);
      const next = {
        ...current,
        quotes: nextQuotes,
        jobs: current.jobs.map((item) => item.id === currentQuote.jobId ? {
          ...item,
          approvedRevenueChanges: changeTotals.revenue,
          approvedCostChanges: changeTotals.cost,
          estimateToComplete: roundMoney(Math.max(0, item.estimateToComplete + costDelta)),
        } : item),
      };
      return addActivity(next, currentQuote.id, oldApproval ? "Change Order revision approved" : "Change Order approved", `${approval.coNumber} approved at ${money(approval.approvedAmount)} for job ${current.jobs.find((item) => item.id === currentQuote.jobId)?.jobNumber ?? ""}.`);
    });
    setPendingApproveChangeQuoteId(null);
  };

  const markQuoteLost = (quote: Quote) => {
    const reason = window.prompt("Optional: why was this quote lost?", quote.lostReason);
    if (reason === null) return;
    mutateQuote(
      quote.id,
      (current) => ({ ...current, status: "Lost", lostReason: reason }),
      { title: "Quote closed as lost", detail: reason || "No reason recorded." },
      true,
    );
  };

  const requestQuoteRemoval = (quote: Quote) => {
    setPendingDeleteQuoteId(quote.id);
  };

  const confirmQuoteRemoval = () => {
    const quote = state.quotes.find((item) => item.id === pendingDeleteQuoteId);
    if (!quote || state.jobs.some((job) => job.quoteId === quote.id)) return;
    setState((current) => ({
      ...current,
      quotes: current.quotes.filter((item) => item.id !== quote.id),
      activity: current.activity.filter((entry) => entry.quoteId !== quote.id),
    }));
    if (selectedQuoteId === quote.id) setSelectedQuoteId(null);
    setPendingDeleteQuoteId(null);
  };

  const pendingDeleteQuote = state.quotes.find((quote) => quote.id === pendingDeleteQuoteId) ?? null;
  const pendingFinishQuote = state.quotes.find((quote) => quote.id === pendingFinishQuoteId) ?? null;
  const pendingCreateJobQuote = state.quotes.find((quote) => quote.id === pendingCreateJobQuoteId) ?? null;
  const pendingChangeNoticeJob = state.jobs.find((job) => job.id === pendingChangeNoticeJobId) ?? null;
  const pendingApproveChangeQuote = state.quotes.find((quote) => quote.id === pendingApproveChangeQuoteId) ?? null;
  const pendingApproveChangeJob = pendingApproveChangeQuote?.jobId ? state.jobs.find((job) => job.id === pendingApproveChangeQuote.jobId) ?? null : null;
  const purchaseOrderJob = purchaseOrderEditor ? state.jobs.find((job) => job.id === purchaseOrderEditor.jobId) ?? null : null;
  const existingPurchaseOrder = purchaseOrderEditor && "purchaseOrderId" in purchaseOrderEditor && purchaseOrderJob
    ? purchaseOrderJob.purchaseOrders?.find((purchaseOrder) => purchaseOrder.id === purchaseOrderEditor.purchaseOrderId) ?? null
    : null;
  const purchaseOrderQuoteId = purchaseOrderEditor && "quoteId" in purchaseOrderEditor
    ? purchaseOrderEditor.quoteId
    : existingPurchaseOrder ? existingPurchaseOrder.sourceQuoteId ?? purchaseOrderJob?.quoteId : undefined;
  const purchaseOrderQuote = purchaseOrderQuoteId ? state.quotes.find((quote) => quote.id === purchaseOrderQuoteId) ?? null : null;
  const purchaseOrderSourceLine = purchaseOrderEditor && "lineId" in purchaseOrderEditor && purchaseOrderQuote
    ? purchaseOrderQuote.lines.find((line) => line.id === purchaseOrderEditor.lineId) ?? null
    : null;

  const savePurchaseOrder = (purchaseOrder: PurchaseOrder) => {
    if (!purchaseOrderJob) return;
    setState((current) => {
      const next = {
        ...current,
        jobs: current.jobs.map((job) => {
          if (job.id !== purchaseOrderJob.id) return job;
          const existing = job.purchaseOrders ?? [];
          return {
            ...job,
            purchaseOrders: existing.some((item) => item.id === purchaseOrder.id)
              ? existing.map((item) => item.id === purchaseOrder.id ? purchaseOrder : item)
              : [purchaseOrder, ...existing],
          };
        }),
      };
      return addActivity(
        next,
        purchaseOrderJob.quoteId,
        existingPurchaseOrder ? "Purchase order revision saved" : "Final purchase order created",
        `${purchaseOrder.number} Rev ${purchaseOrder.revision} for ${purchaseOrder.vendorName}${existingPurchaseOrder ? " remains editable until its PDF is downloaded." : " was saved as Final."}`,
      );
    });
    setPurchaseOrderEditor(null);
  };

  const openPurchaseOrder = (jobId: string, purchaseOrderId: string) => {
    const sourceJob = state.jobs.find((job) => job.id === jobId);
    const sourcePurchaseOrder = sourceJob?.purchaseOrders?.find((purchaseOrder) => purchaseOrder.id === purchaseOrderId);
    if (!sourceJob || !sourcePurchaseOrder || sourcePurchaseOrder.status === "Void") return;
    if (currentEstimator.id && currentEstimator.id !== "local-qa" && savedPurchaseOrderNumbers.current.get(sourcePurchaseOrder.id) !== sourcePurchaseOrder.number) {
      window.alert("The purchase order is still saving. Please wait until it is saved before editing.");
      return;
    }
    setPurchaseOrderEditor({ jobId, purchaseOrderId });
  };

  const downloadAndFinalizePurchaseOrder = async (jobId: string, purchaseOrderId: string) => {
    const current = latestState.current;
    const job = current.jobs.find((item) => item.id === jobId);
    const purchaseOrder = job?.purchaseOrders?.find((item) => item.id === purchaseOrderId);
    if (!job || !purchaseOrder) return;
    if (currentEstimator.id && currentEstimator.id !== "local-qa" && savedPurchaseOrderNumbers.current.get(purchaseOrder.id) !== purchaseOrder.number) {
      window.alert("The purchase order is still saving. Please wait until it is saved before downloading.");
      return;
    }
    const finalizedAt = new Date().toISOString();
    const printable = purchaseOrder.status === "Draft"
      ? { ...purchaseOrder, status: "Issued" as const, finalizedAt, updatedAt: finalizedAt }
      : purchaseOrder;
    const succeeded = await downloadPurchaseOrder(current, job, printable);
    if (!succeeded || purchaseOrder.status !== "Draft") return;
    setState((saved) => addActivity({
      ...saved,
      jobs: saved.jobs.map((item) => item.id !== jobId ? item : {
        ...item,
        purchaseOrders: (item.purchaseOrders ?? []).map((po) => po.id === purchaseOrderId ? printable : po),
      }),
    }, job.quoteId, "Purchase order revision finalized", `${printable.number} Rev ${printable.revision} was downloaded and locked as Final.`));
  };

  const renderContent = () => {
    if (!ready) return <LoadingState />;
    if (view === "dashboard") return <Dashboard state={state} currentEstimator={currentEstimator} onOpenQuote={openQuote} onOpenJob={openJob} onShowQuotes={(status) => { openView("quotes"); setQuoteStatusFilter(status); }} onShowJobs={() => openView("jobs")} />;
    if (view === "quotes") {
      if (selectedQuote) {
        return (
          <QuoteWorkspace
            state={state}
            setState={setState}
            quote={selectedQuote}
            tab={quoteTab}
            setTab={setQuoteTab}
            onBack={() => {
              if (isUntouchedDraftQuote(selectedQuote, state)) {
                setState((current) => removeUntouchedDraftQuote(current, selectedQuote.id));
                setSelectedQuoteId(null);
                return;
              }
              setSelectedQuoteId(null);
              if (isChangeNotice(selectedQuote) && selectedQuote.jobId) {
                setSelectedJobId(selectedQuote.jobId);
                setJobTab("changes");
                setView("jobs");
              }
            }}
            onOpenJob={openJob}
            mutateQuote={mutateQuote}
            duplicateQuote={duplicateQuote}
            createRevision={createRevision}
            finalizeQuote={finalizeQuote}
            quoteNumberConfirmed={isQuoteNumberConfirmed(selectedQuote)}
            createJob={requestCreateJob}
            markLost={markQuoteLost}
            markChangeSubmitted={markChangeSubmitted}
            approveChange={(quote) => setPendingApproveChangeQuoteId(quote.id)}
            rejectChange={(quote) => closeChangeNotice(quote, "Rejected")}
            cancelChange={(quote) => closeChangeNotice(quote, "Cancelled")}
            removeQuote={requestQuoteRemoval}
            expandedLineId={expandedLineId}
            setExpandedLineId={setExpandedLineId}
            catalogToAdd={catalogToAdd}
            setCatalogToAdd={setCatalogToAdd}
            onEditPurchaseOrder={openPurchaseOrder}
            onDownloadPurchaseOrder={downloadAndFinalizePurchaseOrder}
          />
        );
      }
      return (
        <QuotesPage
          state={state}
          currentEstimator={currentEstimator}
          search={search}
          setSearch={setSearch}
          statusFilter={quoteStatusFilter}
          setStatusFilter={setQuoteStatusFilter}
          onNewQuote={createQuote}
          onOpenQuote={openQuote}
          onDelete={requestQuoteRemoval}
        />
      );
    }
    if (view === "clients") return <ClientsPage state={state} setState={setState} search={search} setSearch={setSearch} onAdd={() => setModal({ kind: "client" })} onOpenQuote={openQuote} />;
    if (view === "pricebook") {
      return (
        <PriceBookPage
          state={state}
          setState={setState}
          search={search}
          setSearch={setSearch}
          category={priceCategory}
          setCategory={setPriceCategory}
          expandedId={expandedPriceId}
          setExpandedId={setExpandedPriceId}
          onAdd={() => setModal({ kind: "pricebook" })}
          onImport={() => setSupplierImportOpen(true)}
          supplierRefreshKey={supplierCatalogRefresh}
        />
      );
    }
    if (view === "vendors") return <VendorsPage state={state} setState={setState} search={search} setSearch={setSearch} onAdd={() => setModal({ kind: "vendor" })} />;
    if (view === "jobs") {
      return (
        <JobsPage
          state={state}
          setState={setState}
          currentEstimator={currentEstimator}
          directoryActionTarget={jobDirectoryActionTarget}
          onNewJob={() => setNewJobOpen(true)}
          workspaceSaved={saveStatus === "saved"}
          job={selectedJob}
          tab={jobTab}
          setTab={setJobTab}
          onOpen={(jobId) => openJob(jobId)}
          onBack={() => setSelectedJobId(null)}
          onAddCost={(jobId) => setModal({ kind: "jobCost", jobId })}
          onCreateChangeNotice={(jobId) => setPendingChangeNoticeJobId(jobId)}
          onOpenQuote={openQuote}
          onCreatePurchaseOrder={(jobId, quoteId, lineId) => setPurchaseOrderEditor({ jobId, quoteId, lineId })}
          onEditPurchaseOrder={openPurchaseOrder}
          onDownloadPurchaseOrder={downloadAndFinalizePurchaseOrder}
          portalLabourActuals={portalLabourActuals}
          jobCostingStatus={jobCostingStatus}
          jobCostingMessage={jobCostingMessage}
          onRefreshJobCosting={() => void refreshJobCosting()}
        />
      );
    }
    return <SettingsPage state={state} setState={setState} />;
  };

  const draftQuoteCount = state.quotes.filter((quote) => !isChangeNotice(quote) && quote.status === "Draft").length;
  const estimatorInitials = currentEstimator.name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "JGC";

  // One header row: the section tile, then the open quote or job, or the page's own title and description.
  const quoteOpen = view === "quotes" && !!selectedQuote;
  const jobOpen = view === "jobs" && !!selectedJob;
  const header = quoteOpen && selectedQuote
    ? { tile: "quotes" as ViewKey, title: selectedQuote.number, description: [selectedQuote.clientId ? clientName(state, selectedQuote.clientId) : "", selectedQuote.project].filter(Boolean).join(" · "), record: true }
    : jobOpen && selectedJob
    ? { tile: "jobs" as ViewKey, title: selectedJob.jobNumber, description: selectedJob.portalJobName || selectedJob.project, record: true }
    : { tile: view, title: pageHeader?.title ?? (navItems.find((item) => item.key === view)?.label || "Settings"), description: pageHeader?.description, record: false };

  return (
    <div className="desk-shell" onClickCapture={saveBeforeFollowingLink}>
      <aside id="estimate-navigation" className={`sidebar ${sidebarOpen ? "is-open" : ""}`}>
        <div className="brand-block">
          <img className="brand-logo" src="../icon-192.png" alt="JGC" />
          <div>
            <strong>JGC</strong>
            <span>Estimate Desk</span>
          </div>
          <button className="sidebar-close" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}>×</button>
        </div>
        <a className="sidebar-portal-link" href="../admin.html?tab=summary"><span aria-hidden="true">←</span> JGC Portal</a>
        <nav className="primary-nav" aria-label="Primary navigation">
          <span className="nav-heading">WORKSPACE</span>
          {navItems.map((item) => (
            <button key={item.key} className={view === item.key ? "active" : ""} onClick={() => openView(item.key)}>
              <DeskTile view={item.key} />
              {item.label}
              {item.key === "quotes" && <span className="nav-count" title={`${draftQuoteCount} draft quote${draftQuoteCount === 1 ? "" : "s"}`}>{draftQuoteCount} draft{draftQuoteCount === 1 ? "" : "s"}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <button className={view === "settings" ? "active" : ""} onClick={() => openView("settings")}>
            <DeskTile view="settings" />
            Settings
          </button>
          <div className="workspace-card">
            <div className="workspace-avatar">{estimatorInitials}</div>
            <div>
              <strong>{currentEstimator.name}</strong>
              <span>Estimator workspace</span>
            </div>
          </div>
        </div>
      </aside>
      {sidebarOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}

      <div className="main-column">
        <header className="topbar">
          <button className="mobile-menu" aria-label={sidebarOpen ? "Close navigation" : "Open navigation"} aria-controls="estimate-navigation" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen((open) => !open)}>☰</button>
          <div className="topbar-title">
            <DeskTile view={header.tile} className="topbar-tile" />
            <div className="topbar-title-text">
              {header.record ? <strong>{header.title}</strong> : <h1>{header.title}</h1>}
              {header.description && <span>{header.description}</span>}
            </div>
          </div>
          <div className={`topbar-actions${view === "jobs" && !selectedJob ? " jobs-directory-topbar" : ""}`}>
            {view === "jobs" && !selectedJob && <span className="job-directory-refresh-slot" ref={setJobDirectoryActionTarget} />}
            <div
              className={`save-indicator ${displaySaveStatus}`}
              title={saveErrorMessage || (lastSaved ? `Last saved ${shortDate(lastSaved)}` : "")}
              role={saveStatus === "error" ? "button" : undefined}
              tabIndex={saveStatus === "error" ? 0 : undefined}
              aria-label={saveStatus === "error" ? "Retry saving estimate" : undefined}
              onClick={saveStatus === "error" ? () => void flushPendingSave(true) : undefined}
              onKeyDown={saveStatus === "error" ? (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void flushPendingSave(true); } } : undefined}
            >
              <span className="save-dot" />
              {displaySaveStatus === "loading" && "Loading"}
              {displaySaveStatus === "saving" && "Saving…"}
              {displaySaveStatus === "saved" && "All changes saved"}
              {displaySaveStatus === "offline" && "Working offline"}
              {displaySaveStatus === "error" && "Save needs attention"}
            </div>
            <button className="button primary compact" onClick={createQuote}><span aria-hidden="true">＋</span> New quote</button>
          </div>
        </header>
        <main className="page-canvas"><DeskHeaderContext.Provider value={setPageHeader}>{renderContent()}</DeskHeaderContext.Provider></main>
        {/* Phones: hidden inside a quote, where its price summary holds the bottom of the screen. */}
        {!quoteOpen && (
          <nav className="desk-tabbar" aria-label="Estimate Desk sections">
            {tabBarItems.map((item) => (
              <a
                key={item.key}
                href={`?view=${item.key}`}
                className={view === item.key ? "active" : ""}
                aria-current={view === item.key ? "page" : undefined}
                onClick={(event) => { event.preventDefault(); openView(item.key); }}
              >
                <DeskTile view={item.key} />
                <span>{item.label}</span>
              </a>
            ))}
          </nav>
        )}
      </div>

      {modal && (
        <QuickModal
          modal={modal}
          state={state}
          onClose={() => setModal(null)}
          onSubmit={(nextState) => {
            setState(nextState);
            setModal(null);
          }}
        />
      )}
      {supplierImportOpen && (
        <SupplierPriceImportModal
          vendors={state.vendors}
          divisions={constructionDivisions}
          onClose={() => setSupplierImportOpen(false)}
          onApplied={(supplier) => {
            setState((current) => current.vendors.some((vendor) => vendor.id === supplier.id) ? current : { ...current, vendors: [supplier, ...current.vendors] });
            setSupplierCatalogRefresh((current) => current + 1);
          }}
        />
      )}
      {pendingDeleteQuote && (
        <QuoteDeleteModal
          quote={pendingDeleteQuote}
          linkedJob={state.jobs.some((job) => job.quoteId === pendingDeleteQuote.id)}
          onCancel={() => setPendingDeleteQuoteId(null)}
          onConfirm={confirmQuoteRemoval}
        />
      )}
      {pendingFinishQuote && (
        <QuoteFinishModal
          quote={pendingFinishQuote}
          warningCount={quoteReadiness(pendingFinishQuote, state.vendors).unresolvedWarnings.length}
          onCancel={() => setPendingFinishQuoteId(null)}
          onConfirm={() => completeFinishQuote(pendingFinishQuote)}
        />
      )}
      {ready && currentEstimator.isAdmin && (newJobOpen || pendingCreateJobQuote) && <JobCreatePreview state={state} manager={currentEstimator.name} Picker={SearchablePicker} initialQuoteId={pendingCreateJobQuote?.id} workspaceSaved={saveStatus === "saved"} onCreate={createPortalJob} onClose={() => { setNewJobOpen(false); setPendingCreateJobQuoteId(null); const url = new URL(window.location.href); url.searchParams.delete("newJob"); window.history.replaceState(null, "", url); }} />}
      {pendingChangeNoticeJob && (
        <ChangeNoticeCreateModal
          job={pendingChangeNoticeJob}
          onCancel={() => setPendingChangeNoticeJobId(null)}
          onConfirm={(draft) => createChangeNotice(pendingChangeNoticeJob, draft)}
        />
      )}
      {pendingApproveChangeQuote && pendingApproveChangeQuote.jobId && pendingApproveChangeJob && (
        <ChangeOrderApprovalModal
          quote={pendingApproveChangeQuote}
          job={pendingApproveChangeJob}
          existingApprovals={approvedChangesForJob(state.quotes, pendingApproveChangeQuote.jobId)}
          onCancel={() => setPendingApproveChangeQuoteId(null)}
          onConfirm={(draft) => approveChangeOrder(pendingApproveChangeQuote, draft)}
        />
      )}
      {purchaseOrderEditor && purchaseOrderJob && (
        <PurchaseOrderModal
          state={state}
          authorizingName={currentEstimator.name}
          job={purchaseOrderJob}
          quote={purchaseOrderQuote}
          sourceLine={purchaseOrderSourceLine}
          purchaseOrder={existingPurchaseOrder}
          onCancel={() => setPurchaseOrderEditor(null)}
          onSave={savePurchaseOrder}
        />
      )}
    </div>
  );
}

function LoadingState() {
  return (
    <div className="loading-state">
      <div className="loading-mark">JG</div>
      <strong>Opening Estimate Desk</strong>
      <span>Loading quotes, clients and the Price Book…</span>
    </div>
  );
}

// The title and description show in the header row (useDeskHeader); the page keeps its own actions.
function PageHeading({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  useDeskHeader(title, description);
  if (!actions) return null;
  return (
    <div className="page-heading">
      <div className="page-actions">{actions}</div>
    </div>
  );
}

interface SearchPickerOption {
  id: string;
  label: string;
  detail?: string;
}

function SearchablePicker({ value, options, disabled, placeholder, ariaLabel, allowCustom = false, onChange, onSelect, addLabel, onAdd }: {
  value: string;
  options: SearchPickerOption[];
  disabled?: boolean;
  placeholder: string;
  ariaLabel: string;
  allowCustom?: boolean;
  onChange?: (value: string) => void;
  onSelect: (option: SearchPickerOption) => void;
  addLabel?: string;
  onAdd?: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const [mobileResultsStyle, setMobileResultsStyle] = useState<CSSProperties | undefined>();
  const inputRef = useRef<HTMLInputElement>(null);
  const touchGesture = useRef<{ id: number; x: number; y: number; scrollTop: number; button: HTMLButtonElement | null } | null>(null);
  const completedTouchTap = useRef<HTMLButtonElement | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => { if (!open) setQuery(value); }, [value, open]);
  useLayoutEffect(() => {
    if (!open) {
      setMobileResultsStyle(undefined);
      return;
    }

    const syncResultsHeight = () => {
      if (window.matchMedia("(min-width: 761px)").matches) {
        setMobileResultsStyle(undefined);
        return;
      }
      // Keep mobile results in the form flow, below their input. Fixed-position
      // fallbacks can cover the field or drift inside a scrolling modal on iOS.
      const height = window.visualViewport?.height ?? window.innerHeight;
      setMobileResultsStyle({ maxHeight: Math.max(96, Math.min(260, height * .4)) });
    };

    syncResultsHeight();
    window.addEventListener("resize", syncResultsHeight);
    window.visualViewport?.addEventListener("resize", syncResultsHeight);
    return () => {
      window.removeEventListener("resize", syncResultsHeight);
      window.visualViewport?.removeEventListener("resize", syncResultsHeight);
    };
  }, [open]);
  const normalized = query.trim().toLocaleLowerCase();
  const matches = options.filter((option) => `${option.label} ${option.detail ?? ""}`.toLocaleLowerCase().includes(normalized)).slice(0, 30);
  const exactMatch = options.some((option) => option.label.trim().toLocaleLowerCase() === normalized);
  const canAdd = Boolean(onAdd && query.trim() && !exactMatch);
  const chooseOption = (option: SearchPickerOption) => {
    onSelect(option);
    setQuery(option.label);
    setOpen(false);
    inputRef.current?.blur();
  };
  const addCustomOption = () => {
    if (!onAdd || !query.trim() || exactMatch) return;
    onAdd(query.trim());
    setOpen(false);
    inputRef.current?.blur();
  };
  return (
    <div className="saved-data-picker" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
      <input
        ref={inputRef}
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        value={open ? query : value}
        disabled={disabled}
        placeholder={placeholder}
        onFocus={() => { setQuery(value); setOpen(true); }}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); if (allowCustom) onChange?.(event.target.value); }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "Enter" && matches[0]) { event.preventDefault(); chooseOption(matches[0]); }
          else if (event.key === "Enter" && canAdd) { event.preventDefault(); addCustomOption(); }
        }}
      />
      {open && !disabled && (
        <div className="saved-data-results" role="listbox" style={mobileResultsStyle}
          onMouseDown={(event) => event.preventDefault()}
          onPointerDownCapture={(event) => {
            suppressClick.current = false;
            completedTouchTap.current = null;
            touchGesture.current = event.pointerType === "mouse" ? null : { id: event.pointerId, x: event.clientX, y: event.clientY, scrollTop: event.currentTarget.scrollTop, button: (event.target as Element).closest("button") };
          }}
          onPointerMoveCapture={(event) => {
            const gesture = touchGesture.current;
            if (gesture?.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 8) suppressClick.current = true;
          }}
          onPointerUpCapture={(event) => {
            const gesture = touchGesture.current;
            if (gesture?.id === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 8) suppressClick.current = true;
            if (gesture?.id === event.pointerId && Math.abs(event.currentTarget.scrollTop - gesture.scrollTop) > 1) suppressClick.current = true;
            completedTouchTap.current = event.pointerType === "touch" && gesture?.id === event.pointerId && !suppressClick.current && gesture.button === (event.target as Element).closest("button") ? gesture.button : null;
            touchGesture.current = null;
          }}
          onPointerCancelCapture={() => { suppressClick.current = true; touchGesture.current = null; completedTouchTap.current = null; }}
          onTouchStartCapture={(event) => { if (event.touches.length > 1) { suppressClick.current = true; touchGesture.current = null; completedTouchTap.current = null; } }}
          onTouchEndCapture={(event) => {
            const button = completedTouchTap.current;
            completedTouchTap.current = null;
            // Mobile browsers can omit the compatibility click after a fling.
            // Activate only a verified stationary tap; cancel its native click
            // so it cannot select twice or fall through to the form underneath.
            if (button && !suppressClick.current && event.cancelable && event.currentTarget.contains(button)) {
              event.preventDefault();
              button.click();
            }
          }}
          onKeyDownCapture={(event) => { if (event.key === "Enter" || event.key === " ") suppressClick.current = false; }}
          onClickCapture={(event) => { if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); } }}>
          <div className="saved-data-results-heading" role="presentation"><strong>Select {ariaLabel}</strong><span>{matches.length} saved option{matches.length === 1 ? "" : "s"}</span></div>
          {matches.map((option) => <button key={option.id} type="button" role="option" aria-selected={option.label === value} onClick={() => chooseOption(option)}><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</button>)}
          {!matches.length && <div className="saved-data-empty">No saved matches</div>}
          {canAdd && <button type="button" className="saved-data-add" onClick={addCustomOption}>＋ {addLabel || "Add new"}: {query.trim()}</button>}
        </div>
      )}
    </div>
  );
}

function jobDisplayStatus(job: Job) {
  return job.status !== "Active" && job.cancelledAt ? "Cancelled" : job.status !== "Active" && job.invoiceReviewAt ? "Discuss invoice" : job.status;
}

function StatusPill({ status }: { status: QuoteStatus | "Expired" | "Active" | "Archived" | "Cancelled" | "Discuss invoice" }) {
  return <span className={`status-pill status-${status.toLowerCase().replace(" ", "-")}`}><span />{quoteStatusLabel(status)}</span>;
}

function ChangeStatusPill({ quote }: { quote: Quote }) {
  const label = changeStatusLabel(quote);
  const tone = quote.changeOrder && quote.status === "Draft"
    ? "revision"
    : changeNoticeStatus(quote).toLocaleLowerCase();
  return <span className={`change-status-pill change-status-${tone.replace(/\s+/g, "-")}`}><span />{label}</span>;
}

function ReadinessPill({ quote, vendors }: { quote: Quote; vendors: Vendor[] }) {
  const readiness = quoteReadiness(quote, vendors);
  if (readiness.blockers.length) return <span className="readiness-pill blocked">{readiness.blockers.length} blocker{readiness.blockers.length === 1 ? "" : "s"}</span>;
  if (readiness.unresolvedWarnings.length) return <span className="readiness-pill warning">{readiness.unresolvedWarnings.length} warning{readiness.unresolvedWarnings.length === 1 ? "" : "s"}</span>;
  return <span className="readiness-pill ready">Ready to finish</span>;
}

type WorkListLayout = "list" | "tiles";

function useWorkListLayout() {
  const [layout, setLayout] = useState<WorkListLayout>(() => {
    try { return window.localStorage.getItem("jgcEstimatorWorkListLayout") === "tiles" ? "tiles" : "list"; }
    catch { return "list"; }
  });
  const chooseLayout = (next: WorkListLayout) => {
    setLayout(next);
    try { window.localStorage.setItem("jgcEstimatorWorkListLayout", next); }
    catch { /* The switch still works when device storage is unavailable. */ }
  };
  return [layout, chooseLayout] as const;
}

function WorkLayoutSwitch({ layout, onChange, label }: { layout: WorkListLayout; onChange: (layout: WorkListLayout) => void; label: string }) {
  return <div className="work-layout-switch" role="group" aria-label={label}>
    {(["list", "tiles"] as const).map((value) => <button key={value} type="button" className={layout === value ? "active" : ""} aria-pressed={layout === value} onClick={() => onChange(value)}>{value === "list" ? "List" : "Tiles"}</button>)}
  </div>;
}

function matchesWorkSearch(query: string, ...values: Array<string | null | undefined>) {
  const haystack = values.filter(Boolean).join(" ").toLocaleLowerCase();
  const compact = haystack.replace(/[^\p{L}\p{N}]/gu, "");
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every((term) => {
    const identifier = term.replace(/[^\p{L}\p{N}]/gu, "");
    return haystack.includes(term) || Boolean(identifier && compact.includes(identifier));
  });
}

function quoteBelongsToEstimator(quote: Quote, estimator: CurrentEstimator) {
  if (quote.ownerUserId) return quote.ownerUserId === estimator.id;
  const currentName = estimator.name.trim().toLocaleLowerCase();
  const ownerName = (quote.ownerName || quote.preparedBy).trim().toLocaleLowerCase();
  return Boolean(currentName && ownerName && (
    ownerName === currentName || currentName.startsWith(`${ownerName} `) || ownerName.startsWith(`${currentName} `)
  ));
}

function Dashboard({ state, currentEstimator, onOpenQuote, onOpenJob, onShowQuotes, onShowJobs }: { state: AppState; currentEstimator: CurrentEstimator; onOpenQuote: (id: string, tab?: QuoteTab) => void; onOpenJob: (id: string) => void; onShowQuotes: (status: string) => void; onShowJobs: () => void }) {
  const [workLayout, setWorkLayout] = useWorkListLayout();
  const [companyWide, setCompanyWide] = useState(false);
  const isPhone = useIsPhone();
  useDeskHeader("Overview", companyWide ? "Every estimator's quotes and jobs" : "Your quotes and jobs at a glance");
  const [dashboardSearch, setDashboardSearch] = useState("");
  const baseQuotes = state.quotes.filter((quote) => !isChangeNotice(quote));
  const ownedQuotes = baseQuotes.filter(quote => quoteBelongsToEstimator(quote, currentEstimator));
  const dashboardQuotes = currentEstimator.isAdmin && companyWide ? baseQuotes : ownedQuotes;
  const dashboardQuoteIds = new Set(dashboardQuotes.map((quote) => quote.id));
  const dashboardJobs = state.jobs.filter((job) => dashboardQuoteIds.has(job.quoteId));
  const searchTerms = dashboardSearch.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matchesSearch = (...values: Array<string | null | undefined>) => {
    return matchesWorkSearch(dashboardSearch, ...values);
  };
  const matchingQuotes = searchTerms.length
    ? (currentEstimator.isAdmin ? state.quotes : dashboardQuotes).filter((quote) => quote.status !== "Won" && !state.jobs.some((job) => job.quoteId === quote.id) && matchesSearch(
      quote.number,
      quote.project,
      quote.site,
      quote.address,
      quote.reference,
      quote.customerPo,
      quote.proposalAttention,
      quote.status,
      quote.preparedBy,
      clientName(state, quote.clientId),
      ...quote.lines.flatMap((line) => [line.description, line.vendorName, line.vendorReference, line.division]),
    )).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    : [];
  const matchingJobs = searchTerms.length
    // Jobs are already permission-scoped by the shared Portal state. Quote
    // ownership must not hide imported or other accessible jobs from search.
    ? state.jobs.filter((job) => {
      const linkedQuote = state.quotes.find((quote) => quote.id === job.quoteId);
      return matchesSearch(
        job.jobNumber,
        job.project,
        job.status,
        job.portalJobName,
        job.portalCustomer,
        job.portalAddress,
        job.portalSiteName,
        quoteStatusLabel(jobDisplayStatus(job)),
        jobManagerIdentity(job.projectManager).searchText,
        job.jobType,
        linkedQuote?.number,
        linkedQuote?.site,
        linkedQuote?.address,
        linkedQuote?.reference,
        clientName(state, job.clientId),
        ...(job.purchaseOrders ?? []).flatMap((purchaseOrder) => [purchaseOrder.number, purchaseOrder.vendorName, purchaseOrder.vendorQuoteNumber]),
      );
    }).sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt))
    : [];
  const activeQuotes = dashboardQuotes.filter((quote) => quote.status === "Draft" || quote.status === "Finished");
  const sent = dashboardQuotes.filter((quote) => quote.status === "Finished").length;
  const wonValue = dashboardQuotes.filter((quote) => quote.status === "Won").reduce((sum, quote) => sum + quoteTotals(quote).subtotal, 0);
  const attention = activeQuotes
    .map((quote) => ({ quote, readiness: quoteReadiness(quote, state.vendors) }))
    .filter((item) => item.readiness.blockers.length || item.readiness.unresolvedWarnings.length)
    .slice(0, 5);
  const recentQuotes = [...dashboardQuotes]
    .filter((quote) => quote.status !== "Won")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 5);
  const recentJobs = [...dashboardJobs]
    .sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt))
    .slice(0, 5);
  const stageValues = [
    { label: "Draft", count: dashboardQuotes.filter((quote) => quote.status === "Draft").length, value: dashboardQuotes.filter((quote) => quote.status === "Draft").reduce((sum, quote) => sum + quoteTotals(quote).subtotal, 0), color: "blue" },
    { label: "Finished", count: sent, value: dashboardQuotes.filter((quote) => quote.status === "Finished").reduce((sum, quote) => sum + quoteTotals(quote).subtotal, 0), color: "amber" },
    { label: "Won", count: dashboardQuotes.filter((quote) => quote.status === "Won").length, value: wonValue, color: "green" },
  ];
  const maxStage = Math.max(1, ...stageValues.map((stage) => stage.value));
  // The numbers strip: same quotes as the Quotes page (no change notices, nothing already won), and each
  // number opens the matching list.
  const listedQuotes = dashboardQuotes.filter((quote) => quote.status !== "Won" && !state.jobs.some((job) => job.quoteId === quote.id));
  const draftQuotes = listedQuotes.filter((quote) => quoteDisplayStatus(quote) === "Draft");
  const awaitingQuotes = listedQuotes.filter((quote) => quoteDisplayStatus(quote) === "Finished");
  const now = new Date();
  const wonThisMonth = dashboardJobs.filter((job) => {
    const accepted = new Date(job.acceptedAt);
    return accepted.getFullYear() === now.getFullYear() && accepted.getMonth() === now.getMonth();
  });
  const activeJobs = (companyWide ? state.jobs : dashboardJobs).filter((job) => job.status === "Active");
  const quoteValue = (quotes: Quote[]) => quotes.reduce((sum, quote) => sum + quoteTotals(quote).subtotal, 0);
  const jobValue = (jobs: Job[]) => jobs.reduce((sum, job) => sum + jobTotals(job).revisedRevenue, 0);
  const stats = [
    { key: "drafts", label: "Drafts", count: draftQuotes.length, detail: `${compactMoney(quoteValue(draftQuotes))} in progress`, onClick: () => onShowQuotes("Draft") },
    { key: "awaiting", label: "Awaiting reply", count: awaitingQuotes.length, detail: `${compactMoney(quoteValue(awaitingQuotes))} finished, not yet won`, onClick: () => onShowQuotes("Finished") },
    { key: "won", label: "Won this month", count: wonThisMonth.length, detail: `${compactMoney(jobValue(wonThisMonth))} accepted`, onClick: onShowJobs },
    { key: "active", label: "Active jobs", count: activeJobs.length, detail: `${compactMoney(jobValue(activeJobs))} accepted price`, onClick: onShowJobs },
  ];
  const recentWork = (
    <section className="recent-work-section" aria-label="Recent work">
    <div className="recent-work-layout-bar"><strong>Recent work</strong><WorkLayoutSwitch layout={workLayout} onChange={setWorkLayout} label="Recent work layout" /></div>
    <div className={`recent-work-grid recent-work-layout-${workLayout}`}>
      <section className="panel recent-work-panel recent-quotes-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">RECENT WORK</span><h2>Quotes</h2></div>
          {!!recentQuotes.length && <button className="text-button" onClick={() => onOpenQuote(recentQuotes[0].id)}>Open latest <span>→</span></button>}
        </div>
        <div className="recent-work-list">
          {recentQuotes.map((quote) => {
            const totals = quoteTotals(quote);
            return (
              <button type="button" className="recent-work-row" key={quote.id} onClick={() => onOpenQuote(quote.id)}>
                <span className="recent-work-id"><strong>{quote.number}</strong><small>Rev {quote.revision}</small></span>
                <span className="recent-work-client"><strong>{clientName(state, quote.clientId)}</strong><small>{quote.project || "Project not named"}</small></span>
                <span className="recent-work-meta"><strong>{money(totals.subtotal)}</strong><span>{percent(totals.margin)} margin</span><StatusPill status={quoteDisplayStatus(quote)} /><span>{timeAgo(quote.updatedAt)}</span></span>
              </button>
            );
          })}
          {!recentQuotes.length && <EmptyInline title="No recent quotes" detail="Draft and finished quotes will appear here." />}
        </div>
      </section>

      <section className="panel recent-work-panel recent-jobs-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">RECENT WORK</span><h2>Jobs</h2></div>
          {!!recentJobs.length && <button className="text-button" onClick={() => onOpenJob(recentJobs[0].id)}>Open latest <span>→</span></button>}
        </div>
        <div className="recent-work-list">
          {recentJobs.map((job) => {
            const linkedQuote = state.quotes.find((quote) => quote.id === job.quoteId);
            const totals = jobTotals(job);
            return (
              <button type="button" className="recent-work-row" key={job.id} onClick={() => onOpenJob(job.id)}>
                <span className="recent-work-id"><strong>{job.jobNumber}</strong><small>{linkedQuote?.number ?? "Quote unavailable"}</small></span>
                <span className="recent-work-client"><strong>{clientName(state, job.clientId)}</strong><small>{job.project || "Project not named"}</small></span>
                <span className="recent-work-meta"><strong>{money(totals.revisedRevenue)}</strong><span>Accepted price</span><StatusPill status={jobDisplayStatus(job)} /><span>{timeAgo(job.acceptedAt)}</span></span>
              </button>
            );
          })}
          {!recentJobs.length && <EmptyInline title="No recent jobs" detail="Won quotes will move here as jobs." />}
        </div>
      </section>
    </div>
    </section>
  );

  return (
    <div className="page-stack">
      {currentEstimator.isAdmin && <div className="dashboard-scope-switch"><span>Viewing</span><button className={!companyWide ? "active" : ""} onClick={() => setCompanyWide(false)}>My estimates</button><button className={companyWide ? "active" : ""} onClick={() => setCompanyWide(true)}>Company-wide</button></div>}
      <section className="overview-stats" aria-label={companyWide ? "Company-wide numbers" : "Your numbers"}>
        {stats.map((stat) => (
          <button type="button" key={stat.key} className={`overview-stat ${stat.key}`} onClick={stat.onClick}>
            <span className="overview-stat-label">{stat.label}</span>
            <strong>{stat.count}</strong>
            <small>{stat.detail}</small>
          </button>
        ))}
      </section>
      <section className={`panel overview-search ${searchTerms.length ? "has-results" : ""}`}>
        <label>
          <span className="overview-search-icon" aria-hidden="true">⌕</span>
          <span className="sr-only">Search estimates and jobs</span>
          <input
            type="search"
            value={dashboardSearch}
            onChange={(event) => setDashboardSearch(event.target.value)}
            placeholder={isPhone ? "Quote, job, PO or client" : "Search quote #, job #, PO #, client, site, project or reference…"}
            autoComplete="off"
            spellCheck={false}
          />
          {dashboardSearch && <button type="button" className="overview-search-clear" aria-label="Clear overview search" onClick={() => setDashboardSearch("")}>×</button>}
        </label>
        {searchTerms.length > 0 && (
          <div className="overview-search-results" aria-live="polite">
            <div className="overview-search-summary">
              <strong>{matchingQuotes.length + matchingJobs.length} result{matchingQuotes.length + matchingJobs.length === 1 ? "" : "s"}</strong>
              <span>Searching {currentEstimator.isAdmin ? "all quotes and CCNs" : "your quotes"} and all jobs</span>
            </div>
            {matchingQuotes.length > 0 && (
              <div className="overview-result-group">
                <h2>Quotes <span>{matchingQuotes.length}</span></h2>
                {matchingQuotes.map((quote) => (
                  <button type="button" key={quote.id} onClick={() => onOpenQuote(quote.id)}>
                    <span className="overview-result-type quote">Q</span>
                    <span><strong>{quote.number} · {quote.project || "Project not named"}</strong><small>{clientName(state, quote.clientId)}{quote.site ? ` · ${quote.site}` : ""}</small></span>
                    <StatusPill status={quoteDisplayStatus(quote)} />
                    <span className="row-arrow" aria-hidden="true">›</span>
                  </button>
                ))}
              </div>
            )}
            {matchingJobs.length > 0 && (
              <div className="overview-result-group">
                <h2>Jobs <span>{matchingJobs.length}</span></h2>
                {matchingJobs.map((job) => (
                  <button type="button" key={job.id} onClick={() => onOpenJob(job.id)}>
                    <span className="overview-result-type job">J</span>
                    <span><strong>{job.jobNumber} · {job.portalJobName || job.project}</strong><small>{job.portalCustomer || clientName(state, job.clientId)}</small></span>
                    <StatusPill status={jobDisplayStatus(job)} />
                    <span className="row-arrow" aria-hidden="true">›</span>
                  </button>
                ))}
              </div>
            )}
            {!matchingQuotes.length && !matchingJobs.length && <div className="overview-search-empty"><strong>No matching quotes or jobs</strong><span>Try a quote, job or PO number, client, project, site, vendor or reference.</span></div>}
          </div>
        )}
      </section>
      {!companyWide && recentWork}

      <div className={`dashboard-grid ${companyWide ? "company-wide" : "personal"}`}>
        {companyWide && <section className="panel pipeline-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">PIPELINE</span><h2>Quote flow</h2></div>
            <span className="panel-note">Pre-tax value</span>
          </div>
          <div className="pipeline-bars">
            {stageValues.map((stage) => (
              <div className="pipeline-row" key={stage.label}>
                <div><strong>{stage.label}</strong><span>{stage.count} quote{stage.count === 1 ? "" : "s"}</span></div>
                <div className="bar-track"><span className={`bar-fill ${stage.color}`} style={{ width: `${Math.max(stage.value ? 8 : 0, (stage.value / maxStage) * 100)}%` }} /></div>
                <strong>{compactMoney(stage.value)}</strong>
              </div>
            ))}
          </div>
          <div className="margin-note"><span>i</span><p><strong>Markup and margin are different.</strong> A 20% markup produces a 16.7% gross margin. Estimate Desk shows both.</p></div>
        </section>}

        <section className="panel attention-panel">
          <div className="panel-heading">
              <div><span className="eyebrow">ATTENTION</span><h2>Before you finish</h2></div>
            <span className="count-badge">{attention.length}</span>
          </div>
          {attention.length ? (
            <div className="attention-list">
              {attention.map(({ quote, readiness }) => (
                <button key={quote.id} onClick={() => onOpenQuote(quote.id, "review")}>
                  <span className={`attention-icon ${readiness.blockers.length ? "danger" : "warn"}`}>{readiness.blockers.length ? "!" : "△"}</span>
                  <span><strong>{quote.project || quote.number}</strong><small>{readiness.blockers.length ? `${readiness.blockers.length} blocker(s)` : `${readiness.unresolvedWarnings.length} warning(s)`}</small></span>
                  <span className="row-arrow">›</span>
                </button>
              ))}
            </div>
          ) : <EmptyInline title="Nothing needs attention" detail="Open quotes have passed their current readiness checks." />}
        </section>
      </div>

      {companyWide && recentWork}
    </div>
  );
}

function EmptyInline({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-inline"><span>✓</span><strong>{title}</strong><p>{detail}</p></div>;
}

type LibraryPathPart = { key: string; label: string };
type LibraryRecord<T> = {
  item: T;
  creator: LibraryPathPart;
  year: LibraryPathPart;
  client: LibraryPathPart;
  location: LibraryPathPart;
  value: number;
  draftCount?: number;
};

const libraryLevels = [
  { name: "Created by", field: "creator" },
  { name: "Year", field: "year" },
  { name: "Client", field: "client" },
  { name: "Location", field: "location" },
] as const;

function libraryPart(record: LibraryRecord<unknown>, level: number) {
  return record[libraryLevels[level].field];
}

function LibraryFolders<T>({ records, path, setPath, noun, renderItems }: {
  records: LibraryRecord<T>[];
  path: LibraryPathPart[];
  setPath: (path: LibraryPathPart[]) => void;
  noun: "quote" | "job";
  renderItems: (items: T[]) => React.ReactNode;
}) {
  const scoped = records.filter((record) => path.every((part, level) => libraryPart(record as LibraryRecord<unknown>, level).key === part.key));
  const breadcrumbs = (
    <nav className="library-breadcrumbs" aria-label={`${noun} folders`}>
      <button onClick={() => setPath([])}>All {noun}s</button>
      {path.map((part, index) => <Fragment key={`${part.key}-${index}`}><span>›</span><button onClick={() => setPath(path.slice(0, index + 1))}>{part.label}</button></Fragment>)}
    </nav>
  );
  if (path.length === libraryLevels.length) return <><section className="panel library-path-panel">{breadcrumbs}</section>{renderItems(scoped.map((record) => record.item))}</>;

  const level = libraryLevels[path.length];
  const grouped = Array.from(scoped.reduce((groups, record) => {
    const part = libraryPart(record as LibraryRecord<unknown>, path.length);
    const current = groups.get(part.key) ?? { part, count: 0, value: 0, draftCount: 0 };
    current.count += 1;
    current.value += record.value;
    current.draftCount += record.draftCount ?? 0;
    groups.set(part.key, current);
    return groups;
  }, new Map<string, { part: LibraryPathPart; count: number; value: number; draftCount: number }>()).values()).sort((a, b) => {
    if (level.field === "year") return b.part.label.localeCompare(a.part.label, undefined, { numeric: true });
    return a.part.label.localeCompare(b.part.label, undefined, { numeric: true });
  });

  return (
    <section className="panel library-browser">
      {breadcrumbs}
      <div className="library-stage-heading"><div><span className="eyebrow">{level.name}</span><h2>{path.length ? path[path.length - 1].label : `Browse ${noun}s`}</h2></div><small>{scoped.length} {noun}{scoped.length === 1 ? "" : "s"}</small></div>
      <div className="library-folder-grid">
        {grouped.map((group) => (
          <button key={group.part.key} className="library-folder" onClick={() => setPath([...path, group.part])}>
            <span className="library-folder-icon" aria-hidden="true">▰</span>
            <span><small>{level.name}</small><strong>{group.part.label}</strong><em>{group.count} {noun}{group.count === 1 ? "" : "s"} · {money(group.value)}</em>{group.draftCount > 0 && <i className="folder-draft-count">{group.draftCount} draft{group.draftCount === 1 ? "" : "s"}</i>}</span>
            <b aria-hidden="true">›</b>
          </button>
        ))}
      </div>
      {!grouped.length && <div className="empty-state compact-empty"><span>⌕</span><h3>No {noun}s in this folder</h3><p>Change the status filter or return to All {noun}s.</p></div>}
    </section>
  );
}

function QuotesPage({ state, currentEstimator, search, setSearch, statusFilter, setStatusFilter, onNewQuote, onOpenQuote, onDelete }: {
  state: AppState;
  currentEstimator: CurrentEstimator;
  search: string;
  setSearch: (value: string) => void;
  statusFilter: string;
  setStatusFilter: (value: string) => void;
  onNewQuote: () => void;
  onOpenQuote: (id: string, tab?: QuoteTab) => void;
  onDelete: (quote: Quote) => void;
}) {
  const [libraryPath, setLibraryPath] = useState<LibraryPathPart[]>([]);
  const openQuotes = state.quotes.filter(quote =>
    quoteBelongsToEstimator(quote, currentEstimator) &&
    quote.status === "Draft" && !isChangeNotice(quote) &&
    !state.jobs.some(job => job.quoteId === quote.id)
  ).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const normalized = search.toLowerCase();
  const quotes = state.quotes.filter((quote) => {
    if (isChangeNotice(quote)) return false;
    if (quote.status === "Won" || state.jobs.some((job) => job.quoteId === quote.id)) return false;
    const status = quoteDisplayStatus(quote);
    const matchesStatus = statusFilter === "All" || status === statusFilter;
    const haystack = `${quote.number} ${quote.preparedBy} ${clientName(state, quote.clientId)} ${quote.site} ${quote.project} ${quote.reference}`.toLowerCase();
    return matchesStatus && haystack.includes(normalized);
  });

  const quoteRecords: LibraryRecord<Quote>[] = quotes.map((quote) => {
    const creator = quote.preparedBy.trim() || "Unassigned";
    const year = (quote.quoteDate || quote.createdAt).slice(0, 4) || "No year";
    const clientLabel = clientName(state, quote.clientId);
    const location = quote.site.trim() || "No location";
    return {
      item: quote,
      creator: { key: creator.toLocaleLowerCase(), label: creator },
      year: { key: year, label: year },
      client: { key: quote.clientId || "__no_client__", label: clientLabel },
      location: { key: location.toLocaleLowerCase(), label: location },
      value: quoteTotals(quote).subtotal,
      draftCount: quote.status === "Draft" ? 1 : 0,
    };
  });

  const renderQuoteTable = (items: Quote[]) => (
    <section className="panel table-panel">
      <div className="table-summary"><strong>{items.length} quote{items.length === 1 ? "" : "s"}</strong><span>{search.trim() ? "Search results across every folder." : "Internal prices are never shown on customer proposals."}</span></div>
      <div className="data-table-wrap">
        <table className="data-table quotes-table">
          <thead><tr><th>Quote</th><th>Client / project</th><th>Pre-tax price</th><th>Profit / margin</th><th>Readiness</th><th>Status</th><th>Valid until</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {items.map((quote) => {
              const totals = quoteTotals(quote);
              return (
                <tr key={quote.id} onClick={() => onOpenQuote(quote.id)}>
                  <td data-label="Quote"><span className="quote-number-line"><strong>{quote.number}</strong>{quote.status === "Draft" && <i className="quote-draft-badge">Draft</i>}</span><small>Revision {quote.revision}{quote.demo ? " · Demo" : ""} · {quote.preparedBy || "Unassigned"}</small></td>
                  <td data-label="Client / project"><strong>{clientName(state, quote.clientId)}</strong><small>{quote.site || "No location"} · {quote.project || "Project not named"}</small></td>
                  <td data-label="Price"><strong>{money(totals.subtotal)}</strong><small>{money(totals.total)} incl. {quote.taxName}</small></td>
                  <td data-label="Margin"><strong>{money(totals.profit)}</strong><small>{percent(totals.margin)} margin</small></td>
                  <td data-label="Readiness"><ReadinessPill quote={quote} vendors={state.vendors} /></td>
                  <td data-label="Status"><StatusPill status={quoteDisplayStatus(quote)} /></td>
                  <td data-label="Valid until">{shortDate(quote.validUntil)}</td>
                  <td className="row-actions" onClick={(event) => event.stopPropagation()}>
                    <button className="quote-delete-button" title={state.jobs.some((job) => job.quoteId === quote.id) ? "Won quote is protected by its Jobs tracking record" : `Delete ${quote.number}`} aria-label={`Delete ${quote.number}`} disabled={state.jobs.some((job) => job.quoteId === quote.id)} onClick={() => onDelete(quote)}>×</button>
                    <button title="Open quote" onClick={() => onOpenQuote(quote.id)}>›</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!items.length && <div className="empty-state"><span>▤</span><h3>No quotes found</h3><p>Try another filter or create a new quote.</p><button className="button primary" onClick={onNewQuote}>New quote</button></div>}
    </section>
  );

  return (
    <div className="page-stack">
      {/* New quote lives in the header row. */}
      <PageHeading
        title="Quotes"
        description="Browse by estimator, year, client and work location, or search across every quote."
      />
      <section className="panel toolbar-panel">
        <div className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search quote, client, project or reference" aria-label="Search quotes" />{search && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setSearch("")}>{"×"}</button>}</div>
        <div className="filter-tabs" role="group" aria-label="Filter quotes by status">
          {[{ value: "All", label: "All" }, { value: "Draft", label: "Draft" }, { value: "Finished", label: "Finished" }, { value: "Lost", label: "Lost" }, { value: "Expired", label: "Expired" }].map((status) => (
            <button key={status.value} className={statusFilter === status.value ? "active" : ""} onClick={() => { setStatusFilter(status.value); setLibraryPath([]); }}>{status.label}</button>
          ))}
        </div>
      </section>
      {search.trim() ? renderQuoteTable(quotes) : <LibraryFolders records={quoteRecords} path={libraryPath} setPath={setLibraryPath} noun="quote" renderItems={renderQuoteTable} />}
      {!search.trim() && libraryPath.length === 0 && (
        <section className="panel recent-work-panel recent-quotes-panel recent-work-layout-list" aria-label="My Open Quotes">
          <div className="panel-heading">
            <div><span className="eyebrow">{currentEstimator.name}</span><h2>My Open Quotes</h2></div>
            {!!openQuotes.length && <button type="button" className="text-button" onClick={() => onOpenQuote(openQuotes[0].id)}>Open latest <span>→</span></button>}
          </div>
          <div className="recent-work-list">
            {openQuotes.map(quote => (
              <button type="button" className="recent-work-row" key={quote.id} onClick={() => onOpenQuote(quote.id)}>
                <span className="recent-work-id"><strong>{quote.number}</strong><small>Rev {quote.revision}</small></span>
                <span className="recent-work-client"><strong>{clientName(state, quote.clientId)}</strong><small>{quote.project || "Project not named"}</small></span>
                <span className="recent-work-meta"><StatusPill status={quoteDisplayStatus(quote)} /></span>
              </button>
            ))}
            {!openQuotes.length && <EmptyInline title="No open quotes" detail="Your draft quotes will appear here." />}
          </div>
        </section>
      )}
    </div>
  );
}

function ChangeNoticeCreateModal({ job, onCancel, onConfirm }: {
  job: Job;
  onCancel: () => void;
  onConfirm: (draft: ChangeNoticeDraft) => void;
}) {
  const [title, setTitle] = useState("");
  const [requestedBy, setRequestedBy] = useState("");
  const [requestedDate, setRequestedDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [customerReference, setCustomerReference] = useState("");
  const [error, setError] = useState("");
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) {
      setError("Enter a short title for this change.");
      return;
    }
    onConfirm({
      title: title.trim(),
      requestedBy: requestedBy.trim(),
      requestedDate,
      dueDate,
      reference: customerReference.trim(),
    });
  };
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onCancel}>
      <section className="modal-card change-notice-modal" role="dialog" aria-modal="true" aria-labelledby="create-change-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow">JOB {job.jobNumber} · CONTRACT CHANGE</span><h2 id="create-change-title">New Change Notice</h2></div><button aria-label="Close" onClick={onCancel}>×</button></header>
        <form onSubmit={submit}>
          <div className="form-grid two-column">
            <div className="field full actual-entry-note"><strong>Price the change separately</strong><small>This creates a CCN with its own estimate, customer proposal and revision history. It will not change the job contract or cost budget until it is approved as a Change Order.</small></div>
            <label className="field full"><span>Change title <b>*</b></span><input autoFocus value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} placeholder="e.g. Additional washroom partition" /></label>
            <label className="field"><span>Requested by</span><input value={requestedBy} onChange={(event) => setRequestedBy(event.target.value)} placeholder="Client, consultant or site contact" /></label>
            <label className="field"><span>Customer / RFP reference</span><input value={customerReference} onChange={(event) => setCustomerReference(event.target.value)} placeholder="Optional" /></label>
            <label className="field"><span>Date requested</span><input type="date" value={requestedDate} onChange={(event) => setRequestedDate(event.target.value)} /></label>
            <label className="field"><span>Pricing due</span><input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
            {error && <p className="field-error full" role="alert">{error}</p>}
          </div>
          <footer><button type="button" className="button secondary" onClick={onCancel}>Cancel</button><button type="submit" className="button primary">Create CCN</button></footer>
        </form>
      </section>
    </div>
  );
}

function ChangeOrderApprovalModal({ quote, job, existingApprovals, onCancel, onConfirm }: {
  quote: Quote;
  job: Job;
  existingApprovals: Quote[];
  onCancel: () => void;
  onConfirm: (draft: ChangeOrderApprovalDraft) => void;
}) {
  const otherApprovals = existingApprovals.filter((item) => item.id !== quote.id);
  const nextCoNumber = `${job.jobNumber}-CO-${String(otherApprovals.length + 1).padStart(3, "0")}`;
  const [coNumber, setCoNumber] = useState(quote.changeOrder?.coNumber || nextCoNumber);
  const [approvedDate, setApprovedDate] = useState(today());
  const [approvedAmount, setApprovedAmount] = useState(quoteTotals(quote).subtotal);
  const [approvedBy, setApprovedBy] = useState(quote.changeOrder?.approvedBy || "");
  const [approvalMethod, setApprovalMethod] = useState<ChangeApprovalMethod>(quote.changeOrder?.approvalMethod || "Signed proposal");
  const [customerReference, setCustomerReference] = useState(quote.changeOrder?.customerReference || quote.reference || "");
  const [notes, setNotes] = useState(quote.changeOrder?.notes || "");
  const [error, setError] = useState("");
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!coNumber.trim() || !approvedDate || !approvedBy.trim()) {
      setError("CO number, approval date and approved by are required.");
      return;
    }
    onConfirm({ coNumber, approvedDate, approvedAmount, approvedBy, approvalMethod, customerReference, notes });
  };
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onCancel}>
      <section className="modal-card change-order-modal" role="dialog" aria-modal="true" aria-labelledby="approve-change-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow">{quote.number} · APPROVAL</span><h2 id="approve-change-title">Approve and create Change Order</h2></div><button aria-label="Close" onClick={onCancel}>×</button></header>
        <form onSubmit={submit}>
          <div className="form-grid two-column">
            <div className="field full change-approval-summary"><span>{quote.changeTitle || "Change Notice"}</span><strong>{money(quoteTotals(quote).subtotal)}</strong><small>Current CCN proposal · pre-tax</small></div>
            <label className="field"><span>JGC Change Order number <b>*</b></span><input value={coNumber} onChange={(event) => { setCoNumber(event.target.value); setError(""); }} /></label>
            <label className="field"><span>Approved date <b>*</b></span><input type="date" value={approvedDate} onChange={(event) => setApprovedDate(event.target.value)} /></label>
            <label className="field"><span>Approved amount before tax</span><div className="input-prefix"><span>$</span><ClearableNumberInput min="0" step="0.01" value={approvedAmount} onValueChange={(value) => setApprovedAmount(value ?? 0)} /></div></label>
            <label className="field"><span>Approved by <b>*</b></span><input value={approvedBy} onChange={(event) => { setApprovedBy(event.target.value); setError(""); }} placeholder="Client representative" /></label>
            <label className="field"><span>Approval method</span><select value={approvalMethod} onChange={(event) => setApprovalMethod(event.target.value as ChangeApprovalMethod)}><option>Signed proposal</option><option>Email</option><option>Verbal</option><option>Other</option></select></label>
            <label className="field"><span>Customer approval reference</span><input value={customerReference} onChange={(event) => setCustomerReference(event.target.value)} placeholder="PO, email or directive #" /></label>
            <label className="field full"><span>Approval notes</span><textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
            {error && <p className="field-error full" role="alert">{error}</p>}
            <div className="field full estimating-boundary-note"><strong>This updates the job</strong><p>The approved amount is added to revised contract revenue and the CCN direct cost is added to the job cost budget. Pending CCNs remain excluded.</p></div>
          </div>
          <footer><button type="button" className="button secondary" onClick={onCancel}>Cancel</button><button type="submit" className="button success">Approve &amp; create CO</button></footer>
        </form>
      </section>
    </div>
  );
}

function PurchaseOrderModal({ state, authorizingName, job, quote, sourceLine, purchaseOrder, onCancel, onSave }: {
  state: AppState;
  authorizingName: string;
  job: Job;
  quote: Quote | null;
  sourceLine: QuoteLine | null;
  purchaseOrder: PurchaseOrder | null;
  onCancel: () => void;
  onSave: (purchaseOrder: PurchaseOrder) => void;
}) {
  const sourceVendor = sourceLine?.vendorId ? state.vendors.find((vendor) => vendor.id === sourceLine.vendorId) : null;
  const sourceVendorKey = sourceLine ? quoteLineVendorKey(state, sourceLine) : "";
  const committedQuoteLineIds = new Set((job.purchaseOrders ?? [])
    .filter((item) => item.status !== "Void" && item.id !== purchaseOrder?.id)
    .flatMap((item) => item.lines.map((line) => line.quoteLineId)));
  const combinableSourceLines = sourceLine
    ? (quote?.lines ?? []).filter((line) => (
        line.included
        && line.costType === "Sub / Vendor"
        && quoteLineVendorKey(state, line) === sourceVendorKey
        && !committedQuoteLineIds.has(line.id)
      ))
    : [];
  const now = new Date().toISOString();
  const initial: PurchaseOrder = purchaseOrder ? { ...purchaseOrder, vendorAddress: purchaseOrderVendorAddress(state.vendors, purchaseOrder) } : {
    id: uid("po"),
    number: nextSubcontractPurchaseOrderNumber(job),
    revision: 0,
    status: "Issued",
    sourceQuoteId: sourceLine ? quote?.id ?? "" : "",
    vendorId: sourceVendor?.id ?? sourceLine?.vendorId ?? null,
    vendorName: sourceVendor?.name ?? sourceLine?.vendorName?.trim() ?? "",
    vendorAddress: sourceVendor?.address?.trim() ?? "",
    vendorContact: "",
    vendorEmail: sourceVendor?.email ?? "",
    vendorPhone: "",
    vendorQuoteNumber: sourceLine?.vendorReference.trim() ?? "",
    issueDate: today(),
    shipBy: "Your Means",
    shipVia: "Your Means",
    fob: "Job Site",
    shipTo: job.portalSiteName?.trim() || job.portalAddress?.trim() || quote?.site.trim() || "Job Site",
    authorizedBy: authorizingName.trim(),
    taxRate: quote?.taxRate ?? state.settings.taxRate,
    notes: "The purchase order number must appear on all invoices and documents relating to this order. Complete only the work described and obtain written approval before any extra work.",
    lines: sourceLine ? [purchaseOrderLineFromQuoteLine(sourceLine)] : [{ id: uid("po-line"), quoteLineId: "", description: "", quantity: 1, unit: "LS", unitCost: 0, amount: 0, sourceReference: "" }],
    revisions: [],
    finalizedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const [draft, setDraft] = useState<PurchaseOrder>(initial);
  const directJobOrder = !draft.sourceQuoteId;
  const [error, setError] = useState("");
  const [invalidField, setInvalidField] = useState("");
  const hasChanges = !purchaseOrder || purchaseOrderEditableFingerprint(draft) !== purchaseOrderEditableFingerprint(initial);
  const nextRevision = purchaseOrder ? purchaseOrder.revision + 1 : 0;
  const subtotal = draft.lines.reduce((sum, line) => sum + line.amount, 0);
  const hst = subtotal * draft.taxRate;
  const lifecycleStatus = !purchaseOrder
    ? "Not created yet"
    : purchaseOrder.status === "Draft"
      ? `Revision ${purchaseOrder.revision} in progress`
      : hasChanges
        ? `Save creates Revision ${nextRevision}`
        : `Final Revision ${purchaseOrder.revision}`;
  const revisionNoteTitle = !purchaseOrder
    ? "Ready to create"
    : purchaseOrder.status === "Draft"
      ? `Revision ${purchaseOrder.revision} is already in progress`
      : hasChanges
        ? `Revision ${nextRevision} is ready to save`
        : "Viewing the final PO";
  const revisionNoteCopy = !purchaseOrder
    ? "Complete the required details, then create the PO. It will appear on the job as Final. Edit PO can create a revision later."
    : purchaseOrder.status === "Draft"
      ? `Only saved changes update Revision ${purchaseOrder.revision}. It becomes Final and locks when its PDF is downloaded.`
      : hasChanges
        ? `Revision ${purchaseOrder.revision} will be frozen in PO History only when you save. Revision ${nextRevision} will then remain editable until its PDF is downloaded.`
        : `Closing without saving leaves Revision ${purchaseOrder.revision} final and unchanged. A new revision is created only after you edit something and save.`;
  const saveButtonLabel = !purchaseOrder
    ? draft.lines.length > 1 ? "Create final combined PO" : "Create final PO"
    : !hasChanges
      ? "No changes to save"
      : purchaseOrder.status === "Issued"
        ? `Save as Revision ${nextRevision}`
        : "Save revision";
  const update = <K extends keyof PurchaseOrder>(key: K, value: PurchaseOrder[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const updateLine = (lineId: string, patch: Partial<PurchaseOrder["lines"][number]>) => setDraft((current) => ({
    ...current,
    lines: current.lines.map((line) => line.id === lineId ? { ...line, ...patch } : line),
  }));
  const updateLineReference = (lineId: string, sourceReference: string) => setDraft((current) => {
    const lines = current.lines.map((line) => line.id === lineId ? { ...line, sourceReference } : line);
    return { ...current, lines, vendorQuoteNumber: lines.map((line) => line.sourceReference.trim()).filter(Boolean).join(", ") };
  });
  const selectSourceLine = (line: QuoteLine, selected: boolean) => setDraft((current) => {
    const selectedIds = new Set(current.lines.map((item) => item.quoteLineId));
    if (selected) selectedIds.add(line.id);
    else selectedIds.delete(line.id);
    const currentByQuoteLine = new Map(current.lines.map((item) => [item.quoteLineId, item]));
    const lines = combinableSourceLines
      .filter((item) => selectedIds.has(item.id))
      .map((item) => currentByQuoteLine.get(item.id) ?? purchaseOrderLineFromQuoteLine(item));
    return { ...current, lines, vendorQuoteNumber: lines.map((item) => item.sourceReference.trim()).filter(Boolean).join(", ") };
  });
  const selectAllSourceLines = () => setDraft((current) => {
    const currentByQuoteLine = new Map(current.lines.map((item) => [item.quoteLineId, item]));
    const lines = combinableSourceLines.map((line) => currentByQuoteLine.get(line.id) ?? purchaseOrderLineFromQuoteLine(line));
    return { ...current, lines, vendorQuoteNumber: lines.map((line) => line.sourceReference.trim()).filter(Boolean).join(", ") };
  });
  const useSourceLineOnly = () => {
    if (!sourceLine) return;
    setDraft((current) => {
      const line = current.lines.find((item) => item.quoteLineId === sourceLine.id) ?? purchaseOrderLineFromQuoteLine(sourceLine);
      return { ...current, lines: [line], vendorQuoteNumber: line.sourceReference.trim() };
    });
  };
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (purchaseOrder && !hasChanges) return;
    const form = event.currentTarget;
    const reject = (field: string, message: string) => {
      setError(`${purchaseOrder ? "Revision not saved" : "PO not created"}. ${message}`);
      setInvalidField(field);
      const control = form.elements.namedItem(field);
      if (control instanceof HTMLElement) {
        control.focus();
        control.scrollIntoView({ block: "center" });
      }
    };
    if (!draft.number.trim()) return reject("po-number", "Enter the JGC purchase order number.");
    if (!draft.vendorName.trim()) return reject("po-vendor", "Enter the subcontractor company name.");
    if (!draft.lines.length) return reject("", "Add at least one authorized work line to this PO.");
    const missingDescription = draft.lines.find((line) => !line.description.trim());
    if (missingDescription) return reject(`po-description-${missingDescription.id}`, "Enter the work being authorized in Description. The vendor quote number is a separate reference.");
    const invalidAmount = draft.lines.find((line) => !Number.isFinite(line.amount) || !(line.amount > 0));
    if (invalidAmount) return reject(`po-amount-${invalidAmount.id}`, "Enter a purchase order amount above zero for every authorized work line.");
    // Native constraints still apply, but explain them in the popup rather
    // than letting the browser silently stop submission before this handler.
    const invalidControl = form.querySelector<HTMLInputElement | HTMLTextAreaElement>("input:invalid, textarea:invalid");
    if (invalidControl) {
      const label = invalidControl.labels?.[0]?.querySelector("span")?.textContent?.trim() || "PO field";
      setError(`${purchaseOrder ? "Revision not saved" : "PO not created"}. ${label}: ${invalidControl.validationMessage}`);
      setInvalidField(invalidControl.name);
      invalidControl.focus();
      invalidControl.scrollIntoView({ block: "center" });
      return;
    }
    const updatedAt = new Date().toISOString();
    const normalizedDraft = { ...draft, number: draft.number.trim(), vendorName: draft.vendorName.trim(), updatedAt };
    if (purchaseOrder?.status === "Issued") {
      const revisions = purchaseOrder.revisions.some((revision) => revision.revision === purchaseOrder.revision)
        ? purchaseOrder.revisions
        : [...purchaseOrder.revisions, {
            id: uid("po-revision"),
            revision: purchaseOrder.revision,
            finalizedAt: purchaseOrder.finalizedAt || purchaseOrder.updatedAt,
            subtotal: purchaseOrderSubtotal(purchaseOrder),
            snapshot: frozenPurchaseOrderSnapshot(purchaseOrder),
          }];
      onSave({
        ...normalizedDraft,
        revision: nextRevision,
        status: "Draft",
        finalizedAt: "",
        revisions,
      });
      return;
    }
    onSave(normalizedDraft);
  };
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onCancel}>
      <section className="modal-card purchase-order-modal" role="dialog" aria-modal="true" aria-labelledby="purchase-order-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow">SUBCONTRACTOR COMMITMENT</span><h2 id="purchase-order-title">{purchaseOrder ? `Edit PO ${purchaseOrder.number} · Revision ${purchaseOrder.revision}` : "Create purchase order"}</h2></div><button aria-label="Close" onClick={onCancel}>×</button></header>
        <form noValidate onSubmit={submit}>
          <div className="purchase-order-form">
            <div className="po-source-banner"><div><span>JOB</span><strong>{job.jobNumber} · {job.project}</strong></div>{!directJobOrder && quote ? <div><span>ACCEPTED QUOTE</span><strong>{quote.number} · Rev {quote.revision}</strong></div> : <div><span>DIRECT JOB PO</span><strong>Direct job PO</strong></div>}</div>
            {!purchaseOrder && combinableSourceLines.length > 1 && (
              <section className="po-combine-panel" aria-labelledby="po-combine-title">
                <div className="po-combine-heading">
                  <div><span className="eyebrow">SAME SUBCONTRACTOR</span><h3 id="po-combine-title">Combine quotes from {draft.vendorName || "this company"}</h3><p>Select the quotes that belong on this PO. Each quote stays visible as its own authorized line with its original quote number and actual amount.</p></div>
                  <button type="button" className="button secondary compact" onClick={draft.lines.length === combinableSourceLines.length ? useSourceLineOnly : selectAllSourceLines}>
                    {draft.lines.length === combinableSourceLines.length ? "Use this quote only" : `Combine all ${combinableSourceLines.length} quotes`}
                  </button>
                </div>
                <div className="po-combine-options">
                  {combinableSourceLines.map((line) => (
                    <label className="po-combine-option" key={line.id}>
                      <input type="checkbox" checked={draft.lines.some((item) => item.quoteLineId === line.id)} onChange={(event) => { selectSourceLine(line, event.target.checked); setError(""); }} />
                      <span><strong>{line.description || "Subcontractor work"}</strong><small>Quote #{line.vendorReference || "not entered"} · Actual amount {money(subcontractorActualDirectCost(line))}</small></span>
                    </label>
                  ))}
                </div>
              </section>
            )}
            {directJobOrder && <label className="field"><span>Saved supplier / subcontractor <small>Optional</small></span><select value={draft.vendorId ?? ""} onChange={(event) => {
              const vendor = state.vendors.find((item) => item.id === event.target.value);
              setDraft((current) => ({ ...current, vendorId: vendor?.id ?? null, ...(vendor ? { vendorName: vendor.name, vendorAddress: vendor.address?.trim() ?? "", vendorEmail: vendor.email ?? "" } : {}) }));
              setError("");
            }}><option value="">Enter supplier details below</option>{state.vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></label>}
            <div className="form-grid four-column">
              <label className="field"><span>JGC PO number <b>*</b></span><input name="po-number" readOnly={!purchaseOrder} autoFocus aria-invalid={Boolean(error && invalidField === "po-number")} aria-describedby={error && invalidField === "po-number" ? "po-validation-error" : undefined} value={draft.number} onChange={(event) => { update("number", event.target.value); setError(""); }} /></label>
              <label className="field"><span>PO date</span><input type="date" value={draft.issueDate} onChange={(event) => update("issueDate", event.target.value)} /></label>
              <div className="field po-lifecycle-field"><span>Status</span><strong>{lifecycleStatus}</strong></div>
              <label className="field"><span>Vendor quote #{draft.lines.length > 1 ? "s" : ""}</span><input value={draft.vendorQuoteNumber} onChange={(event) => update("vendorQuoteNumber", event.target.value)} placeholder="e.g. Q25-130" /></label>
              <label className="field two-wide"><span>Subcontractor company <b>*</b></span><input name="po-vendor" aria-invalid={Boolean(error && invalidField === "po-vendor")} aria-describedby={error && invalidField === "po-vendor" ? "po-validation-error" : undefined} value={draft.vendorName} onChange={(event) => { setDraft((current) => ({ ...current, vendorName: event.target.value, vendorId: null, vendorAddress: purchaseOrderVendorAddress(state.vendors, { vendorName: event.target.value, vendorId: null }) })); setError(""); }} /></label>
              <label className="field"><span>Contact</span><input autoComplete="off" value={draft.vendorContact} onChange={(event) => update("vendorContact", event.target.value)} /></label>
              <label className="field"><span>Email</span><input name="po-email" type="email" aria-invalid={Boolean(error && invalidField === "po-email")} aria-describedby={error && invalidField === "po-email" ? "po-validation-error" : undefined} value={draft.vendorEmail} onChange={(event) => { update("vendorEmail", event.target.value); setError(""); }} /></label>
              <label className="field full"><span>Subcontractor address</span><textarea rows={2} maxLength={1000} value={draft.vendorAddress ?? ""} onChange={(event) => update("vendorAddress", event.target.value)} /></label>
              <label className="field"><span>Phone</span><input value={formatPhoneNumber(draft.vendorPhone)} inputMode="numeric" autoComplete="off" maxLength={14} onChange={(event) => update("vendorPhone", formatPhoneNumber(event.target.value))} /></label>
              <label className="field"><span>Ship by</span><input value={draft.shipBy} onChange={(event) => update("shipBy", event.target.value)} /></label>
              <label className="field"><span>Ship via</span><input value={draft.shipVia} onChange={(event) => update("shipVia", event.target.value)} /></label>
              <label className="field"><span>F.O.B.</span><input value={draft.fob} onChange={(event) => update("fob", event.target.value)} /></label>
              <label className="field two-wide"><span>Ship to / job site</span><input value={draft.shipTo} onChange={(event) => update("shipTo", event.target.value)} /></label>
              <label className="field"><span>Authorized by</span><input value={draft.authorizedBy} onChange={(event) => update("authorizedBy", event.target.value)} /></label>
              <label className="field"><span>HST rate</span><div className="input-suffix"><ClearableNumberInput min="0" step="0.1" value={draft.taxRate * 100} onValueChange={(value) => update("taxRate", (value ?? 0) / 100)} /><span>%</span></div></label>
            </div>
            <div className="po-line-editor">
              <div className="po-line-heading"><div><span className="eyebrow">AUTHORIZED WORK</span><h3>{directJobOrder ? "Direct job PO" : draft.lines.length === 1 ? "Subcontractor quote line" : `${draft.lines.length} subcontractor quote lines`}</h3></div><span className="po-cost-rule">{directJobOrder ? "Enter the amount authorized for this work before tax. A vendor quote is optional." : "Uses actual subcontractor quotes - no JGC override or customer markup"}</span></div>
              <div className="po-authorized-lines">
                {draft.lines.map((line, index) => (
                  <article className="po-authorized-line" key={line.id}>
                    {draft.lines.length > 1 && <div className="po-authorized-line-label"><span>QUOTE LINE {index + 1}</span><strong>{line.sourceReference ? `#${line.sourceReference}` : "Quote number not entered"}</strong></div>}
                    <div className="po-line-grid">
                      <label className="field po-description"><span>Description</span><textarea name={`po-description-${line.id}`} aria-label="Description" aria-required="true" aria-invalid={Boolean(error && invalidField === `po-description-${line.id}`)} aria-describedby={!line.description.trim() ? `po-description-hint-${line.id}` : undefined} rows={3} value={line.description} placeholder="Describe the work authorized by this PO" onChange={(event) => { updateLine(line.id, { description: event.target.value }); setError(""); }} />{!line.description.trim() && <small id={`po-description-hint-${line.id}`} className="po-required-hint">Required: enter the work being authorized. The vendor quote number does not replace this description.</small>}</label>
                      <label className="field"><span>Qty</span><ClearableNumberInput min="0" step="0.01" value={line.quantity} onValueChange={(value) => { const quantity = value ?? 0; updateLine(line.id, { quantity, amount: Math.round(quantity * line.unitCost * 100) / 100 }); }} /></label>
                      <label className="field"><span>Unit</span><input value={line.unit} onChange={(event) => updateLine(line.id, { unit: event.target.value })} /></label>
                      <label className="field"><span>Unit cost</span><div className="input-prefix"><span>$</span><ClearableNumberInput min="0" step="0.01" value={line.unitCost} onValueChange={(value) => { const unitCost = value ?? 0; updateLine(line.id, { unitCost, amount: Math.round(line.quantity * unitCost * 100) / 100 }); }} /></div></label>
                      <label className="field"><span>{directJobOrder ? "PO amount (before tax)" : "Pre-tax amount"}</span><div className="input-prefix"><span>$</span><ClearableNumberInput name={`po-amount-${line.id}`} aria-invalid={Boolean(error && invalidField === `po-amount-${line.id}`)} aria-describedby={error && invalidField === `po-amount-${line.id}` ? "po-validation-error" : undefined} min="0" step="0.01" value={line.amount} onValueChange={(value) => { updateLine(line.id, { amount: value ?? 0, ...(directJobOrder && line.quantity > 0 ? { unitCost: (value ?? 0) / line.quantity } : {}) }); setError(""); }} /></div></label>
                      <label className="field po-reference"><span>Source quote #</span><input value={line.sourceReference} onChange={(event) => updateLineReference(line.id, event.target.value)} /></label>
                    </div>
                  </article>
                ))}
              </div>
              <div className="po-total-preview"><div><span>Subtotal</span><strong>{money(subtotal)}</strong></div><div><span>HST</span><strong>{money(hst)}</strong></div><div className="grand"><span>Total</span><strong>{money(subtotal + hst)}</strong></div></div>
            </div>
            <label className="field"><span>PO instructions / notes</span><textarea rows={3} value={draft.notes} onChange={(event) => update("notes", event.target.value)} /></label>
            {purchaseOrder && <div className="estimating-boundary-note"><strong>{revisionNoteTitle}</strong><p>{revisionNoteCopy}</p></div>}
          </div>
          <footer className="po-submit-footer">{error && <p id="po-validation-error" className="po-validation-error" role="alert">{error}</p>}<div className="po-submit-actions"><button type="button" className="button secondary" onClick={onCancel}>{purchaseOrder ? "Close" : "Cancel"}</button><button type="submit" className="button success" disabled={Boolean(purchaseOrder && !hasChanges)}>{saveButtonLabel}</button></div></footer>
        </form>
      </section>
    </div>
  );
}

function QuoteDeleteModal({ quote, linkedJob, onCancel, onConfirm }: { quote: Quote; linkedJob: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onCancel}>
      <section className="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="delete-quote-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><span className="eyebrow danger-eyebrow">DELETE QUOTE</span><h2 id="delete-quote-title">{linkedJob ? "This quote is protected" : "Delete this quote?"}</h2></div>
          <button aria-label="Cancel deletion" onClick={onCancel}>×</button>
        </header>
        <div className="confirm-content">
          <div className="confirm-line-name"><span>{quote.number}</span><strong>{quote.project || "Project not named"}</strong></div>
          <p>{linkedJob ? "This won quote is connected to its estimate follow-up record in Jobs, so it cannot be deleted from the quote list." : "This permanently removes the quote, its estimate lines, revision history and activity. This cannot be undone."}</p>
        </div>
        <footer className="confirm-actions">
          <button className="button secondary" onClick={onCancel}>{linkedJob ? "Close" : "Keep quote"}</button>
          {!linkedJob && <button className="button danger-solid" onClick={onConfirm}>Delete quote</button>}
        </footer>
      </section>
    </div>
  );
}

function QuoteFinishModal({ quote, warningCount, onCancel, onConfirm }: { quote: Quote; warningCount: number; onCancel: () => void; onConfirm: () => void }) {
  const changeNotice = isChangeNotice(quote);
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onCancel}>
      <section className="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="finish-quote-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><span className="eyebrow">FINISH {changeNotice ? "CHANGE PRICING" : "QUOTE"}</span><h2 id="finish-quote-title">Mark {quote.number} as {changeNotice ? "Ready" : "Finished"}?</h2></div>
          <button aria-label="Cancel" onClick={onCancel}>×</button>
        </header>
        <div className="confirm-content">
          <div className="confirm-line-name"><span>{changeNotice ? quote.changeTitle || "Change not named" : quote.project || "Project not named"}</span><strong>{warningCount} reviewed warning{warningCount === 1 ? "" : "s"}</strong></div>
          <p>This exact revision will be locked and read-only. {changeNotice ? "It can then be marked submitted, approved as a Change Order, rejected, or re-opened for another revision." : "If the customer requests a change, use Re-open quote to preserve these documents in History and create the next editable revision."}</p>
        </div>
        <footer className="confirm-actions">
          <button className="button secondary" onClick={onCancel}>Keep editing</button>
          <button className="button primary" onClick={onConfirm}>Finish {changeNotice ? "CCN pricing" : "quote"}</button>
        </footer>
      </section>
    </div>
  );
}

type PdfDownloadKind = "proposal" | "estimate" | "breakdown";

function defaultPdfFilenames(quote: Quote): Record<PdfDownloadKind, string> {
  const project = quote.changeTitle || quote.project || "Untitled";
  const revision = `Rev ${quote.revision}`;
  const documentNumber = quote.status === "Won" && quote.changeOrder ? quote.changeOrder.coNumber : quote.number;
  return {
    proposal: `${documentNumber} - ${revision} - ${project}.pdf`,
    estimate: `Estimate - ${quote.number} - ${revision} - ${project}.pdf`,
    breakdown: `Breakdown - ${quote.number} - ${revision} - ${project}.pdf`,
  };
}

function PdfDownloadMenu({ state, quote, onClose, onDone = onClose }: { state: AppState; quote: Quote; onClose: () => void; onDone?: () => void }) {
  const [filenames, setFilenames] = useState(() => defaultPdfFilenames(quote));
  const [downloading, setDownloading] = useState<PdfDownloadKind | null>(null);
  const [downloaded, setDownloaded] = useState<PdfDownloadKind | null>(null);
  const hasBreakdown = quote.lines.some((line) => line.costBuildUp);
  const changeNotice = isChangeNotice(quote);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !downloading) onClose();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [downloading, onClose]);

  const updateFilename = (kind: PdfDownloadKind, value: string) => {
    setFilenames((current) => ({ ...current, [kind]: value }));
    if (downloaded === kind) setDownloaded(null);
  };

  const download = async (kind: PdfDownloadKind) => {
    if (downloading || (kind === "breakdown" && !hasBreakdown)) return;
    setDownloading(kind);
    setDownloaded(null);
    const succeeded = kind === "proposal"
      ? await downloadCustomerProposal(state, quote, filenames.proposal)
      : kind === "estimate"
        ? await downloadEstimateOnly(state, quote, filenames.estimate)
        : await downloadBreakdownOnly(state, quote, filenames.breakdown);
    setDownloading(null);
    if (succeeded) setDownloaded(kind);
  };

  const rows: { kind: PdfDownloadKind; title: string; description: string; available: boolean }[] = [
    { kind: "proposal", title: changeNotice ? "Change Proposal PDF" : "Proposal PDF", description: "Customer-facing scope, price and acceptance page", available: true },
    { kind: "estimate", title: "Estimate PDF", description: "Internal estimate lines, costs, markup and totals", available: true },
    { kind: "breakdown", title: "Breakdown PDF", description: hasBreakdown ? "Internal built-up labour and material worksheets" : "Add a built-up estimate item to create this PDF", available: hasBreakdown },
  ];

  return (
    <div className="modal-layer pdf-download-layer" role="presentation" onMouseDown={() => { if (!downloading) onClose(); }}>
      <section className="modal-card pdf-download-menu" role="dialog" aria-modal="true" aria-labelledby="pdf-download-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><span className="eyebrow">{changeNotice ? "CHANGE NOTICE DOCUMENTS" : "QUOTE DOCUMENTS"}</span><h2 id="pdf-download-title">Download PDFs</h2></div>
          <button type="button" aria-label="Close PDF downloads" disabled={!!downloading} onClick={onClose}>×</button>
        </header>
        <div className="pdf-download-intro">
          <strong>Choose and save one PDF at a time.</strong>
          <p>This works reliably on phones and computers. You can change any filename before downloading.</p>
        </div>
        <div className="pdf-download-list">
          {rows.map((row) => (
            <section className={`pdf-download-row${row.available ? "" : " is-unavailable"}`} key={row.kind}>
              <div className="pdf-download-copy"><span aria-hidden="true">{row.kind === "proposal" ? "▤" : row.kind === "estimate" ? "▦" : "▥"}</span><div><h3>{row.title}</h3><p>{row.description}</p></div></div>
              <label className="field pdf-filename-field">
                <span>{row.title} filename</span>
                <input aria-label={`${row.title} filename`} value={filenames[row.kind]} disabled={!row.available || !!downloading} maxLength={140} spellCheck={false} onFocus={(event) => event.currentTarget.select()} onChange={(event) => updateFilename(row.kind, event.target.value)} />
              </label>
              <button type="button" className="button primary pdf-file-download-button" disabled={!row.available || !!downloading} onClick={() => void download(row.kind)}>
                {downloading === row.kind ? "Preparing…" : downloaded === row.kind ? "✓ Downloaded — download again" : `⇩ Download ${row.title.replace(" PDF", "")}`}
              </button>
            </section>
          ))}
        </div>
        <footer className="pdf-download-footer">
          <span role="status">{downloaded ? `${rows.find((row) => row.kind === downloaded)?.title} download started.` : `Your ${changeNotice ? "CCN" : "quote"} stays open while you save each file.`}</span>
          <button type="button" className="button secondary" disabled={!!downloading} onClick={onDone}>Done</button>
        </footer>
      </section>
    </div>
  );
}

function PdfFinishPrompt({ quote, onNo, onYes }: { quote: Quote; onNo: () => void; onYes: () => void }) {
  const changeNotice = isChangeNotice(quote);
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onNo}>
      <section className="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="pdf-finish-prompt-title" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div><span className="eyebrow">{changeNotice ? "CCN DOCUMENTS SAVED" : "QUOTE DOCUMENTS SAVED"}</span><h2 id="pdf-finish-prompt-title">Is this {changeNotice ? "CCN pricing" : "quote"} finished?</h2></div>
          <button type="button" aria-label={`Keep ${changeNotice ? "CCN" : "quote"} open`} onClick={onNo}>×</button>
        </header>
        <div className="confirm-content">
          <div className="confirm-line-name"><span>{quote.number}</span><strong>{changeNotice ? quote.changeTitle || "Change not named" : quote.project || "Project not named"}</strong></div>
          <p>Choose Yes to run the final checks and lock this revision. Choose No if you still need to make changes.</p>
        </div>
        <footer className="confirm-actions">
          <button type="button" className="button secondary" onClick={onNo}>No — keep editing</button>
          <button type="button" className="button primary" onClick={onYes}>Yes — finish {changeNotice ? "CCN" : "quote"}</button>
        </footer>
      </section>
    </div>
  );
}

function QuoteWorkspace({
  state,
  setState,
  quote,
  tab,
  setTab,
  onBack,
  onOpenJob,
  mutateQuote,
  duplicateQuote,
  createRevision,
  finalizeQuote,
  quoteNumberConfirmed,
  createJob,
  markLost,
  markChangeSubmitted,
  approveChange,
  rejectChange,
  cancelChange,
  removeQuote,
  expandedLineId,
  setExpandedLineId,
  catalogToAdd,
  setCatalogToAdd,
  onEditPurchaseOrder,
  onDownloadPurchaseOrder,
}: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  quote: Quote;
  tab: QuoteTab;
  setTab: (tab: QuoteTab) => void;
  onBack: () => void;
  onOpenJob: (jobId: string, tab?: JobTab) => void;
  mutateQuote: (id: string, updater: (quote: Quote) => Quote, activity?: { title: string; detail: string }) => void;
  duplicateQuote: (quote: Quote) => void;
  createRevision: (quote: Quote) => void;
  finalizeQuote: (quote: Quote) => void;
  quoteNumberConfirmed: boolean;
  createJob: (quote: Quote) => void;
  markLost: (quote: Quote) => void;
  markChangeSubmitted: (quote: Quote) => void;
  approveChange: (quote: Quote) => void;
  rejectChange: (quote: Quote) => void;
  cancelChange: (quote: Quote) => void;
  removeQuote: (quote: Quote) => void;
  expandedLineId: string | null;
  setExpandedLineId: (id: string | null) => void;
  catalogToAdd: string;
  setCatalogToAdd: (code: string) => void;
  onEditPurchaseOrder: (jobId: string, purchaseOrderId: string) => void;
  onDownloadPurchaseOrder: (jobId: string, purchaseOrderId: string) => void;
}) {
  const [revisionConfirmOpen, setRevisionConfirmOpen] = useState(false);
  const [pdfDownloadMenuOpen, setPdfDownloadMenuOpen] = useState(false);
  const [pdfFinishPromptOpen, setPdfFinishPromptOpen] = useState(false);
  const totals = quoteTotals(quote);
  const readiness = quoteReadiness(quote, state.vendors);
  const locked = quote.status !== "Draft";
  const changeNotice = isChangeNotice(quote);
  const linkedJob = state.jobs.find((job) => changeNotice ? job.id === quote.jobId : job.quoteId === quote.id) ?? null;
  const linkedPurchaseOrders = (linkedJob?.purchaseOrders ?? []).filter((purchaseOrder) => (purchaseOrder.sourceQuoteId ?? linkedJob?.quoteId) === quote.id);
  const tabs: { key: QuoteTab; label: string; badge?: number }[] = [
    { key: "details", label: "Details" },
    { key: "estimate", label: "Estimate", badge: quote.lines.length },
    { key: "breakdown", label: "Breakdown", badge: quote.lines.filter((line) => line.costBuildUp).length },
    { key: "review", label: "Review", badge: readiness.blockers.length + readiness.unresolvedWarnings.length },
    { key: "divisions", label: "Divisions", badge: divisionSummaries(quote).filter((division) => division.lineCount > 0).length },
    { key: "proposal", label: changeNotice ? "Change proposal" : "Proposal" },
    ...(linkedPurchaseOrders.length ? [{ key: "purchase-orders" as const, label: "POs", badge: linkedPurchaseOrders.length }] : []),
    { key: "history", label: "History", badge: quote.revisions.length + (quote.status === "Draft" ? 0 : 1) },
  ];

  const updateQuoteField = <K extends keyof Quote>(field: K, value: Quote[K]) => {
    mutateQuote(quote.id, (current) => current[field] === value ? current : { ...current, [field]: value, acknowledgedWarnings: {} });
  };

  return (
    <div className="quote-workspace">
      <div className="quote-topline">
        <button className="back-button" onClick={onBack}>{changeNotice ? "← Job changes" : "← All quotes"}</button>
        <div className="quote-identity">
          <div>
            <span className="eyebrow">{quoteNumberConfirmed ? `${quote.number} · REV ${quote.revision}` : "Saving quote number…"}</span>
            <h1>{changeNotice ? quote.changeTitle || "Untitled change" : quote.project || "Untitled quote"}</h1>
            <p>{changeNotice && linkedJob ? `Job ${linkedJob.jobNumber} · ` : ""}{clientName(state, quote.clientId)}{quote.site ? ` · ${quote.site}` : ""}</p>{quote.address?.trim() && <p className="quote-project-address">{quote.address}</p>}
          </div>
          <div className="identity-badges">{changeNotice ? <ChangeStatusPill quote={quote} /> : <StatusPill status={quoteDisplayStatus(quote)} />}{quote.status === "Draft" && <ReadinessPill quote={quote} vendors={state.vendors} />}</div>
        </div>
        <div className="quote-primary-actions">
          {!changeNotice && linkedJob && <button className="button primary" type="button" aria-label="Return to job" onClick={() => onOpenJob(linkedJob.id)}>← Return to job</button>}
          <button className="button secondary quote-package-download" disabled={!quoteNumberConfirmed} onClick={() => setPdfDownloadMenuOpen(true)}>⇩ Download PDFs</button>
          {quote.demo && <button className="button danger-ghost" onClick={() => removeQuote(quote)}>Delete demo</button>}
          {quote.status === "Draft" && <button className="button primary" disabled={!quoteNumberConfirmed} onClick={() => finalizeQuote(quote)}>{changeNotice ? "Finish CCN pricing" : "Finish quote"}</button>}
          {(quote.status === "Finished" || quote.status === "Won") && <button className="button secondary" onClick={() => setRevisionConfirmOpen(true)}>{changeNotice ? (quote.changeOrder ? "Revise CO" : "Re-open CCN") : "Re-open quote"}</button>}
          {!changeNotice && quote.status === "Finished" && <button className="button success" onClick={() => createJob(quote)}>Make into job</button>}
          {!changeNotice && quote.status === "Finished" && <button className="button danger-ghost" onClick={() => markLost(quote)}>Lost</button>}
          {changeNotice && quote.status === "Finished" && changeNoticeStatus(quote) !== "Submitted" && <button className="button secondary" onClick={() => markChangeSubmitted(quote)}>Mark submitted</button>}
          {changeNotice && quote.status === "Finished" && <button className="button success" onClick={() => approveChange(quote)}>{quote.changeOrder ? "Approve revision" : "Approve & create CO"}</button>}
          {changeNotice && quote.status === "Finished" && !quote.changeOrder && <button className="button danger-ghost" onClick={() => rejectChange(quote)}>Rejected</button>}
          {changeNotice && quote.status === "Draft" && !quote.changeOrder && <button className="button danger-ghost" onClick={() => cancelChange(quote)}>Cancel CCN</button>}
        </div>
      </div>

      {changeNotice && linkedJob && <div className="change-workspace-banner"><div><span>JOB CHANGE</span><strong>{linkedJob.jobNumber} · {linkedJob.project}</strong></div><div><span>REQUESTED BY</span><strong>{quote.changeRequestedBy || "Not recorded"}</strong></div><div><span>CUSTOMER REFERENCE</span><strong>{quote.reference || "Not recorded"}</strong></div>{quote.changeOrder && <div><span>CURRENT CHANGE ORDER</span><strong>{quote.changeOrder.coNumber} · {money(quote.changeOrder.approvedAmount)}</strong></div>}</div>}

      {locked && (
        <div className="locked-banner">
          <span>🔒</span>
          <div><strong>This {changeNotice ? changeStatusLabel(quote) : `${quote.status.toLowerCase()} quote`} is locked and read-only.</strong><p>{quote.status === "Finished" ? `Re-open it to preserve this Estimate, Breakdown and ${changeNotice ? "Change Proposal" : "Proposal"} in History before Revision ${quote.revision + 1} becomes editable.` : changeNotice ? "The approved Change Order and its pricing remain intact for job totals and audit history." : "The estimate used for the job or closed quote remains intact for history and audit reference."}</p></div>
        </div>
      )}

      <div className="quote-tabs" role="tablist" aria-label={changeNotice ? "Change Notice workflow" : "Quote workflow"}>
        {tabs.map((item, index) => (
          <button key={item.key} role="tab" aria-selected={tab === item.key} className={tab === item.key ? "active" : ""} onClick={() => setTab(item.key)}>
            <span className="tab-number">{index + 1}</span>{item.label}
            {!!item.badge && <span className={`tab-badge ${item.key === "review" ? (readiness.blockers.length ? "danger" : "warning") : "info"}`}>{item.badge}</span>}
          </button>
        ))}
      </div>

      <div className="quote-tab-content">
        {tab === "details" && <QuoteDetails state={state} setState={setState} quote={quote} locked={locked} updateField={updateQuoteField} />}
        {tab === "estimate" && (
          <EstimateBuilder
            state={state}
            quote={quote}
            locked={locked}
            mutateQuote={mutateQuote}
            expandedLineId={expandedLineId}
            setExpandedLineId={setExpandedLineId}
            catalogToAdd={catalogToAdd}
            setCatalogToAdd={setCatalogToAdd}
          />
        )}
        {tab === "breakdown" && <QuoteBreakdown state={state} quote={quote} />}
        {tab === "review" && <QuoteReview state={state} quote={quote} locked={locked} mutateQuote={mutateQuote} setTab={setTab} finalizeQuote={finalizeQuote} quoteNumberConfirmed={quoteNumberConfirmed} duplicateQuote={duplicateQuote} />}
        {tab === "divisions" && <QuoteDivisions quote={quote} />}
        {tab === "proposal" && <QuoteProposal state={state} quote={quote} quoteNumberConfirmed={quoteNumberConfirmed} />}
        {tab === "purchase-orders" && linkedJob && <QuotePurchaseOrders state={state} quote={quote} job={linkedJob} onEditPurchaseOrder={onEditPurchaseOrder} onDownloadPurchaseOrder={onDownloadPurchaseOrder} />}
        {tab === "history" && <QuoteHistory state={state} quote={quote} />}
      </div>

      {tab !== "proposal" && tab !== "purchase-orders" && (
        <div className="sticky-quote-summary">
          <div><span>Direct cost</span><strong>{money(totals.directCost)}</strong></div>
          <div><span>Quote price</span><strong>{money(totals.subtotal)}</strong></div>
          <div className={totals.margin < quote.targetMargin ? "metric-alert" : ""}><span>Gross margin</span><strong>{percent(totals.margin)}</strong></div>
          <div><span>Total with {quote.taxName}</span><strong>{money(totals.total)}</strong></div>
        </div>
      )}

      {revisionConfirmOpen && (
        <div className="modal-layer" role="presentation" onMouseDown={() => setRevisionConfirmOpen(false)}>
          <section className="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="create-revision-title" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><span className="eyebrow">{quote.status === "Won" ? "PRESERVE THE ACCEPTED VERSION" : "PRESERVE THE FINISHED VERSION"}</span><h2 id="create-revision-title">Re-open as Revision {quote.revision + 1}?</h2></div>
              <button aria-label="Close" onClick={() => setRevisionConfirmOpen(false)}>×</button>
            </header>
            <div className="confirm-content">
              <div className="revision-confirm-summary"><span>{quote.status === "Won" ? "Accepted version" : "Finished version"}</span><strong>{quote.number} · Revision {quote.revision}</strong></div>
              <p>The {quote.status === "Won" ? "accepted" : "finished"} Estimate, Breakdown and Proposal will be {quote.status === "Won" ? "preserved" : "frozen"} in History. Revision {quote.revision + 1} will be an editable copy where you can add, remove or change estimate items and proposal wording.</p>
            </div>
            <footer className="confirm-actions">
              <button className="button secondary" onClick={() => setRevisionConfirmOpen(false)}>Keep locked</button>
              <button className="button primary" onClick={() => { setRevisionConfirmOpen(false); createRevision(quote); }}>Create Revision {quote.revision + 1}</button>
            </footer>
          </section>
        </div>
      )}
      {pdfDownloadMenuOpen && quoteNumberConfirmed && (
        <PdfDownloadMenu
          state={state}
          quote={quote}
          onClose={() => setPdfDownloadMenuOpen(false)}
          onDone={() => {
            setPdfDownloadMenuOpen(false);
            if (quote.status === "Draft") setPdfFinishPromptOpen(true);
          }}
        />
      )}
      {pdfFinishPromptOpen && quote.status === "Draft" && (
        <PdfFinishPrompt
          quote={quote}
          onNo={() => setPdfFinishPromptOpen(false)}
          onYes={() => {
            setPdfFinishPromptOpen(false);
            finalizeQuote(quote);
          }}
        />
      )}
    </div>
  );
}

function QuoteDetails({ state, setState, quote, locked, updateField }: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  quote: Quote;
  locked: boolean;
  updateField: <K extends keyof Quote>(field: K, value: Quote[K]) => void;
}) {
  const selectedClient = state.clients.find((client) => client.id === quote.clientId);
  const clientContacts = selectedClient?.contacts ?? [];
  const [clientQuickAdd, setClientQuickAdd] = useState<QuoteClientQuickAddState | null>(null);
  const breakdownCategories = selectedProposalCostBreakdownCategories(quote);
  const breakdownLineOptions = proposalCostBreakdownLineOptions(state, quote);
  const breakdownLineIds = selectedProposalCostBreakdownLineIds(quote);
  const toggleBreakdownCategory = (category: ProposalCostBreakdownCategory, checked: boolean) => {
    const selected = new Set(breakdownCategories);
    if (checked) selected.add(category);
    else selected.delete(category);
    updateField("proposalBreakdownCategories", defaultProposalCostBreakdownCategories.filter((candidate) => selected.has(candidate)));
  };
  const toggleBreakdownLine = (lineId: string, checked: boolean) => {
    const selected = new Set(breakdownLineIds);
    if (checked) selected.add(lineId);
    else selected.delete(lineId);
    updateField("proposalBreakdownLineIds", breakdownLineOptions.map((option) => option.id).filter((candidate) => selected.has(candidate)));
  };
  const openClientQuickAdd = (mode: QuoteClientQuickAddMode, typedValue: string) => {
    const cleanValue = typedValue.trim();
    if (mode !== "client" && !selectedClient) return;
    setClientQuickAdd({
      mode,
      clientName: mode === "client" ? cleanValue : selectedClient?.name ?? "",
      siteName: mode === "site" ? cleanValue : quote.site,
      address: mode === "site" ? quote.address ?? "" : quote.address ?? "",
      attentionName: mode === "attention" ? cleanValue : quote.proposalAttention ?? "",
    });
  };
  return (
    <Fragment>
    <div className="content-grid details-grid-layout">
      <section className="panel form-panel">
        <div className="panel-heading"><div><span className="eyebrow">{isChangeNotice(quote) ? "CHANGE NOTICE SETUP" : "QUOTE SETUP"}</span><h2>{isChangeNotice(quote) ? "Change and job details" : "Client and project"}</h2></div><span className="step-chip">Step 1 of 7</span></div>
        <div className="form-grid two-column">
          {isChangeNotice(quote) && <>
            <label className="field full"><span>Change title <b>*</b></span><input value={quote.changeTitle ?? ""} disabled={locked} onChange={(event) => updateField("changeTitle", event.target.value)} placeholder="What is changing?" /></label>
            <label className="field"><span>Requested by</span><input value={quote.changeRequestedBy ?? ""} disabled={locked} onChange={(event) => updateField("changeRequestedBy", event.target.value)} /></label>
            <label className="field"><span>Customer / RFP reference</span><input value={quote.reference} disabled={locked} onChange={(event) => updateField("reference", event.target.value)} /></label>
            <label className="field"><span>Date requested</span><input type="date" value={quote.changeRequestedDate ?? ""} disabled={locked} onChange={(event) => updateField("changeRequestedDate", event.target.value)} /></label>
            <label className="field"><span>Pricing due</span><input type="date" value={quote.changeDueDate ?? ""} disabled={locked} onChange={(event) => updateField("changeDueDate", event.target.value)} /></label>
            <div className="field full change-details-divider"><strong>Inherited job information</strong><small>Client, site and project details came from the accepted quote and stay with this change.</small></div>
          </>}
          <label className="field"><span>Client <b>*</b></span><SearchablePicker value={selectedClient?.name ?? ""} options={alphabeticalByName(state.clients).map((client) => ({ id: client.id, label: client.name, detail: `${client.sites.length} site${client.sites.length === 1 ? "" : "s"}` }))} disabled={locked} placeholder="Search clients" ariaLabel="Client" onSelect={(option) => { updateField("clientId", option.id); updateField("site", ""); updateField("address", ""); updateField("proposalAttention", ""); updateField("proposalAttentionContactId", ""); }} onAdd={(value) => openClientQuickAdd("client", value)} addLabel="Add new Client" /></label>
          <label className="field"><span>Attention <em>Saved under this client</em></span><SearchablePicker value={quote.proposalAttention ?? ""} options={clientContacts.map((contact) => ({ id: contact.id, label: contact.name, detail: [contact.role, contact.email, phoneWithExtension(contact.phone, contact.extension)].filter(Boolean).join(" · ") }))} disabled={locked || !selectedClient} placeholder={selectedClient ? "Search or add an attention contact" : "Select a client first"} ariaLabel="Attention contact" allowCustom onChange={(value) => { updateField("proposalAttention", value); updateField("proposalAttentionContactId", ""); }} onSelect={(option) => { updateField("proposalAttentionContactId", option.id); updateField("proposalAttention", option.label); }} onAdd={(value) => openClientQuickAdd("attention", value)} addLabel="Add new attention" /></label>
          <label className="field">
            <span>Site name <em>Search saved sites or add a new one</em></span>
            <SearchablePicker value={quote.site} options={(selectedClient?.sites ?? []).map((site) => ({ id: site.id, label: site.label, detail: site.address }))} disabled={locked || !quote.clientId} placeholder={quote.clientId ? "Search saved sites" : "Select a client first"} ariaLabel="Site name" allowCustom onChange={(value) => { updateField("site", value); const saved = selectedClient?.sites.find((site) => site.label.trim().toLocaleLowerCase() === value.trim().toLocaleLowerCase()); updateField("address", saved?.address ?? ""); }} onSelect={(option) => { const site = selectedClient?.sites.find((candidate) => candidate.id === option.id); updateField("site", option.label); updateField("address", site?.address ?? ""); }} onAdd={(value) => openClientQuickAdd("site", value)} addLabel="Add new site" />
            {!locked && quote.clientId && <small>New sites and addresses are saved to this client right away.</small>}
          </label>
          <label className="field"><span>Address</span><input value={quote.address ?? ""} disabled={locked} onChange={(event) => updateField("address", event.target.value)} placeholder="Project street address (optional)" /></label>
          <label className="field full"><span>Project name <b>*</b></span><input value={quote.project} disabled={locked} onChange={(event) => updateField("project", event.target.value)} placeholder="e.g. Office renovation — Phase 1" /></label>
          {!isChangeNotice(quote) && <label className="field"><span>Customer / RFP reference</span><input value={quote.reference} disabled={locked} onChange={(event) => updateField("reference", event.target.value)} /></label>}
          <label className="field"><span>Prepared by</span><input value={quote.preparedBy} disabled={locked} onChange={(event) => updateField("preparedBy", event.target.value)} /></label>
          <label className="field"><span>{isChangeNotice(quote) ? "CCN date" : "Quote date"}</span><input type="date" value={quote.quoteDate} disabled={locked} onChange={(event) => updateField("quoteDate", event.target.value)} /></label>
          <label className="field"><span>Valid until</span><input type="date" value={quote.validUntil} disabled={locked} onChange={(event) => updateField("validUntil", event.target.value)} /></label>
          <label className="field"><span>Customer document</span><select value={quote.customerQuoteType ?? "Proposal Quote"} disabled={locked} onChange={(event) => updateField("customerQuoteType", event.target.value as Quote["customerQuoteType"])}><option>Proposal Quote</option><option>Budget Quote</option></select></label>
          <label className="field"><span>Deposit</span><div className="input-suffix"><ClearableNumberInput min="0" max="100" step="1" value={quote.depositPercent * 100} disabled={locked} normalizeValue={(value) => Math.min(100, Math.max(0, value))} onValueChange={(value) => updateField("depositPercent", (value ?? 0) / 100)} /><span>%</span></div></label>
        </div>
      </section>

      <aside className="panel pricing-controls">
        <div className="panel-heading"><div><span className="eyebrow">PRICING CONTROLS</span><h2>Defaults</h2></div></div>
        <div className="control-row range-control"><span><strong>Project markup</strong><small>Applied unless a line overrides it</small></span><div><input aria-label="Project markup slider" type="range" min="0" max="100" step="1" value={Math.round(quote.defaultMarkup * 100)} disabled={locked} style={{ "--range-fill": `${Math.round(quote.defaultMarkup * 100)}%` } as React.CSSProperties} onChange={(event) => updateField("defaultMarkup", Number(event.target.value) / 100)} /><div className="range-percent-entry"><ClearableNumberInput aria-label="Project markup percentage" inputMode="numeric" min="0" max="100" step="1" value={Math.round(quote.defaultMarkup * 100)} disabled={locked} normalizeValue={(value) => Math.min(100, Math.max(0, Math.round(value)))} formatEditedValue={String} onValueChange={(value) => updateField("defaultMarkup", (value ?? 0) / 100)} /><span>%</span></div></div></div>
        <div className="control-row range-control"><span><strong>Target margin</strong><small>Creates a warning below target</small></span><div><input aria-label="Target margin slider" type="range" min="0" max="60" step="1" value={Math.round(quote.targetMargin * 100)} disabled={locked} style={{ "--range-fill": `${Math.min(100, Math.round(quote.targetMargin * 100) / 0.6)}%` } as React.CSSProperties} onChange={(event) => updateField("targetMargin", Number(event.target.value) / 100)} /><div className="range-percent-entry"><ClearableNumberInput aria-label="Target margin percentage" inputMode="numeric" min="0" max="60" step="1" value={Math.round(quote.targetMargin * 100)} disabled={locked} normalizeValue={(value) => Math.min(60, Math.max(0, Math.round(value)))} formatEditedValue={String} onValueChange={(value) => updateField("targetMargin", (value ?? 0) / 100)} /><span>%</span></div></div></div>
        <div className="control-row fixed-tax-row"><span><strong>HST</strong><small>Always shown as extra on the customer proposal</small></span><strong>Extra</strong></div>
      </aside>

      <section className="panel form-panel full-span">
        <div className="panel-heading"><div><span className="eyebrow">SCOPE FOUNDATION</span><h2>What are we pricing?</h2></div><span className="client-safe-chip">Customer-facing</span></div>
        <div className="form-grid two-column">
          <div className="field full"><span id="proposal-scope-label">Proposal Scope Lines <em>Press Enter for the next numbered item</em></span><NumberedScopeEditor value={quote.proposalScope ?? ""} disabled={locked} pinnedLastLine={quote.proposalClosingScopeRemoved ? undefined : defaultClosingProposalScopeLine} onChange={(value) => updateField("proposalScope", value)} onDeletePinnedLine={(value) => { updateField("proposalClosingScopeRemoved", true); updateField("proposalScope", value); }} /></div>
          <div className="field full"><span>Proposal Notes <em>One item per line</em></span><ProposalRichEditor label="Proposal Notes" rows={4} value={quote.proposalNotes ?? ""} disabled={locked} onChange={(value) => updateField("proposalNotes", value)} placeholder="Access, working hours, permits and project assumptions." /></div>
          <div className="field"><span>Inclusions</span><ProposalRichEditor label="Inclusions" rows={5} value={quote.inclusions} disabled={locked} onChange={(value) => updateField("inclusions", value)} placeholder="What the price includes" /></div>
          <div className="field"><span>Exclusions</span><ProposalRichEditor label="Exclusions" rows={5} value={quote.exclusions} disabled={locked} onChange={(value) => updateField("exclusions", value)} placeholder="What is specifically excluded" /></div>
          <div className="field"><span>Proposal terms</span><ProposalRichEditor label="Proposal terms" rows={4} value={quote.terms} disabled={locked} onChange={(value) => updateField("terms", value)} /></div>
          <label className="field internal-field"><span>Internal notes <em>Not shown to customer</em></span><textarea rows={4} value={quote.internalNotes} disabled={locked} onChange={(event) => updateField("internalNotes", event.target.value)} /></label>
        </div>
      </section>

      <section className="panel form-panel full-span">
        <div className="panel-heading"><div><span className="eyebrow">CUSTOMER PRICING</span><h2>Optional cost breakdown</h2></div><span className="client-safe-chip">Lump sum remains standard</span></div>
        <div className="proposal-breakdown-controls">
          <label className="check-field proposal-breakdown-master"><input type="checkbox" checked={quote.proposalShowCostBreakdown ?? false} disabled={locked} onChange={(event) => updateField("proposalShowCostBreakdown", event.target.checked)} /><span><strong>Show cost breakdown on proposal</strong><small>Choose category totals, individual estimate lines, or both.</small></span></label>
          {quote.proposalShowCostBreakdown && <div className="proposal-breakdown-options">
            <div className="proposal-breakdown-option-heading"><div><strong>Select the category totals to show</strong><small>Selected individual lines are removed from these totals so nothing is counted twice.</small></div><span>Customer-facing</span></div>
            <div className="proposal-breakdown-category-grid">
              <label className="check-field"><input type="checkbox" checked={breakdownCategories.includes("labour")} disabled={locked} onChange={(event) => toggleBreakdownCategory("labour", event.target.checked)} /><span><strong>Labour</strong><small>Marked-up labour selling price</small></span></label>
              <label className="check-field"><input type="checkbox" checked={breakdownCategories.includes("materials")} disabled={locked} onChange={(event) => toggleBreakdownCategory("materials", event.target.checked)} /><span><strong>Materials</strong><small>Marked-up material selling price</small></span></label>
              <label className="check-field"><input type="checkbox" checked={breakdownCategories.includes("subcontractors")} disabled={locked} onChange={(event) => toggleBreakdownCategory("subcontractors", event.target.checked)} /><span><strong>Subcontractors</strong><small>One combined marked-up price for all unselected subcontractor lines</small></span></label>
            </div>
            <div className="proposal-breakdown-option-heading proposal-breakdown-line-heading"><div><strong>Select individual estimate lines to show</strong><small>Each selected line shows its selling price. Choose whether to include the manually entered quote description for Vendor/Sub lines.</small></div><span>{breakdownLineOptions.length} line{breakdownLineOptions.length === 1 ? "" : "s"}</span></div>
            {breakdownLineOptions.length ? <div className="proposal-breakdown-line-list">
              {breakdownLineOptions.map((option) => <div key={option.id} className="proposal-breakdown-line-option" role="group" aria-label={`${option.label} breakdown choices`}><label className="check-field proposal-breakdown-line-choice"><input type="checkbox" checked={breakdownLineIds.includes(option.id)} disabled={locked} onChange={(event) => toggleBreakdownLine(option.id, event.target.checked)} /><span><strong>{option.label}</strong><small>{money(option.amount)} selling price · {option.costType}</small></span></label>{option.costType === "Sub / Vendor" && <label className="check-field proposal-description-choice"><input type="checkbox" aria-label="Include Quote Description" checked={quote.proposalBreakdownDescriptionLineIds?.includes(option.id) ?? false} disabled={locked || !breakdownLineIds.includes(option.id)} onChange={(event) => { const selected = new Set(quote.proposalBreakdownDescriptionLineIds ?? []); if (event.target.checked) selected.add(option.id); else selected.delete(option.id); updateField("proposalBreakdownDescriptionLineIds", [...selected]); }} /><span><strong>Include Quote Description</strong><small>{option.quoteDescription || "Quote description is blank. Enter it on the Estimate tab."}</small></span></label>}</div>)}
            </div> : <p className="proposal-breakdown-empty-warning">Add an included estimate line before selecting individual proposal breakdown items.</p>}
            {!breakdownCategories.length && !breakdownLineIds.length && <p className="proposal-breakdown-empty-warning">Select at least one category or estimate line. The unselected balance will remain under General Conditions/Coordination and Markup.</p>}
          </div>}
        </div>
      </section>
    </div>
    {clientQuickAdd && (
      <QuoteClientQuickAddModal
        draft={clientQuickAdd}
        quote={quote}
        selectedClient={selectedClient ?? null}
        onClose={() => setClientQuickAdd(null)}
        setState={setState}
      />
    )}
    </Fragment>
  );
}

function QuoteClientQuickAddModal({ draft, quote, selectedClient, setState, onClose }: {
  draft: QuoteClientQuickAddState;
  quote: Quote;
  selectedClient: Client | null;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  onClose: () => void;
}) {
  const [error, setError] = useState("");
  const existingClientName = selectedClient?.name ?? "";
  const title = draft.mode === "client" ? "Add new client" : draft.mode === "site" ? "Add site" : "Add attention";
  const normalize = (value: string) => value.trim().toLocaleLowerCase("en-CA");

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    const clientName = String(form.get("clientName") || "").trim();
    const siteName = String(form.get("siteName") || "").trim();
    const address = String(form.get("address") || "").trim();
    const attentionName = String(form.get("attentionName") || "").trim();
    const contactRole = String(form.get("contactRole") || "").trim();
    const contactEmail = String(form.get("email") || "").trim();
    const contactPhone = formatPhoneNumber(String(form.get("phone") || ""));
    const contactExtension = formatPhoneExtension(String(form.get("extension") || ""));
    if (!clientName) {
      setError("Client name is required.");
      return;
    }
    if (draft.mode !== "client" && !selectedClient) {
      setError("Select a client first.");
      return;
    }

    setState((current) => {
      const currentSelectedClient = selectedClient ? current.clients.find((client) => client.id === selectedClient.id) : null;
      const matchingClient = current.clients.find((client) => normalize(client.name) === normalize(clientName));
      const targetClient = draft.mode === "client" ? matchingClient : currentSelectedClient;
      const clientId = targetClient?.id ?? uid("client");
      let savedContactId = "";

      const upsertSites = (sites: Client["sites"]) => {
        if (!siteName) return sites;
        const existingSite = sites.find((site) => normalize(site.label) === normalize(siteName));
        if (existingSite) {
          return sites.map((site) => site.id === existingSite.id ? { ...site, label: site.label || siteName, address: address || site.address } : site);
        }
        return [...sites, { id: uid("site"), label: siteName, address }];
      };

      const upsertContacts = (contacts: ClientContact[]) => {
        if (!attentionName) return contacts;
        const existingContact = contacts.find((contact) => normalize(contact.name) === normalize(attentionName));
        if (existingContact) {
          savedContactId = existingContact.id;
          return contacts.map((contact) => contact.id === existingContact.id ? {
            ...contact,
            name: contact.name || attentionName,
            role: contactRole || contact.role,
            email: contactEmail || contact.email,
            phone: contactPhone || contact.phone,
            extension: contactExtension || contact.extension,
          } : contact);
        }
        savedContactId = uid("client-contact");
        return [...contacts, { id: savedContactId, name: attentionName, role: contactRole, email: contactEmail, phone: contactPhone, extension: contactExtension }];
      };

      const nextClient: Client = targetClient
        ? {
            ...targetClient,
            name: targetClient.name || clientName,
            contact: targetClient.contact || attentionName,
            email: targetClient.email || contactEmail,
            phone: targetClient.phone || contactPhone,
            sites: upsertSites(targetClient.sites),
            contacts: upsertContacts(targetClient.contacts ?? []),
          }
        : {
            id: clientId,
            name: clientName,
            contact: attentionName,
            email: contactEmail,
            phone: contactPhone,
            sites: siteName ? [{ id: uid("site"), label: siteName, address }] : [],
            contacts: attentionName ? [{ id: savedContactId || uid("client-contact"), name: attentionName, role: contactRole, email: contactEmail, phone: contactPhone, extension: contactExtension }] : [],
            notes: "",
          };

      if (!targetClient && attentionName && !savedContactId) {
        savedContactId = nextClient.contacts?.[0]?.id ?? "";
      }

      const quoteUpdates: Partial<Quote> = { clientId };
      if (draft.mode === "client" && !siteName) {
        quoteUpdates.site = "";
        quoteUpdates.address = "";
      }
      if (siteName) {
        quoteUpdates.site = siteName;
        quoteUpdates.address = address;
      }
      if (draft.mode === "client" && !attentionName) {
        quoteUpdates.proposalAttention = "";
        quoteUpdates.proposalAttentionContactId = "";
      }
      if (attentionName) {
        quoteUpdates.proposalAttention = attentionName;
        quoteUpdates.proposalAttentionContactId = savedContactId;
      }

      return {
        ...current,
        clients: targetClient
          ? current.clients.map((client) => client.id === targetClient.id ? nextClient : client)
          : [nextClient, ...current.clients],
        quotes: current.quotes.map((item) => item.id === quote.id && item.status === "Draft" ? { ...item, ...quoteUpdates, updatedAt: new Date().toISOString() } : item),
      };
    });
    onClose();
  };

  return (
    <div className="modal-layer" role="presentation" onMouseDown={onClose}>
      <section className="modal-card quote-client-modal" role="dialog" aria-modal="true" aria-labelledby="quote-client-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow">QUOTE SETUP</span><h2 id="quote-client-modal-title">{title}</h2></div><button aria-label="Close" onClick={onClose}>×</button></header>
        <form onSubmit={handleSubmit}>
          <div className="form-grid two-column">
            <label className="field full"><span>Client name <b>*</b></span><input name="clientName" autoFocus={draft.mode === "client"} required readOnly={draft.mode !== "client"} defaultValue={draft.mode === "client" ? draft.clientName : existingClientName} autoComplete="off" /></label>
            <label className="field"><span>Attention name</span><input name="attentionName" autoFocus={draft.mode === "attention"} defaultValue={draft.attentionName} autoComplete="off" /></label>
            <label className="field"><span>Role / department</span><input name="contactRole" autoComplete="off" /></label>
            <label className="field"><span>Phone</span><input name="phone" inputMode="numeric" autoComplete="tel" maxLength={14} onInput={(event) => { event.currentTarget.value = formatPhoneNumber(event.currentTarget.value); }} /></label>
            <label className="field"><span>Extension</span><input name="extension" inputMode="numeric" autoComplete="off" placeholder="Ext." onInput={(event) => { event.currentTarget.value = formatPhoneExtension(event.currentTarget.value); }} /></label>
            <label className="field full"><span>Email</span><input name="email" type="email" autoComplete="off" /></label>
            <label className="field"><span>Site name</span><input name="siteName" autoFocus={draft.mode === "site"} defaultValue={draft.siteName} autoComplete="off" /></label>
            <label className="field"><span>Address</span><input name="address" defaultValue={draft.address} autoComplete="off" /></label>
          </div>
          {error && <p className="modal-error">{error}</p>}
          <footer><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button type="submit" className="button primary">Save</button></footer>
        </form>
      </section>
    </div>
  );
}

function EstimateBuilder({ state, quote, locked, mutateQuote, expandedLineId, setExpandedLineId, catalogToAdd, setCatalogToAdd }: {
  state: AppState;
  quote: Quote;
  locked: boolean;
  mutateQuote: (id: string, updater: (quote: Quote) => Quote, activity?: { title: string; detail: string }) => void;
  expandedLineId: string | null;
  setExpandedLineId: (id: string | null) => void;
  catalogToAdd: string;
  setCatalogToAdd: (value: string) => void;
}) {
  const isPhone = useIsPhone();
  const [pendingDeleteLineId, setPendingDeleteLineId] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogPickerOpen, setCatalogPickerOpen] = useState(false);
  const [supplierCatalogMatches, setSupplierCatalogMatches] = useState<SupplierCatalogItemRecord[]>([]);
  const [supplierSearchLoading, setSupplierSearchLoading] = useState(false);
  const [directCostDrafts, setDirectCostDrafts] = useState<Record<string, string>>({});
  const [lineMarkupDrafts, setLineMarkupDrafts] = useState<Record<string, number | null>>({});
  const totals = quoteTotals(quote);
  const appliedItems = state.priceBook.filter((item) => item.active);
  const normalizedCatalogSearch = catalogSearch.trim().toLocaleLowerCase();
  const visibleSupplierCatalogMatches = normalizedCatalogSearch.length >= 2 ? supplierCatalogMatches : [];
  const catalogMatches = appliedItems
    .filter((item) => !normalizedCatalogSearch || `${item.name} ${item.category} ${item.costType} ${item.unit} ${item.recommendedUse}`.toLocaleLowerCase().includes(normalizedCatalogSearch))
    .sort((left, right) => left.name.localeCompare(right.name))
    .slice(0, 12);
  const displayedLines = quote.lines
    .map((line, originalIndex) => ({ line, originalIndex }))
    .sort((left, right) => {
      const costTypeDifference = estimateCostTypeOrder.indexOf(left.line.costType) - estimateCostTypeOrder.indexOf(right.line.costType);
      return costTypeDifference || left.originalIndex - right.originalIndex;
    });
  useEffect(() => {
    const query = catalogSearch.trim();
    if (query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSupplierSearchLoading(true);
      fetch(`/api/supplier-catalog?q=${encodeURIComponent(query)}&limit=12`, { cache: "no-store", signal: controller.signal })
        .then((response) => response.ok ? response.json() as Promise<SupplierCatalogSearchResponse> : Promise.reject(new Error("Supplier search unavailable")))
        .then((result) => { setSupplierCatalogMatches(result.items); setSupplierSearchLoading(false); })
        .catch((error) => { if (error instanceof DOMException && error.name === "AbortError") return; setSupplierCatalogMatches([]); setSupplierSearchLoading(false); });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [catalogSearch]);
  const pendingDeleteLine = pendingDeleteLineId
    ? quote.lines.find((line) => line.id === pendingDeleteLineId) ?? null
    : null;
  const revealNewLine = (lineId: string) => {
    const initiatingControl = document.activeElement;
    setExpandedLineId(lineId);
    window.setTimeout(() => {
      const row = document.getElementById(`estimate-line-${lineId}`);
      row?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => {
        // Do not move typing back to the description after the user chooses another field.
        if (!row?.isConnected || (document.activeElement !== initiatingControl && document.activeElement !== document.body)) return;
        row.querySelector<HTMLInputElement>("input.description-input, .saved-data-picker input")?.focus({ preventScroll: true });
      }, 260);
    }, 40);
  };
  const updateLine = (lineId: string, patch: Partial<QuoteLine>) => {
    const replacesLegacyPriceOverride = ["quantity", "projectCost", "catalogCost", "markupOverride", "costBuildUp", "vendorActualCost", "vendorOverrideCost"]
      .some((field) => Object.prototype.hasOwnProperty.call(patch, field));
    mutateQuote(quote.id, (current) => ({
      ...current,
      acknowledgedWarnings: {},
      lines: current.lines.map((line) => (line.id === lineId
        ? { ...line, ...patch, ...(replacesLegacyPriceOverride ? { priceOverride: null } : {}) }
        : line)),
    }));
  };
  const directCostInputValue = (line: QuoteLine, buildUpTotal: number) => {
    if (line.costBuildUp) return buildUpTotal;
    if (Object.prototype.hasOwnProperty.call(directCostDrafts, line.id)) return directCostDrafts[line.id];
    if (line.costType === "Sub / Vendor") return effectiveUnitCost(line) || "";
    if (line.projectCost === 0 && line.catalogCost !== null) return "";
    return line.projectCost ?? line.catalogCost ?? "";
  };
  const startDirectCostEdit = (line: QuoteLine) => {
    setDirectCostDrafts((current) => ({
      ...current,
      [line.id]: line.costType === "Sub / Vendor"
        ? String(effectiveUnitCost(line) || "")
        : line.projectCost === 0 && line.catalogCost !== null
        ? ""
        : String(line.projectCost ?? line.catalogCost ?? ""),
    }));
  };
  const directCostPatch = (line: QuoteLine, value: string): Partial<QuoteLine> => {
    const parsed = value === "" ? null : Math.max(0, Number(value));
    if (line.costType !== "Sub / Vendor") return { projectCost: parsed ?? 0 };
    if (line.vendorOverrideCost !== null && line.vendorOverrideCost !== undefined) return { vendorOverrideCost: parsed };
    return { vendorActualCost: parsed, projectCost: parsed };
  };
  const changeDirectCost = (line: QuoteLine, value: string) => {
    setDirectCostDrafts((current) => ({ ...current, [line.id]: value }));
    updateLine(line.id, directCostPatch(line, value));
  };
  const finishDirectCostEdit = (line: QuoteLine, value: string) => {
    updateLine(line.id, directCostPatch(line, value));
    setDirectCostDrafts((current) => {
      const next = { ...current };
      delete next[line.id];
      return next;
    });
  };
  const updateLineVendor = (line: QuoteLine, typedName: string) => {
    const subcontractorName = typedName.trim();
    const matchedVendor = activeSubcontractors(state.vendors).find((vendor) => vendor.name.trim().toLowerCase() === subcontractorName.toLowerCase());
    updateLine(line.id, {
      vendorId: matchedVendor?.id ?? null,
      vendorName: matchedVendor ? "" : typedName,
    });
  };
  const applyCatalog = (lineId: string, code: string) => {
    if (!code) {
      updateLine(lineId, { priceBookCode: null, priceSourceSnapshot: undefined, costBuildUp: undefined, catalogCost: null, projectCost: null, liveQuote: false, confidence: "Project-specific", low: null, high: null, sourceNote: "" });
      return;
    }
    const item = state.priceBook.find((candidate) => candidate.code === code);
    if (!item) return;
    const defaultVendor = state.vendors.find((vendor) => vendor.id === item.defaultVendorId && isSubcontractor(vendor));
    updateLine(lineId, {
      priceBookCode: item.code,
      priceSourceSnapshot: undefined,
      costBuildUp: undefined,
      division: item.category,
      description: item.name,
      internalScope: `${item.includedComponents}${item.adjustExclude ? ` Adjust / exclude: ${item.adjustExclude}` : ""}`,
      classification: item.defaultClass,
      included: item.defaultClass !== "Optional",
      costType: item.costType,
      unit: item.unit,
      catalogCost: item.typical,
      projectCost: null,
      markupOverride: null,
      priceOverride: null,
      vendorId: defaultVendor?.id ?? null,
      vendorName: defaultVendor ? "" : item.defaultVendorName ?? "",
      vendorReference: "",
      vendorQuoteDate: "",
      vendorQuoteExpiry: "",
      vendorActualCost: item.costType === "Sub / Vendor" ? item.typical : null,
      vendorOverrideCost: null,
      liveQuote: item.liveQuote,
      confidence: item.confidence,
      low: item.low,
      high: item.high,
      sourceNote: item.pricingBasis,
      internalNote: item.note,
    });
  };
  const addSelectedItem = (selection = catalogToAdd) => {
    if (!selection) return;
    if (selection.startsWith("supplier:")) {
      const supplierItem = supplierCatalogMatches.find((candidate) => `supplier:${candidate.id}` === selection);
      if (!supplierItem) return;
      const line = newLine(quote.lines.at(-1)?.section || "General");
      const completed: QuoteLine = {
        ...line,
        priceBookCode: null,
        division: supplierItem.division,
        description: supplierItem.productName,
        internalScope: supplierItem.rawDescription,
        classification: "Required",
        included: true,
        costType: "Material",
        unit: supplierItem.unit,
        catalogCost: supplierItem.netCost,
        vendorId: supplierItem.supplierId,
        vendorName: supplierItem.supplierName,
        vendorReference: supplierItem.supplierSku,
        vendorQuoteDate: supplierItem.effectiveDate,
        vendorQuoteExpiry: supplierItem.validUntil,
        liveQuote: false,
        confidence: supplierItem.validUntil && supplierItem.validUntil < today() ? "Low-Medium" : "High",
        sourceNote: `${supplierItem.supplierName} · SKU ${supplierItem.supplierSku} · price ${supplierItem.effectiveDate}`,
        internalNote: `Supplier PDF price snapshot. Original wording: ${supplierItem.rawDescription}`,
        priceSourceSnapshot: {
          kind: "supplier",
          catalogItemId: supplierItem.id,
          importId: supplierItem.latestImportId,
          supplierId: supplierItem.supplierId,
          supplierName: supplierItem.supplierName,
          supplierSku: supplierItem.supplierSku,
          effectiveDate: supplierItem.effectiveDate,
          validUntil: supplierItem.validUntil,
          capturedAt: new Date().toISOString(),
          rawUnit: supplierItem.rawUnit,
          listUnitPrice: supplierItem.listPrice,
          netUnitCost: supplierItem.netCost,
        },
      };
      mutateQuote(quote.id, (current) => ({ ...current, lines: [...current.lines, completed], acknowledgedWarnings: {} }));
      revealNewLine(completed.id);
      setCatalogToAdd("");
      setCatalogSearch("");
      setCatalogPickerOpen(false);
      return;
    }
    const item = state.priceBook.find((candidate) => candidate.code === selection);
    if (!item) return;
    const defaultVendor = state.vendors.find((vendor) => vendor.id === item.defaultVendorId && isSubcontractor(vendor));
    const line = newLine(quote.lines.at(-1)?.section || "General");
    const completed: QuoteLine = {
      ...line,
      priceBookCode: item.code,
      division: item.category,
      description: item.name,
      internalScope: `${item.includedComponents}${item.adjustExclude ? ` Adjust / exclude: ${item.adjustExclude}` : ""}`,
      classification: item.defaultClass,
      included: item.defaultClass !== "Optional",
      costType: item.costType,
      unit: item.unit,
      catalogCost: item.typical,
      vendorId: defaultVendor?.id ?? null,
      vendorName: defaultVendor ? "" : item.defaultVendorName ?? "",
      vendorActualCost: item.costType === "Sub / Vendor" ? item.typical : null,
      vendorOverrideCost: null,
      liveQuote: item.liveQuote,
      confidence: item.confidence,
      low: item.low,
      high: item.high,
      sourceNote: item.pricingBasis,
      internalNote: item.note,
    };
    mutateQuote(quote.id, (current) => ({ ...current, lines: [...current.lines, completed], acknowledgedWarnings: {} }));
    revealNewLine(completed.id);
    setCatalogToAdd("");
    setCatalogSearch("");
    setCatalogPickerOpen(false);
  };
  const selectCatalogItem = (item: PriceBookItem) => {
    addSelectedItem(item.code);
  };
  const selectSupplierCatalogItem = (item: SupplierCatalogItemRecord) => {
    addSelectedItem(`supplier:${item.id}`);
  };
  const addCustom = () => {
    const line = newLine(quote.lines.at(-1)?.section || "General");
    mutateQuote(quote.id, (current) => ({ ...current, lines: [...current.lines, line], acknowledgedWarnings: {} }));
    revealNewLine(line.id);
  };
  const addBuiltUp = () => {
    const line = newBuiltUpLine(quote.lines.at(-1)?.section || "General");
    mutateQuote(quote.id, (current) => ({ ...current, lines: [...current.lines, line], acknowledgedWarnings: {} }));
    revealNewLine(line.id);
  };
  const addSubcontractor = () => {
    const line = newSubcontractorLine(quote.lines.at(-1)?.section || "General");
    mutateQuote(quote.id, (current) => ({ ...current, lines: [...current.lines, line], acknowledgedWarnings: {} }));
    revealNewLine(line.id);
  };
  const enableCostBuildUp = (line: QuoteLine) => {
    updateLine(line.id, {
      priceBookCode: null,
      priceSourceSnapshot: undefined,
      costType: "Labour & Materials",
      quantity: 1,
      unit: "LS",
      catalogCost: null,
      projectCost: null,
      priceOverride: null,
      liveQuote: false,
      confidence: "Project-specific",
      sourceNote: line.sourceNote || "Detailed labour and material cost build-up.",
      costBuildUp: {
        items: [
          newBuildUpItem("Labour"),
          newBuildUpItem("Material"),
        ],
      },
    });
  };
  const enableSubcontractorCostBreakdown = (line: QuoteLine) => {
    const vendor = line.vendorName || (line.vendorId ? state.vendors.find((item) => item.id === line.vendorId)?.name ?? "" : "");
    const baseCost = subcontractorActualUnitCost(line);
    updateLine(line.id, {
      priceBookCode: null,
      priceSourceSnapshot: undefined,
      catalogCost: null,
      projectCost: null,
      vendorActualCost: baseCost,
      confidence: "Project-specific",
      sourceNote: line.sourceNote || "Subcontractor price plus separately quoted extras.",
      costBuildUp: {
        items: [
          newBuildUpItem("Subcontractor", {
            description: vendor ? `${vendor} quoted work` : "Subcontractor quoted work",
            quantity: 1,
            unit: "LS",
            unitCost: baseCost,
            source: line.vendorReference ? `Quote #${line.vendorReference}` : "Quote number not provided",
          }),
          newBuildUpItem("Other", { quantity: 1, unit: "LS" }),
        ],
      },
    });
  };
  const requestLineRemoval = (lineId: string) => {
    setPendingDeleteLineId(lineId);
  };
  const confirmLineRemoval = () => {
    if (!pendingDeleteLineId) return;
    const lineId = pendingDeleteLineId;
    mutateQuote(quote.id, (current) => ({ ...current, lines: current.lines.filter((line) => line.id !== lineId), acknowledgedWarnings: {} }));
    if (expandedLineId === lineId) setExpandedLineId(null);
    setPendingDeleteLineId(null);
  };

  return (
    <div className="estimate-layout">
      <section className="pricing-ribbon">
        <div><span>Included direct cost</span><strong>{money(totals.directCost)}</strong></div>
        <div><span>Included sell price</span><strong>{money(totals.subtotal)}</strong></div>
        <div><span>Gross profit</span><strong>{money(totals.profit)}</strong></div>
        <div className={totals.margin < quote.targetMargin ? "ribbon-warning" : ""}><span>Gross margin</span><strong>{percent(totals.margin)}</strong><small>Target {percent(quote.targetMargin)}</small></div>
        <div><span>Unselected options</span><strong>{money(totals.optional)}</strong></div>
      </section>

      <section className="panel estimate-panel">
        <div className="panel-heading estimate-heading">
          <div><span className="eyebrow">INTERNAL ESTIMATE</span><h2>Products, services and custom work</h2><p>Select a Price Book item or add a project-specific line. Blue fields are inputs; calculated totals stay protected.</p></div>
          <div className="estimate-heading-actions"><span className="step-chip">Step 2 of 7</span><button className="button secondary compact" onClick={() => void downloadEstimateOnly(state, quote)}>⇩ Estimate Only PDF</button></div>
        </div>

        {!locked && (
          <div className="add-line-bar">
            <div className="catalog-search-picker" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setCatalogPickerOpen(false); }}>
              <label><span className="sr-only">Search products and services</span><span className="catalog-search-icon">⌕</span><input role="combobox" aria-expanded={catalogPickerOpen} aria-controls={`catalog-results-${quote.id}`} aria-autocomplete="list" value={catalogSearch} onFocus={() => setCatalogPickerOpen(true)} onChange={(event) => { const value = event.target.value; setCatalogSearch(value); setCatalogToAdd(""); setCatalogPickerOpen(true); if (value.trim().length < 2) setSupplierSearchLoading(false); }} onKeyDown={(event) => { if (event.key === "Enter" && (catalogMatches.length || visibleSupplierCatalogMatches.length)) { event.preventDefault(); if (catalogMatches.length) selectCatalogItem(catalogMatches[0]); else selectSupplierCatalogItem(visibleSupplierCatalogMatches[0]); } if (event.key === "Escape") setCatalogPickerOpen(false); }} placeholder={isPhone ? "Search services or materials" : "Search services, installed rates or materials…"} /></label>
              {catalogPickerOpen && <div className="catalog-search-results" id={`catalog-results-${quote.id}`} role="listbox">
                {!!catalogMatches.length && <div className="catalog-result-heading">SERVICES &amp; ASSEMBLIES</div>}
                {catalogMatches.map((item) => <button type="button" role="option" aria-selected="false" key={item.id} onPointerDown={(event) => event.preventDefault()} onPointerUp={(event) => { if (event.pointerType !== "mouse") { event.preventDefault(); selectCatalogItem(item); } }} onClick={() => selectCatalogItem(item)}><span><strong>{item.name}</strong><small>{item.category} · {item.costType} · {item.unit}</small></span><b>{item.liveQuote ? "Live quote" : item.typical === null ? "No cost" : money(item.typical)}</b></button>)}
                {!!visibleSupplierCatalogMatches.length && <div className="catalog-result-heading">MATERIAL PRICES</div>}
                {visibleSupplierCatalogMatches.map((item) => <button type="button" className="supplier-catalog-result" role="option" aria-selected="false" key={item.id} onPointerDown={(event) => event.preventDefault()} onPointerUp={(event) => { if (event.pointerType !== "mouse") { event.preventDefault(); selectSupplierCatalogItem(item); } }} onClick={() => selectSupplierCatalogItem(item)}><span><strong>{item.productName}</strong><small>{item.supplierName} · {item.unit}{item.validUntil && item.validUntil < today() ? " · expired source" : ""}</small></span><b>{money(item.netCost)}</b></button>)}
                {supplierSearchLoading && <div className="catalog-searching">Searching supplier materials…</div>}
                {!catalogMatches.length && !visibleSupplierCatalogMatches.length && !supplierSearchLoading && <div className="catalog-no-results"><strong>No matching Price Book items</strong><span>Try another word or add a custom line.</span></div>}
              </div>}
            </div>
            <button className="button secondary subcontractor-add-button" onClick={addSubcontractor}>＋ Subcontractor</button>
            <button className="button secondary built-up-add-button" onClick={addBuiltUp}>＋ Built-up item</button>
            <button className="button secondary" onClick={addCustom}>＋ Custom line</button>
          </div>
        )}

        <div className="estimate-table-wrap">
          <table className="estimate-table">
            <thead>
              <tr><th>#</th><th>Vendor</th><th>Quote description</th><th>Cost type</th><th>Division</th><th>Qty</th><th>Unit</th><th className="direct-unit-cost-heading">Direct unit cost</th><th className="direct-cost-heading">Direct cost</th><th>Class</th><th>Include</th><th><span className="sr-only">Details</span></th></tr>
            </thead>
            <tbody>
              {displayedLines.map(({ line }, index) => {
                const direct = lineDirectCost(line);
                const sell = lineSellPrice(line, quote.defaultMarkup);
                const markup = line.markupOverride ?? quote.defaultMarkup;
                const buildUpTotals = lineBuildUpTotals(line);
                const needsLiveCost = line.liveQuote && !(effectiveUnitCost(line) > 0);
                const outOfRange = !line.costBuildUp && line.projectCost !== null && ((line.low !== null && line.projectCost < line.low) || (line.high !== null && line.projectCost > line.high));
                return (
                  <Fragment key={line.id}>
                    <tr id={`estimate-line-${line.id}`} className={`${expandedLineId === line.id ? "expanded" : ""} ${!line.included ? "not-included" : ""}`}>
                      <td className="line-number" data-label="#">{index + 1}</td>
                      <td className={line.costType === "Sub / Vendor" ? "vendor-quote-cell" : undefined} data-label={line.costType === "Sub / Vendor" ? "Vendor" : "Description"}>{line.costType === "Sub / Vendor" ? <div className="subcontractor-main-cell"><SearchablePicker value={line.vendorName || (line.vendorId ? state.vendors.find((vendor) => vendor.id === line.vendorId)?.name ?? "" : "")} options={activeSubcontractors(state.vendors).map((vendor) => ({ id: vendor.id, label: vendor.name, detail: vendor.trade }))} disabled={locked} placeholder="Search or type subcontractor" ariaLabel={`Vendor for line ${index + 1}`} allowCustom onChange={(value) => updateLineVendor(line, value)} onSelect={(option) => updateLineVendor(line, option.label)} /><label className="sub-quote-inline-field"><span>Quote # <em>Optional</em></span><input aria-label={`Subcontractor quote # for line ${index + 1}`} value={line.vendorReference} disabled={locked} onChange={(event) => updateLine(line.id, { vendorReference: event.target.value })} placeholder={(line.vendorPricingMode ?? "Quoted") === "Budget" ? "Budget allowance" : "Enter quote #"} /></label></div> : <input className="cell-input description-input" autoComplete="off" value={line.description} disabled={locked} onChange={(event) => { const description = event.target.value; const division = !line.divisionManual ? detectConstructionDivision(description) : null; updateLine(line.id, { description, ...(division ? { division } : {}) }); }} placeholder="Describe the work" />}</td>
                      <td className={`quote-description-cell ${line.costType === "Sub / Vendor" ? "" : "is-empty"}`} data-label="Quote description">{line.costType === "Sub / Vendor" ? <input className="cell-input description-input" aria-label={`Subcontractor quote description for line ${index + 1}`} autoComplete="off" value={line.description} disabled={locked} onChange={(event) => { const description = event.target.value; const division = !line.divisionManual ? detectConstructionDivision(description) : null; updateLine(line.id, { description, ...(division ? { division } : {}) }); }} placeholder="Describe what this quote covers" /> : <span className="not-applicable">—</span>}</td>
                      <td data-label="Cost type">{line.costType === "Sub / Vendor" ? <span className="fixed-cost-type">Sub / Vendor</span> : <select className="cell-input cost-type-input" value={line.costType} disabled={locked || !!line.costBuildUp} onChange={(event) => updateLine(line.id, { costType: event.target.value as CostType })}>{costTypeOptions.filter((type) => type !== "Sub / Vendor").map((type) => <option key={type}>{type}</option>)}</select>}</td>
                      <td data-label="Division"><select className="cell-input division-input" value={line.division ?? "Div 01 – General Requirements"} disabled={locked} onChange={(event) => updateLine(line.id, { division: event.target.value, divisionManual: true })}>{line.division && !constructionDivisions.includes(line.division) && <option value={line.division}>{line.division}</option>}{constructionDivisions.map((division) => <option key={division}>{division}</option>)}</select></td>
                      <td data-label="Qty"><ClearableNumberInput className="cell-input number-input" min="0" step="0.01" value={line.quantity} disabled={locked} onValueChange={(value) => updateLine(line.id, { quantity: value ?? 0 })} /></td>
                      <td data-label="Unit"><input className="cell-input unit-input" value={line.unit} disabled={locked} onChange={(event) => updateLine(line.id, { unit: event.target.value })} /></td>
                      <td className="direct-unit-cost-cell" data-label="Direct unit cost">
                        <div className={`money-input ${needsLiveCost ? "required" : ""} ${line.costBuildUp ? "built-up-cost" : ""}`}><span>$</span><input type="number" min="0" step="0.01" value={directCostInputValue(line, buildUpTotals.total)} disabled={locked || !!line.costBuildUp} onFocus={() => startDirectCostEdit(line)} onChange={(event) => changeDirectCost(line, event.target.value)} onBlur={(event) => finishDirectCostEdit(line, event.target.value)} placeholder={line.liveQuote ? (isPhone ? "Required" : "Quote required") : "0.00"} /></div>
                        {line.costBuildUp ? <div className="build-up-mini-totals">{line.costType === "Sub / Vendor" ? <><span>Vendor {money(buildUpTotals.subcontractors)}</span><span>Other {money(buildUpTotals.other)}</span></> : <><span>Labour {money(buildUpTotals.labour)}</span><span>Materials {money(buildUpTotals.materials)}</span></>}</div> : line.catalogCost !== null && <small className="cell-hint">Catalog {money(line.catalogCost)}</small>}
                      </td>
                      <td className="direct-cost-cell" data-label="Direct cost"><strong>{money(direct)}</strong></td>
                      <td data-label="Class"><select className="cell-input class-select" value={line.classification} disabled={locked} onChange={(event) => updateLine(line.id, { classification: event.target.value as QuoteClass })}><option>Required</option><option>Allowance</option><option>Optional</option></select></td>
                      <td data-label="Include"><label className="switch"><input type="checkbox" checked={line.included} disabled={locked} aria-label={`${line.included ? "Exclude" : "Include"} ${line.description || `line ${index + 1}`} from quote`} onChange={(event) => updateLine(line.id, { included: event.target.checked })} /><span /></label></td>
                      <td className="line-actions">
                        {(needsLiveCost || outOfRange || line.confidence === "Low") && <span className={`line-warning ${needsLiveCost ? "danger" : ""}`} title={needsLiveCost ? "Enter a usable direct cost" : "Review this pricing"}>!</span>}
                        {!locked && <button className="line-delete-button" title="Delete line" aria-label={`Delete ${line.description || `line ${index + 1}`}`} onClick={() => requestLineRemoval(line.id)}>×</button>}
                        <button className={`line-detail-toggle ${expandedLineId === line.id ? "line-finish-button" : ""}`} title={expandedLineId === line.id ? "Finish row" : "Show line details"} aria-label={expandedLineId === line.id ? `Finish ${line.description || `line ${index + 1}`}` : `Edit details for ${line.description || `line ${index + 1}`}`} onClick={() => setExpandedLineId(expandedLineId === line.id ? null : line.id)}>{expandedLineId === line.id ? "✓" : "⌄"}</button>
                      </td>
                    </tr>
                    {expandedLineId === line.id && (
                      <tr className="line-detail-row">
                        <td colSpan={12}>
                          <div className="line-detail-panel">
                            <div className="detail-panel-heading">
                              <div><span className="eyebrow">LINE {index + 1} DETAILS</span><h3>{line.description || "New estimate line"}</h3></div>
                              <div className="detail-panel-controls">
                                <div className="line-detail-pricing">
                                  <label><span>Markup</span><div className="percent-input"><ClearableNumberInput aria-label={`Markup for ${line.description || `line ${index + 1}`}`} min="0" step="0.5" value={Object.prototype.hasOwnProperty.call(lineMarkupDrafts, line.id) ? lineMarkupDrafts[line.id] : markup * 100} emptyValue={null} disabled={locked} onFocus={() => setLineMarkupDrafts((current) => ({ ...current, [line.id]: markup * 100 }))} onValueChange={(value) => { setLineMarkupDrafts((current) => ({ ...current, [line.id]: value })); updateLine(line.id, { markupOverride: (value ?? 0) / 100 }); }} onBlur={() => setLineMarkupDrafts((current) => { if (current[line.id] === null) return current; const next = { ...current }; delete next[line.id]; return next; })} /><span>%</span></div></label>
                                  <div><span>Sell price</span><strong>{money(sell)}</strong></div>
                                </div>
                                {!locked && <button className="text-button danger" onClick={() => requestLineRemoval(line.id)}>Delete line</button>}
                              </div>
                            </div>
                            {line.costBuildUp ? (
                              <CostBuildUpEditor line={line} locked={locked} updateLine={updateLine} />
                            ) : (
                              <div className="build-up-invitation">
                                {line.costType === "Sub / Vendor" ? <>
                                  <div><span className="eyebrow">OPTIONAL COST BREAKDOWN</span><strong>Add the subcontractor price and separate extras</strong><p>Keep the vendor price, shipping, perforation, delivery and other charges separate while their combined total feeds this estimate line.</p></div>
                                  {!locked && <button className="button secondary" onClick={() => enableSubcontractorCostBreakdown(line)}>＋ Add quote cost breakdown</button>}
                                </> : <>
                                  <div><span className="eyebrow">OPTIONAL COST WORKSHEET</span><strong>Build this item from labour and materials</strong><p>Keep one clean line on the quote while the labour hours and material quantities calculate its direct cost underneath.</p></div>
                                  {!locked && <button className="button secondary" onClick={() => enableCostBuildUp(line)}>＋ Add labour &amp; material worksheet</button>}
                                </>}
                              </div>
                            )}
                            <div className="form-grid four-column">
                              {line.costType === "Sub / Vendor" && <label className="field"><span>Subcontractor <em>Search or type a name</em></span><SearchablePicker value={line.vendorName || (line.vendorId ? state.vendors.find((vendor) => vendor.id === line.vendorId)?.name ?? "" : "")} options={activeSubcontractors(state.vendors).map((vendor) => ({ id: vendor.id, label: vendor.name, detail: vendor.trade }))} disabled={locked} placeholder="Search subcontractors" ariaLabel="Subcontractor" allowCustom onChange={(value) => updateLineVendor(line, value)} onSelect={(option) => updateLineVendor(line, option.label)} /></label>}
                              {line.costType === "Sub / Vendor" && <label className="check-field"><input type="checkbox" checked={(line.vendorPricingMode ?? "Quoted") === "Budget"} disabled={locked} onChange={(event) => updateLine(line.id, { vendorPricingMode: event.target.checked ? "Budget" : "Quoted", liveQuote: !event.target.checked })} /><span><strong>Budget allowance</strong><small>Use an estimated subcontractor cost; a quote number is not required.</small></span></label>}
                              {line.costType === "Sub / Vendor" && <label className="field"><span>Actual quoted amount <em>Used for the subcontractor PO</em></span><div className="input-prefix"><span>$</span><input aria-label={`Actual quoted amount for ${line.description || `line ${index + 1}`}`} type="number" min="0" step="0.01" value={line.vendorActualCost ?? ""} disabled={locked} onChange={(event) => { const value = event.target.value === "" ? null : Math.max(0, Number(event.target.value)); updateLine(line.id, { vendorActualCost: value, ...(!line.costBuildUp ? { projectCost: value } : {}) }); }} placeholder="0.00" /></div></label>}
                              {line.costType === "Sub / Vendor" && <label className="field"><span>JGC override amount <em>Optional carried estimate cost</em></span><div className="input-prefix"><span>$</span><input aria-label={`JGC override amount for ${line.description || `line ${index + 1}`}`} type="number" min="0" step="0.01" value={line.vendorOverrideCost ?? ""} disabled={locked} onChange={(event) => updateLine(line.id, { vendorOverrideCost: event.target.value === "" ? null : Math.max(0, Number(event.target.value)) })} placeholder="Uses actual quote when blank" /></div></label>}
                              {line.costType !== "Sub / Vendor" && <label className="field"><span>Quote / source reference</span><input value={line.vendorReference} disabled={locked} onChange={(event) => updateLine(line.id, { vendorReference: event.target.value })} placeholder="Supplier reference or takeoff" /></label>}
                              {line.costType === "Sub / Vendor" && (line.vendorPricingMode ?? "Quoted") === "Quoted" && <label className="field"><span>Vendor quote date</span><input type="date" value={line.vendorQuoteDate} disabled={locked} onChange={(event) => updateLine(line.id, { vendorQuoteDate: event.target.value })} /></label>}
                              {line.costType === "Sub / Vendor" && (line.vendorPricingMode ?? "Quoted") === "Quoted" && <label className="field"><span>Vendor quote expiry</span><input type="date" value={line.vendorQuoteExpiry} disabled={locked} onChange={(event) => updateLine(line.id, { vendorQuoteExpiry: event.target.value })} /></label>}
                              <label className="field full internal-field"><span>Internal scope, assumptions and notes <em>Hidden from customer</em></span><textarea rows={3} value={lineInternalDetails(line)} disabled={locked} onChange={(event) => updateLine(line.id, { internalScope: event.target.value, internalNote: "" })} /></label>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {!quote.lines.length && <div className="empty-state estimate-empty"><span>＋</span><h3>Build the estimate</h3><p>Choose a reusable Price Book item or add custom project work.</p></div>}
      </section>

      {pendingDeleteLine && (
        <div className="modal-layer" role="presentation" onMouseDown={() => setPendingDeleteLineId(null)}>
          <section className="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="delete-line-title" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><span className="eyebrow danger-eyebrow">DELETE ESTIMATE LINE</span><h2 id="delete-line-title">Remove this quote line?</h2></div>
              <button aria-label="Cancel deletion" onClick={() => setPendingDeleteLineId(null)}>×</button>
            </header>
            <div className="confirm-content">
              <div className="confirm-line-name"><span>{pendingDeleteLine.section || "General"}</span><strong>{pendingDeleteLine.description || "Unnamed estimate line"}</strong></div>
              <p>This removes the line and its cost from the quote. The rest of the estimate will not be changed.</p>
            </div>
            <footer className="confirm-actions">
              <button className="button secondary" onClick={() => setPendingDeleteLineId(null)}>Keep line</button>
              <button className="button danger-solid" onClick={confirmLineRemoval}>Delete line</button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}

function CostBuildUpEditor({ line, locked, updateLine }: {
  line: QuoteLine;
  locked: boolean;
  updateLine: (lineId: string, patch: Partial<QuoteLine>) => void;
}) {
  const [materialSearch, setMaterialSearch] = useState("");
  const [materialMatches, setMaterialMatches] = useState<SupplierCatalogItemRecord[]>([]);
  const [materialSearchOpen, setMaterialSearchOpen] = useState(false);
  const [materialSearchLoading, setMaterialSearchLoading] = useState(false);
  const [pendingMaterialRowId, setPendingMaterialRowId] = useState<string | null>(null);
  const [pendingEnterRowId, setPendingEnterRowId] = useState<string | null>(null);
  const items = line.costBuildUp?.items ?? [];
  const labourItems = items.filter((item) => item.kind === "Labour");
  const materialItems = items.filter((item) => item.kind === "Material");
  const subcontractorItems = items.filter((item) => item.kind === "Subcontractor");
  const otherItems = items.filter((item) => item.kind === "Other");
  const totals = lineBuildUpTotals(line);
  const subcontractorBreakdown = line.costType === "Sub / Vendor";

  useEffect(() => {
    const query = materialSearch.trim();
    if (query.length < 2) {
      setMaterialMatches([]);
      setMaterialSearchLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setMaterialSearchLoading(true);
      fetch(`/api/supplier-catalog?q=${encodeURIComponent(query)}&limit=10`, { cache: "no-store", signal: controller.signal })
        .then((response) => response.ok ? response.json() as Promise<SupplierCatalogSearchResponse> : Promise.reject(new Error("Material search unavailable")))
        .then((result) => { setMaterialMatches(result.items); setMaterialSearchLoading(false); })
        .catch((error) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setMaterialMatches([]);
          setMaterialSearchLoading(false);
        });
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [materialSearch]);

  useEffect(() => {
    if (!pendingMaterialRowId) return;
    const frame = window.requestAnimationFrame(() => {
      const row = document.getElementById(`build-up-row-${pendingMaterialRowId}`);
      if (!row) return;
      row.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      row.querySelector<HTMLInputElement>('[data-build-up-field="quantity"]')?.focus({ preventScroll: true });
      setPendingMaterialRowId(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [materialItems, pendingMaterialRowId]);

  useLayoutEffect(() => {
    if (!pendingEnterRowId) return;
    const row = document.getElementById(`build-up-row-${pendingEnterRowId}`);
    row?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "center", inline: "nearest" });
    setPendingEnterRowId(null);
  }, [pendingEnterRowId, items]);
  const commitItems = (nextItems: QuoteCostBuildUpItem[]) => updateLine(line.id, {
    costBuildUp: { items: nextItems },
    ...(subcontractorBreakdown ? {
      vendorActualCost: nextItems.reduce((sum, item) => sum + buildUpItemTotal(item), 0),
    } : {}),
  });
  const updateItem = (itemId: string, patch: Partial<QuoteCostBuildUpItem>) => commitItems(items.map((item) => item.id === itemId ? { ...item, ...patch } : item));
  const removeItem = (itemId: string) => commitItems(items.filter((item) => item.id !== itemId));
  const addLabour = () => commitItems([...items, newBuildUpItem("Labour")]);
  const addManualMaterial = () => commitItems([...items, newBuildUpItem("Material")]);
  const addSubcontractor = () => commitItems([...items, newBuildUpItem("Subcontractor", { unit: "LS" })]);
  const addOther = () => commitItems([...items, newBuildUpItem("Other", { unit: "LS" })]);
  const addPricedMaterial = (material: SupplierCatalogItemRecord) => {
    const blankMaterial = materialItems.find((item) => (
      !item.description.trim()
      && item.quantity === 0
      && item.unitCost === 0
      && !item.source.trim()
      && !item.priceSourceSnapshot
    ));
    const pricedItem = newBuildUpItem("Material", {
      description: material.productName,
      quantity: 1,
      unit: material.unit,
      unitCost: material.netCost,
      source: `${material.supplierName} · ${material.effectiveDate || "current price"}`,
      priceSourceSnapshot: {
        kind: "supplier",
        catalogItemId: material.id,
        importId: material.latestImportId,
        supplierId: material.supplierId,
        supplierName: material.supplierName,
        supplierSku: material.supplierSku,
        effectiveDate: material.effectiveDate,
        validUntil: material.validUntil,
        capturedAt: new Date().toISOString(),
        rawUnit: material.rawUnit,
        listUnitPrice: material.listPrice,
        netUnitCost: material.netCost,
      },
    });
    if (blankMaterial) pricedItem.id = blankMaterial.id;
    const nextItems = blankMaterial
      ? items.map((item) => item.id === blankMaterial.id ? pricedItem : item)
      : (() => {
        const lastMaterialIndex = items.reduce((lastIndex, item, index) => item.kind === "Material" ? index : lastIndex, -1);
        const lastLabourIndex = items.reduce((lastIndex, item, index) => item.kind === "Labour" ? index : lastIndex, -1);
        const insertionIndex = lastMaterialIndex >= 0 ? lastMaterialIndex + 1 : lastLabourIndex + 1;
        return [...items.slice(0, insertionIndex), pricedItem, ...items.slice(insertionIndex)];
      })();
    setPendingMaterialRowId(pricedItem.id);
    commitItems(nextItems);
    setMaterialSearch("");
    setMaterialMatches([]);
    setMaterialSearchOpen(false);
  };

  const handleCostRowEnter = (event: ReactKeyboardEvent<HTMLDivElement>, item: QuoteCostBuildUpItem) => {
    if (event.key !== "Enter" || event.defaultPrevented || locked
      || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
      || !(event.target instanceof HTMLInputElement)
      || (item.kind !== "Labour" && item.kind !== "Material")) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const nextRow = newBuildUpItem(item.kind);
    const index = items.findIndex((entry) => entry.id === item.id);
    setPendingMaterialRowId(null);
    setPendingEnterRowId(nextRow.id);
    commitItems([...items.slice(0, index + 1), nextRow, ...items.slice(index + 1)]);
  };
  const renderCostRow = (item: QuoteCostBuildUpItem) => (
    <div className="build-up-row" id={`build-up-row-${item.id}`} key={item.id} onKeyDown={(event) => handleCostRowEnter(event, item)}>
      <div className="build-up-description-cell">
        <input value={item.description} disabled={locked} onChange={(event) => updateItem(item.id, { description: event.target.value })} placeholder={item.kind === "Labour" ? "e.g. 4-person framing crew" : item.kind === "Subcontractor" ? "e.g. Quoted work" : item.kind === "Other" ? "e.g. Shipping or perforation" : "e.g. 2x12x16 SPF"} aria-label={`${item.kind} description`} />
        {item.priceSourceSnapshot ? <small className="supplier-source">{item.priceSourceSnapshot.supplierName} · price saved {item.priceSourceSnapshot.effectiveDate || "without a date"}</small> : <input className="build-up-source-input" value={item.source} disabled={locked} onChange={(event) => updateItem(item.id, { source: event.target.value })} placeholder={item.kind === "Labour" ? "Crew or rate note (optional)" : "Supplier or source (optional)"} aria-label={`${item.kind} source`} />}
      </div>
      <input type="number" min="0" step="0.01" value={item.quantity || ""} disabled={locked} data-build-up-field="quantity" onChange={(event) => updateItem(item.id, { quantity: Number(event.target.value) })} placeholder="0" aria-label={`${item.description || item.kind} quantity`} />
      <input value={item.unit} disabled={locked} onChange={(event) => updateItem(item.id, { unit: event.target.value })} placeholder={item.kind === "Labour" ? "hr" : "Each"} aria-label={`${item.description || item.kind} unit`} />
      <div className="build-up-money-input"><span>$</span><input type="number" min="0" step="0.01" value={item.unitCost || ""} disabled={locked} onChange={(event) => updateItem(item.id, { unitCost: Number(event.target.value) })} placeholder="0.00" aria-label={`${item.description || item.kind} unit cost`} /></div>
      <strong>{money(buildUpItemTotal(item))}</strong>
      {!locked ? <button className="build-up-remove" onClick={() => removeItem(item.id)} aria-label={`Remove ${item.description || item.kind} row`} title="Remove cost row">×</button> : <span />}
    </div>
  );

  return (
    <section className="build-up-worksheet">
      <header className="build-up-header">
        <div><span className="eyebrow">{subcontractorBreakdown ? "SUBCONTRACTOR COST BREAKDOWN" : "LABOUR & MATERIAL WORKSHEET"}</span><h4>{subcontractorBreakdown ? "Combine the vendor price with separately quoted extras" : "Build the cost behind this one quote item"}</h4><p>{subcontractorBreakdown ? "Keep shipping, perforation, delivery and other add-ons separate. Their combined total automatically becomes the direct unit cost." : "Each row is internal. The combined total automatically becomes the direct unit cost on the main estimate row."}</p></div>
        <div className="build-up-applied-total"><span>Applied unit cost</span><strong>{money(totals.total)}</strong><small>{numberFormatter.format(line.quantity)} {line.unit} = {money(lineDirectCost(line))} direct cost</small></div>
      </header>

      {!subcontractorBreakdown && <div className="build-up-group labour-group">
        <div className="build-up-group-heading"><div><span className="build-up-kind-icon">L</span><div><strong>Labour</strong><small>Hours, crew rates or other labour units</small></div></div>{!locked && <button className="button compact secondary" onClick={addLabour}>＋ Labour row</button>}</div>
        <div className="build-up-grid-header"><span>Description / crew</span><span>Qty</span><span>Unit</span><span>Unit cost</span><span>Total</span><span /></div>
        <div className="build-up-rows">{labourItems.map(renderCostRow)}{!labourItems.length && <div className="build-up-empty">No labour rows yet.</div>}</div>
        <div className="build-up-subtotal"><span>Labour total</span><strong>{money(totals.labour)}</strong></div>
      </div>}

      {!subcontractorBreakdown && <div className="build-up-group material-group">
        <div className="build-up-group-heading"><div><span className="build-up-kind-icon">M</span><div><strong>Materials</strong><small>Use saved Material Prices or enter a one-off item</small></div></div>{!locked && <button className="button compact secondary" onClick={addManualMaterial}>＋ Manual material</button>}</div>
        {!locked && <div className="build-up-material-picker" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMaterialSearchOpen(false); }}>
          <label><span className="catalog-search-icon">⌕</span><input role="combobox" aria-label="Search saved material prices" aria-expanded={materialSearchOpen} aria-controls={`build-up-material-results-${line.id}`} aria-autocomplete="list" autoComplete="off" value={materialSearch} onFocus={() => setMaterialSearchOpen(true)} onChange={(event) => { setMaterialSearch(event.target.value); setMaterialSearchOpen(true); }} onKeyDown={(event) => { if (event.key === "Enter" && materialMatches[0]) { event.preventDefault(); addPricedMaterial(materialMatches[0]); } if (event.key === "Escape") setMaterialSearchOpen(false); }} placeholder="Search Material Prices, such as 2x12 or plywood…" /></label>
          {materialSearchOpen && materialSearch.trim().length >= 2 && <div className="build-up-material-results" id={`build-up-material-results-${line.id}`} role="listbox">
            {materialMatches.map((material) => <button key={material.id} type="button" role="option" aria-selected="false" onPointerDown={(event) => event.preventDefault()} onPointerUp={(event) => { if (event.pointerType !== "mouse") { event.preventDefault(); addPricedMaterial(material); } }} onClick={() => addPricedMaterial(material)}><span><strong>{material.productName}</strong><small>{material.supplierName} · {material.unit}</small></span><b>{money(material.netCost)}</b></button>)}
            {materialSearchLoading && <div className="catalog-searching">Searching saved material prices…</div>}
            {!materialSearchLoading && !materialMatches.length && <div className="catalog-no-results"><strong>No saved material found</strong><span>Add a manual material row instead.</span></div>}
          </div>}
        </div>}
        <div className="build-up-grid-header"><span>Material / source</span><span>Qty</span><span>Unit</span><span>Unit cost</span><span>Total</span><span /></div>
        <div className="build-up-rows">{materialItems.map(renderCostRow)}{!materialItems.length && <div className="build-up-empty">No material rows yet.</div>}</div>
        <div className="build-up-subtotal"><span>Materials total</span><strong>{money(totals.materials)}</strong></div>
      </div>}

      <div className="build-up-group subcontractor-group">
        <div className="build-up-group-heading"><div><span className="build-up-kind-icon">S</span><div><strong>{subcontractorBreakdown ? "Subcontractor price" : "Subcontractors"}</strong><small>{subcontractorBreakdown ? "The vendor's main quoted or budget amount" : "Firm quotes or budget allowances included in this item"}</small></div></div>{!locked && <button className="button compact secondary" onClick={addSubcontractor}>＋ {subcontractorBreakdown ? "Vendor price row" : "Subcontractor row"}</button>}</div>
        <div className="build-up-grid-header"><span>{subcontractorBreakdown ? "Quoted work / source" : "Subcontractor / scope"}</span><span>Qty</span><span>Unit</span><span>Unit cost</span><span>Total</span><span /></div>
        <div className="build-up-rows">{subcontractorItems.map(renderCostRow)}{!subcontractorItems.length && <div className="build-up-empty">No subcontractor price entered yet.</div>}</div>
        <div className="build-up-subtotal"><span>{subcontractorBreakdown ? "Vendor price total" : "Subcontractor total"}</span><strong>{money(totals.subcontractors)}</strong></div>
      </div>

      <div className="build-up-group other-group">
        <div className="build-up-group-heading"><div><span className="build-up-kind-icon">O</span><div><strong>{subcontractorBreakdown ? "Additional quoted costs" : "Other direct costs"}</strong><small>{subcontractorBreakdown ? "Shipping, perforation, delivery or other separately priced extras" : "Equipment, rentals, permits or miscellaneous direct costs"}</small></div></div>{!locked && <button className="button compact secondary" onClick={addOther}>＋ Other cost row</button>}</div>
        <div className="build-up-grid-header"><span>Description / source</span><span>Qty</span><span>Unit</span><span>Unit cost</span><span>Total</span><span /></div>
        <div className="build-up-rows">{otherItems.map(renderCostRow)}{!otherItems.length && <div className="build-up-empty">No other cost rows yet.</div>}</div>
        <div className="build-up-subtotal"><span>Other total</span><strong>{money(totals.other)}</strong></div>
      </div>

      {subcontractorBreakdown ? <footer className="build-up-summary subcontractor-build-up-summary">
        <div><span>Vendor price</span><strong>{money(totals.subcontractors)}</strong></div>
        <span className="build-up-plus">＋</span>
        <div><span>Other costs</span><strong>{money(totals.other)}</strong></div>
        <span className="build-up-equals">＝</span>
        <div className="build-up-grand"><span>Direct unit cost</span><strong>{money(totals.total)}</strong></div>
      </footer> : <footer className="build-up-summary">
        <div><span>Labour</span><strong>{money(totals.labour)}</strong></div>
        <span className="build-up-plus">＋</span>
        <div><span>Materials</span><strong>{money(totals.materials)}</strong></div>
        <span className="build-up-equals">＝</span>
        <div><span>Subs &amp; other</span><strong>{money(totals.subcontractors + totals.other)}</strong></div>
        <span className="build-up-equals">＝</span>
        <div className="build-up-grand"><span>Built-up unit cost</span><strong>{money(totals.total)}</strong></div>
      </footer>}
    </section>
  );
}

function QuoteBreakdown({ state, quote }: { state: AppState; quote: Quote }) {
  const builtUpLines = quote.lines.filter((line) => line.costBuildUp);
  const renderGroup = (line: QuoteLine, kind: QuoteCostBuildUpItem["kind"], title: string) => {
    const items = line.costBuildUp?.items.filter((item) => item.kind === kind) ?? [];
    if (!items.length) return null;
    return (
      <section className="breakdown-cost-group">
        <h3>{title}</h3>
        <table><thead><tr><th>Description</th><th>Qty / Hours</th><th>Unit</th><th>Unit cost / Rate</th><th>Total</th></tr></thead><tbody>
          {items.map((item) => <tr key={item.id}><td><strong>{item.description || "Unnamed cost"}</strong>{item.source && <small>{item.source}</small>}</td><td>{numberFormatter.format(item.quantity)}</td><td>{item.unit}</td><td>{money(item.unitCost)}</td><td>{money(buildUpItemTotal(item))}</td></tr>)}
        </tbody><tfoot><tr><td colSpan={4}>{title} total</td><td>{money(items.reduce((sum, item) => sum + buildUpItemTotal(item), 0))}</td></tr></tfoot></table>
      </section>
    );
  };
  return (
    <div className="breakdown-workspace">
      <div className="breakdown-toolbar"><div><span className="eyebrow">INTERNAL ESTIMATING · STEP 3 OF 7</span><h2>Built-up item breakdown</h2><p>One printable page per built-up estimate item. This document is internal and never appears on the customer proposal.</p></div><button className="button secondary" disabled={!builtUpLines.length} onClick={() => void downloadBreakdownOnly(state, quote)}>⇩ Download Breakdown PDF</button></div>
      {!builtUpLines.length && <section className="panel empty-state"><span>▤</span><h3>No built-up items yet</h3><p>Add a Built-up item on the Estimate tab to create detailed labour and material worksheets.</p></section>}
      <div className="breakdown-pages">
        {builtUpLines.map((line, index) => {
          const totals = lineBuildUpTotals(line);
          const markup = line.markupOverride ?? quote.defaultMarkup;
          return (
            <article className="breakdown-page" key={line.id}>
              <header><div><span>JGC INTERNAL ESTIMATE</span><h1>{line.description || "Unnamed built-up item"}</h1><p>{line.division || "Division not assigned"} · {numberFormatter.format(line.quantity)} {line.unit}</p></div><div><span>QUOTE</span><strong>{quote.number}</strong><small>Page {index + 1} of {builtUpLines.length}</small></div></header>
              {renderGroup(line, "Labour", "Labour")}
              {renderGroup(line, "Material", "Materials")}
              {renderGroup(line, "Subcontractor", "Subcontractors / Vendors")}
              {renderGroup(line, "Other", "Equipment / Other")}
              <section className="breakdown-summary">
                <div><span>Labour</span><strong>{money(totals.labour)}</strong></div><div><span>Materials</span><strong>{money(totals.materials)}</strong></div><div><span>Subcontractors</span><strong>{money(totals.subcontractors)}</strong></div><div><span>Equipment / Other</span><strong>{money(totals.other)}</strong></div>
                <div><span>Built-up unit cost</span><strong>{money(totals.total)}</strong></div><div><span>Direct cost</span><strong>{money(lineDirectCost(line))}</strong></div><div><span>Markup</span><strong>{percent(markup)}</strong></div><div className="grand"><span>Final selling price</span><strong>{money(lineSellPrice(line, quote.defaultMarkup))}</strong></div>
              </section>
              {lineInternalDetails(line) && <footer><p><strong>Internal scope and notes:</strong> {lineInternalDetails(line)}</p></footer>}
            </article>
          );
        })}
      </div>
    </div>
  );
}

function QuoteReview({ state, quote, locked, mutateQuote, setTab, finalizeQuote, quoteNumberConfirmed, duplicateQuote }: {
  state: AppState;
  quote: Quote;
  locked: boolean;
  mutateQuote: (id: string, updater: (quote: Quote) => Quote, activity?: { title: string; detail: string }) => void;
  setTab: (tab: QuoteTab) => void;
  finalizeQuote: (quote: Quote) => void;
  quoteNumberConfirmed: boolean;
  duplicateQuote: (quote: Quote) => void;
}) {
  const totals = quoteTotals(quote);
  const changeNotice = isChangeNotice(quote);
  const readiness = quoteReadiness(quote, state.vendors);
  const includedLines = quote.lines.filter((line) => line.included);
  const subcontractorLines = includedLines.filter((line) => line.costType === "Sub / Vendor");
  const costTypes: CostType[] = ["Sub / Vendor", "Labour", "Material", "Labour & Materials", "Equipment / Other"];
  const costBreakdown = costTypes.map((type) => ({
    type,
    value: includedLines.filter((line) => line.costType === type).reduce((sum, line) => sum + lineDirectCost(line), 0),
  }));
  const maxCost = Math.max(1, ...costBreakdown.map((item) => item.value));
  const acknowledgeWarnings = () => {
    const stamped = new Date().toISOString();
    mutateQuote(
      quote.id,
      (current) => ({
        ...current,
        acknowledgedWarnings: {
          ...current.acknowledgedWarnings,
          ...Object.fromEntries(readiness.warnings.map((warning) => [warning.key, stamped])),
        },
      }),
      { title: "Warnings reviewed", detail: `${readiness.warnings.length} pricing and scope warning(s) acknowledged.` },
    );
  };

  return (
    <div className="review-layout">
      <section className="review-hero panel">
        <div className="review-hero-copy">
          <span className="eyebrow">APPROVAL GATE · STEP 4 OF 7</span>
            <h2>{readiness.blockers.length ? "Not ready to finish" : readiness.unresolvedWarnings.length ? "Ready with warnings" : "Ready to finish"}</h2>
            <p>{readiness.blockers.length ? `Clear the blocking checks before the ${changeNotice ? "CCN" : "quote"} can be finished.` : readiness.unresolvedWarnings.length ? `The ${changeNotice ? "CCN" : "quote"} can be finished once these judgment items have been reviewed.` : "Required fields, current costs and customer scope are in place."}</p>
        </div>
        <div className={`readiness-orb ${readiness.blockers.length ? "blocked" : readiness.unresolvedWarnings.length ? "warning" : "ready"}`}>
          <strong>{readiness.blockers.length || readiness.unresolvedWarnings.length || "✓"}</strong>
          <span>{readiness.blockers.length ? "blockers" : readiness.unresolvedWarnings.length ? "warnings" : "clear"}</span>
        </div>
      </section>

      <div className="review-grid">
        <section className="panel financial-review">
          <div className="panel-heading"><div><span className="eyebrow">FINANCIAL REVIEW</span><h2>Price and margin</h2></div><span className="internal-chip">Internal</span></div>
          <div className="review-totals">
            <div><span>Direct cost</span><strong>{money(totals.directCost)}</strong></div>
            <div><span>Gross profit</span><strong>{money(totals.profit)}</strong></div>
            <div><span>Markup on cost</span><strong>{percent(totals.markup)}</strong></div>
            <div className={totals.margin < quote.targetMargin ? "total-warning" : "total-good"}><span>Gross margin</span><strong>{percent(totals.margin)}</strong><small>Target {percent(quote.targetMargin)}</small></div>
            <div><span>Pre-tax proposal</span><strong>{money(totals.subtotal)}</strong></div>
            <div><span>{quote.taxName}</span><strong>{money(totals.tax)}</strong></div>
            <div className="grand-total"><span>Customer total</span><strong>{money(totals.total)}</strong></div>
          </div>
          <div className="cost-breakdown">
            <h3>Direct cost composition</h3>
            {costBreakdown.map((item) => (
              <div className="cost-row" key={item.type}>
                <span>{item.type}</span>
                <div><i style={{ width: `${(item.value / maxCost) * 100}%` }} /></div>
                <strong>{money(item.value)}</strong>
              </div>
            ))}
          </div>
          {!!totals.optional && <div className="optional-summary"><span>Unselected customer options</span><strong>{money(totals.optional)}</strong><small>Not included in the proposal total</small></div>}
        </section>

        <section className="panel readiness-checks">
          <div className="panel-heading"><div><span className="eyebrow">{changeNotice ? "CHANGE NOTICE REVIEW" : "QUOTE REVIEW"}</span><h2>Required checks and recommendations</h2></div></div>
          {readiness.blockers.length > 0 && (
            <div className="check-group blockers">
              <h3><span>!</span> Blocking items</h3>
              {readiness.blockers.map((item) => <button key={item.key} onClick={() => setTab(item.key === "client" || item.key === "project" ? "details" : "estimate")}><span className="check-icon">×</span><span>{item.message}</span><b>Fix →</b></button>)}
            </div>
          )}
          {readiness.warnings.length > 0 && (
            <div className="check-group warnings">
              <h3><span>△</span> Review warnings</h3>
              {readiness.warnings.map((item) => {
                const acknowledged = !!quote.acknowledgedWarnings[item.key];
                return <div className={acknowledged ? "acknowledged" : ""} key={item.key}><span className="check-icon">{acknowledged ? "✓" : "△"}</span><span>{item.message}</span><b>{acknowledged ? "Reviewed" : "Open"}</b></div>;
              })}
              {!locked && readiness.unresolvedWarnings.length > 0 && <button className="button warning-button" onClick={acknowledgeWarnings}>✓ Acknowledge reviewed warnings</button>}
            </div>
          )}
          {readiness.recommendations.length > 0 && (
            <div className="check-group recommendations">
              <h3><span>i</span> Recommendations <small>Does not block finishing</small></h3>
              {readiness.recommendations.map((item) => <button key={item.key} onClick={() => setTab("details")}><span className="check-icon">i</span><span>{item.message}</span><b>Open →</b></button>)}
            </div>
          )}
          {!readiness.blockers.length && !readiness.warnings.length && !readiness.recommendations.length && <EmptyInline title="All checks passed" detail="The estimate, client scope and pricing controls are ready." />}
          {!locked && (
            <div className="review-actions">
              <button className="button secondary" onClick={() => setTab("proposal")}>Preview {changeNotice ? "change proposal" : "proposal"}</button>
              <button className="button primary" disabled={!quoteNumberConfirmed || !!readiness.blockers.length} onClick={() => finalizeQuote(quote)}>Finish {changeNotice ? "CCN pricing" : "quote"}</button>
            </div>
          )}
        </section>
      </div>
      {subcontractorLines.length > 0 && (
        <section className="review-build-ups review-subcontractors-only">
          <div className="review-section-heading"><span className="eyebrow">SUBCONTRACTOR REVIEW</span><h2>Quoted and budget subcontractors</h2><p>Confirm which subcontractor prices are firm quotations and which are estimating allowances.</p></div>
          {subcontractorLines.map((line) => <article className="review-subcontractor-card" key={line.id}><div><span className={`sub-pricing-badge ${(line.vendorPricingMode ?? "Quoted").toLowerCase()}`}>{(line.vendorPricingMode ?? "Quoted") === "Budget" ? "Budget Allowance" : "Actual Quote"}</span><h3>{line.description || "Subcontractor work"}</h3><p>{line.vendorName || state.vendors.find((vendor) => vendor.id === line.vendorId)?.name || "Subcontractor not selected"}{line.vendorReference ? ` · Quote #${line.vendorReference}` : ""}{line.costBuildUp ? " · Includes added costs" : ""}</p>{line.vendorOverrideCost !== null && line.vendorOverrideCost !== undefined && <small>Actual quote {money(subcontractorActualDirectCost(line))} · JGC carried amount shown at right</small>}</div><strong>{money(lineDirectCost(line))}</strong></article>)}
        </section>
      )}
      <section className="panel review-utility-actions">
        <div><span className="eyebrow">{changeNotice ? "CCN FILE ACTIONS" : "QUOTE FILE ACTIONS"}</span><h2>Save a complete backup</h2><p>The backup keeps the estimate, breakdown and customer proposal together for the audit file.</p></div>
        <div>{!changeNotice && <button className="button secondary" onClick={() => duplicateQuote(quote)}>⧉ Duplicate quote</button>}<button className="button secondary" disabled={!quoteNumberConfirmed} onClick={() => void downloadQuoteBackup(state, quote)}>⇩ Download full PDF backup</button></div>
      </section>
    </div>
  );
}

function PurchaseOrderHistory({ state, job, purchaseOrder }: { state: AppState; job: Job; purchaseOrder: PurchaseOrder }) {
  if (!purchaseOrder.revisions.length) return null;
  return (
    <details className="po-revision-history">
      <summary>History ({purchaseOrder.revisions.length})</summary>
      <div>
        {[...purchaseOrder.revisions].reverse().map((revision) => {
          const snapshot = savedPurchaseOrderSnapshot(revision.snapshot);
          return (
            <article key={revision.id}>
              <span><strong>Revision {revision.revision}</strong><small>Final · {shortDate(revision.finalizedAt)}</small></span>
              <span><strong>{money(revision.subtotal)}</strong><small>Pre-tax</small></span>
              <button type="button" className="button secondary compact" disabled={!snapshot} onClick={() => { if (snapshot) void downloadPurchaseOrder(state, job, snapshot); }}>Download</button>
            </article>
          );
        })}
      </div>
    </details>
  );
}

function QuotePurchaseOrders({ state, quote, job, onEditPurchaseOrder, onDownloadPurchaseOrder }: {
  state: AppState;
  quote: Quote;
  job: Job;
  onEditPurchaseOrder: (jobId: string, purchaseOrderId: string) => void;
  onDownloadPurchaseOrder: (jobId: string, purchaseOrderId: string) => void;
}) {
  const purchaseOrders = (job.purchaseOrders ?? []).filter((purchaseOrder) => (purchaseOrder.sourceQuoteId ?? job.quoteId) === quote.id);
  const activePurchaseOrders = purchaseOrders.filter((purchaseOrder) => purchaseOrder.status !== "Void");
  const preTaxCommitment = activePurchaseOrders.reduce((sum, purchaseOrder) => (
    sum + purchaseOrder.lines.reduce((lineSum, line) => lineSum + (Number(line.amount) || 0), 0)
  ), 0);
  const issuedCount = purchaseOrders.filter((purchaseOrder) => purchaseOrder.status === "Issued").length;
  const draftCount = purchaseOrders.filter((purchaseOrder) => purchaseOrder.status === "Draft").length;

  return (
    <div className="page-stack quote-po-layout">
      <section className="panel quote-po-hero">
        <div>
          <span className="eyebrow">{isChangeNotice(quote) ? "CHANGE ORDER PURCHASE ORDERS" : "LINKED JOB PURCHASE ORDERS"}</span>
          <h2>POs from {isChangeNotice(quote) ? quote.changeOrder?.coNumber || quote.number : quote.number}</h2>
          <p>Purchase orders created from this {isChangeNotice(quote) ? "approved Change Order" : "accepted quote"} stay together here and are also shown on Job {job.jobNumber}.</p>
        </div>
        <div className="quote-po-total"><span>Active PO commitment</span><strong>{money(preTaxCommitment)}</strong><small>Pre-tax · void POs excluded</small></div>
      </section>

      <section className="quote-po-kpis" aria-label="Purchase order summary">
        <div><span>Total POs</span><strong>{purchaseOrders.length}</strong><small>Attached to this quote</small></div>
        <div><span>Final</span><strong>{issuedCount}</strong><small>Locked commitments</small></div>
        <div><span>Revisions</span><strong>{draftCount}</strong><small>Currently in progress</small></div>
        <div><span>Job</span><strong>{job.jobNumber}</strong><small>{job.status} · {quote.project || "Project not named"}</small></div>
      </section>

      <section className="panel subcontract-po-panel quote-po-list-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">PURCHASE ORDER REGISTER</span><h2>Attached purchase orders</h2><p>Final POs stay locked. Start a revision to make changes without replacing the previous version.</p></div>
          <span className="po-count-chip">{purchaseOrders.length} PO{purchaseOrders.length === 1 ? "" : "s"}</span>
        </div>
        <div className="data-table-wrap">
          <table className="data-table po-source-table quote-po-table">
            <thead><tr><th>PO number</th><th>Subcontractor</th><th>Vendor quote #</th><th>PO date</th><th>Status</th><th>Pre-tax</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{purchaseOrders.map((purchaseOrder) => {
              const preTax = purchaseOrder.lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
              return (
                <tr key={purchaseOrder.id}>
                  <td data-label="PO number"><strong>{purchaseOrder.number || "Not assigned"}</strong><small>Revision {purchaseOrder.revision}</small></td>
                  <td data-label="Subcontractor"><strong>{purchaseOrder.vendorName || "Not recorded"}</strong><small>{purchaseOrder.vendorContact || purchaseOrder.vendorEmail || "No contact selected"}</small></td>
                  <td data-label="Vendor quote #">{purchaseOrder.vendorQuoteNumber || "—"}</td>
                  <td data-label="PO date">{shortDate(purchaseOrder.issueDate)}</td>
                  <td data-label="Status"><span className={`po-status po-${purchaseOrder.status.toLowerCase()}`}>{purchaseOrderStatusLabel(purchaseOrder)}</span></td>
                  <td data-label="Pre-tax"><strong>{money(preTax)}</strong></td>
                  <td className="po-row-actions">
                    <button className="button secondary compact" disabled={purchaseOrder.status === "Void"} onClick={() => onEditPurchaseOrder(job.id, purchaseOrder.id)}>{purchaseOrder.status === "Draft" ? "Continue revision" : "Edit PO"}</button>
                    <button className="button primary compact" disabled={purchaseOrder.status === "Void"} onClick={() => onDownloadPurchaseOrder(job.id, purchaseOrder.id)}>{purchaseOrder.status === "Draft" ? "Download & finalize" : "Download PDF"}</button>
                    <PurchaseOrderHistory state={state} job={job} purchaseOrder={purchaseOrder} />
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function QuoteDivisions({ quote }: { quote: Quote }) {
  const [showAll, setShowAll] = useState(true);
  const totals = quoteTotals(quote);
  const divisions = divisionSummaries(quote);
  const visibleDivisions = showAll ? divisions : divisions.filter((division) => division.lineCount > 0);
  const assignedLines = quote.lines.filter((line) => line.included && line.division?.trim()).length;
  const includedLines = quote.lines.filter((line) => line.included).length;
  return (
    <div className="division-layout">
      <section className="panel division-hero">
        <div><span className="eyebrow">BID FORM BREAKDOWN · STEP 5 OF 7</span><h2>Pricing by construction division</h2><p>Each included estimate row rolls into its assigned division. These bid prices reconcile to the pre-tax quote total.</p></div>
        <div className="division-hero-total"><span>Pre-tax bid total</span><strong>{money(totals.subtotal)}</strong><small>{assignedLines} of {includedLines} included rows assigned</small></div>
      </section>
      <section className="panel division-table-panel">
        <div className="panel-heading division-heading"><div><span className="eyebrow">INTERNAL BID FORM</span><h2>Division breakdown</h2></div><label className="division-show-all"><input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} /><span>Show unused divisions</span></label></div>
        <div className="data-table-wrap">
          <table className="data-table division-table">
            <thead><tr><th>Division</th><th>Rows</th><th>Direct cost</th><th>Markup / profit</th><th>Bid price</th><th>Share</th></tr></thead>
            <tbody>
              {visibleDivisions.map((division) => <tr key={division.division} className={division.lineCount ? "" : "unused-division"}><td data-label="Division"><strong>{division.division}</strong></td><td data-label="Rows">{division.lineCount || "—"}</td><td data-label="Direct cost">{division.lineCount ? money(division.directCost) : "—"}</td><td data-label="Markup / profit">{division.lineCount ? money(division.profit) : "—"}</td><td data-label="Bid price"><strong>{division.lineCount ? money(division.bidPrice) : "—"}</strong></td><td data-label="Share">{division.lineCount ? percent(division.share) : "—"}</td></tr>)}
            </tbody>
            <tfoot><tr><td data-label="Division"><strong>Total included bid</strong></td><td data-label="Rows">{includedLines}</td><td data-label="Direct cost">{money(totals.directCost)}</td><td data-label="Markup / profit">{money(totals.profit)}</td><td data-label="Bid price"><strong>{money(totals.subtotal)}</strong></td><td data-label="Share">100.0%</td></tr></tfoot>
          </table>
        </div>
        <div className="division-note"><strong>How to change a division:</strong><span>Open the Estimate tab and choose the Division directly on each row. Price Book items select their saved division automatically.</span></div>
      </section>
    </div>
  );
}

function QuoteProposal({ state, quote, quoteNumberConfirmed }: { state: AppState; quote: Quote; quoteNumberConfirmed: boolean }) {
  const totals = quoteTotals(quote);
  const changeNotice = isChangeNotice(quote);
  const approvedChange = changeNotice && quote.status === "Won" && Boolean(quote.changeOrder);
  const documentTitle = approvedChange ? "Change Order" : changeNotice ? "Contemplated Change Notice" : quote.customerQuoteType === "Budget Quote" ? "Budget Proposal" : "Proposal";
  const documentEyebrow = approvedChange ? "APPROVED CHANGE ORDER" : changeNotice ? "CHANGE PROPOSAL" : "";
  const documentNumber = approvedChange ? quote.changeOrder?.coNumber || quote.number : quote.number;
  const documentNumberLabel = approvedChange ? "CHANGE ORDER NUMBER" : changeNotice ? "CCN NUMBER" : "PROPOSAL NUMBER";
  const customerDocumentSubtotal = approvedChange ? quote.changeOrder?.approvedAmount ?? totals.subtotal : totals.subtotal;
  const client = state.clients.find((item) => item.id === quote.clientId);
  const projectAddress = quote.address?.trim() || client?.sites.find((site) => site.label.trim().toLocaleLowerCase() === quote.site.trim().toLocaleLowerCase())?.address?.trim() || "";
  const style = "jgc-classic" as ProposalStyle;
  const required = quote.lines.filter((line) => line.included);
  const optional = quote.lines.filter((line) => line.classification === "Optional" && !line.included);
  const scope = customerScopeLines(quote);
  const notes = proposalTextLines(quote.proposalNotes);
  const sections = sectionSummaries(quote);
  const taxExtra = true;
  const costBreakdownRows = proposalCostBreakdownRows(state, quote);
  const documentWording = (value: string) => changeNotice ? value : proposalWording(value);
  const introduction = changeNotice ? approvedChange ? "This Change Order confirms the approved adjustment to the work and contract value described below." : "We are pleased to submit our price for the contemplated change described below. This work is separate from the original contract until approved in writing." : documentWording(state.settings.proposalIntro);
  const company = {
    phone: state.settings.companyPhone ?? "(613) 932-1293",
    fax: state.settings.companyFax ?? "(613) 937-3656",
    address: state.settings.companyAddress ?? "830 Campbell St. Unit 3",
    city: state.settings.companyCity ?? "Cornwall, Ontario",
    postal: state.settings.companyPostalCode ?? "K6H 6L7",
    signatory: proposalSignatoryName(state, quote),
  };
  const sharedOptional = optional.length > 0 && (
    <section className="proposal-section optional-proposal">
      <div className="proposal-section-title"><span>{style === "jgc-classic" ? "03" : "02"}</span><h3>Optional work</h3></div>
      <p className="section-note">Available if requested and not included in the base proposal price.</p>
      <table className="proposal-table"><tbody>{optional.map((line) => <tr key={line.id}><td data-label="Optional work"><strong>{documentWording(line.description)}</strong>{line.customerNote && <small>{documentWording(line.customerNote)}</small>}</td><td data-label="Amount">{money(lineSellPrice(line, quote.defaultMarkup))}</td></tr>)}</tbody></table>
    </section>
  );
  return (
    <div className="proposal-workspace">
      <div className="proposal-toolbar">
        <div><span className="eyebrow">CUSTOMER VIEW · STEP 6 OF 7</span><h2>{changeNotice ? "Change proposal preview" : "Proposal preview"}</h2><p>JGC Classic lump sum. Internal costs, markup and vendors remain hidden unless you enable the optional breakdown.</p></div>
        <div className="proposal-toolbar-actions"><button className="button primary" disabled={!quoteNumberConfirmed} onClick={() => void downloadCustomerProposal(state, quote)}>⇩ {changeNotice ? "Change Proposal" : "Proposal"} PDF</button></div>
      </div>
      <article className={`proposal-paper ${style === "jgc-classic" ? "classic-proposal hybrid-classic-proposal" : "modern-proposal"}`}>
        {style === "jgc-classic" ? (
          <>
            <header className="hybrid-letterhead">
              <img src="./jgc-logo-transparent.png" alt="John Gordon Construction" />
              <div className="hybrid-company-contact">
                <span>GENERAL CONTRACTOR</span>
                <div><p><strong>{company.phone}</strong><small>Phone</small></p><p><strong>{company.fax}</strong><small>Fax</small></p></div>
                <address>{company.address}<br />{company.city} {company.postal}</address>
              </div>
            </header>
            <div className="hybrid-titlebar">
              <div>{documentEyebrow && <span>{documentEyebrow}</span>}<h1>{documentTitle}</h1></div>
              <div className="hybrid-quote-id"><span>{documentNumberLabel}</span><strong>{documentNumber}</strong><small>{changeNotice && approvedChange ? `${quote.number} · ` : ""}Revision {quote.revision}</small></div>
            </div>
            {quote.demo && <div className="demo-watermark">DEMO ONLY — VERIFY OR DELETE</div>}
            <section className={`hybrid-meta ${projectAddress ? "has-address" : ""}`}>
              <div className="document-client"><span>Prepared for</span><strong>{client?.name || "Client not selected"}</strong>{quote.site?.trim() && <p className="document-site">{quote.site.trim()}</p>}{projectAddress && <p className="document-address">{projectAddress}</p>}{(quote.proposalAttention || client?.contact) && <p>Attention: {quote.proposalAttention || client?.contact}</p>}</div>
              <div className="document-project"><span>Project</span><strong>{quote.project || "Project not named"}</strong>{changeNotice && <p>Change: {quote.changeTitle || "Change not named"}</p>}{quote.reference && <p>Reference: {quote.reference}</p>}</div>
              <div className="document-date"><span>{changeNotice ? approvedChange ? "Approved date" : "CCN date" : "Proposal date"}</span><strong>{shortDate(approvedChange ? quote.changeOrder?.approvedDate || quote.quoteDate : quote.quoteDate)}</strong>{!approvedChange && <p>Valid until {shortDate(quote.validUntil)}</p>}{changeNotice && quote.changeRequestedBy && <p>Requested by {quote.changeRequestedBy}</p>}</div>
            </section>
            <section className="hybrid-intro"><p>{introduction}</p></section>
          </>
        ) : (
          <>
            <header className="jgc-letterhead">
              <div className="letterhead-contact"><strong>Phone:</strong> {company.phone}<br /><strong>Fax:</strong> {company.fax}</div>
              <img src="./jgc-letterhead-logo.jpg" alt="John Gordon Construction" />
              <div className="letterhead-address">{company.address}<br />{company.city}<br />{company.postal}</div>
            </header>
            <div className="letterhead-title"><h1>{documentTitle}</h1><p>{documentNumber} · Revision {quote.revision}</p></div>
            {quote.demo && <div className="demo-watermark">DEMO ONLY — VERIFY OR DELETE</div>}
            <section className={`hybrid-meta ${projectAddress ? "has-address" : ""}`}>
              <div className="document-client"><span>Prepared for</span><strong>{client?.name || "Client not selected"}</strong>{quote.site?.trim() && <p className="document-site">{quote.site.trim()}</p>}{projectAddress && <p className="document-address">{projectAddress}</p>}{(quote.proposalAttention || client?.contact) && <p>Attention: {quote.proposalAttention || client?.contact}</p>}</div>
              <div className="document-project"><span>Project</span><strong>{quote.project || "Project not named"}</strong>{changeNotice && <p>Change: {quote.changeTitle || "Change not named"}</p>}{quote.reference && <p>Reference: {quote.reference}</p>}</div>
              <div className="document-date"><span>{changeNotice ? approvedChange ? "Approved date" : "CCN date" : "Proposal date"}</span><strong>{shortDate(approvedChange ? quote.changeOrder?.approvedDate || quote.quoteDate : quote.quoteDate)}</strong>{!approvedChange && <p>Valid until {shortDate(quote.validUntil)}</p>}{changeNotice && quote.changeRequestedBy && <p>Requested by {quote.changeRequestedBy}</p>}</div>
            </section>
            <section className="classic-intro"><p>{introduction}</p></section>
          </>
        )}

        {style === "jgc-classic" && (
          <>
            <section className="hybrid-document-section">
              <header><span>01</span><div><small>PROJECT SCOPE</small><h2>Scope of Work</h2></div></header>
              <ol className="hybrid-scope-list">{scope.map((item, index) => <li key={index}><ProposalRichText useProposalWording={!changeNotice} value={item} /></li>)}</ol>
            </section>
            <section className="hybrid-document-section hybrid-notes-section">
              <header><span>02</span><div><small>ASSUMPTIONS & CLARIFICATIONS</small><h2>Notes</h2></div></header>
              {notes.length > 0 ? <ul className="hybrid-notes-list">{notes.map((item, index) => <li key={index}><ProposalRichText useProposalWording={!changeNotice} value={item} /></li>)}</ul> : <p className="hybrid-empty-note">No additional project notes recorded.</p>}
              {(quote.inclusions || quote.exclusions) && <div className="hybrid-clarifications">{quote.inclusions && <div><span>Included</span><ProposalClarificationLines useProposalWording={!changeNotice} value={quote.inclusions} /></div>}{quote.exclusions && <div><span>Excluded</span><ProposalClarificationLines useProposalWording={!changeNotice} value={quote.exclusions} /></div>}</div>}
            </section>
            {sharedOptional}
            {quote.proposalShowCostBreakdown && <section className="proposal-cost-breakdown"><h2>Cost Breakdown</h2>{costBreakdownRows.length ? costBreakdownRows.map((row) => <div key={row.key}><span>{documentWording(row.label)}{row.quoteDescription && <small className="proposal-quote-description">{documentWording(row.quoteDescription)}</small>}</span><strong>{money(row.amount)}</strong></div>) : <p>No cost breakdown lines selected.</p>}<footer><span>{changeNotice ? "Change total" : "Proposal total"}</span><strong>{money(customerDocumentSubtotal)}</strong></footer></section>}
            <section className="hybrid-lump-sum">
              <div><span>{changeNotice ? approvedChange ? "APPROVED CHANGE ORDER" : "LUMP SUM CHANGE PROPOSAL" : "LUMP SUM PROPOSAL"}</span><p>{changeNotice ? "Complete the changed Scope of Work above in a good and workmanlike manner." : "Complete the Scope of Work above in a good and workmanlike manner."}</p><small>{dollarsInWords(customerDocumentSubtotal)} Dollars</small></div>
              <div><strong>{money(customerDocumentSubtotal)}</strong><span>HST Extra</span></div>
            </section>
          </>
        )}

        {style === "section-summary" && (
          <>
            <section className="proposal-section"><div className="proposal-section-title"><span>01</span><h3>Scope and pricing by section</h3></div><table className="proposal-table section-summary-table"><thead><tr><th>Section / phase</th><th>Amount</th></tr></thead><tbody>{sections.map((section) => <tr key={section.section}><td data-label="Section / phase"><strong>{section.section}</strong><small>{documentWording(section.descriptions.join(" · "))}</small></td><td data-label="Amount">{money(section.total)}</td></tr>)}</tbody></table></section>
            {sharedOptional}
          </>
        )}

        {style === "detailed" && (
          <>
            <section className="proposal-section"><div className="proposal-section-title"><span>01</span><h3>Scope and pricing</h3></div><table className="proposal-table"><thead><tr><th>Description</th><th>Qty</th><th>Unit</th><th>Amount</th></tr></thead><tbody>{required.map((line) => <tr key={line.id}><td data-label="Description"><strong>{documentWording(line.description)}</strong>{line.classification === "Allowance" && <span className="proposal-tag">Allowance</span>}{line.classification === "Optional" && <span className="proposal-tag selected">Selected option</span>}{line.customerNote && <small>{documentWording(line.customerNote)}</small>}</td><td data-label="Qty">{numberFormatter.format(line.quantity)}</td><td data-label="Unit">{line.unit}</td><td data-label="Amount">{money(lineSellPrice(line, quote.defaultMarkup))}</td></tr>)}</tbody></table></section>
            {sharedOptional}
          </>
        )}

        {style !== "jgc-classic" && <section className="proposal-bottom-grid"><div className="proposal-terms"><h3>Inclusions</h3><ProposalClarificationLines useProposalWording={!changeNotice} value={quote.inclusions || "As specifically listed above."} /><h3>Exclusions</h3><ProposalClarificationLines useProposalWording={!changeNotice} value={quote.exclusions || "No exclusions recorded."} /><h3>Terms</h3><p><ProposalRichText useProposalWording={!changeNotice} value={quote.terms} /></p></div><ProposalTotals quote={quote} totals={totals} taxExtra={taxExtra} /></section>}
        {style === "jgc-classic" && !taxExtra && <ProposalTotals quote={quote} totals={totals} taxExtra={false} />}
        <section className={`classic-legal ${style === "jgc-classic" ? "hybrid-legal" : ""}`}><h3>Terms</h3><p><ProposalRichText useProposalWording={!changeNotice} value={quote.terms} /></p><p><strong>HST Extra</strong></p></section>
        <section className={`proposal-signoff ${style === "jgc-classic" ? "hybrid-signoff" : ""}`}><div /><div><span>Respectfully submitted,</span><strong>{company.signatory}</strong><small>John Gordon Construction</small></div></section>
        <section className={`classic-acceptance ${style === "jgc-classic" ? "hybrid-acceptance" : ""}`}><h2>{approvedChange ? "APPROVAL RECORD" : "ACCEPTANCE"}</h2><p>{changeNotice ? approvedChange ? `Approved by ${quote.changeOrder?.approvedBy || "the customer"} on ${shortDate(quote.changeOrder?.approvedDate || quote.quoteDate)}${quote.changeOrder?.customerReference ? ` under reference ${quote.changeOrder.customerReference}` : ""}.` : "By signing below, the undersigned authorizes John Gordon Construction Inc. to proceed with this change and agrees that the amount stated will be added to or deducted from the contract according to the terms herein." : "You are hereby authorized to furnish all materials and labour to complete the work mentioned in the above proposal. The undersigned agrees to pay the amount stated in this proposal according to the terms herein."}</p>{!approvedChange && <div><span>Signature</span><span>Print name</span><span>Date</span></div>}</section>
        <footer className="proposal-footer"><strong>John Gordon Construction Inc.</strong><span>Prepared by {quote.preparedBy || "JGC Estimating"}</span><span>{changeNotice ? `${approvedChange ? "CO" : "CCN"} ${documentNumber}` : `Proposal ${quote.number}`} · Rev {quote.revision}</span></footer>
      </article>
    </div>
  );
}

function ProposalTotals({ quote, totals, taxExtra }: { quote: Quote; totals: ReturnType<typeof quoteTotals>; taxExtra: boolean }) {
  return <div className="proposal-totals"><div><span>Subtotal</span><strong>{money(totals.subtotal)}</strong></div>{!taxExtra && <><div><span>{quote.taxName} ({percent(quote.taxRate, 0)})</span><strong>{money(totals.tax)}</strong></div><div className="proposal-grand"><span>Total</span><strong>{money(totals.total)}</strong></div></>}{taxExtra && <div className="proposal-grand"><span>Total before {quote.taxName}</span><strong>{money(totals.subtotal)}</strong></div>}{quote.depositPercent > 0 && <div><span>Deposit ({percent(quote.depositPercent, 0)})</span><strong>{money(totals.deposit)}</strong></div>}</div>;
}

function savedRevisionQuote(snapshot: string): Quote | null {
  try {
    const parsed = JSON.parse(snapshot) as Quote;
    return parsed && Array.isArray(parsed.lines) ? parsed : null;
  } catch {
    return null;
  }
}

function QuoteHistory({ state, quote }: { state: AppState; quote: Quote }) {
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [savedPdfQuote, setSavedPdfQuote] = useState<Quote | null>(null);
  const activity = state.activity.filter((entry) => entry.quoteId === quote.id);
  const selectedRevision = quote.revisions.find((revision) => revision.id === selectedRevisionId) ?? null;
  const selectedSnapshot = selectedRevision ? savedRevisionQuote(selectedRevision.snapshot) : null;
  const currentVersionLabel = quote.status === "Draft" ? "Current editable revision" : quote.status === "Finished" ? "Current finished and locked revision" : `Current ${quote.status.toLowerCase()} version`;
  const changeNotice = isChangeNotice(quote);
  const approvalHistory = [...(quote.changeOrderHistory ?? []), ...(quote.changeOrder ? [quote.changeOrder] : [])];

  return (
    <>
      <div className="history-layout">
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">SAVED VERSIONS · STEP 7 OF 7</span><h2>{changeNotice ? "CCN and Change Order history" : "Quote history"}</h2><p>Each finished revision is frozen here when the {changeNotice ? "CCN or Change Order" : "quote"} is re-opened. Its Estimate, Breakdown and Proposal can be regenerated exactly from the saved snapshot.</p></div></div>
          <div className="revision-list">
            <div className="revision-card current"><div className="revision-marker">R{quote.revision}</div><div><strong>{currentVersionLabel}</strong><span>Last changed {timeAgo(quote.updatedAt)}</span></div><div><strong>{money(quoteTotals(quote).total)}</strong><small>incl. {quote.taxName}</small></div></div>
            {[...quote.revisions].reverse().map((revision) => (
              <button type="button" className="revision-card revision-card-button" key={revision.id} onClick={() => setSelectedRevisionId(revision.id)}>
                <div className="revision-marker">R{revision.revision}</div>
                <div><strong>{revision.revision === 0 ? "Original finished quote" : `Finished Revision ${revision.revision}`}</strong><span>Saved {shortDate(revision.issuedAt)}</span><small>View saved documents →</small></div>
                <div><strong>{money(revision.total)}</strong><small>frozen snapshot</small></div>
              </button>
            ))}
            {!quote.revisions.length && quote.status === "Draft" && <p className="empty-copy">Finish this {changeNotice ? "CCN" : "quote"} to lock the original. If it is later re-opened, the original documents will be preserved here before Revision 1 becomes editable.</p>}
            {!quote.revisions.length && quote.status === "Finished" && <p className="empty-copy">This finished revision is locked as the current version. Re-open it to move these exact documents into saved History and begin Revision {quote.revision + 1}.</p>}
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><span className="eyebrow">ACTIVITY</span><h2>{changeNotice ? "Change timeline" : "Quote timeline"}</h2></div></div>
          <div className="timeline">
            {activity.map((entry) => <div key={entry.id}><span className="timeline-dot" /><div><strong>{entry.title}</strong><p>{entry.detail}</p><small>{timeAgo(entry.createdAt)}</small></div></div>)}
          </div>
        </section>
      </div>

      {changeNotice && approvalHistory.length > 0 && <section className="panel change-approval-history">
        <div className="panel-heading"><div><span className="eyebrow">APPROVAL REGISTER</span><h2>Change Order approvals</h2><p>Earlier approvals remain preserved when an approved Change Order is revised.</p></div></div>
        <div className="data-table-wrap"><table className="data-table"><thead><tr><th>CO</th><th>CCN revision</th><th>Approved date</th><th>Approved by</th><th>Method / reference</th><th>Approved amount</th></tr></thead><tbody>
          {approvalHistory.map((approval) => <tr key={approval.id}><td data-label="CO"><strong>{approval.coNumber}</strong></td><td data-label="CCN revision">Rev {approval.quoteRevision}</td><td data-label="Approved date">{shortDate(approval.approvedDate)}</td><td data-label="Approved by">{approval.approvedBy}</td><td data-label="Method / reference"><strong>{approval.approvalMethod}</strong><small>{approval.customerReference || "No reference"}</small></td><td data-label="Approved amount"><strong>{money(approval.approvedAmount)}</strong><small>Pre-tax</small></td></tr>)}
        </tbody></table></div>
      </section>}

      {selectedRevision && selectedSnapshot && (
        <div className="modal-layer" role="presentation" onMouseDown={() => setSelectedRevisionId(null)}>
          <section className="modal-card revision-preview-modal" role="dialog" aria-modal="true" aria-labelledby="revision-preview-title" onMouseDown={(event) => event.stopPropagation()}>
            <header>
              <div><span className="eyebrow">FROZEN QUOTE VERSION</span><h2 id="revision-preview-title">{selectedSnapshot.number} · Revision {selectedSnapshot.revision}</h2><p>{selectedSnapshot.project || "Project not named"}</p></div>
              <button aria-label="Close saved revision" onClick={() => setSelectedRevisionId(null)}>×</button>
            </header>
            <div className="revision-preview-content">
              <div className="revision-preview-summary">
                <div><span>Client</span><strong>{clientName(state, selectedSnapshot.clientId)}</strong></div>
                <div><span>Finalized</span><strong>{shortDate(selectedRevision.issuedAt)}</strong></div>
                <div><span>Pre-tax price</span><strong>{money(quoteTotals(selectedSnapshot).subtotal)}</strong></div>
                <div><span>Total with {selectedSnapshot.taxName}</span><strong>{money(quoteTotals(selectedSnapshot).total)}</strong></div>
              </div>
              <div className="revision-scope-preview">
                <span className="eyebrow">CUSTOMER SCOPE</span>
                <ol>{customerScopeLines(selectedSnapshot).map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}</ol>
              </div>
              <div className="data-table-wrap revision-lines-wrap">
                <table className="data-table revision-lines-table">
                  <thead><tr><th>Estimate item</th><th>Qty</th><th>Unit</th><th>Direct cost</th><th>Customer price</th></tr></thead>
                  <tbody>{selectedSnapshot.lines.map((line) => <tr key={line.id}><td data-label="Estimate item"><strong>{line.description || "Untitled item"}</strong><small>{line.section}</small></td><td data-label="Qty">{numberFormatter.format(line.quantity)}</td><td data-label="Unit">{line.unit}</td><td data-label="Direct cost">{money(lineDirectCost(line))}</td><td data-label="Customer price"><strong>{money(lineSellPrice(line, selectedSnapshot.defaultMarkup))}</strong>{!line.included && <small>Not included</small>}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            <footer className="revision-preview-actions">
              <span>This is a read-only copy. The current revision remains unchanged.</span>
              <div><button className="button secondary" onClick={() => setSelectedRevisionId(null)}>Close</button><button className="button secondary" onClick={() => void downloadQuoteBackup(state, selectedSnapshot)}>Complete backup</button><button className="button primary" onClick={() => setSavedPdfQuote(selectedSnapshot)}>Download saved PDFs</button></div>
            </footer>
          </section>
        </div>
      )}
      {savedPdfQuote && <PdfDownloadMenu state={state} quote={savedPdfQuote} onClose={() => setSavedPdfQuote(null)} />}
    </>
  );
}

function ClientsPage({ state, setState, search, setSearch, onAdd, onOpenQuote }: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  search: string;
  setSearch: (value: string) => void;
  onAdd: () => void;
  onOpenQuote: (id: string, tab?: QuoteTab) => void;
}) {
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [emailCopyState, setEmailCopyState] = useState<{ clientId: string; status: "copied" | "failed" } | null>(null);
  const updateClient = (clientId: string, updater: (client: Client) => Client) => setState((current) => ({ ...current, clients: current.clients.map((client) => client.id === clientId ? updater(client) : client) }));
  const copyClientEmail = async (clientId: string, email: string) => {
    try {
      await copyPlainText(email);
      setEmailCopyState({ clientId, status: "copied" });
    } catch {
      setEmailCopyState({ clientId, status: "failed" });
    }
  };
  const normalized = search.toLowerCase();
  const clients = alphabeticalByName(state.clients.filter((client) => `${client.name} ${client.contact} ${(client.contacts ?? []).map((contact) => `${contact.name} ${contact.role}`).join(" ")} ${client.sites.map((site) => site.label).join(" ")}`.toLowerCase().includes(normalized)));
  return (
    <div className="page-stack">
      <PageHeading title="Clients and sites" description="Keep the customer, contact and work location consistent across every quote." actions={<button className="button primary" onClick={onAdd}>＋ Add client</button>} />
      <section className="panel toolbar-panel"><div className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search clients or sites" />{search && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setSearch("")}>{"×"}</button>}</div><span className="toolbar-note">{clients.length} client{clients.length === 1 ? "" : "s"}</span></section>
      <div className="entity-grid">
        {clients.map((client) => {
          const quotes = state.quotes.filter((quote) => !isChangeNotice(quote) && quote.clientId === client.id);
          const openValue = quotes.filter((quote) => quote.status === "Draft" || quote.status === "Finished").reduce((sum, quote) => sum + quoteTotals(quote).subtotal, 0);
          const contacts = client.contacts ?? [];
          const editing = editingClientId === client.id;
          const displayEmail = contacts.find((contact) => contact.email.trim())?.email.trim() || client.email.trim();
          const copyStatus = emailCopyState?.clientId === client.id ? emailCopyState.status : null;
          return (
            <section className="entity-card" key={client.id}>
              <div className="entity-card-head"><div className="entity-monogram">{client.name.slice(0, 2).toUpperCase()}</div><div><h2>{client.name}</h2><p>{contacts.length ? `${contacts.length} attention contact${contacts.length === 1 ? "" : "s"}` : "No contacts recorded"}</p></div>{client.demo && <span className="demo-chip">Demo</span>}</div>
              <div className="entity-stats"><div><span>Open value</span><strong>{money(openValue)}</strong></div><div><span>Quotes</span><strong>{quotes.length}</strong></div><div><span>Sites</span><strong>{client.sites.length}</strong></div></div>
              <div className="site-list"><span className="eyebrow">WORK SITES</span>{client.sites.length ? client.sites.map((site) => <div key={site.id}><strong>{site.label}</strong><span>{site.address || "Address not recorded"}</span></div>) : <p>No work sites yet.</p>}</div>
              {!!contacts.length && <div className="client-contact-summary"><span className="eyebrow">ATTENTION CONTACTS</span>{contacts.map((contact) => <span key={contact.id}><strong>{contact.name}</strong>{contact.role ? ` · ${contact.role}` : ""}</span>)}</div>}
              <div className="entity-card-actions">
                <div>{quotes[0] ? <button className="button secondary compact" onClick={() => onOpenQuote(quotes[0].id)}>Open latest quote</button> : <span>No quotes yet</span>}<button className="button secondary compact" onClick={() => setEditingClientId(editing ? null : client.id)}>{editing ? "Done" : "Edit client"}</button></div>
                {displayEmail ? <div className="client-email-copy"><span>{displayEmail}</span><button type="button" aria-label={`Copy ${displayEmail}`} aria-live="polite" onClick={() => void copyClientEmail(client.id, displayEmail)}><span aria-hidden="true">⧉</span>{copyStatus === "copied" ? "Copied" : copyStatus === "failed" ? "Try again" : "Copy"}</button></div> : <span>{client.phone || "Contact details not recorded"}</span>}
              </div>
              {editing && <div className="client-editor">
                <label className="field"><span>Client name</span><input value={client.name} onChange={(event) => updateClient(client.id, (current) => ({ ...current, name: event.target.value }))} /></label>
                <div className="client-editor-section"><header><div><span className="eyebrow">SITES &amp; ADDRESSES</span><strong>{client.sites.length} saved</strong></div><button className="button secondary compact" onClick={() => updateClient(client.id, (current) => ({ ...current, sites: [...current.sites, { id: uid("site"), label: "", address: "" }] }))}>＋ Site</button></header>{client.sites.map((site) => <div className="client-editor-row" key={site.id}><input aria-label="Site name" value={site.label} placeholder="New site" onChange={(event) => updateClient(client.id, (current) => ({ ...current, sites: current.sites.map((item) => item.id === site.id ? { ...item, label: event.target.value } : item) }))} /><input aria-label="Site address" value={site.address} placeholder="Address" onChange={(event) => updateClient(client.id, (current) => ({ ...current, sites: current.sites.map((item) => item.id === site.id ? { ...item, address: event.target.value } : item) }))} /><button aria-label={`Remove ${site.label || "site"}`} onClick={() => updateClient(client.id, (current) => ({ ...current, sites: current.sites.filter((item) => item.id !== site.id) }))}>×</button></div>)}</div>
                <div className="client-editor-section">
                  <header>
                    <div><span className="eyebrow">ATTENTION CONTACTS</span><strong>{contacts.length} saved</strong></div>
                    <button className="button secondary compact" onClick={() => updateClient(client.id, (current) => ({ ...current, contacts: [...(current.contacts ?? []), { id: uid("client-contact"), name: "", role: "", email: "", phone: "", extension: "" }] }))}>＋ Contact</button>
                  </header>
                  {contacts.map((contact) => <div className="client-contact-editor" key={contact.id}>
                    <input aria-label="Contact name" value={contact.name} placeholder="New contact" onChange={(event) => updateClient(client.id, (current) => ({ ...current, contacts: (current.contacts ?? []).map((item) => item.id === contact.id ? { ...item, name: event.target.value } : item) }))} />
                    <input aria-label="Contact role" value={contact.role} placeholder="Role / department" onChange={(event) => updateClient(client.id, (current) => ({ ...current, contacts: (current.contacts ?? []).map((item) => item.id === contact.id ? { ...item, role: event.target.value } : item) }))} />
                    <input aria-label="Contact email" type="email" value={contact.email} placeholder="Email" onChange={(event) => updateClient(client.id, (current) => ({ ...current, contacts: (current.contacts ?? []).map((item) => item.id === contact.id ? { ...item, email: event.target.value } : item) }))} />
                    <input aria-label="Contact phone" value={formatPhoneNumber(contact.phone)} inputMode="numeric" autoComplete="tel" maxLength={14} placeholder="Phone" onChange={(event) => updateClient(client.id, (current) => ({ ...current, contacts: (current.contacts ?? []).map((item) => item.id === contact.id ? { ...item, phone: formatPhoneNumber(event.target.value) } : item) }))} />
                    <input aria-label="Contact extension" value={contact.extension ?? ""} inputMode="numeric" autoComplete="off" placeholder="Ext." onChange={(event) => updateClient(client.id, (current) => ({ ...current, contacts: (current.contacts ?? []).map((item) => item.id === contact.id ? { ...item, extension: formatPhoneExtension(event.target.value) } : item) }))} />
                    <button aria-label={`Remove ${contact.name || "contact"}`} onClick={() => updateClient(client.id, (current) => ({ ...current, contacts: (current.contacts ?? []).filter((item) => item.id !== contact.id) }))}>×</button>
                  </div>)}
                </div>
              </div>}
            </section>
          );
        })}
      </div>
      {!clients.length && <section className="panel empty-state"><span>◎</span><h3>No clients found</h3><p>Add the first customer and work site.</p><button className="button primary" onClick={onAdd}>Add client</button></section>}
    </div>
  );
}

function PriceBookPage({ state, setState, search, setSearch, category, setCategory, expandedId, setExpandedId, onAdd, onImport, supplierRefreshKey }: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  search: string;
  setSearch: (value: string) => void;
  category: string;
  setCategory: (value: string) => void;
  expandedId: string | null;
  setExpandedId: (id: string | null) => void;
  onAdd: () => void;
  onImport: () => void;
  supplierRefreshKey: number;
}) {
  const [priceBookSection, setPriceBookSection] = useState<"services" | "materials">("services");
  const [pendingDeleteItem, setPendingDeleteItem] = useState<PriceBookItem | null>(null);
  const divisions = ["All", ...Array.from(new Set(state.priceBook.map((item) => item.category))).sort()];
  const normalized = search.toLowerCase();
  const items = state.priceBook.filter((item) => {
    const matchesCategory = category === "All" || item.category === category;
    const matchesSearch = `${item.code} ${item.name} ${item.category} ${item.costType}`.toLowerCase().includes(normalized);
    return matchesCategory && matchesSearch;
  });
  const toggleActive = (itemId: string) => setState((current) => ({ ...current, priceBook: current.priceBook.map((item) => item.id === itemId ? { ...item, active: !item.active } : item) }));
  const updateItem = <K extends keyof PriceBookItem>(itemId: string, field: K, value: PriceBookItem[K]) => {
    setState((current) => ({
      ...current,
      priceBook: current.priceBook.map((item) => item.id === itemId ? { ...item, [field]: value } : item),
    }));
  };
  const updateDefaultVendor = (itemId: string, typedName: string) => {
    const matchedVendor = activeSubcontractors(state.vendors).find((vendor) => vendor.name.trim().toLocaleLowerCase() === typedName.trim().toLocaleLowerCase());
    setState((current) => ({
      ...current,
      priceBook: current.priceBook.map((item) => item.id === itemId ? {
        ...item,
        defaultVendorId: matchedVendor?.id ?? null,
        defaultVendorName: matchedVendor ? "" : typedName,
      } : item),
    }));
  };
  const deleteItem = (item: PriceBookItem) => {
    setState((current) => ({
      ...current,
      priceBook: current.priceBook.filter((candidate) => candidate.id !== item.id),
      quotes: current.quotes.map((quote) => ({
        ...quote,
        lines: quote.lines.map((line) => line.priceBookCode === item.code ? { ...line, priceBookCode: null } : line),
      })),
    }));
    setExpandedId(null);
    setPendingDeleteItem(null);
  };
  const selectPriceBookSection = (section: "services" | "materials") => {
    setPriceBookSection(section);
    setSearch("");
    setCategory("All");
    setExpandedId(null);
  };
  return (
    <div className="page-stack">
      <PageHeading
        title="Price Book"
        description={priceBookSection === "services"
          ? "Reusable subcontract pricing, labour, allowances and installed unit rates such as sq. ft. and ln. ft."
          : "Supplier material costs, price dates and update history kept separately from labour and subcontract pricing."}
        actions={priceBookSection === "services"
          ? <div className="heading-actions"><button className="button primary" onClick={onAdd}>＋ Add service or rate</button></div>
          : undefined}
      />
      <section className="pricebook-section-tabs" role="tablist" aria-label="Price Book sections">
        <button type="button" role="tab" aria-selected={priceBookSection === "services"} className={priceBookSection === "services" ? "active" : ""} onClick={() => selectPriceBookSection("services")}>
          <span className="pricebook-tab-icon">↗</span>
          <span><strong>Services &amp; Assemblies</strong><small>Subcontractors, labour, allowances and installed rates</small></span>
          <b>{state.priceBook.filter((item) => item.active).length}</b>
        </button>
        <button type="button" role="tab" aria-selected={priceBookSection === "materials"} className={priceBookSection === "materials" ? "active" : ""} onClick={() => selectPriceBookSection("materials")}>
          <span className="pricebook-tab-icon">▦</span>
          <span><strong>Material Prices</strong><small>Supplier products, current costs and import history</small></span>
        </button>
      </section>
      {priceBookSection === "services" && <>
      <section className="pricebook-summary">
        <div><span>Active items</span><strong>{state.priceBook.filter((item) => item.active).length}</strong></div>
        <div><span>Live quote packages</span><strong>{state.priceBook.filter((item) => item.liveQuote).length}</strong></div>
        <div><span>Historically priced</span><strong>{state.priceBook.filter((item) => item.typical !== null).length}</strong></div>
        <div><span>Actual-cost verified</span><strong>{state.priceBook.filter((item) => item.actualVerified !== "No").length}</strong></div>
      </section>
      <section className="panel toolbar-panel price-toolbar">
        <div className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product, service or trade" />{search && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setSearch("")}>{"×"}</button>}</div>
        <label className="compact-select"><span>Division</span><select value={category} onChange={(event) => setCategory(event.target.value)}>{divisions.map((item) => <option key={item}>{item}</option>)}</select></label>
        <span className="toolbar-note">{items.length} item{items.length === 1 ? "" : "s"}</span>
      </section>
      <section className="panel table-panel">
        <div className="data-table-wrap">
          <table className="data-table pricebook-table">
            <thead><tr><th>Product / service</th><th>Division</th><th>Cost type</th><th>Unit</th><th>Cost</th><th>Confidence</th><th>Rule</th><th>Active</th><th /></tr></thead>
            <tbody>
              {items.map((item) => (
                <Fragment key={item.id}>
                  <tr className={!item.active ? "inactive-row" : ""} onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}>
                    <td data-label="Product / service"><strong>{item.name}</strong></td>
                    <td data-label="Division">{item.category}</td><td data-label="Cost type">{item.costType}</td><td data-label="Unit">{item.unit}</td>
                    <td data-label="Cost"><strong>{item.typical === null ? "Live quote" : money(item.typical)}</strong></td>
                    <td data-label="Confidence"><span className={`confidence-chip ${item.confidence.toLowerCase().replace("-", "")}`}>{item.confidence}</span></td>
                    <td data-label="Rule">{item.liveQuote ? <span className="live-quote-chip">Live quote</span> : item.pricingBasis}</td>
                    <td data-label="Active" onClick={(event) => event.stopPropagation()}><label className="switch"><input type="checkbox" checked={item.active} onChange={() => toggleActive(item.id)} /><span /></label></td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <div className="price-row-actions">
                        <button className={`row-caret price-edit-button ${expandedId === item.id ? "active" : ""}`} aria-label={`Edit ${item.name}`} aria-expanded={expandedId === item.id} onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}>{expandedId === item.id ? "✓" : "✎"}</button>
                        <button className="price-delete-button" aria-label={`Delete ${item.name}`} title="Delete item" onClick={() => setPendingDeleteItem(item)}>×</button>
                      </div>
                    </td>
                  </tr>
                  {expandedId === item.id && (
                    <tr className="price-detail-row">
                      <td colSpan={9}>
                        <div className="price-edit-panel">
                          <div className="price-edit-heading"><div><span className="eyebrow">EDIT PRICE BOOK ITEM</span><h3>{item.name}</h3></div><span className="autosave-chip">● Saves automatically</span></div>
                          <div className="form-grid price-edit-grid">
                            <label className="field wide-field"><span>Product / service name</span><input value={item.name} onChange={(event) => updateItem(item.id, "name", event.target.value)} /></label>
                            <label className="field"><span>Division</span><select value={item.category} onChange={(event) => updateItem(item.id, "category", event.target.value)}>{!constructionDivisions.includes(item.category) && <option value={item.category}>{item.category}</option>}{constructionDivisions.map((division) => <option key={division}>{division}</option>)}</select></label>
                            <label className="field"><span>Cost type</span><select value={item.costType} onChange={(event) => updateItem(item.id, "costType", event.target.value as CostType)}>{costTypeOptions.map((type) => <option key={type}>{type}</option>)}</select></label>
                            <label className="field"><span>Unit pricing</span><select value={unitPricingChoice(item.unit)} onChange={(event) => updateItem(item.id, "unit", event.target.value === "__custom__" ? "" : event.target.value)}>{unitPricingOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}<option value="__custom__">Custom — Type your own unit</option></select></label>
                            {unitPricingChoice(item.unit) === "__custom__" && <label className="field"><span>Custom unit</span><input value={item.unit} onChange={(event) => updateItem(item.id, "unit", event.target.value)} placeholder="e.g. /hole, m³, /fixture" /></label>}
                            {item.costType === "Sub / Vendor" && <label className="field wide-field"><span>Default subcontractor</span><SearchablePicker value={state.vendors.find((vendor) => vendor.id === item.defaultVendorId)?.name ?? item.defaultVendorName ?? ""} options={activeSubcontractors(state.vendors).map((vendor) => ({ id: vendor.id, label: vendor.name, detail: vendor.trade || undefined }))} placeholder="Search or type a subcontractor" ariaLabel={`Default subcontractor for ${item.name}`} allowCustom onChange={(value) => updateDefaultVendor(item.id, value)} onSelect={(option) => updateDefaultVendor(item.id, option.label)} /></label>}
                            <label className="field"><span>Cost</span><div className="input-prefix"><span>$</span><input type="number" min="0" step="0.01" value={item.typical ?? ""} onChange={(event) => updateItem(item.id, "typical", event.target.value === "" ? null : Number(event.target.value))} placeholder={item.liveQuote ? "Live quote required" : "No default"} /></div></label>
                            <label className="field"><span>Default markup</span><div className="input-suffix"><ClearableNumberInput min="0" step="0.5" value={item.markup * 100} onValueChange={(value) => updateItem(item.id, "markup", (value ?? 0) / 100)} /><span>%</span></div></label>
                            <label className="field"><span>Default proposal class</span><select value={item.defaultClass} onChange={(event) => updateItem(item.id, "defaultClass", event.target.value as QuoteClass)}><option>Required</option><option>Allowance</option><option>Optional</option></select></label>
                            <label className="field"><span>Pricing confidence</span><select value={item.confidence} onChange={(event) => updateItem(item.id, "confidence", event.target.value as PriceBookItem["confidence"])}><option>Low</option><option>Low-Medium</option><option>Medium</option><option>High</option><option>Project-specific</option></select></label>
                            <label className="field"><span>Pricing year</span><ClearableNumberInput min="2000" max="2100" value={item.pricingYear} emptyValue={2000} normalizeValue={(value) => Math.min(2100, Math.max(2000, Math.round(value)))} onValueChange={(value) => updateItem(item.id, "pricingYear", value ?? 2000)} /></label>
                            <label className="field"><span>Actual-cost verified?</span><select value={item.actualVerified} onChange={(event) => updateItem(item.id, "actualVerified", event.target.value)}><option>No</option><option>Partial</option><option>Yes</option></select></label>
                            <label className="check-field"><input type="checkbox" checked={item.liveQuote} onChange={(event) => updateItem(item.id, "liveQuote", event.target.checked)} /><span><strong>Require a current vendor quote</strong><small>Leave the reusable cost blank when this is project-specific.</small></span></label>
                            <label className="check-field"><input type="checkbox" checked={item.active} onChange={(event) => updateItem(item.id, "active", event.target.checked)} /><span><strong>Active in new estimates</strong><small>Inactive items remain in the library but do not appear in the quote picker.</small></span></label>
                            <label className="field full"><span>Pricing basis / rule</span><input value={item.pricingBasis} onChange={(event) => updateItem(item.id, "pricingBasis", event.target.value)} /></label>
                            <label className="field"><span>Recommended use</span><textarea rows={4} value={item.recommendedUse} onChange={(event) => updateItem(item.id, "recommendedUse", event.target.value)} /></label>
                            <label className="field"><span>Included components</span><textarea rows={4} value={item.includedComponents} onChange={(event) => updateItem(item.id, "includedComponents", event.target.value)} /></label>
                            <label className="field"><span>Adjust / exclude</span><textarea rows={4} value={item.adjustExclude} onChange={(event) => updateItem(item.id, "adjustExclude", event.target.value)} /></label>
                            <label className="field"><span>Evidence / internal note</span><textarea rows={4} value={item.note} onChange={(event) => updateItem(item.id, "note", event.target.value)} /></label>
                          </div>
                          {item.costType === "Labour & Materials" && <div className="blended-rate-guide"><strong>Blended installed rate</strong><span>For painting, enter the measured floor area as the quote quantity, use “Floor SF” as the unit, and enter one direct cost per square foot that includes labour, paint and materials.</span></div>}
                          <div className="price-edit-footnote"><strong>Existing quotes stay unchanged.</strong><span>These edits become the defaults only when this item is added to a future estimate.</span></div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="evidence-banner"><span>i</span><div><strong>Defaults for future estimates.</strong><p>These services and installed rates include subcontract packages, labour, equipment and labour-and-material assemblies. Project overrides stay on the quote, and existing estimates never change.</p></div></div>
      </>}
      {priceBookSection === "materials" && <>
        <section className="panel toolbar-panel material-price-toolbar">
          <div className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search material, supplier or supplier reference" />{search && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setSearch("")}>{"×"}</button>}</div>
          <div className="material-price-toolbar-note"><strong>Material names drive future updates.</strong><span>Spreadsheet rows can move without breaking the pricing match.</span></div>
        </section>
        <SupplierCatalogSection search={search} divisions={constructionDivisions} refreshKey={supplierRefreshKey} onImport={onImport} />
      </>}
      {pendingDeleteItem && (
        <div className="modal-layer" role="presentation" onMouseDown={() => setPendingDeleteItem(null)}>
          <section className="modal-card confirm-card" role="dialog" aria-modal="true" aria-labelledby="delete-price-item-title" onMouseDown={(event) => event.stopPropagation()}>
            <header><div><span className="eyebrow danger-eyebrow">DELETE PRICE BOOK ITEM</span><h2 id="delete-price-item-title">Delete {pendingDeleteItem.name}?</h2></div><button aria-label="Cancel deletion" onClick={() => setPendingDeleteItem(null)}>×</button></header>
            <div className="confirm-content"><div className="confirm-line-name"><span>{pendingDeleteItem.category || "General"}</span><strong>{pendingDeleteItem.name}</strong></div><p>This removes the item from the Price Book and future quote selections. Existing quote descriptions, costs and prices will stay unchanged.</p></div>
            <footer className="confirm-actions"><button className="button secondary" onClick={() => setPendingDeleteItem(null)}>Keep item</button><button className="button danger-solid" onClick={() => deleteItem(pendingDeleteItem)}>Delete item</button></footer>
          </section>
        </div>
      )}
    </div>
  );
}

function VendorsPage({ state, setState, search, setSearch, onAdd }: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  search: string;
  setSearch: (value: string) => void;
  onAdd: () => void;
}) {
  const [expandedVendorId, setExpandedVendorId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [newContacts, setNewContacts] = useState<Record<string, Partial<VendorContact>>>({});
  const normalized = search.toLowerCase();
  const vendors = alphabeticalByName(state.vendors.filter((vendor) => isSubcontractor(vendor) && `${vendor.name} ${vendor.trade} ${vendor.contact} ${vendor.email} ${vendor.phone} ${(vendor.contacts ?? []).map((contact) => `${contact.name} ${contact.role} ${contact.email} ${contact.phone}`).join(" ")}`.toLowerCase().includes(normalized)));
  const updateVendor = <K extends keyof Vendor>(vendorId: string, field: K, value: Vendor[K]) => {
    setState((current) => ({
      ...current,
      vendors: current.vendors.map((vendor) => vendor.id === vendorId ? { ...vendor, [field]: value } : vendor),
    }));
  };
  const updateContact = <K extends keyof VendorContact>(vendorId: string, contactId: string, field: K, value: VendorContact[K]) => {
    setState((current) => ({
      ...current,
      vendors: current.vendors.map((vendor) => vendor.id === vendorId ? ({
        ...vendor,
        contacts: (vendor.contacts ?? []).map((contact) => contact.id === contactId ? { ...contact, [field]: value } : contact),
      }) : vendor),
    }));
  };
  const syncRequest = async (path: string, method = "GET", body?: Record<string, unknown>) => {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
      const result = await response.json() as { vendors?: Vendor[]; error?: string };
      if (!response.ok || !result.vendors) throw new Error(result.error || "The shared vendor list could not be updated.");
      setState((current) => ({ ...current, vendors: result.vendors! }));
      setMessage("Shared Portal list updated.");
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The shared vendor list could not be updated.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveVendor = (vendor: Vendor) => syncRequest("/api/vendors", "PATCH", { portalRecordId: vendor.portalRecordId, name: vendor.name, address: vendor.address ?? "", trade: vendor.trade, contact: vendor.contact, email: vendor.email, phone: vendor.phone, notes: vendor.notes, status: vendor.status });
  const makeMainContact = async (vendor: Vendor, contact: VendorContact) => {
    const saved = await syncRequest("/api/vendors", "PATCH", { portalRecordId: vendor.portalRecordId, name: vendor.name, trade: vendor.trade, contact: contact.name, email: contact.email, phone: contact.phone, notes: vendor.notes, status: vendor.status });
    if (saved) setMessage(`${contact.name} is now the main contact for ${vendor.name}.`);
  };
  const saveContact = (vendor: Vendor, contact: VendorContact) => syncRequest("/api/vendor-contacts", "PATCH", { portalRecordId: contact.portalRecordId, companyId: vendor.portalRecordId, name: contact.name, role: contact.role, phone: contact.phone, email: contact.email, notes: contact.notes, active: contact.active });
  const removeContact = (contact: VendorContact) => syncRequest("/api/vendor-contacts", "DELETE", { portalRecordId: contact.portalRecordId });
  const addContact = async (vendor: Vendor) => {
    const draft = newContacts[vendor.id] ?? {};
    if (!String(draft.name ?? "").trim()) return setMessage("Enter the contact's name first.");
    const saved = await syncRequest("/api/vendor-contacts", "POST", { companyId: vendor.portalRecordId, name: draft.name, role: draft.role, phone: draft.phone, email: draft.email, notes: draft.notes, active: true });
    if (saved) setNewContacts((current) => ({ ...current, [vendor.id]: {} }));
  };
  return (
    <div className="page-stack">
      <PageHeading title="Vendors" description="The same subcontractor companies and contacts are shared with the Portal." actions={<div className="heading-actions"><button className="button secondary" onClick={() => void syncRequest("/api/vendors")} disabled={busy}>↻ Refresh</button><button className="button primary" onClick={onAdd}>＋ Add subcontractor</button></div>} />
      <div className="estimating-boundary-note"><strong>One shared list</strong><p>Edit companies and contacts here or on the Portal’s Subs/Suppliers page. Both screens use the same records.</p><a href="../admin.html?tab=adminTools&section=subcontractorsSuppliers">Open Subs/Suppliers in Portal →</a></div>
      {message && <div className={`vendor-sync-message ${message.includes("updated") ? "success" : "error"}`}>{message}</div>}
      <section className="panel toolbar-panel"><div className="search-field"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search subcontractor, trade or contact" />{search && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setSearch("")}>{"×"}</button>}</div><span className="toolbar-note">{vendors.length} subcontractor{vendors.length === 1 ? "" : "s"}</span></section>
      <section className="vendor-grid">
        {vendors.map((vendor) => {
          const contacts = (vendor.contacts ?? []).filter((contact) => contact.active);
          const primaryContact = contacts.find((contact) => contact.id === vendor.mainContactId) ?? contacts.find((contact) => contact.name.trim().toLocaleLowerCase() === vendor.contact.trim().toLocaleLowerCase()) ?? contacts[0];
          const draft = newContacts[vendor.id] ?? {};
          return (
            <article className={`vendor-card ${expandedVendorId === vendor.id ? "is-editing" : ""}`} key={vendor.id}>
              <header><div className="vendor-icon">{vendor.trade.slice(0, 1).toUpperCase()}</div><div><h2>{vendor.name}</h2><span>{vendor.trade || "Trade not specified"}</span></div><span className={`vendor-status ${vendor.status.toLowerCase()}`}>{vendor.status}</span></header>
              <div className="vendor-contact"><strong>{contacts.length ? `${contacts.length} contact${contacts.length === 1 ? "" : "s"}` : "No contacts yet"}</strong><span>{primaryContact?.name || vendor.contact || "Add a contact in this card"}{(primaryContact?.role || primaryContact?.phone || primaryContact?.email) ? ` · ${primaryContact?.role || primaryContact?.phone || primaryContact?.email}` : ""}</span></div>
              <div className="vendor-card-actions"><button className="button secondary compact" onClick={() => setExpandedVendorId(expandedVendorId === vendor.id ? null : vendor.id)}>{expandedVendorId === vendor.id ? "Close" : "Edit company & contacts"}</button></div>
              {expandedVendorId === vendor.id && (
                <div className="vendor-edit-panel">
                  <div className="vendor-edit-heading"><div><span className="eyebrow">SHARED PORTAL COMPANY</span><h3>{vendor.name || "Unnamed vendor"}</h3></div><span className="autosave-chip">● Shared with Portal</span></div>
                  <div className="form-grid vendor-edit-grid">
                    <label className="field full"><span>Subcontractor company</span><input value={vendor.name} onChange={(event) => updateVendor(vendor.id, "name", event.target.value)} /></label>
                    <label className="field full"><span>Company address</span><textarea rows={2} maxLength={1000} value={vendor.address ?? ""} onChange={(event) => updateVendor(vendor.id, "address", event.target.value)} /></label>
                    <label className="field"><span>Trade</span><input value={vendor.trade} onChange={(event) => updateVendor(vendor.id, "trade", event.target.value)} placeholder="Painting, electrical, drywall…" /></label>
                    <label className="field"><span>Status</span><select value={vendor.status} onChange={(event) => updateVendor(vendor.id, "status", event.target.value as Vendor["status"])}><option>Active</option><option>Inactive</option></select></label>
                    <label className="field"><span>Contact person</span><input value={vendor.contact} onChange={(event) => updateVendor(vendor.id, "contact", event.target.value)} /></label>
                    <label className="field"><span>Phone</span><input value={formatPhoneNumber(vendor.phone)} onChange={(event) => updateVendor(vendor.id, "phone", formatPhoneNumber(event.target.value))} inputMode="numeric" autoComplete="tel" maxLength={14} /></label>
                    <label className="field full"><span>Email</span><input type="email" value={vendor.email} onChange={(event) => updateVendor(vendor.id, "email", event.target.value)} /></label>
                    <label className="field full"><span>Notes</span><textarea rows={4} value={vendor.notes} onChange={(event) => updateVendor(vendor.id, "notes", event.target.value)} /></label>
                    <div className="vendor-save-row full"><button className="button primary" onClick={() => void saveVendor(vendor)} disabled={busy}>Save company to Portal</button><small>Changes appear on the Portal Subs/Suppliers page immediately.</small></div>
                  </div>
                  <section className="vendor-contacts-section">
                    <div className="vendor-contact-heading"><span className="eyebrow">CONTACTS</span><h3>{contacts.length ? `${contacts.length} saved contact${contacts.length === 1 ? "" : "s"}` : "Add the first contact"}</h3></div>
                    <div className="vendor-contact-list">{contacts.map((contact) => { const isMain = primaryContact?.id === contact.id; return <div className={`vendor-contact-editor ${isMain ? "is-main" : ""}`} key={contact.id}>
                      <div className="vendor-main-contact-row"><span>{isMain ? "★ Main Contact" : "Contact"}</span>{!isMain && <button className="text-button" onClick={() => void makeMainContact(vendor, contact)} disabled={busy}>Make Main Contact</button>}</div>
                      <label className="field"><span>Name</span><input value={contact.name} onChange={(event) => updateContact(vendor.id, contact.id, "name", event.target.value)} /></label>
                      <label className="field"><span>Role / title</span><input value={contact.role} onChange={(event) => updateContact(vendor.id, contact.id, "role", event.target.value)} /></label>
                      <label className="field"><span>Phone</span><input value={formatPhoneNumber(contact.phone)} onChange={(event) => updateContact(vendor.id, contact.id, "phone", formatPhoneNumber(event.target.value))} inputMode="numeric" autoComplete="tel" maxLength={14} /></label>
                      <label className="field"><span>Email</span><input type="email" value={contact.email} onChange={(event) => updateContact(vendor.id, contact.id, "email", event.target.value)} /></label>
                      <label className="field vendor-contact-notes"><span>Notes</span><input value={contact.notes} onChange={(event) => updateContact(vendor.id, contact.id, "notes", event.target.value)} /></label>
                      <div className="vendor-contact-actions"><button className="button primary compact" onClick={() => void saveContact(vendor, contact)} disabled={busy}>Save</button><button className="button danger-ghost compact" onClick={() => void removeContact(contact)} disabled={busy}>Remove</button></div>
                    </div>; })}</div>
                    <div className="vendor-new-contact">
                      <label className="field"><span>New contact name</span><input value={String(draft.name ?? "")} placeholder="New contact" onChange={(event) => setNewContacts((current) => ({ ...current, [vendor.id]: { ...current[vendor.id], name: event.target.value } }))} /></label>
                      <label className="field"><span>Role / title</span><input value={String(draft.role ?? "")} onChange={(event) => setNewContacts((current) => ({ ...current, [vendor.id]: { ...current[vendor.id], role: event.target.value } }))} placeholder="Owner, estimator, plumber…" /></label>
                      <label className="field"><span>Phone</span><input value={formatPhoneNumber(String(draft.phone ?? ""))} onChange={(event) => setNewContacts((current) => ({ ...current, [vendor.id]: { ...current[vendor.id], phone: formatPhoneNumber(event.target.value) } }))} inputMode="numeric" autoComplete="tel" maxLength={14} /></label>
                      <label className="field"><span>Email</span><input type="email" value={String(draft.email ?? "")} onChange={(event) => setNewContacts((current) => ({ ...current, [vendor.id]: { ...current[vendor.id], email: event.target.value } }))} /></label>
                      <button className="button success" onClick={() => void addContact(vendor)} disabled={busy}>＋ Add contact</button>
                    </div>
                  </section>
                </div>
              )}
            </article>
          );
        })}
      </section>
      {!vendors.length && <section className="panel empty-state"><span>◇</span><h3>No subcontractors found</h3><p>Add an active company marked Subcontractor on the Portal’s Subs/Suppliers page.</p><a className="button primary" href="../admin.html?tab=adminTools&section=subcontractorsSuppliers">Open Subs/Suppliers</a></section>}
    </div>
  );
}

function portalLabourForJob(job: Job, actuals: PortalLabourActual[]) {
  const normalizedNumber = job.jobNumber.trim().toLocaleLowerCase();
  return actuals.filter((entry) => (
    (job.portalJobId && entry.portalJobId === job.portalJobId)
    || (!job.portalJobId && entry.jobNumber.trim().toLocaleLowerCase() === normalizedNumber)
  ));
}

function portalLabourTotals(actuals: PortalLabourActual[]) {
  return actuals.reduce((totals, entry) => ({
    hours: totals.hours + entry.hours,
    submittedHours: totals.submittedHours + (entry.sourceStatus === "submitted" ? entry.hours : 0),
    provisionalHours: totals.provisionalHours + (entry.sourceStatus === "provisional" ? entry.hours : 0),
    loadedCost: totals.loadedCost + entry.loadedLabourCost,
    missingRateHours: totals.missingRateHours + entry.missingRateHours,
  }), { hours: 0, submittedHours: 0, provisionalHours: 0, loadedCost: 0, missingRateHours: 0 });
}

function acceptedQuoteBasis(job: Job, linkedQuote: Quote | undefined) {
  const savedAcceptedQuote = savedRevisionQuote(job.acceptedQuoteSnapshot ?? "");
  if (savedAcceptedQuote) {
    return {
      quote: savedAcceptedQuote,
      revision: job.acceptedQuoteRevision ?? savedAcceptedQuote.revision,
    };
  }
  if (!linkedQuote) return { quote: null, revision: null };
  const acceptedAt = Date.parse(job.acceptedAt);
  const acceptedRevision = linkedQuote.revisions
    .map((revision) => ({ revision, quote: savedRevisionQuote(revision.snapshot) }))
    .filter((entry) => entry.quote && (!Number.isFinite(acceptedAt) || Date.parse(entry.revision.issuedAt) <= acceptedAt + 60_000))
    .sort((left, right) => right.revision.revision - left.revision.revision)[0];
  if (acceptedRevision?.quote) return { quote: acceptedRevision.quote, revision: acceptedRevision.revision.revision };
  return { quote: linkedQuote, revision: linkedQuote.revision };
}

function isLabourHourUnit(unit: string) {
  return /^(?:h|hr|hrs|hour|hours)$/i.test(unit.trim());
}

function quotedJobCost(job: Job, linkedQuote: Quote | undefined) {
  return (job.hasQuotedValue || acceptedQuoteBasis(job, linkedQuote).quote) && Number.isFinite(job.acceptedRevenue)
    ? job.acceptedRevenue : null;
}

function labourBudgetForQuote(quote: Quote | null) {
  let carriedCost = 0;
  let carriedHours = 0;
  let labourSources = 0;
  let unitemizedHourSources = 0;
  let unallocatedMixedCost = 0;
  let unallocatedMixedLines = 0;
  if (!quote) return { carriedCost, carriedHours, labourSources, unitemizedHourSources, unallocatedMixedCost, unallocatedMixedLines };

  quote.lines.filter((line) => line.included).forEach((line) => {
    const lineQuantity = Math.max(0, line.quantity || 0);
    if (line.costBuildUp) {
      const labourItems = line.costBuildUp.items.filter((item) => item.kind === "Labour");
      const buildUpTotals = lineBuildUpTotals(line);
      const directCostBeforeRounding = buildUpTotals.total * lineQuantity;
      const labourCostBeforeRounding = buildUpTotals.labour * lineQuantity;
      if (labourCostBeforeRounding > 0) {
        carriedCost += directCostBeforeRounding > 0
          ? lineDirectCost(line) * (labourCostBeforeRounding / directCostBeforeRounding)
          : labourCostBeforeRounding;
        labourSources += 1;
        const hourlyItems = labourItems.filter((item) => isLabourHourUnit(item.unit));
        carriedHours += hourlyItems.reduce((sum, item) => sum + Math.max(0, item.quantity || 0) * lineQuantity, 0);
        if (hourlyItems.length !== labourItems.length) unitemizedHourSources += 1;
      }
      return;
    }
    if (line.costType === "Labour") {
      carriedCost += lineDirectCost(line);
      labourSources += 1;
      if (isLabourHourUnit(line.unit)) carriedHours += lineQuantity;
      else unitemizedHourSources += 1;
      return;
    }
    if (line.costType === "Labour & Materials") {
      unallocatedMixedCost += lineDirectCost(line);
      unallocatedMixedLines += 1;
    }
  });

  return {
    carriedCost: roundMoney(carriedCost),
    carriedHours: roundMoney(carriedHours),
    labourSources,
    unitemizedHourSources,
    unallocatedMixedCost: roundMoney(unallocatedMixedCost),
    unallocatedMixedLines,
  };
}

function jobTotals(job: Job, portalActuals: PortalLabourActual[] = [], changes = {
  revenue: job.approvedRevenueChanges,
  cost: job.approvedCostChanges,
}) {
  const manualActual = job.costs.filter((entry) => entry.type !== "Commitment").reduce((sum, entry) => sum + entry.preTaxAmount, 0);
  const manualLabourEntries = job.costs.filter((entry) => entry.type === "Labour");
  const manualLabourCost = manualLabourEntries.reduce((sum, entry) => sum + entry.preTaxAmount, 0);
  const manualLabourHours = manualLabourEntries.reduce((sum, entry) => sum + (entry.hours ?? 0), 0);
  const portalLabour = portalLabourTotals(portalActuals);
  const actual = manualActual + portalLabour.loadedCost;
  const actualLabourCost = manualLabourCost + portalLabour.loadedCost;
  const labourHours = manualLabourHours + portalLabour.hours;
  const revisedRevenue = roundMoney(job.acceptedRevenue + changes.revenue);
  const revisedBudget = roundMoney(job.originalCostBudget + changes.cost);
  const forecastCost = actual + job.estimateToComplete;
  const profit = revisedRevenue - forecastCost;
  const margin = revisedRevenue > 0 ? profit / revisedRevenue : 0;
  const variance = revisedBudget - forecastCost;
  return { actual, manualActual, manualLabourCost, manualLabourHours, portalLabour, actualLabourCost, labourHours, revisedRevenue, revisedBudget, forecastCost, profit, margin, variance };
}

function secureExternalHref(value: string | undefined) {
  const link = String(value ?? "").trim();
  if (!link) return "";
  try {
    return new URL(link).protocol === "https:" ? link : "";
  } catch {
    return "";
  }
}

function normalizeDocumentLinkUrl(value: string | undefined) {
  const secureLink = secureExternalHref(value);
  if (!secureLink) return "";
  const url = new URL(secureLink);
  url.hash = "";
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.href.toLocaleLowerCase("en-CA");
}

function jobCustomerReference(job: Job, quote?: Quote): string {
  if (job.clientReference !== undefined) return job.clientReference;
  return acceptedQuoteBasis(job, quote).quote?.customerPo ?? "";
}

interface JobInfoDraft {
  clientReference: string;
  jobName: string;
  customer: string;
  siteName: string;
  address: string;
  jobType: string;
  projectManager: string;
  startDate: string;
  targetEndDate: string;
}

interface ShopDrawingDraft {
  number: string;
  title: string;
  division: string;
  vendorName: string;
  consultant: string;
  status: ShopDrawingStatus;
  responsibility: ShopDrawingResponsibility;
  requestedDate: string;
  receivedDate: string;
  submittedDate: string;
  dueDate: string;
  returnedDate: string;
  requiredOnsiteDate: string;
  oneDriveUrl: string;
  notes: string;
  reviewComments: string;
  approvedFileUrl: string;
}

type ShopDrawingEditorState = null | {
  mode: "create" | "edit" | "revision";
  drawingId: string | null;
  draft: ShopDrawingDraft;
  original: string;
  originalRecord: string;
  file?: File;
};

const shopDrawingStatuses: ShopDrawingStatus[] = [
  "Required",
  "Requested from vendor",
  "Received from vendor",
  "Submitted for review",
  "Under review",
  "Approved",
  "Approved as noted",
  "Revise and resubmit",
  "Rejected",
  "Closed",
];

const shopDrawingResponsibilities: ShopDrawingResponsibility[] = ["Vendor", "JGC", "Consultant / Client", "Complete"];

function isApprovedShopDrawing(status: ShopDrawingStatus) {
  return status === "Approved" || status === "Approved as noted";
}

function isOpenShopDrawing(status: ShopDrawingStatus) {
  return !isApprovedShopDrawing(status) && status !== "Closed";
}

function shopDrawingResponsibilityForStatus(status: ShopDrawingStatus): ShopDrawingResponsibility {
  if (status === "Requested from vendor") return "Vendor";
  if ((status === "Submitted for review" || status === "Under review")) return "Consultant / Client";
  if (isApprovedShopDrawing(status) || status === "Closed") return "Complete";
  return "JGC";
}

function shopDrawingDraftFrom(drawing: ShopDrawing): ShopDrawingDraft {
  return {
    number: drawing.number,
    title: drawing.title,
    division: drawing.division,
    vendorName: drawing.vendorName,
    consultant: drawing.consultant,
    status: drawing.status,
    responsibility: drawing.responsibility,
    requestedDate: drawing.requestedDate,
    receivedDate: drawing.receivedDate,
    submittedDate: drawing.submittedDate,
    dueDate: drawing.dueDate,
    returnedDate: drawing.returnedDate,
    requiredOnsiteDate: drawing.requiredOnsiteDate,
    oneDriveUrl: drawing.oneDriveUrl,
    notes: drawing.notes,
    reviewComments: drawing.reviewComments ?? "",
    approvedFileUrl: drawing.approvedFileUrl ?? "",
  };
}

function nextShopDrawingNumber(drawings: ShopDrawing[]) {
  const next = drawings.reduce((largest, drawing) => {
    const match = drawing.number.trim().match(/^SD-(\d+)$/i);
    return match ? Math.max(largest, Number(match[1])) : largest;
  }, 0) + 1;
  return `SD-${String(next).padStart(3, "0")}`;
}

function shopDrawingDateState(drawing: ShopDrawing) {
  if (!drawing.dueDate || !isOpenShopDrawing(drawing.status)) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(`${drawing.dueDate.slice(0, 10)}T12:00:00`);
  const days = Math.ceil((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return "overdue";
  if (days <= 7) return "due-soon";
  return "";
}

function jobInfoDraftFromJob(job: Job | null, quote?: Quote): JobInfoDraft {
  return {
    clientReference: job ? jobCustomerReference(job, quote) : "",
    jobName: job?.portalJobName ?? "",
    customer: job?.portalCustomer ?? "",
    siteName: job?.portalSiteName ?? "",
    address: job?.portalAddress ?? "",
    jobType: job?.jobType ?? "",
    projectManager: job?.projectManager ?? "",
    startDate: job?.startDate ?? "",
    targetEndDate: job?.targetEndDate ?? "",
  };
}

function jobInfoDraftWithSiteAddress(draft: JobInfoDraft, clients: Client[], onlyIfBlank = false): JobInfoDraft {
  if (onlyIfBlank && draft.address.trim()) return draft;
  const normalize = (value: string) => value.trim().toLocaleLowerCase("en-CA");
  const customer = normalize(draft.customer), siteName = normalize(draft.siteName);
  if (!customer || !siteName) return draft;
  const matchingClients = clients.filter((client) => normalize(client.name) === customer);
  if (matchingClients.length !== 1) return draft;
  const matchingSites = matchingClients[0].sites.filter((site) => normalize(site.label) === siteName);
  // Do not guess between duplicate names or erase a manually entered address.
  const address = matchingSites.length === 1 ? matchingSites[0].address.trim() : "";
  return address ? { ...draft, address } : draft;
}

function sharedJobDocumentLinkId(job: Job) {
  const sharedUrl = normalizeDocumentLinkUrl(job.documentLink);
  if (!sharedUrl) return "";
  const matches = (job.documentLinks ?? []).filter((link) => normalizeDocumentLinkUrl(link.url) === sharedUrl);
  const sharedLabel = String(job.documentLinkLabel ?? "").trim().toLocaleLowerCase("en-CA");
  return matches.find((link) => link.label.trim().toLocaleLowerCase("en-CA") === sharedLabel)?.id ?? matches[0]?.id ?? "";
}

function shopDrawingIsSharedWithEmployees(job: Job, drawing: ShopDrawing) {
  const sharedUrl = normalizeDocumentLinkUrl(job.documentLink);
  const drawingUrl = normalizeDocumentLinkUrl(approvedDrawingFile(drawing));
  const sharedLabel = String(job.documentLinkLabel ?? "").trim().toLocaleLowerCase("en-CA");
  return drawing.sharedWithEmployees === true
    && Boolean(sharedUrl)
    && sharedUrl === drawingUrl
    && [`${drawing.number} · ${drawing.title}`, `${drawing.number} · ${drawing.title}`.slice(0, 100)].some(label => sharedLabel === label.trim().toLocaleLowerCase("en-CA"));
}

function JobsPage({ state, setState, currentEstimator, directoryActionTarget, workspaceSaved, onNewJob, job, tab, setTab, onOpen, onBack, onAddCost, onCreateChangeNotice, onOpenQuote, onCreatePurchaseOrder, onEditPurchaseOrder, onDownloadPurchaseOrder, portalLabourActuals, jobCostingStatus, jobCostingMessage, onRefreshJobCosting }: {
  state: AppState;
  setState: React.Dispatch<React.SetStateAction<AppState>>;
  currentEstimator: CurrentEstimator;
  directoryActionTarget: HTMLSpanElement | null;
  workspaceSaved: boolean;
  onNewJob: () => void;
  job: Job | null;
  tab: JobTab;
  setTab: (tab: JobTab) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  onAddCost: (jobId: string) => void;
  onCreateChangeNotice: (jobId: string) => void;
  onOpenQuote: (id: string, tab?: QuoteTab) => void;
  onCreatePurchaseOrder: (jobId: string, quoteId?: string, lineId?: string) => void;
  onEditPurchaseOrder: (jobId: string, purchaseOrderId: string) => void;
  onDownloadPurchaseOrder: (jobId: string, purchaseOrderId: string) => void;
  portalLabourActuals: PortalLabourActual[];
  jobCostingStatus: JobCostingStatus;
  jobCostingMessage: string;
  onRefreshJobCosting: () => void;
}) {
  const isPhone = useIsPhone();
  const [statusFilter, setStatusFilter] = useState<"Active" | "Archived">("Active");
  const [jobLayout, setJobLayout] = useWorkListLayout();
  const [rfiDrawingDetail, setRfiDrawingDetail] = useState<{ jobId: string; view: DrawingDetail } | null>(null);
  useEffect(() => { setRfiDrawingDetail(null); }, [job?.id, tab]);
  const [jobSearch, setJobSearch] = useState("");
  const [managerFilter, setManagerFilter] = useState("");
  const [documentLinkDraft, setDocumentLinkDraft] = useState("");
  const [documentLinkLabelDraft, setDocumentLinkLabelDraft] = useState("");
  const [documentLinkAction, setDocumentLinkAction] = useState<{ linkId: string; kind: "share" | "unshare" | "delete" } | null>(null);
  const [documentLinkMessage, setDocumentLinkMessage] = useState("");
  const [documentLinkError, setDocumentLinkError] = useState(false);
  const [jobInfoEditing, setJobInfoEditing] = useState(false);
  const [jobInfoSaving, setJobInfoSaving] = useState(false);
  const [jobInfoMessage, setJobInfoMessage] = useState("");
  const [jobInfoError, setJobInfoError] = useState(false);
  const [statusSavingJobId, setStatusSavingJobId] = useState("");
  const [billingSaving, setBillingSaving] = useState(false);
  const [billingRevision, setBillingRevision] = useState(0);
  const billingPending = useRef(false);
  const billingRequestIds = useRef<Record<string,string>>({});
  const statusSaving = Boolean(statusSavingJobId);
  const statusRequestPending = useRef(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [directoryRefreshing, setDirectoryRefreshing] = useState(false);
  const [directoryMessage, setDirectoryMessage] = useState("");
  const [jobInfoDraft, setJobInfoDraft] = useState<JobInfoDraft>({
    jobName: "",
    customer: "",
    siteName: "",
    address: "",
    jobType: "",
    projectManager: "",
    startDate: "",
    targetEndDate: "",
    clientReference: "",
  });
  const [statistics, setStatistics] = useState<PortalJobStatistics | null>(null);
  const [statisticsStatus, setStatisticsStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [statisticsMessage, setStatisticsMessage] = useState("");
  const statisticsRequest = useRef(0);
  const [shopDrawingEditor, setShopDrawingEditor] = useState<ShopDrawingEditorState>(null);
  const [shopDrawingReview, setShopDrawingReview] = useState<{ id: string; file?: File } | null>(null);
  const shopDrawingFileInput = useRef<HTMLInputElement>(null);
  const shopDrawingEditorTitle = useRef<HTMLHeadingElement>(null);
  const [expandedShopDrawingId, setExpandedShopDrawingId] = useState<string | null>(null);
  useEffect(() => {
    if (tab !== "shop-drawings" || shopDrawingEditor?.mode !== "revision") return;
    shopDrawingEditorTitle.current?.scrollIntoView({ block: "start" });
    shopDrawingEditorTitle.current?.focus({ preventScroll: true });
  }, [tab, shopDrawingEditor?.mode, shopDrawingEditor?.drawingId]);
  const [shopDrawingFilter, setShopDrawingFilter] = useState<"Open" | "All" | "Approved">("All");
  const [shopDrawingSearch, setShopDrawingSearch] = useState("");
  const [shopDrawingAction, setShopDrawingAction] = useState<"saving" | "sharing" | "unsharing" | "deleting" | "downloading" | null>(null);
  const [shopDrawingMessage, setShopDrawingMessage] = useState("");
  const [shopDrawingError, setShopDrawingError] = useState(false);
  const jobTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  useEffect(() => {
    const button = jobTabRefs.current[jobTabs.findIndex(item => item.key === tab)];
    const nav = button?.parentElement;
    if (!button || !nav) return;
    const itemRect = button.getBoundingClientRect(), navRect = nav.getBoundingClientRect();
    if (itemRect.left < navRect.left) nav.scrollLeft += itemRect.left - navRect.left - 8;
    else if (itemRect.right > navRect.right) nav.scrollLeft += itemRect.left - navRect.left - 8;
  }, [job?.id, tab]);

  useEffect(() => {
    setDocumentLinkDraft("");
    setDocumentLinkLabelDraft("");
    setDocumentLinkMessage("");
    setDocumentLinkError(false);
    setJobInfoEditing(false);
    setJobInfoMessage("");
    setJobInfoError(false);
    setStatusMessage("");
    setJobInfoDraft(jobInfoDraftFromJob(job));
    setStatistics(null);
    statisticsRequest.current += 1;
    setStatisticsStatus("idle");
    setStatisticsMessage("");
    setShopDrawingEditor(null);
    setShopDrawingReview(null);
    setExpandedShopDrawingId(null);
    setShopDrawingFilter("All");
    setShopDrawingSearch("");
    setShopDrawingAction(null);
    setShopDrawingMessage("");
    setShopDrawingError(false);
  }, [job?.id]);

  const addDocumentLink = () => {
    if (!job) return;
    const requestedLink = documentLinkDraft.trim();
    const normalizedRequestedLink = normalizeDocumentLinkUrl(requestedLink);
    if (!requestedLink || !normalizedRequestedLink) {
      setDocumentLinkError(true);
      setDocumentLinkMessage("Paste a secure https:// OneDrive folder link.");
      return;
    }
    if ((job.documentLinks ?? []).some((link) => normalizeDocumentLinkUrl(link.url) === normalizedRequestedLink)) {
      setDocumentLinkError(true);
      setDocumentLinkMessage("That document link is already saved for this job.");
      return;
    }
    const savedLabel = documentLinkLabelDraft.trim() || "Open Project Documents";
    const link = { id: uid("job-link"), label: savedLabel, url: requestedLink, createdAt: new Date().toISOString() };
    setState((current) => ({
      ...current,
      jobs: current.jobs.map((item) => item.id === job.id ? { ...item, documentLinks: [...(item.documentLinks ?? []), link] } : item),
    }));
    setDocumentLinkDraft("");
    setDocumentLinkLabelDraft("");
    setDocumentLinkError(false);
    setDocumentLinkMessage("Document link saved here. Share it when employees should see it on their job list.");
  };

  const shareDocumentLink = async (linkId: string) => {
    if (!job?.portalJobId || documentLinkAction) return;
    const link = (job.documentLinks ?? []).find((item) => item.id === linkId);
    if (!link) return;
    setDocumentLinkAction({ linkId, kind: "share" });
    setDocumentLinkError(false);
    setDocumentLinkMessage("");
    try {
      const response = await fetch("/api/job-documents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portalJobId: job.portalJobId,
          documentLink: link.url,
          documentLinkLabel: link.label,
        }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; documentLink?: string; documentLinkLabel?: string };
      if (!response.ok) throw new Error(result.error || "The document link could not be shared.");
      const savedLink = result.documentLink ?? link.url;
      const savedLabel = result.documentLinkLabel ?? link.label;
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id === job.id ? {
          ...item,
          documentLink: savedLink,
          documentLinkLabel: savedLabel,
          shopDrawings: (item.shopDrawings ?? []).map((drawing) => ({ ...drawing, sharedWithEmployees: false })),
        } : item),
      }));
      setDocumentLinkMessage(`“${savedLabel}” is now shared to the employee job list. Sharing another link will replace it there.`);
    } catch (error) {
      setDocumentLinkError(true);
      setDocumentLinkMessage(error instanceof Error ? error.message : "The document link could not be shared.");
    } finally {
      setDocumentLinkAction(null);
    }
  };

  const removeDocumentLinkFromEmployeeList = async (linkId: string) => {
    if (!job?.portalJobId || documentLinkAction) return;
    const link = (job.documentLinks ?? []).find((item) => item.id === linkId);
    if (!link || sharedJobDocumentLinkId(job) !== linkId) return;
    setDocumentLinkAction({ linkId, kind: "unshare" });
    setDocumentLinkError(false);
    setDocumentLinkMessage("");
    try {
      const response = await fetch("/api/job-documents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portalJobId: job.portalJobId, documentLink: "", documentLinkLabel: "" }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || "The employee job-list link could not be cleared.");
      const portalDocumentLinkId = `portal-job-link-${job.id}`;
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id !== job.id ? item : {
          ...item,
          documentLink: "",
          documentLinkLabel: "",
          documentLinks: (item.documentLinks ?? []).map((document) => document.id === portalDocumentLinkId
            ? { ...document, id: uid("job-link") }
            : document),
        }),
      }));
      setDocumentLinkMessage(`“${link.label}” was removed from the employee job list and is still saved here.`);
    } catch (error) {
      setDocumentLinkError(true);
      setDocumentLinkMessage(error instanceof Error ? error.message : "The employee job-list link could not be cleared.");
    } finally {
      setDocumentLinkAction(null);
    }
  };

  const deleteDocumentLink = async (linkId: string) => {
    if (!job || documentLinkAction) return;
    const link = (job.documentLinks ?? []).find((item) => item.id === linkId);
    if (!link) return;
    const shared = sharedJobDocumentLinkId(job) === linkId;
    setDocumentLinkAction({ linkId, kind: "delete" });
    setDocumentLinkError(false);
    setDocumentLinkMessage("");
    try {
      if (shared) {
        if (!job.portalJobId) throw new Error("This shared employee link cannot be cleared until the job is linked to the Portal.");
        const response = await fetch("/api/job-documents", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ portalJobId: job.portalJobId, documentLink: "", documentLinkLabel: "" }),
        });
        const result = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) throw new Error(result.error || "The employee job-list link could not be cleared.");
      }
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id !== job.id ? item : {
          ...item,
          documentLinks: (item.documentLinks ?? []).filter((document) => document.id !== linkId),
          ...(shared ? { documentLink: "", documentLinkLabel: "" } : {}),
        }),
      }));
      setDocumentLinkMessage(shared ? "Document link deleted and removed from the employee job list." : "Document link deleted.");
    } catch (error) {
      setDocumentLinkError(true);
      setDocumentLinkMessage(error instanceof Error ? error.message : "The document link could not be deleted.");
    } finally {
      setDocumentLinkAction(null);
    }
  };

  const startNewShopDrawing = () => {
    if (!job) return;
    const draft: ShopDrawingDraft = {
      number: nextShopDrawingNumber(job.shopDrawings ?? []),
      title: "",
      division: "",
      vendorName: "",
      consultant: "",
      status: "Requested from vendor",
      responsibility: "Vendor",
      requestedDate: today(),
      receivedDate: "",
      submittedDate: "",
      dueDate: "",
      returnedDate: "",
      requiredOnsiteDate: "",
      oneDriveUrl: "",
      notes: "",
      reviewComments: "",
      approvedFileUrl: "",
    };
    setShopDrawingEditor({ mode: "create", drawingId: null, draft, original: JSON.stringify(draft), originalRecord: "" });
    setShopDrawingMessage("");
    setShopDrawingError(false);
  };

  const openShopDrawing = (drawing: ShopDrawing) => {
    const draft = shopDrawingDraftFrom(drawing);
    setShopDrawingEditor({ mode: "edit", drawingId: drawing.id, draft, original: JSON.stringify(draft), originalRecord: drawingSnapshot(drawing) });
    setShopDrawingMessage("");
    setShopDrawingError(false);
  };

  const startShopDrawingRevision = (drawing: ShopDrawing) => {
    if (shopDrawingEditor?.mode === "revision" && shopDrawingEditor.drawingId === drawing.id) {
      shopDrawingEditorTitle.current?.scrollIntoView({ block: "start" });
      shopDrawingEditorTitle.current?.focus({ preventScroll: true });
      return;
    }
    if (shopDrawingEditor && (shopDrawingEditor.file || JSON.stringify(shopDrawingEditor.draft) !== shopDrawingEditor.original)) {
      if (!window.confirm("Discard unsaved changes and open the next revision? Save the current drawing first to keep those changes.")) return;
    }
    const draft = {
      ...shopDrawingDraftFrom(drawing),
      status: "Requested from vendor" as const,
      responsibility: "Vendor" as const,
      requestedDate: today(),
      reviewComments: "",
      approvedFileUrl: "",
      receivedDate: "",
      submittedDate: "",
      dueDate: "",
      returnedDate: "",
      oneDriveUrl: "",
    };
    setShopDrawingEditor({ mode: "revision", drawingId: drawing.id, draft, original: JSON.stringify(draft), originalRecord: drawingSnapshot(drawing) });
    setShopDrawingMessage("");
    setShopDrawingError(false);
  };

  const updateShopDrawingDraft = <K extends keyof ShopDrawingDraft>(field: K, value: ShopDrawingDraft[K]) => {
    setShopDrawingEditor((current) => current ? { ...current, draft: { ...current.draft, [field]: value } } : current);
  };

  const clearEmployeeJobListLink = async (matchCurrent = false) => {
    if (!job?.portalJobId) throw new Error("This drawing cannot be removed from the employee job list until the job is linked to the Portal.");
    const response = await fetch("/api/job-documents", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        portalJobId: job.portalJobId, documentLink: "", documentLinkLabel: "",
        ...(matchCurrent ? { expectedLink: job.documentLink, expectedLabel: job.documentLinkLabel ?? "" } : {}),
      }),
    });
    const result = await response.json().catch(() => ({})) as { error?: string; documentLink?: string; documentLinkLabel?: string };
    if (!response.ok) throw new Error(result.error || "The employee job-list link could not be cleared.");
    return { documentLink: result.documentLink ?? "", documentLinkLabel: result.documentLinkLabel ?? "" };
  };

  const saveShopDrawing = async () => {
    if (!job || !shopDrawingEditor || shopDrawingAction) return;
    const { draft, file } = shopDrawingEditor;
    if (file && shopDrawingEditor.mode === "edit" && JSON.stringify(draft) === shopDrawingEditor.original && shopDrawingEditor.drawingId) {
      setShopDrawingReview({ id: shopDrawingEditor.drawingId, file });
      setShopDrawingEditor(null);
      return;
    }
    const title = draft.title.trim();
    const number = draft.number.trim();
    const secureLink = secureExternalHref(draft.oneDriveUrl);
    if (!number || !title) {
      setShopDrawingError(true);
      setShopDrawingMessage("Enter both the shop drawing number and description.");
      return;
    }
    if ((draft.oneDriveUrl.trim() && !secureLink) || (draft.approvedFileUrl.trim() && !secureExternalHref(draft.approvedFileUrl))) {
      setShopDrawingError(true);
      setShopDrawingMessage("The drawing link must be a secure https:// OneDrive or SharePoint link.");
      return;
    }
    const duplicateNumber = (job.shopDrawings ?? []).some((drawing) => drawing.id !== shopDrawingEditor.drawingId && drawing.number.trim().toLocaleLowerCase("en-CA") === number.toLocaleLowerCase("en-CA"));
    if (duplicateNumber) {
      setShopDrawingError(true);
      setShopDrawingMessage(`${number} is already used on this job.`);
      return;
    }
    const currentDrawing = shopDrawingEditor.drawingId ? (job.shopDrawings ?? []).find((drawing) => drawing.id === shopDrawingEditor.drawingId) : null;
    if (shopDrawingEditor.mode !== "create" && !currentDrawing) return;
    if (currentDrawing && drawingSnapshot(currentDrawing) !== shopDrawingEditor.originalRecord) {
      setShopDrawingError(true); setShopDrawingMessage("This drawing changed while it was open. Close and reopen it before saving."); return;
    }
    const validation = validateDrawing({ ...draft, oneDriveUrl: secureLink, approvedFileUrl: secureExternalHref(draft.approvedFileUrl) }, currentDrawing, shopDrawingEditor.mode === "revision");
    if (validation) { setShopDrawingError(true); setShopDrawingMessage(validation); return; }
    const currentDrawingIsShared = Boolean(currentDrawing && shopDrawingIsSharedWithEmployees(job, currentDrawing));
    const linkChanged = currentDrawingIsShared && normalizeDocumentLinkUrl(currentDrawing ? approvedDrawingFile(currentDrawing) : "") !== normalizeDocumentLinkUrl(approvedDrawingFile(draft));
    const mustUnshare = currentDrawingIsShared && (shopDrawingEditor.mode === "revision" || !isApprovedShopDrawing(draft.status) || linkChanged || currentDrawing?.title !== title || currentDrawing?.number !== number);
    setShopDrawingAction("saving");
    setShopDrawingError(false);
    setShopDrawingMessage("");
    try {
      const documentLinkUpdate = mustUnshare ? await clearEmployeeJobListLink(true) : {};
      const now = new Date().toISOString();
      const vendor = state.vendors.find((item) => item.name.trim().toLocaleLowerCase("en-CA") === draft.vendorName.trim().toLocaleLowerCase("en-CA"));
      const common = {
        number,
        title,
        division: draft.division.trim(),
        vendorId: vendor?.id ?? null,
        vendorName: draft.vendorName.trim(),
        consultant: draft.consultant.trim(),
        status: draft.status,
        responsibility: draft.responsibility,
        requestedDate: draft.requestedDate,
        receivedDate: draft.receivedDate,
        submittedDate: draft.submittedDate,
        dueDate: draft.dueDate,
        returnedDate: draft.returnedDate,
        requiredOnsiteDate: draft.requiredOnsiteDate,
        oneDriveUrl: secureLink,
        notes: draft.notes.trim(),
        reviewComments: draft.reviewComments.trim(),
        approvedFileUrl: secureExternalHref(draft.approvedFileUrl),
        updatedAt: now,
      };
      const savedDrawing: ShopDrawing = currentDrawing
        ? {
            ...currentDrawing,
            ...common,
            revision: shopDrawingEditor.mode === "revision" ? currentDrawing.revision + 1 : currentDrawing.revision,
            sharedWithEmployees: mustUnshare ? false : currentDrawing.sharedWithEmployees,
            revisions: shopDrawingEditor.mode === "revision"
              ? [...currentDrawing.revisions, { id: uid("shop-drawing-revision"), revision: currentDrawing.revision, savedAt: now, snapshot: drawingSnapshot(currentDrawing) }]
              : currentDrawing.revisions,
          }
        : {
            id: uid("shop-drawing"),
            ...common,
            revision: 0,
            sharedWithEmployees: false,
            revisions: [],
            createdAt: now,
          };
      savedDrawing.history = drawingHistory(currentDrawing, savedDrawing, currentEstimator.name);
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id !== job.id ? item : {
          ...item,
          shopDrawings: shopDrawingEditor.mode === "create"
            ? [...(item.shopDrawings ?? []), savedDrawing]
            : (item.shopDrawings ?? []).map((drawing) => drawing.id === savedDrawing.id ? savedDrawing : drawing),
          ...documentLinkUpdate,
        }),
      }));
      if (file) setShopDrawingReview({ id: savedDrawing.id, file });
      setShopDrawingEditor(null);
      setShopDrawingMessage(shopDrawingEditor.mode === "revision"
        ? `${shopDrawingRevisionLabel(savedDrawing.number, savedDrawing.revision)} saved. The previous revision remains in history.`
        : shopDrawingEditor.mode === "create"
          ? `${savedDrawing.number} added to the register.`
          : `${savedDrawing.number} updated without creating a revision.`);
    } catch (error) {
      setShopDrawingError(true);
      setShopDrawingMessage(error instanceof Error ? error.message : "The shop drawing could not be saved.");
    } finally {
      setShopDrawingAction(null);
    }
  };

  const shareShopDrawing = async (drawing: ShopDrawing) => {
    if (!job?.portalJobId || shopDrawingAction) return;
    if (!workspaceSaved) { setShopDrawingError(true); setShopDrawingMessage("Wait until the workspace has finished saving before sharing a drawing."); return; }
    const secureLink = secureExternalHref(approvedDrawingFile(drawing));
    if (!isApprovedShopDrawing(drawing.status) || !secureLink) {
      setShopDrawingError(true);
      setShopDrawingMessage("Only an approved current revision with a secure OneDrive link can be shared with employees.");
      return;
    }
    setShopDrawingAction("sharing");
    setShopDrawingError(false);
    setShopDrawingMessage("");
    try {
      const label = `${drawing.number} · ${drawing.title}`;
      const response = await fetch("/api/job-documents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portalJobId: job.portalJobId, documentLink: secureLink, documentLinkLabel: label }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; documentLink?: string; documentLinkLabel?: string };
      if (!response.ok) throw new Error(result.error || "The approved drawing could not be shared.");
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id !== job.id ? item : {
          ...item,
          documentLink: result.documentLink ?? secureLink,
          documentLinkLabel: result.documentLinkLabel ?? label,
          shopDrawings: (item.shopDrawings ?? []).map((candidate) => ({ ...candidate, sharedWithEmployees: candidate.id === drawing.id })),
        }),
      }));
      setShopDrawingMessage(`${drawing.number} is now the drawing link on the employee job list. Sharing another item will replace it there.`);
    } catch (error) {
      setShopDrawingError(true);
      setShopDrawingMessage(error instanceof Error ? error.message : "The approved drawing could not be shared.");
    } finally {
      setShopDrawingAction(null);
    }
  };

  const unshareShopDrawing = async (drawing: ShopDrawing) => {
    if (!job?.portalJobId || !shopDrawingIsSharedWithEmployees(job, drawing) || shopDrawingAction) return;
    setShopDrawingAction("unsharing");
    setShopDrawingError(false);
    setShopDrawingMessage("");
    try {
      await clearEmployeeJobListLink();
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id !== job.id ? item : {
          ...item,
          documentLink: "",
          documentLinkLabel: "",
          shopDrawings: (item.shopDrawings ?? []).map((candidate) => ({ ...candidate, sharedWithEmployees: false })),
        }),
      }));
      setShopDrawingMessage(`${drawing.number} was removed from the employee job list and remains in the register.`);
    } catch (error) {
      setShopDrawingError(true);
      setShopDrawingMessage(error instanceof Error ? error.message : "The drawing could not be removed from the employee job list.");
    } finally {
      setShopDrawingAction(null);
    }
  };

  const exportShopDrawingLog = async () => {
    if (!job?.shopDrawings?.length || shopDrawingAction) return;
    setShopDrawingAction("downloading");
    setShopDrawingError(false);
    setShopDrawingMessage("");
    try {
      const { downloadShopDrawingLog } = await import("../lib/shop-drawing-workbook");
      const client = job.portalCustomer || state.clients.find(item => item.id === job.clientId)?.name || "";
      await downloadShopDrawingLog(job, client);
    } catch (error) {
      setShopDrawingError(true);
      setShopDrawingMessage(error instanceof Error ? error.message : "The shop drawing log could not be downloaded.");
    } finally {
      setShopDrawingAction(null);
    }
  };

  const deleteShopDrawing = async (drawing: ShopDrawing) => {
    if (!job || !workspaceSaved || shopDrawingAction) return;
    if (!window.confirm(`Permanently delete ${drawing.number} and its revision and transmittal history? Any PDFs still in the portal for this drawing will be deleted. OneDrive files will stay in OneDrive.`)) return;
    setShopDrawingAction("deleting");
    setShopDrawingError(false);
    setShopDrawingMessage("");
    try {
      await permanentlyDeleteDrawing({
        target: "shop", jobId: job.id, drawingId: drawing.id, expected: drawing.updatedAt || drawing.createdAt || "",
      });
      const sharedLink = shopDrawingIsSharedWithEmployees(job, drawing) ? await clearEmployeeJobListLink(true) : {};
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id === job.id ? {
          ...item, ...sharedLink,
          shopDrawings: (item.shopDrawings ?? []).filter((candidate) => candidate.id !== drawing.id),
        } : item),
      }));
      setShopDrawingEditor(null);
      setShopDrawingMessage(`${drawing.number} deleted.`);
    } catch (error) {
      setShopDrawingError(true);
      setShopDrawingMessage(error instanceof Error ? error.message : "The shop drawing could not be deleted. Please retry.");
    } finally {
      setShopDrawingAction(null);
    }
  };

  const saveJobInfo = async () => {
    if (!job?.portalJobId || jobInfoSaving) return;
    setJobInfoSaving(true);
    setJobInfoError(false);
    setJobInfoMessage("");
    try {
      const response = await fetch("/api/job-info", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portalJobId: job.portalJobId, ...jobInfoDraft }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; job?: PortalJobOption };
      if (!response.ok || !result.job) throw new Error(result.error || "The job details could not be saved.");
      const saved = result.job;
      setState((current) => ({
        ...current,
        jobs: current.jobs.map((item) => item.id !== job.id ? item : {
          ...item,
          clientReference: jobInfoDraft.clientReference.trim(),
          portalJobName: saved.jobName,
          project: item.quoteId || item.acceptedQuoteSnapshot ? item.project : saved.jobName,
          portalCustomer: saved.customer,
          portalAddress: saved.address,
          portalSiteName: saved.siteName ?? null,
          jobType: saved.jobType ?? "",
          projectManager: saved.projectManager ?? "",
          startDate: saved.startDate ?? "",
          targetEndDate: saved.targetEndDate ?? "",
        }),
      }));
      setJobInfoDraft({
        clientReference: jobInfoDraft.clientReference.trim(),
        jobName: saved.jobName,
        customer: saved.customer,
        siteName: saved.siteName ?? "",
        address: saved.address,
        jobType: saved.jobType ?? "",
        projectManager: saved.projectManager ?? "",
        startDate: saved.startDate ?? "",
        targetEndDate: saved.targetEndDate ?? "",
      });
      setJobInfoEditing(false);
      setJobInfoMessage("Job details updated. Check the save indicator above before leaving; the customer PO/WO also updates the job list and future accounting downloads.");
    } catch (error) {
      setJobInfoError(true);
      setJobInfoMessage(error instanceof Error ? error.message : "The job details could not be saved.");
    } finally {
      setJobInfoSaving(false);
    }
  };

  const loadJobStatistics = useCallback(async () => {
    const requestId = ++statisticsRequest.current;
    if (!job?.portalJobId) {
      setStatisticsStatus("error");
      setStatisticsMessage("This older estimator job must be linked to the Portal before operational statistics can load.");
      return;
    }
    setStatisticsStatus("loading");
    setStatisticsMessage("");
    try {
      const params = new URLSearchParams({ portalJobId: job.portalJobId });
      const response = await fetch(`/api/job-statistics?${params.toString()}`, { cache: "no-store" });
      const result = await response.json().catch(() => ({})) as PortalJobStatistics & { error?: string };
      if (requestId !== statisticsRequest.current) return;
      if (!response.ok) throw new Error(result.error || "Job statistics could not be loaded.");
      setStatistics(result);
      setStatisticsStatus("ready");
    } catch (error) {
      if (requestId !== statisticsRequest.current) return;
      setStatisticsStatus("error");
      setStatisticsMessage(error instanceof Error ? error.message : "Job statistics could not be loaded.");
    }
  }, [job?.portalJobId]);

  useEffect(() => {
    if (job && (tab === "statistics" || tab === "purchase-orders") && statisticsStatus === "idle") void loadJobStatistics();
  }, [job, tab, statisticsStatus, loadJobStatistics]);

  const handleJobTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % jobTabs.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + jobTabs.length) % jobTabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = jobTabs.length - 1;
    else return;
    event.preventDefault();
    setTab(jobTabs[nextIndex].key);
    jobTabRefs.current[nextIndex]?.focus();
  };
  const refreshDirectory = async () => {
    setDirectoryRefreshing(true);
    setDirectoryMessage("");
    try {
      const response = await fetch("/api/jobs");
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.jobs)) throw new Error(result.error || "Jobs could not be refreshed.");
      setState((current) => synchronizePortalJobs(current, result.jobs));
      setDirectoryMessage("Official jobs refreshed. Quotes, costs and job history have been kept.");
    } catch (error) {
      setDirectoryMessage(error instanceof Error ? error.message : "Jobs could not be refreshed.");
      throw error;
    } finally { setDirectoryRefreshing(false); }
  };
  const setJobStatus = async (jobId: string, status: "Active" | "Archived", cancelled = false, invoiceReview = false) => {
    const target = state.jobs.find((item) => item.id === jobId);
    if (!target?.portalJobId || statusRequestPending.current) return;
    const invoiceMessage = invoiceReview ? " Blue asks accounting to discuss invoicing on the first download. Later downloads show yellow to indicate it was already handed off, not that it was invoiced." : "";
    if (status === "Archived" && !window.confirm(`${cancelled ? "Cancel job" : invoiceReview ? "Close — Discuss Invoice" : "Close project"} ${target.jobNumber} — ${target.portalJobName || target.project}? It will be marked ${cancelled ? "cancelled and inactive" : "inactive"} and no longer appear in active employee job selectors.${invoiceMessage} Existing timesheets, POs, Work Orders and job history are kept. You can make it active again later.`)) return;
    statusRequestPending.current = true;
    setStatusSavingJobId(jobId);
    setStatusMessage("");
    try {
      const response = await fetch("/api/job-info", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ portalJobId: target.portalJobId, active: status === "Active", ...(cancelled ? { cancelled: true } : {}), ...(invoiceReview ? { invoiceReview: true } : target.invoiceReviewAt && status === "Archived" ? { invoiceReview: false } : {}) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The official job status could not be saved.");
      if (result.job?.id !== target.portalJobId || result.job.active !== (status === "Active") || (cancelled && !result.job.cancelledAt) || Boolean(result.job.invoiceReviewAt) !== invoiceReview) throw new Error("The official job status could not be confirmed. Refresh the job list before trying again.");
      setState((current) => ({ ...current, jobs: current.jobs.map((item) => item.portalJobId === target.portalJobId ? { ...item, status, portalActive: result.job.active, cancelledAt: result.job.cancelledAt || "", invoiceReviewAt: result.job.invoiceReviewAt || "", closedAt: result.job.closedAt || "", archivedAt: status === "Archived" ? (item.archivedAt || new Date().toISOString()) : "" } : item) }));
      setStatusMessage(status === "Active" ? `Job ${target.jobNumber} is now active and available in the shared job list.` : `Job ${target.jobNumber} is now ${cancelled ? "cancelled" : invoiceReview ? "closed — discuss invoicing with accounting (blue)" : "inactive"}. Find it under Inactive; its history and linked records are retained.`);
    } catch (error) { setStatusMessage(error instanceof Error ? error.message : "The official job status could not be saved."); }
    finally { statusRequestPending.current = false; setStatusSavingJobId(""); }
  };
  const flagProgressBilling = async (target: Job) => {
    if (!target.portalJobId || billingPending.current || statusRequestPending.current) return;
    billingPending.current = true; setBillingSaving(true); setStatusMessage("");
    const requestId = billingRequestIds.current[target.id] ||= crypto.randomUUID();
    try {
      await requestProgressBilling(target.portalJobId,requestId);
      delete billingRequestIds.current[target.id];
      setBillingRevision(value => value + 1);
      if (!job || job.id !== target.id) onOpen(target.id);
      setTab("progress-billing");
      setStatusMessage("Progress billing request saved. The job remains active.");
    } catch(e) { setStatusMessage(e instanceof Error ? e.message : "Progress billing could not be saved."); }
    finally { billingPending.current = false; setBillingSaving(false); }
  };
  const renderJobStatusAction = (item: Job, header = false) => {
    const label = item.status === "Active" ? "Close Project" : "Make active";
    const action = (text: string, cancel = false, review = false) => <button key={text} type="button" className={`button secondary ${header ? "compact job-header-status-button" : "compact job-status-action"}${cancel ? " job-cancel-action" : ""}${review ? " job-invoice-review-action" : ""}`} aria-label={`${text} — job ${item.jobNumber}`} aria-busy={statusSavingJobId === item.id} disabled={!item.portalJobId || statusSaving || billingSaving} title={!item.portalJobId ? "Link this job to the Portal before changing its status." : undefined} onClick={(event) => { event.stopPropagation(); void setJobStatus(item.id, cancel || review ? "Archived" : item.status === "Active" ? "Archived" : "Active", cancel, review); }}>{statusSavingJobId === item.id ? "Saving…" : text}</button>;
    const billingAction = currentEstimator.isAdmin && item.status === "Active" ? <button type="button" className="button secondary compact job-progress-action" aria-label={`Progress Billing - job ${item.jobNumber}`} disabled={!item.portalJobId || statusSaving || billingSaving} onClick={(event) => { event.stopPropagation(); void flagProgressBilling(item); }}>{billingSaving ? "Saving..." : "Progress Billing"}</button> : null;
    const closeAction = action(label);
    const cancelAction = !item.cancelledAt ? action("Cancel Project", true) : null;
    const reviewAction = !item.cancelledAt && !item.invoiceReviewAt ? action("Close — Discuss Invoice", false, true) : null;
    if (!header) return <details className="job-status-menu" onClick={(event) => event.stopPropagation()}><summary className="button secondary compact">Change Status</summary><div className="job-status-menu-options">{closeAction}{cancelAction}{reviewAction}{billingAction}</div></details>;
    return <div className={`job-status-actions${header ? " job-header-status-actions" : ""}`} role="group" aria-label={`Job ${item.jobNumber} status actions`}>{header ? <>{cancelAction}{closeAction}{reviewAction}{billingAction}</> : <>{closeAction}{cancelAction}</>}</div>;
  };
  if (job) {
    const documentLinks = job.documentLinks ?? [];
    const shopDrawings = job.shopDrawings ?? [];
    const shopDrawingMetrics = {
      open: shopDrawings.filter((drawing) => isOpenShopDrawing(drawing.status)).length,
      awaitingVendor: shopDrawings.filter((drawing) => drawing.responsibility === "Vendor" && isOpenShopDrawing(drawing.status)).length,
      withConsultant: shopDrawings.filter((drawing) => drawing.responsibility === "Consultant / Client" && isOpenShopDrawing(drawing.status)).length,
      revisionsRequired: shopDrawings.filter((drawing) => drawing.status === "Revise and resubmit").length,
      approved: shopDrawings.filter((drawing) => isApprovedShopDrawing(drawing.status)).length,
      overdue: shopDrawings.filter((drawing) => shopDrawingDateState(drawing) === "overdue").length,
    };
    const normalizedDrawingSearch = shopDrawingSearch.trim().toLocaleLowerCase("en-CA");
    const visibleShopDrawings = shopDrawings.filter((drawing) => {
      if (shopDrawingFilter === "Open" && !isOpenShopDrawing(drawing.status)) return false;
      if (shopDrawingFilter === "Approved" && !isApprovedShopDrawing(drawing.status)) return false;
      const revisions = [drawing.revision, ...drawing.revisions.map(revision => revision.revision)];
      const references = revisions.map(revision => shopDrawingRevisionLabel(drawing.number, revision)).join(" ");
      const haystack = `${references} ${drawing.title} ${drawing.division} ${drawing.vendorName} ${drawing.consultant} ${drawing.status} ${drawing.responsibility}`.toLocaleLowerCase("en-CA");
      return haystack.includes(normalizedDrawingSearch);
    });
    const reviewDrawing = shopDrawings.find((drawing) => drawing.id === shopDrawingReview?.id);
    const editorDrawing = shopDrawingEditor?.drawingId ? shopDrawings.find((drawing) => drawing.id === shopDrawingEditor.drawingId) ?? null : null;
    const editorHasChanges = shopDrawingEditor ? JSON.stringify(shopDrawingEditor.draft) !== shopDrawingEditor.original : false;
    const sharedDocumentLinkId = sharedJobDocumentLinkId(job);
    const jobTabsBaseId = `job-${job.id.replace(/[^a-zA-Z0-9_-]/g, "-") || "selected"}`;
    const jobTabPanelId = `${jobTabsBaseId}-panel`;
    const jobPortalLabour = portalLabourForJob(job, portalLabourActuals);
    const jobChanges = state.quotes
      .filter((quote) => isChangeNotice(quote) && quote.jobId === job.id)
      .sort((left, right) => (left.changeSequence ?? 0) - (right.changeSequence ?? 0));
    const approvedChanges = jobChanges.filter(hasApprovedChange);
    const approvedTotals = approvedChangeTotals(approvedChanges);
    const totals = jobTotals(job, jobPortalLabour, approvedChanges.length ? approvedTotals : undefined);
    const linkedQuote = state.quotes.find((quote) => quote.id === job.quoteId);
    const acceptedBasis = acceptedQuoteBasis(job, linkedQuote);
    const labourBudget = labourBudgetForQuote(acceptedBasis.quote);
    const labourRemaining = roundMoney(labourBudget.carriedCost - totals.actualLabourCost);
    const labourBudgetUsed = labourBudget.carriedCost > 0 ? totals.actualLabourCost / labourBudget.carriedCost : null;
    const labourHoursAreComplete = labourBudget.labourSources > 0 && labourBudget.unitemizedHourSources === 0;
    const labourHoursRemaining = labourHoursAreComplete ? roundMoney(labourBudget.carriedHours - totals.labourHours) : null;
    const hasAcceptedQuote = Boolean(acceptedBasis.quote);
    const quotedPrice = quotedJobCost(job, linkedQuote);
    const showApprovedChanges = currentEstimator.isAdmin && approvedChanges.length > 0;
    const quoteReference = linkedQuote?.number ?? (hasAcceptedQuote ? "Accepted quote snapshot" : "Official Portal job · no linked quote");
    const activeChanges = jobChanges.filter((quote) => !quote.changeOrder && changeNoticeStatus(quote) !== "Rejected" && changeNoticeStatus(quote) !== "Cancelled");
    const closedChanges = jobChanges.filter((quote) => !quote.changeOrder && (changeNoticeStatus(quote) === "Rejected" || changeNoticeStatus(quote) === "Cancelled"));
    const pendingChangeValue = roundMoney(activeChanges.reduce((sum, quote) => sum + quoteTotals(quote).subtotal, 0));
    const openApprovedChange = (change: ApprovedChange) => {
      const currentApproval = change.status === "Won" && change.revision === change.changeOrder.quoteRevision;
      onOpenQuote(change.id, currentApproval ? "proposal" : "history");
    };
    const approvedChangeSources = approvedChanges.map((change) => {
      if (change.status === "Won" && change.revision === change.changeOrder?.quoteRevision) return change;
      const approvalRevision = change.revisions.find((revision) => revision.revision === change.changeOrder?.quoteRevision);
      return approvalRevision ? savedRevisionQuote(approvalRevision.snapshot) ?? change : change;
    });
    const subcontractSources = [
      ...(linkedQuote ? [{ quote: linkedQuote, line: linkedQuote.lines } ] : []).flatMap((source) => source.line
        .filter((line) => line.included && line.costType === "Sub / Vendor")
        .map((line) => ({ quote: source.quote, line }))),
      ...approvedChangeSources.flatMap((quote) => quote.lines
        .filter((line) => line.included && line.costType === "Sub / Vendor")
        .map((line) => ({ quote, line }))),
    ];
    const purchaseOrders = job.purchaseOrders ?? [];
    const duplicateRefs = Array.from(new Set(job.costs.filter((entry) => entry.reference && job.costs.filter((other) => other.reference === entry.reference).length > 1).map((entry) => entry.reference)));
    const manualLabourEntries = job.costs.filter((entry) => entry.type === "Labour" && ((entry.hours ?? 0) > 0 || entry.preTaxAmount > 0));
    return (
      <div className="page-stack job-detail-page">
        <div className="quote-topline job-topline">
          <button className="back-button" onClick={onBack}>← All jobs</button>
          <div className="quote-identity"><div><span className="eyebrow">JOB {job.jobNumber} · {quoteReference}</span><h1>{job.project}</h1><p>{job.portalCustomer || clientName(state, job.clientId)} · {(job.portalSiteName ?? linkedQuote?.site ?? job.portalAddress) || "No location"} · {job.jobType || "Type not set"} · PM {jobManagerIdentity(job.projectManager).label || "Unassigned"}</p>{(job.startDate || job.targetEndDate || job.closedAt) && <p className="job-header-dates">{job.startDate && <span>Start date: {shortDate(job.startDate)}</span>}{job.targetEndDate && <span>Completion date: {shortDate(job.targetEndDate)}</span>}{job.closedAt && <span>Date closed: {shortDate(closedJobDate(job.closedAt))}</span>}</p>}</div><StatusPill status={jobDisplayStatus(job)} /></div>
          <div className="job-action-stack"><div className="quote-primary-actions">{linkedQuote && <button className="button secondary" onClick={() => onOpenQuote(job.quoteId, "history")}>Open accepted quote</button>}<button className="button primary" onClick={() => onAddCost(job.id)}>＋ Add actual</button></div>{renderJobStatusAction(job, true)}</div>
        </div>
        {statusMessage && <div className="estimating-boundary-note" role="status">{statusMessage}</div>}
        <nav className="job-tabs" role="tablist" aria-label={`Job ${job.jobNumber} sections`} aria-orientation="horizontal">
          {jobTabs.map(({ key, label }, index) => <button
            key={key}
            ref={(element) => { jobTabRefs.current[index] = element; }}
            id={`${jobTabsBaseId}-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={jobTabPanelId}
            tabIndex={tab === key ? 0 : -1}
            className={tab === key ? "active" : ""}
            onClick={() => setTab(key)}
            onKeyDown={(event) => handleJobTabKeyDown(event, index)}
          >{label}</button>)}
        </nav>
        <div className="job-tab-panel" id={jobTabPanelId} role="tabpanel" aria-labelledby={`${jobTabsBaseId}-tab-${tab}`}>
        {tab === "progress-billing" && <JobProgressBilling key={`billing-${job.id}`} jobId={job.portalJobId || ""} active={job.status === "Active"} canManage={currentEstimator.isAdmin} revision={billingRevision} requesting={billingSaving} onRequest={() => void flagProgressBilling(job)} />}
        {tab === "summary" && <>
        {showApprovedChanges && <section className="panel change-register-panel job-approved-changes" aria-label="Approved change orders">
          <div className="panel-heading">
            <div><h2>Approved change orders</h2><p>Contract values before tax</p></div>
          </div>
          <div className="change-summary-grid job-approved-change-totals">
            {quotedPrice !== null && <div><span>Original contract</span><strong>{money(quotedPrice)}</strong></div>}
            <div className="is-approved"><span>Approved changes</span><strong>{money(approvedTotals.revenue)}</strong></div>
            {quotedPrice !== null && <div className="revised"><span>Revised contract</span><strong>{money(totals.revisedRevenue)}</strong></div>}
          </div>
          <ul className="job-approved-change-list">
            {approvedChanges.map((change) => {
              const approval = change.changeOrder;
              return <li key={change.id}>
                <button type="button" className="job-approved-change-link" onClick={() => openApprovedChange(change)}>
                  <span><strong>{approval.coNumber || change.number}</strong><small>{change.changeTitle || "Change not named"}</small></span>
                  <span className="job-approved-change-amount"><strong>{money(approval.approvedAmount)}</strong>{approval.approvedDate && <small>Approved {shortDate(approval.approvedDate)}</small>}</span>
                  <span aria-hidden="true" className="job-approved-change-arrow">›</span>
                </button>
              </li>;
            })}
          </ul>
        </section>}
        {currentEstimator.isAdmin && !showApprovedChanges && quotedPrice !== null && <section className="panel job-quoted-cost" aria-label="Quoted price">
          <div><span className="eyebrow">QUOTED PRICE</span><p>Customer quoted price · before tax</p></div>
          <strong>{money(quotedPrice)}</strong>
        </section>}
        <div className={`estimating-boundary-note job-costing-connection ${jobCostingStatus === "restricted" || jobCostingStatus === "error" ? "has-warning" : ""}`}>
          <div><strong>{jobCostingStatus === "ready" ? "Portal costing connected" : "Linked to the JGC Portal"}</strong><p>{jobCostingStatus === "ready" ? "Submitted and current timesheet hours are matched by the official Portal job number. Labour cost uses the effective payroll rate, night premium when applicable, and the same 40% burden used by Accounting." : jobCostingStatus === "restricted" ? jobCostingMessage : jobCostingStatus === "error" ? jobCostingMessage : job.portalJobId ? "This estimate follows the matching Portal job number and active/archive status." : "This older estimator job is not linked yet. Reconnect it from its accepted quote if needed."}</p></div>
          <button className="button secondary compact" onClick={onRefreshJobCosting} disabled={jobCostingStatus === "loading"}>{jobCostingStatus === "loading" ? "Refreshing…" : "↻ Refresh labour"}</button>
        </div>
        <section className="panel job-summary-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">JOB SUMMARY</span><h2>Project details</h2><p>The official Portal job information and the accepted quote details are kept together here.</p></div>
            {!jobInfoEditing && <button className="button secondary compact" type="button" onClick={() => { setJobInfoDraft(jobInfoDraftWithSiteAddress({ ...jobInfoDraftFromJob(job, linkedQuote), siteName: job.portalSiteName ?? acceptedBasis.quote?.site ?? "" }, state.clients, true)); setJobInfoEditing(true); }} disabled={!job.portalJobId}>Edit job details</button>}
          </div>
          {!jobInfoEditing ? <div className="job-summary-facts">
            <div><span>Customer PO/WO #</span><strong>{jobCustomerReference(job, linkedQuote) || "Not entered"}</strong></div>
            <div><span>Job number</span><strong>{job.jobNumber}</strong><small>{job.jobType || "Job type not entered"}</small></div>
            <div><span>Client</span><strong>{job.portalCustomer || clientName(state, job.clientId)}</strong><small>Official Portal customer</small></div>
            <div><span>Job name</span><strong>{job.portalJobName || job.project}</strong><small>Employee job-list name</small></div>
            <div><span>{hasAcceptedQuote ? "Project / quote title" : "Project"}</span><strong>{job.project || "Not entered"}</strong><small>{hasAcceptedQuote ? `${quoteReference} · Rev ${acceptedBasis.revision ?? 0}` : "No accepted quote linked"}</small></div>
            <div><span>Site</span><strong>{(job.portalSiteName ?? acceptedBasis.quote?.site ?? job.portalAddress) || "Not entered"}</strong><small>{job.portalSiteName == null && hasAcceptedQuote ? "Accepted quote" : "Official Portal job"}</small></div>
            <div><span>Address</span><strong>{job.portalAddress || acceptedBasis.quote?.address || "Not entered"}</strong><small>Portal job address</small></div>
            <div><span>Project manager</span><strong>{jobManagerIdentity(job.projectManager).label || "Not assigned"}</strong><small>Job responsibility</small></div>
            <div><span>Schedule</span><strong>{job.startDate ? shortDate(job.startDate) : "Start not set"}</strong><small>{job.targetEndDate ? `Target completion ${shortDate(job.targetEndDate)}` : "Target completion not set"}</small></div>
          </div> : <div className="job-summary-editor">
            <div className="form-grid two-column">
              <label className="field"><span>Customer PO/WO #</span><input maxLength={200} value={jobInfoDraft.clientReference} onChange={(event) => setJobInfoDraft((current) => ({ ...current, clientReference: event.target.value }))} /></label>
              <label className="field"><span>Job name</span><input value={jobInfoDraft.jobName} onChange={(event) => setJobInfoDraft((current) => ({ ...current, jobName: event.target.value }))} /></label>
              <label className="field"><span>Client</span><input aria-label="Client" list="job-client-names" maxLength={200} value={jobInfoDraft.customer} onChange={(event) => setJobInfoDraft((current) => jobInfoDraftWithSiteAddress({ ...current, customer: event.target.value }, state.clients))} /><datalist id="job-client-names">{state.clients.map((client) => <option key={client.id} value={client.name} />)}</datalist><small>Choose an existing client or enter a new name for this job.</small></label>
              <label className="field full"><span>Site name</span><input aria-label="Site name" list="job-site-names" maxLength={200} value={jobInfoDraft.siteName} onChange={(event) => setJobInfoDraft((current) => jobInfoDraftWithSiteAddress({ ...current, siteName: event.target.value }, state.clients))} /><datalist id="job-site-names">{state.clients.filter((client) => client.name.trim().toLocaleLowerCase() === jobInfoDraft.customer.trim().toLocaleLowerCase()).flatMap((client) => client.sites.map((site) => <option key={site.id} value={site.label} />))}</datalist><small>Choose a client site or enter a new site name. Saved site addresses fill automatically; the accepted quote stays unchanged.</small></label>
              <label className="field full"><span>Address</span><input value={jobInfoDraft.address} onChange={(event) => setJobInfoDraft((current) => ({ ...current, address: event.target.value }))} /></label>
              <label className="field"><span>Job type</span><select value={jobInfoDraft.jobType} onChange={(event) => setJobInfoDraft((current) => ({ ...current, jobType: event.target.value }))}><option value="">Not set</option><option value="Contract">Contract</option><option value="T&M">T&amp;M — Time and materials</option>{jobInfoDraft.jobType && !["Contract", "T&M"].includes(jobInfoDraft.jobType) && <option value={jobInfoDraft.jobType}>{jobInfoDraft.jobType} (current)</option>}</select></label>
              <label className="field"><span>Project manager</span><input value={jobInfoDraft.projectManager} onChange={(event) => setJobInfoDraft((current) => ({ ...current, projectManager: event.target.value }))} /></label>
              <label className="field"><span>Start date</span><input type="date" value={jobInfoDraft.startDate} onChange={(event) => setJobInfoDraft((current) => ({ ...current, startDate: event.target.value }))} /></label>
              <label className="field"><span>Target completion</span><input type="date" min={jobInfoDraft.startDate || undefined} value={jobInfoDraft.targetEndDate} onChange={(event) => setJobInfoDraft((current) => ({ ...current, targetEndDate: event.target.value }))} /></label>
            </div>
            <div className="job-summary-editor-actions"><button className="button secondary" type="button" onClick={() => { setJobInfoDraft(jobInfoDraftFromJob(job)); setJobInfoEditing(false); setJobInfoMessage(""); setJobInfoError(false); }}>Cancel</button><button className="button primary" type="button" onClick={() => void saveJobInfo()} disabled={jobInfoSaving}>{jobInfoSaving ? "Saving…" : "Save job details"}</button></div>
          </div>}
          {!job.portalJobId && <p className="job-documents-status error">This older estimator job must be linked to its official Portal job before these details can be edited.</p>}
          {jobInfoMessage && <p className={`job-documents-status ${jobInfoError ? "error" : "success"}`} role="status">{jobInfoMessage}</p>}
        </section>
        {currentEstimator.isAdmin && <JobLabourCostBreakdown key={job.id} job={job} refreshKey={jobCostingStatus} onRefresh={onRefreshJobCosting} />}
        <section className={`panel job-shop-drawing-summary ${shopDrawingMetrics.overdue ? "has-overdue" : ""}`}>
          <div className="panel-heading">
            <div><span className="eyebrow">SHOP DRAWING STATUS</span><h2>{shopDrawings.length ? `${shopDrawingMetrics.open} open submission${shopDrawingMetrics.open === 1 ? "" : "s"}` : "No shop drawings entered"}</h2><p>OneDrive files stay linked to the controlled register. Approved current revisions can be shared to the employee job list.</p></div>
            <button className="button secondary compact" type="button" onClick={() => setTab("shop-drawings")}>{shopDrawings.length ? "Open register" : "＋ Add first drawing"}</button>
          </div>
          {shopDrawings.length > 0 && <div className="job-shop-drawing-summary-facts">
            <div><span>Awaiting vendor</span><strong>{shopDrawingMetrics.awaitingVendor}</strong></div>
            <div><span>With reviewer</span><strong>{shopDrawingMetrics.withConsultant}</strong></div>
            <div className={shopDrawingMetrics.revisionsRequired ? "warning" : ""}><span>Revise / resubmit</span><strong>{shopDrawingMetrics.revisionsRequired}</strong></div>
            <div className={shopDrawingMetrics.overdue ? "danger" : ""}><span>Overdue</span><strong>{shopDrawingMetrics.overdue}</strong></div>
          </div>}
        </section>
        <section className="panel job-documents-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">PROJECT DOCUMENTS</span><h2>OneDrive folders and files</h2><p>Save links here for the project team. Choose one link to share as the document button on the employee job list.</p></div>
          </div>
          {documentLinks.length > 0 && <div className="job-document-list">{documentLinks.map((link) => {
            const href = secureExternalHref(link.url);
            const shared = sharedDocumentLinkId === link.id;
            const activeAction = documentLinkAction?.linkId === link.id ? documentLinkAction.kind : "";
            return <article className={`job-document-card job-document-item ${shared ? "is-shared" : ""}`} key={link.id}>
              <div><span>{shared ? "Shared to employee job list" : "Estimator only"}</span><strong>{link.label}</strong><small>{link.url}</small></div>
              <div className="job-document-actions">
                {href && <a className="button secondary compact" href={href} target="_blank" rel="noreferrer" aria-label={`Open ${link.label}`}>Open ↗</a>}
                {shared
                  ? <button className="button secondary compact" type="button" onClick={() => { if (window.confirm("Remove this link from the employee job list? It will stay saved in the Estimator.")) void removeDocumentLinkFromEmployeeList(link.id); }} disabled={Boolean(documentLinkAction)}>{activeAction === "unshare" ? "Removing…" : "Remove from employee job list"}</button>
                  : <button className="button primary compact" type="button" onClick={() => void shareDocumentLink(link.id)} disabled={!job.portalJobId || Boolean(documentLinkAction)}>{activeAction === "share" ? "Sharing…" : "Share to employee job list"}</button>}
                <button className="button danger-ghost compact" type="button" onClick={() => { if (window.confirm(shared ? "Delete this link and remove it from the employee job list?" : "Delete this document link?")) void deleteDocumentLink(link.id); }} disabled={Boolean(documentLinkAction)}>{activeAction === "delete" ? "Deleting…" : "Delete"}</button>
              </div>
            </article>;
          })}</div>}
          <div className="job-documents-fields">
            <label className="field job-documents-url"><span>OneDrive or secure document link</span><input type="url" inputMode="url" autoComplete="off" value={documentLinkDraft} onChange={(event) => setDocumentLinkDraft(event.target.value)} placeholder="https://...sharepoint.com/..." disabled={Boolean(documentLinkAction)} /></label>
            <label className="field"><span>Button name <small>Optional</small></span><input value={documentLinkLabelDraft} onChange={(event) => setDocumentLinkLabelDraft(event.target.value)} placeholder="Drawings, Subcontractor Quotes…" maxLength={100} disabled={Boolean(documentLinkAction)} /></label>
            <button className="button secondary" type="button" onClick={addDocumentLink} disabled={Boolean(documentLinkAction)}>＋ Save link</button>
          </div>
          {!documentLinks.length && <p className="job-documents-empty">No document links saved yet.</p>}
          {!job.portalJobId && <p className="job-documents-status error">Links can still be saved here, but this older estimator job must be linked to the Portal before one can be shared with employees.</p>}
          {documentLinkMessage && <p className={`job-documents-status ${documentLinkError ? "error" : "success"}`} role="status">{documentLinkMessage}</p>}
        </section>
        <section className="job-kpi-grid">
          {hasAcceptedQuote && !showApprovedChanges && <div><span>Revised contract</span><strong>{money(totals.revisedRevenue)}</strong><small>Accepted quote + approved COs</small></div>}
          <div><span>Actual cost</span><strong>{money(totals.actual)}</strong><small>{totals.portalLabour.loadedCost > 0 ? `${money(totals.portalLabour.loadedCost)} Portal labour · ${money(totals.manualActual)} entered` : "Entered actuals"}</small></div>
          <div><span>Labour hours</span><strong>{numberFormatter.format(totals.labourHours)}</strong><small>{totals.portalLabour.hours > 0 ? `${numberFormatter.format(totals.portalLabour.submittedHours)} submitted · ${numberFormatter.format(totals.portalLabour.provisionalHours)} current${totals.manualLabourHours > 0 ? ` · ${numberFormatter.format(totals.manualLabourHours)} adjustment` : ""}` : totals.manualLabourHours > 0 ? `${numberFormatter.format(totals.manualLabourHours)} manual adjustment` : "No Portal hours yet"}</small></div>
          {hasAcceptedQuote && <div className={totals.margin < 0.15 ? "unfavourable" : "favourable"}><span>Forecast margin</span><strong>{percent(totals.margin)}</strong><small>{money(totals.profit)} profit</small></div>}
        </section>
        </>}
        {tab === "changes" && !hasAcceptedQuote && !jobChanges.length && <section className="panel statistics-state-panel"><h2>No accepted quote linked</h2><p>Contract change pricing needs an accepted quote. This job's POs, Work Orders, costs, documents and shop drawings remain available in their own sections.</p></section>}
        {tab === "changes" && (hasAcceptedQuote || jobChanges.length > 0) && <section className="panel change-register-panel">
          <div className="panel-heading"><div><span className="eyebrow">CONTRACT CHANGES</span><h2>Change Notices and Change Orders</h2><p>{hasAcceptedQuote ? "Price requested work as a separate CCN. Approved Change Orders update the job contract and cost budget." : "Link an accepted quote to create new Change Notices."}</p></div>{hasAcceptedQuote && <button className="button primary" onClick={() => onCreateChangeNotice(job.id)}>＋ New CCN</button>}</div>
          <div className="change-summary-grid">
            {quotedPrice !== null && <div><span>Original contract</span><strong>{money(quotedPrice)}</strong><small>{quoteReference}</small></div>}
            <div className={activeChanges.length ? "is-pending" : ""}><span>Pending CCNs</span><strong>{money(pendingChangeValue)}</strong><small>{activeChanges.length} active</small></div>
            <div className={approvedChanges.length ? "is-approved" : ""}><span>Approved COs</span><strong>{money(approvedTotals.revenue)}</strong><small>{approvedChanges.length} approved</small></div>
            {quotedPrice !== null && <div className="revised"><span>Revised contract</span><strong>{money(totals.revisedRevenue)}</strong><small>Original + approved COs</small></div>}
          </div>
          {activeChanges.length > 0 && <div className="change-register-group">
            <div className="change-register-heading"><div><span className="eyebrow">ACTIVE CHANGE NOTICES</span><h3>Pricing and approvals in progress</h3></div><span>{activeChanges.length}</span></div>
            <div className="data-table-wrap"><table className="data-table change-register-table">
              <thead><tr><th>CCN</th><th>Change</th><th>Status</th><th>Proposal value</th><th>Requested / due</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{activeChanges.map((change) => <tr key={change.id}>
                <td data-label="CCN"><strong>{change.number}</strong><small>Rev {change.revision}</small></td>
                <td data-label="Change"><strong>{change.changeTitle || "Change not named"}</strong><small>{change.changeRequestedBy ? `Requested by ${change.changeRequestedBy}` : change.reference || "No customer reference"}</small></td>
                <td data-label="Status"><ChangeStatusPill quote={change} /></td>
                <td data-label="Proposal value"><strong>{money(quoteTotals(change).subtotal)}</strong><small>Pre-tax</small></td>
                <td data-label="Requested / due"><strong>{change.changeRequestedDate ? shortDate(change.changeRequestedDate) : "—"}</strong><small>{change.changeDueDate ? `Due ${shortDate(change.changeDueDate)}` : "No due date"}</small></td>
                <td className="change-row-actions"><button className="button secondary compact" onClick={() => onOpenQuote(change.id, change.status === "Draft" ? "details" : "proposal")}>{change.status === "Draft" ? "Continue pricing" : "Open CCN"}</button></td>
              </tr>)}</tbody>
            </table></div>
          </div>}
          {approvedChanges.length > 0 && <div className="change-register-group">
            <div className="change-register-heading"><div><span className="eyebrow">APPROVED CHANGE ORDERS</span><h3>Committed contract changes</h3></div><span>{approvedChanges.length}</span></div>
            <div className="data-table-wrap"><table className="data-table change-register-table">
              <thead><tr><th>Change Order</th><th>Change</th><th>Approved amount</th><th>Direct cost</th><th>Approved</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{approvedChanges.map((change) => <tr key={change.id}>
                <td data-label="Change Order"><strong>{change.changeOrder?.coNumber}</strong><small>{change.number} · Rev {change.changeOrder?.quoteRevision ?? change.revision}</small></td>
                <td data-label="Change"><strong>{change.changeTitle || "Change not named"}</strong><small>{change.changeOrder?.customerReference || "No approval reference"}</small></td>
                <td data-label="Approved amount"><strong>{money(change.changeOrder?.approvedAmount ?? 0)}</strong><small>Pre-tax</small></td>
                <td data-label="Direct cost"><strong>{money(change.changeOrder?.approvedCost ?? 0)}</strong><small>Added to cost budget</small></td>
                <td data-label="Approved"><strong>{change.changeOrder?.approvedDate ? shortDate(change.changeOrder.approvedDate) : "—"}</strong><small>{change.changeOrder?.approvedBy || "Approval contact not recorded"}</small></td>
                <td className="change-row-actions"><button className="button secondary compact" onClick={() => openApprovedChange(change)}>Open CO</button></td>
              </tr>)}</tbody>
            </table></div>
          </div>}
          {!jobChanges.length && <div className="empty-state compact-empty change-empty"><span>±</span><h3>No contract changes yet</h3><p>Create a CCN when extra, deleted or revised work needs separate pricing and approval.</p><button className="button secondary compact" onClick={() => onCreateChangeNotice(job.id)}>＋ Create first CCN</button></div>}
          {closedChanges.length > 0 && <details className="closed-change-register"><summary>{closedChanges.length} rejected or cancelled CCN{closedChanges.length === 1 ? "" : "s"}</summary><div>{closedChanges.map((change) => <button key={change.id} onClick={() => onOpenQuote(change.id, "history")}><span>{change.number}</span><strong>{change.changeTitle || "Change not named"}</strong><ChangeStatusPill quote={change} /></button>)}</div></details>}
        </section>}
        {tab === "purchase-orders" && <>
        <JobOperationalPurchases statistics={statistics} status={statisticsStatus} message={statisticsMessage} onRefresh={() => void loadJobStatistics()} collapseDigital />
        <section className="panel subcontract-po-panel">
          <div className="panel-heading"><div><span className="eyebrow">SUBCONTRACTOR PURCHASE ORDERS</span><h2>Job purchase orders</h2><p>Make a PO for any authorized amount, including new subcontract work, without an existing vendor quote. You can also use an accepted estimate line below.</p></div><button className="button success" onClick={() => onCreatePurchaseOrder(job.id)}>Make a PO</button><span className="po-count-chip">{purchaseOrders.length} PO{purchaseOrders.length === 1 ? "" : "s"}</span></div>
          {purchaseOrders.some((po) => !subcontractSources.some(({ line }) => po.lines.some((item) => item.quoteLineId === line.id))) && <div className="data-table-wrap"><table className="data-table job-direct-po-table">
            <thead><tr><th>PO</th><th>Supplier / subcontractor</th><th>Authorized work</th><th>Pre-tax amount</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{purchaseOrders.filter((po) => !subcontractSources.some(({ line }) => po.lines.some((item) => item.quoteLineId === line.id))).map((po) => <tr key={po.id}>
              <td data-label="PO"><strong>{po.number}</strong><small>Revision {po.revision}</small></td>
              <td data-label="Supplier / subcontractor"><strong>{po.vendorName}</strong><small>{po.vendorQuoteNumber || "No vendor quote"}</small></td>
              <td data-label="Authorized work">{po.lines.map((line) => line.description).join("; ")}</td>
              <td data-label="Pre-tax amount"><strong>{money(purchaseOrderSubtotal(po))}</strong><small>{po.sourceQuoteId === "" ? "Direct job PO" : "Quoted amount"}</small></td>
              <td data-label="Status"><span className={`po-status po-${po.status.toLowerCase()}`}>{purchaseOrderStatusLabel(po)}</span></td>
              <td className="po-row-actions"><button className="button secondary compact" disabled={po.status === "Void"} onClick={() => onEditPurchaseOrder(job.id, po.id)}>{po.status === "Draft" ? "Continue revision" : "Edit PO"}</button><button className="button primary compact" disabled={po.status === "Void"} onClick={() => onDownloadPurchaseOrder(job.id, po.id)}>{po.status === "Draft" ? "Download & finalize" : "Download PDF"}</button><PurchaseOrderHistory state={state} job={job} purchaseOrder={po} /></td>
            </tr>)}</tbody>
          </table></div>}
          {subcontractSources.length ? (
            <div className="data-table-wrap">
              <table className="data-table po-source-table">
                <thead><tr><th>Subcontractor</th><th>Accepted estimate line</th><th>Vendor quote #</th><th>Direct cost</th><th>PO</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>{subcontractSources.map(({ quote: sourceQuote, line }) => {
                  const vendor = line.vendorId ? state.vendors.find((item) => item.id === line.vendorId) : null;
                  const vendorName = vendor?.name ?? line.vendorName?.trim() ?? "Subcontractor not selected";
                  const linkedPurchaseOrder = purchaseOrders.find((purchaseOrder) => purchaseOrder.lines.some((item) => item.quoteLineId === line.id) && purchaseOrder.status !== "Void");
                  // A PO can add or revise its reference without rewriting the accepted estimate.
                  const vendorQuoteReference = (linkedPurchaseOrder ? linkedPurchaseOrder.vendorQuoteNumber : line.vendorReference).trim();
                  return (
                    <tr key={`${sourceQuote.id}-${line.id}`}>
                      <td data-label="Subcontractor"><strong>{vendorName}</strong><small>{vendor?.trade || "Subcontractor"}</small></td>
                      <td data-label="Accepted estimate line"><strong>{line.description}</strong><small>{sourceQuote.number} · {line.quantity} {line.unit} · {line.division || line.section}</small></td>
                      <td data-label="Vendor quote #">{vendorQuoteReference ? <strong>{vendorQuoteReference}</strong> : <span className="po-missing-reference">Not entered</span>}</td>
                      <td data-label="Direct cost"><strong>{money(subcontractorActualDirectCost(line))}</strong><small>{line.vendorOverrideCost !== null && line.vendorOverrideCost !== undefined ? `Actual quote · JGC carried ${money(lineDirectCost(line))}` : "Actual quote · Pre-tax"}</small></td>
                      <td data-label="PO">{linkedPurchaseOrder ? <><strong>{linkedPurchaseOrder.number}</strong><small>Revision {linkedPurchaseOrder.revision}</small><small className={`po-status po-${linkedPurchaseOrder.status.toLowerCase()}`}>{purchaseOrderStatusLabel(linkedPurchaseOrder)}</small></> : <span className="po-not-created">Not created</span>}</td>
                      <td className="po-row-actions">
                        {linkedPurchaseOrder ? <><button className="button secondary compact" onClick={() => onEditPurchaseOrder(job.id, linkedPurchaseOrder.id)}>{linkedPurchaseOrder.status === "Draft" ? "Continue revision" : "Edit PO"}</button><button className="button primary compact" onClick={() => onDownloadPurchaseOrder(job.id, linkedPurchaseOrder.id)}>{linkedPurchaseOrder.status === "Draft" ? "Download & finalize" : "Download PDF"}</button><PurchaseOrderHistory state={state} job={job} purchaseOrder={linkedPurchaseOrder} /></> : <button className="button success compact" onClick={() => onCreatePurchaseOrder(job.id, sourceQuote.id, line.id)}>＋ Create PO</button>}
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          ) : <div className="empty-state compact-empty"><span>PO</span><h3>No approved subcontractor lines</h3><p>Use Make a PO above for new work or an existing allowance, at any authorized amount. Accepted Sub / Vendor estimate lines will also appear here when available.</p></div>}
        </section></>}
        {tab === "summary" && <>
        <section className="panel portal-labour-panel">
          <div className="panel-heading"><div><span className="eyebrow">AUTOMATIC PORTAL COSTING</span><h2>Employee labour</h2><p>Confirmed submissions are separated from hours still on current timesheets. Rates remain private; only the loaded job cost is shown here.</p></div><div className="portal-labour-heading-total"><span>Loaded labour cost</span><strong>{money(totals.portalLabour.loadedCost)}</strong></div></div>
          {totals.portalLabour.missingRateHours > 0 && <div className="duplicate-warning labour-rate-warning"><span>!</span><div><strong>Pay rate needed</strong><p>{numberFormatter.format(totals.portalLabour.missingRateHours)} labour hour{totals.portalLabour.missingRateHours === 1 ? " is" : "s are"} not included in cost because no effective employee rate was found. Add the rate in Accounting, then refresh.</p></div></div>}
          {manualLabourEntries.length > 0 && jobPortalLabour.length > 0 && <div className="duplicate-warning labour-double-count-warning"><span>!</span><div><strong>Check manual labour adjustments</strong><p>Portal labour and {manualLabourEntries.length} manually entered labour record{manualLabourEntries.length === 1 ? " are" : "s are"} both included in Actual cost. Remove any duplicate manual entry.</p></div></div>}
          {jobPortalLabour.length > 0 ? <div className="data-table-wrap"><table className="data-table portal-labour-table">
            <thead><tr><th>Employee</th><th>Status</th><th>Work dates</th><th>Hours</th><th>Loaded cost</th><th>Rate coverage</th></tr></thead>
            <tbody>{jobPortalLabour.map((entry) => <tr key={`${entry.portalJobId}-${entry.workerProfileId ?? entry.workerName}-${entry.sourceStatus}`}>
              <td data-label="Employee"><strong className="employee-name">{entry.workerName}</strong></td>
              <td data-label="Status"><span className={`labour-source-chip ${entry.sourceStatus}`}>{entry.sourceStatus === "submitted" ? "Submitted" : "Current · not submitted"}</span></td>
              <td data-label="Work dates">{entry.firstWorkDate === entry.lastWorkDate ? shortDate(entry.firstWorkDate) : `${shortDate(entry.firstWorkDate)} – ${shortDate(entry.lastWorkDate)}`}</td>
              <td data-label="Hours"><strong>{numberFormatter.format(entry.hours)}</strong></td>
              <td data-label="Loaded cost"><strong>{money(entry.loadedLabourCost)}</strong></td>
              <td data-label="Rate coverage">{entry.missingRateHours > 0 ? <span className="rate-missing">{numberFormatter.format(entry.missingRateHours)} h missing</span> : <span className="rate-complete">Complete</span>}</td>
            </tr>)}</tbody>
          </table></div> : <div className="empty-state compact-empty"><span>h</span><h3>{jobCostingStatus === "loading" ? "Loading Portal hours" : jobCostingStatus === "restricted" ? "Accounting access required" : "No Portal labour yet"}</h3><p>{jobCostingStatus === "restricted" ? jobCostingMessage : jobCostingStatus === "error" ? jobCostingMessage : "Submitted or current employee timesheet hours matching this job number will appear here automatically."}</p></div>}
        </section>
        <div className="job-grid">
          <section className="panel job-ledger">
            <div className="panel-heading"><div><span className="eyebrow">MANUAL COSTS AND ADJUSTMENTS</span><h2>Other actual costs</h2><p>Add invoices, materials, subcontractors, equipment and any deliberate labour adjustment not already captured by Portal timesheets.</p></div><button className="button secondary compact" onClick={() => onAddCost(job.id)}>＋ Add actual</button></div>
            {duplicateRefs.length > 0 && <div className="duplicate-warning"><span>!</span><div><strong>Check possible duplicate references</strong><p>{duplicateRefs.join(", ")}. Two entries use the same reference and should be reviewed.</p></div></div>}
            <div className="data-table-wrap">
              <table className="data-table">
                <thead><tr><th>Date</th><th>Type</th><th>Division / section</th><th>Vendor / person</th><th>Reference</th><th>Hours</th><th>Pre-tax cost</th></tr></thead>
                <tbody>{job.costs.map((entry) => <tr key={entry.id}><td data-label="Date">{shortDate(entry.date)}</td><td data-label="Type"><span className={`cost-type-chip ${entry.type.toLowerCase()}`}>{entry.type}</span></td><td data-label="Division / section">{entry.section || "General"}</td><td data-label="Vendor / person">{entry.vendor || "—"}</td><td data-label="Reference">{entry.reference || "—"}</td><td data-label="Hours">{entry.hours ? numberFormatter.format(entry.hours) : "—"}</td><td data-label="Pre-tax cost"><strong>{money(entry.preTaxAmount)}</strong></td></tr>)}</tbody>
              </table>
            </div>
            {!job.costs.length && <div className="empty-state compact-empty"><span>$</span><h3>No other actuals entered</h3><p>Employee labour appears automatically above. Add supplier, material, subcontractor, equipment or other job costs here.</p></div>}
          </section>
          {hasAcceptedQuote && <div className="job-insight-column">
            <aside className={`panel labour-comparison-panel ${labourRemaining < 0 ? "is-over" : "is-within"}`}>
              <div className="panel-heading"><div><span className="eyebrow">LABOUR CHECK · ACCEPTED REV {acceptedBasis.revision ?? "—"}</span><h2>Labour budget vs actual</h2><p>Compares direct labour carried in the accepted estimate with Portal-loaded labour and manual labour adjustments.</p></div></div>
              <div className="labour-comparison-summary">
                <div><span>Carried labour</span><strong>{money(labourBudget.carriedCost)}</strong><small>Accepted direct cost</small></div>
                <div><span>Actual labour</span><strong>{money(totals.actualLabourCost)}</strong><small>{totals.manualLabourCost > 0 ? `${money(totals.portalLabour.loadedCost)} Portal · ${money(totals.manualLabourCost)} adjustment` : "Portal loaded cost"}</small></div>
              </div>
              <div className="labour-comparison-lines">
                <div className={labourRemaining < 0 ? "text-danger" : "text-success"}><span>{labourRemaining < 0 ? "Over carried labour" : "Labour remaining"}</span><strong>{money(Math.abs(labourRemaining))}</strong></div>
                <div><span>Labour budget used</span><strong>{labourBudgetUsed === null ? "—" : percent(labourBudgetUsed)}</strong></div>
                <div><span>Carried hours</span><strong>{labourBudget.carriedHours > 0 ? `${numberFormatter.format(labourBudget.carriedHours)}${labourBudget.unitemizedHourSources > 0 ? "+" : ""}` : "Not itemized"}</strong></div>
                <div><span>Actual hours</span><strong>{numberFormatter.format(totals.labourHours)}</strong></div>
                <div><span>Hours variance</span><strong className={labourHoursRemaining !== null && labourHoursRemaining < 0 ? "text-danger" : labourHoursRemaining !== null ? "text-success" : ""}>{labourHoursRemaining === null ? "Needs full estimate hours" : labourHoursRemaining < 0 ? `${numberFormatter.format(Math.abs(labourHoursRemaining))} over` : `${numberFormatter.format(labourHoursRemaining)} remaining`}</strong></div>
              </div>
              {labourBudget.unallocatedMixedLines > 0 && <div className="labour-comparison-note warning"><strong>Mixed cost not guessed</strong><p>{money(labourBudget.unallocatedMixedCost)} across {labourBudget.unallocatedMixedLines} Labour &amp; Materials line{labourBudget.unallocatedMixedLines === 1 ? " is" : "s are"} not included because the accepted estimate has no labour/material split.</p></div>}
              {labourBudget.labourSources === 0 && <div className="labour-comparison-note warning"><strong>No separate labour was carried</strong><p>Add explicit Labour rows or a built-up labour worksheet on future estimates to create an exact comparison.</p></div>}
              {totals.portalLabour.missingRateHours > 0 && <div className="labour-comparison-note warning"><strong>Actual labour cost is incomplete</strong><p>{numberFormatter.format(totals.portalLabour.missingRateHours)} hour{totals.portalLabour.missingRateHours === 1 ? " is" : "s are"} waiting for an effective employee rate.</p></div>}
            </aside>
            <aside className="panel forecast-panel">
              <div className="panel-heading"><div><span className="eyebrow">ESTIMATE CHECK</span><h2>Cost outlook</h2></div></div>
              <div className="forecast-lines">
                <div><span>Accepted estimate cost</span><strong>{money(job.originalCostBudget)}</strong></div>
                <div><span>Actual cost to date</span><strong>{money(totals.actual)}</strong></div>
                <div className="forecast-subtotal"><span>Estimate remaining</span><strong>{money(job.originalCostBudget - totals.actual)}</strong></div>
                <label><span>Estimated cost still to come</span><div className="input-prefix"><span>$</span><ClearableNumberInput value={job.estimateToComplete} onValueChange={(value) => setState((current) => ({ ...current, jobs: current.jobs.map((item) => item.id === job.id ? { ...item, estimateToComplete: value ?? 0 } : item) }))} /></div></label>
                <div className="forecast-grand"><span>Forecast final cost</span><strong>{money(totals.forecastCost)}</strong></div>
                <div className={totals.variance < 0 ? "text-danger" : "text-success"}><span>Estimate variance</span><strong>{money(totals.variance)}</strong></div>
              </div>
              <label className="field"><span>Estimate follow-up notes</span><textarea rows={4} value={job.notes} onChange={(event) => setState((current) => ({ ...current, jobs: current.jobs.map((item) => item.id === job.id ? { ...item, notes: event.target.value } : item) }))} /></label>
            </aside>
          </div>}
        </div>
        </>}
        {tab === "shop-drawings" && <section className="panel shop-drawing-panel">
          <div className="panel-heading shop-drawing-heading">
            <div><span className="eyebrow">SUBMISSION CONTROL</span><h2>Shop Drawing register</h2><p>Track each submission from request through review and approval. Keep a separate OneDrive file for every revision; do not overwrite earlier files.</p></div>
            <div className="shop-drawing-heading-actions">
              <button className="button secondary" type="button" onClick={() => void exportShopDrawingLog()} disabled={!shopDrawings.length || Boolean(shopDrawingAction)}>{shopDrawingAction === "downloading" ? "Preparing Excel…" : "Download log (.xlsx)"}</button>
              <button className="button primary" type="button" onClick={startNewShopDrawing} disabled={Boolean(shopDrawingAction)}>＋ New shop drawing</button>
            </div>
          </div>
          <div className="shop-drawing-kpis" aria-label="Shop drawing register summary">
            <div><span>Open</span><strong>{shopDrawingMetrics.open}</strong></div>
            <div><span>Awaiting vendor</span><strong>{shopDrawingMetrics.awaitingVendor}</strong></div>
            <div><span>With reviewer</span><strong>{shopDrawingMetrics.withConsultant}</strong></div>
            <div className={shopDrawingMetrics.revisionsRequired ? "warning" : ""}><span>Revise / resubmit</span><strong>{shopDrawingMetrics.revisionsRequired}</strong></div>
            <div className="approved"><span>Approved</span><strong>{shopDrawingMetrics.approved}</strong></div>
            <div className={shopDrawingMetrics.overdue ? "danger" : ""}><span>Overdue</span><strong>{shopDrawingMetrics.overdue}</strong></div>
          </div>

          <div className="shop-drawing-toolbar">
            <div className="search-field"><span>⌕</span><input aria-label="Search shop drawings" value={shopDrawingSearch} onChange={(event) => setShopDrawingSearch(event.target.value)} placeholder="Search SD number, description, vendor or consultant" />{shopDrawingSearch && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setShopDrawingSearch("")}>{"×"}</button>}</div>
            <div className="segmented-control" aria-label="Filter shop drawings">
              {(["Open", "All", "Approved"] as const).map((filter) => <button key={filter} type="button" className={shopDrawingFilter === filter ? "active" : ""} aria-pressed={shopDrawingFilter === filter} onClick={() => setShopDrawingFilter(filter)}>{filter}</button>)}
            </div>
          </div>

          {shopDrawingMessage && <p className={`shop-drawing-message ${shopDrawingError ? "error" : "success"}`} role="status">{shopDrawingMessage}{!shopDrawingError && !workspaceSaved ? " Workspace sync pending — check the save status before leaving." : ""}</p>}

          {shopDrawingEditor && <section className="shop-drawing-editor" aria-label={shopDrawingEditor.mode === "create" ? "New shop drawing" : `Edit ${shopDrawingEditor.draft.number}`}>
            <div className="shop-drawing-editor-heading">
              <div>
                <span className="eyebrow">{shopDrawingEditor.mode === "revision" ? "NEW REVISION" : shopDrawingEditor.mode === "create" ? "NEW REGISTER ITEM" : "CURRENT REVISION"}</span>
                <h3 ref={shopDrawingEditorTitle} tabIndex={-1}>{shopDrawingEditor.mode === "create" ? "Add a required submission" : shopDrawingRevisionLabel(shopDrawingEditor.draft.number, (editorDrawing?.revision ?? 0) + Number(shopDrawingEditor.mode === "revision"))}</h3>
                {shopDrawingEditor.mode === "revision" && <p>Saving this revision preserves the prior submission, its review decision, comments and file links.</p>}
              </div>
              <button className="icon-close" type="button" aria-label="Close shop drawing editor" disabled={Boolean(shopDrawingAction)} onClick={() => setShopDrawingEditor(null)}>×</button>
            </div>
            <datalist id={`shop-drawing-vendors-${job.id}`}>{state.vendors.filter((vendor) => vendor.status === "Active").map((vendor) => <option key={vendor.id} value={vendor.name} />)}</datalist>
            <div className="form-grid three-column shop-drawing-form">
              <label className="field"><span>SD number *</span><input aria-label="SD number" value={shopDrawingEditor.draft.number} onChange={(event) => updateShopDrawingDraft("number", event.target.value)} readOnly={Boolean(editorDrawing && shopDrawingNumberLocked(editorDrawing, shopDrawingEditor.mode === "revision"))} maxLength={30} /></label>
              <label className="field full-two"><span>Description *</span><input aria-label="Shop drawing description" value={shopDrawingEditor.draft.title} onChange={(event) => updateShopDrawingDraft("title", event.target.value)} placeholder="Doors and hardware schedule" maxLength={180} /></label>
              <label className="field"><span>Division / trade</span><select aria-label="Shop drawing division" value={shopDrawingEditor.draft.division} onChange={(event) => updateShopDrawingDraft("division", event.target.value)}><option value="">Select division</option>{constructionDivisions.map((division) => <option key={division} value={division}>{division}</option>)}</select></label>
              <label className="field"><span>Vendor / fabricator</span><input aria-label="Shop drawing vendor" list={`shop-drawing-vendors-${job.id}`} value={shopDrawingEditor.draft.vendorName} onChange={(event) => updateShopDrawingDraft("vendorName", event.target.value)} placeholder="Vendor name" /></label>
              <label className="field"><span>Recipient / reviewer</span><input aria-label="Shop drawing consultant" value={shopDrawingEditor.draft.consultant} onChange={(event) => updateShopDrawingDraft("consultant", event.target.value)} placeholder="Architect, engineer or client" /></label>
              <label className="field"><span>Status</span><select aria-label="Shop drawing status" value={shopDrawingEditor.draft.status} onChange={(event) => { const status = event.target.value as ShopDrawingStatus; setShopDrawingEditor((current) => { if (!current) return current; const draft = { ...current.draft, status, responsibility: shopDrawingResponsibilityForStatus(status) }; if (status === "Requested from vendor" && !draft.requestedDate) draft.requestedDate = today(); if (status === "Received from vendor" && !draft.receivedDate) draft.receivedDate = today(); if ((status === "Submitted for review" || status === "Under review") && !draft.submittedDate) draft.submittedDate = today(); if (["Approved", "Approved as noted", "Revise and resubmit", "Rejected"].includes(status) && !draft.returnedDate) draft.returnedDate = today(); return { ...current, draft }; }); }}>{shopDrawingStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
              <label className="field"><span>Ball in court</span><select aria-label="Shop drawing responsibility" value={shopDrawingEditor.draft.responsibility} onChange={(event) => updateShopDrawingDraft("responsibility", event.target.value as ShopDrawingResponsibility)}>{shopDrawingResponsibilities.map((responsibility) => <option key={responsibility} value={responsibility}>{responsibility}</option>)}</select></label>
              <label className="field"><span>Requested from vendor</span><input aria-label="Requested from vendor date" type="date" value={shopDrawingEditor.draft.requestedDate} onChange={(event) => updateShopDrawingDraft("requestedDate", event.target.value)} /></label>
              <label className="field"><span>Received from vendor</span><input aria-label="Received from vendor date" type="date" value={shopDrawingEditor.draft.receivedDate} onChange={(event) => updateShopDrawingDraft("receivedDate", event.target.value)} /></label>
              <label className="field"><span>Submitted for review</span><input aria-label="Submitted for review date" type="date" value={shopDrawingEditor.draft.submittedDate} onChange={(event) => updateShopDrawingDraft("submittedDate", event.target.value)} /></label>
              <label className="field"><span>Reviewer due date</span><input aria-label="Reviewer due date" type="date" min={shopDrawingEditor.draft.submittedDate || undefined} value={shopDrawingEditor.draft.dueDate} onChange={(event) => updateShopDrawingDraft("dueDate", event.target.value)} /></label>
              <label className="field"><span>Reviewed / returned date</span><input aria-label="Reviewed date" type="date" value={shopDrawingEditor.draft.returnedDate} onChange={(event) => updateShopDrawingDraft("returnedDate", event.target.value)} /></label>
              <label className="field"><span>Required onsite</span><input aria-label="Required onsite date" type="date" value={shopDrawingEditor.draft.requiredOnsiteDate} onChange={(event) => updateShopDrawingDraft("requiredOnsiteDate", event.target.value)} /></label>
              <div className="field full">
                <label className="field"><span>Shop drawing PDF <small>Optional</small></span><input ref={shopDrawingFileInput} key={shopDrawingEditor.mode + ":" + shopDrawingEditor.drawingId} type="file" accept=".pdf,application/pdf" disabled={Boolean(shopDrawingAction)} onChange={(event) => {
                  const file = event.target.files?.[0];
                  setShopDrawingEditor(current => current ? { ...current, file } : current);
                }} /></label>
                <small>Choose a PDF to stamp and create a transmittal after saving the drawing details.</small>
                {shopDrawingEditor.file && <button className="button secondary compact shop-drawing-clear-file" type="button" disabled={Boolean(shopDrawingAction)} onClick={() => {
                  if (shopDrawingFileInput.current) shopDrawingFileInput.current.value = "";
                  setShopDrawingEditor(current => current ? { ...current, file: undefined } : current);
                }}>Clear selected PDF</button>}
              </div>
              <label className="field full"><span>Current revision OneDrive link <small>Optional</small></span><input aria-label="Current revision OneDrive link" type="url" inputMode="url" value={shopDrawingEditor.draft.oneDriveUrl} onChange={(event) => updateShopDrawingDraft("oneDriveUrl", event.target.value)} placeholder="https://...sharepoint.com/..." /></label>
              <label className="field full"><span>Reviewer comments / required corrections</span><textarea aria-label="Reviewer comments" rows={3} value={shopDrawingEditor.draft.reviewComments} onChange={(event) => updateShopDrawingDraft("reviewComments", event.target.value)} placeholder="Record the review decision, approval notes or corrections needed" /></label>
              <label className="field full"><span>Approved-for-use file link</span><input aria-label="Approved-for-use file link" type="url" value={shopDrawingEditor.draft.approvedFileUrl} onChange={(event) => updateShopDrawingDraft("approvedFileUrl", event.target.value)} placeholder="https://...sharepoint.com/.../SD-001-R0-reviewed.pdf" /><small>Optional stamped / marked-up file. When approved, leave blank to use the current revision file. An unapproved revision is never shown as approved for use.</small></label>
              <label className="field full"><span>Internal notes</span><textarea aria-label="Shop drawing internal notes" rows={3} value={shopDrawingEditor.draft.notes} onChange={(event) => updateShopDrawingDraft("notes", event.target.value)} placeholder="Review comments, coordination notes or next action" /></label>
            </div>
            <div className="shop-drawing-editor-actions">
              <div>
                {editorDrawing && shopDrawingEditor.mode === "edit" && <button className="button warning" type="button" disabled={Boolean(shopDrawingAction)} onClick={() => startShopDrawingRevision(editorDrawing)}>{editorDrawing.status === "Revise and resubmit" ? "Revise and resubmit" : "Start next revision"}</button>}
                {editorDrawing && shopDrawingEditor.mode === "edit" && <button className="button danger-ghost" type="button" disabled={!workspaceSaved || Boolean(shopDrawingAction)} onClick={() => void deleteShopDrawing(editorDrawing)}>{shopDrawingAction === "deleting" ? "Deleting…" : "Delete shop drawing"}</button>}
              </div>
              <div><button className="button secondary" type="button" disabled={Boolean(shopDrawingAction)} onClick={() => setShopDrawingEditor(null)}>Cancel</button><button className="button primary" type="button" onClick={() => void saveShopDrawing()} disabled={Boolean(shopDrawingAction) || (shopDrawingEditor.mode === "edit" && !editorHasChanges && !shopDrawingEditor.file)}>{shopDrawingAction === "saving" ? "Saving…" : shopDrawingEditor.file ? "Save and review PDF" : shopDrawingEditor.mode === "revision" ? "Save new revision" : "Save drawing"}</button></div>
            </div>
            {editorDrawing && <ShopDrawingHistory drawing={editorDrawing} />}
          </section>}

          {visibleShopDrawings.length > 0 ? <div className="data-table-wrap"><table className="data-table shop-drawing-table">
            <thead><tr><th>SD / revision</th><th>Description / trade</th><th>Vendor</th><th>Status</th><th>Ball in court</th><th>Dates / reviewer</th><th>Approved for use</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{visibleShopDrawings.map((drawing) => {
              const dateState = shopDrawingDateState(drawing);
              const href = secureExternalHref(drawing.oneDriveUrl);
              const sharedWithEmployees = shopDrawingIsSharedWithEmployees(job, drawing);
              const approvedHref = secureExternalHref(approvedDrawingFile(drawing));
              const expanded = expandedShopDrawingId === drawing.id;
              return <Fragment key={drawing.id}>
            <tr className={`shop-drawing-register-row ${dateState ? `is-${dateState}` : ""} ${sharedWithEmployees ? "is-shared" : ""}`}>
              <td data-label="SD / revision">
                <strong>{shopDrawingRevisionLabel(drawing.number, drawing.revision)}</strong>
                {sharedWithEmployees && <small>Employee link</small>}
                {drawing.revisions.length > 0 && <button type="button" className="button secondary compact shop-revision-toggle" aria-expanded={expanded} onClick={() => setExpandedShopDrawingId(expanded ? null : drawing.id)}>Revisions ({drawing.revisions.length + 1})</button>}
              </td>
              <td data-label="Description / trade"><strong>{drawing.title}</strong><small>{drawing.division || "Division not entered"}{drawing.consultant ? ` · ${drawing.consultant}` : ""}</small></td>
              <td data-label="Vendor">{drawing.vendorName || "—"}</td>
              <td data-label="Status"><span className={`shop-drawing-status status-${drawing.status.toLocaleLowerCase("en-CA").replace(/[^a-z]+/g, "-")}`}>{drawing.status}</span>{dateState && <small className={`shop-drawing-date-flag ${dateState}`}>{dateState === "overdue" ? "Overdue" : "Due within 7 days"}</small>}</td>
              <td data-label="Ball in court"><strong>{drawing.responsibility}</strong></td>
              <td data-label="Dates / reviewer"><dl className="shop-register-dates">{[["Requested",drawing.requestedDate],["Received",drawing.receivedDate],["Submitted",drawing.submittedDate],["Reviewed",drawing.returnedDate]].map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value ? shortDate(value) : "—"}</dd></div>)}</dl><small>{drawing.consultant || "Reviewer not entered"}{drawing.dueDate ? ` · Due ${shortDate(drawing.dueDate)}` : ""}</small></td>
              <td data-label="Approved for use">{approvedHref ? <a className="button primary compact shop-approved-file" href={approvedHref} target="_blank" rel="noreferrer">Approved file · Rev {drawing.revision} ↗</a> : <span className="shop-not-approved">Not approved for use</span>}</td>
              <td className="shop-drawing-action-cell"><div className="shop-drawing-row-actions">
                <button className="button secondary compact" type="button" disabled={Boolean(shopDrawingAction)} onClick={() => openShopDrawing(drawing)}>Open / edit</button>
                {drawing.status === "Revise and resubmit" && <button className="button warning compact" type="button" disabled={Boolean(shopDrawingAction)} onClick={() => startShopDrawingRevision(drawing)}>Revise and resubmit</button>}
                <button className="button secondary compact" type="button" disabled={Boolean(shopDrawingAction)} onClick={() => setShopDrawingReview({ id: drawing.id })}>Review PDF</button>
                {href && <a className="button secondary compact" href={href} target="_blank" rel="noreferrer">Current file ↗</a>}
                {sharedWithEmployees
                  ? <button className="button secondary compact" type="button" onClick={() => void unshareShopDrawing(drawing)} disabled={Boolean(shopDrawingAction)}>{shopDrawingAction === "unsharing" ? "Removing…" : "Remove from employee job list"}</button>
                  : isApprovedShopDrawing(drawing.status) && approvedHref && <button className="button primary compact" type="button" onClick={() => void shareShopDrawing(drawing)} disabled={!job.portalJobId || !workspaceSaved || Boolean(shopDrawingAction)}>{shopDrawingAction === "sharing" ? "Sharing…" : "Share to employee job list"}</button>}
              </div></td>
            </tr>
            {expanded && <tr className="shop-drawing-log-row"><td colSpan={8}>
              <section aria-label={`Revision log for ${drawing.number}`}><ShopDrawingRevisionLog drawing={drawing} includeCurrent /></section>
            </td></tr>}
            </Fragment>; })}</tbody>
          </table></div> : <div className="empty-state compact-empty shop-drawing-empty"><span>SD</span><h3>{shopDrawings.length ? `No ${shopDrawingFilter.toLocaleLowerCase()} drawings match` : "No shop drawings entered"}</h3><p>{shopDrawings.length ? "Change the filter or search to see another register item." : "Add the required submissions for this job. OneDrive files stay in their existing folders."}</p>{!shopDrawings.length && <button className="button secondary compact" type="button" onClick={startNewShopDrawing}>＋ Add first drawing</button>}</div>}
          {reviewDrawing && <ShopDrawingTransmittal key={reviewDrawing.id + ":" + reviewDrawing.revision} job={job} drawing={reviewDrawing} actor={currentEstimator.name} clientName={state.clients.find((client) => client.id === job.clientId)?.name ?? ""} workspaceSaved={workspaceSaved} initialFile={shopDrawingReview?.file} onClose={() => setShopDrawingReview(null)} />}
          <p className="shop-drawing-footnote">Internal by default. Employee sharing is available only for Approved or Approved as noted current revisions and replaces the existing employee job-list document button.</p>
        </section>}
        <JobDrawings key={`drawings-${job.id}`} job={job} actor={currentEstimator.name} active={tab === "drawings"}
          onRfiDetail={view => setRfiDrawingDetail({ jobId: job.id, view })} />
        <JobSafety key={`safety-${job.id}`} job={job} active={tab === "job-board"} state={state} setState={setState} actor={currentEstimator.name} workspaceSaved={workspaceSaved} />
        {tab === "warranty" && <JobWarrantyPage key={`warranty-${job.id}`} job={job} state={state} setState={setState} actor={currentEstimator.name} workspaceSaved={workspaceSaved} />}
        {tab === "tm-extras" && <JobTmExtras key={`extras-${job.id}`} job={job} />}
        <JobRfis key={`rfis-${job.id}`} job={job} state={state} setState={setState} actor={currentEstimator.name} workspaceSaved={workspaceSaved}
          active={tab === "rfis"} detail={tab === "drawings" && rfiDrawingDetail?.jobId === job.id ? rfiDrawingDetail.view : null} onCloseDetail={() => setRfiDrawingDetail(null)}
          onOpenRfis={() => { setRfiDrawingDetail(null); setTab("rfis"); }} />
        <div className="schedule-tab" hidden={tab !== "schedule"}><JobSchedule key={job.id} job={job} state={state} setState={setState} actor={currentEstimator.name} workspaceSaved={workspaceSaved} /></div>
        {tab === "statistics" && <>
          <section className="job-kpi-grid job-operational-costs" aria-label="Job costs to date">
            <div><span>Actual cost to date</span><strong>{jobCostingStatus === "ready" ? money(totals.actual) : "Awaiting labour"}</strong><small>Loaded Portal labour + entered actuals</small></div>
            <div><span>Loaded labour cost</span><strong>{jobCostingStatus === "ready" ? money(totals.portalLabour.loadedCost) : "Unavailable"}</strong><small>{totals.portalLabour.missingRateHours > 0 ? `${numberFormatter.format(totals.portalLabour.missingRateHours)} hours missing a rate` : "Payroll rates remain private"}</small></div>
            <div><span>Other actual costs</span><strong>{money(totals.manualActual)}</strong><small>Invoices, materials and entered adjustments</small></div>
            <div><span>Cost details</span><button className="button secondary compact" onClick={() => setTab("summary")}>Open costing</button><small>POs are commitments, not automatically actual costs</small></div>
          </section>
          {jobCostingStatus !== "ready" && <p className="estimating-boundary-note has-warning">{jobCostingMessage || "Labour costing is not available yet; cost totals are not complete."}</p>}
          <JobStatisticsPanel statistics={statistics} status={statisticsStatus} message={statisticsMessage} onRefresh={() => void loadJobStatistics()} />
        </>}
        </div>
      </div>
    );
  }

  const managerForJob = (item: Job) => jobManagerIdentity(item.projectManager?.trim() || state.quotes.find((quote) => quote.id === item.quoteId)?.preparedBy || "Unassigned");
  const managerOptions = Array.from(new Map(state.jobs.map((item) => {
    const manager = managerForJob(item);
    return [manager.key, manager] as const;
  })).values()).sort((a, b) => a.label.localeCompare(b.label, "en-CA"));
  const searchingAllJobStatuses = jobSearch.trim().length > 0;
  const visibleJobs = state.jobs.filter((item) => {
    if (!searchingAllJobStatuses && item.status !== statusFilter) return false;
    if (managerFilter && managerForJob(item).key !== managerFilter) return false;
    const linkedQuote = state.quotes.find((quote) => quote.id === item.quoteId);
    return matchesWorkSearch(jobSearch, item.jobNumber, linkedQuote?.number, jobManagerIdentity(linkedQuote?.preparedBy).searchText, clientName(state, item.clientId), linkedQuote?.site, item.portalSiteName, item.project, item.portalJobName, item.portalCustomer, item.portalAddress, jobManagerIdentity(item.projectManager).searchText, item.jobType, jobCustomerReference(item, linkedQuote), linkedQuote?.reference, ...(item.purchaseOrders ?? []).flatMap((po) => [po.number, po.vendorName, po.vendorQuoteNumber]));
  }).sort((a, b) => b.jobNumber.localeCompare(a.jobNumber, "en-CA", { numeric: true }) || a.project.localeCompare(b.project, "en-CA") || a.id.localeCompare(b.id));
  const filteredStatusLabel = searchingAllJobStatuses ? "matching" : statusFilter === "Archived" ? "inactive" : "active";
  const groupInactiveByYear = !searchingAllJobStatuses && statusFilter === "Archived" && visibleJobs.length > 0;
  const yearGroups = new Map<number | null, Job[]>();
  if (groupInactiveByYear) {
    for (const item of visibleJobs) {
      const year = jobNumberYear(item.jobNumber);
      const items = yearGroups.get(year) ?? [];
      items.push(item);
      yearGroups.set(year, items);
    }
  }
  const inactiveYears = [...yearGroups].sort(([a], [b]) => (b ?? -1) - (a ?? -1));
  const renderJobTable = (items: Job[], yearLabel?: string) => (
    <section className="panel table-panel">
      {!yearLabel && <div className="table-summary"><strong>{items.length} {filteredStatusLabel} job{items.length === 1 ? "" : "s"}</strong><span id="job-search-scope">{searchingAllJobStatuses ? "Searching active and inactive jobs" : "Newest job numbers first · Select a job to open its dashboard."}</span></div>}
      <div className="data-table-wrap"><table className="data-table jobs-table" aria-label={yearLabel ? `${yearLabel} inactive jobs` : "Jobs list"}><thead><tr><th>Job # / quote</th><th>Client / location</th><th>Job name</th><th className="job-manager-column" title="Project manager">PM</th><th className="job-type-column">Type</th><th>Customer PO/WO #</th>{currentEstimator.isAdmin && <th>Quoted price</th>}<th>Status</th><th>Change status</th></tr></thead><tbody>{items.map((item) => {
        const linkedQuote = state.quotes.find((quote) => quote.id === item.quoteId);
        return <tr key={item.id} className={jobDisplayStatus(item) === "Discuss invoice" ? "job-invoice-review" : undefined} onClick={() => onOpen(item.id)}>
          <td data-label="Job / quote"><button className="back-button" onClick={(event) => { event.stopPropagation(); onOpen(item.id); }}>{item.jobNumber}</button><small>{linkedQuote?.number ?? "No linked quote"}</small></td>
          <td data-label="Client / location"><strong>{item.portalCustomer || clientName(state, item.clientId)}</strong><small>{(item.portalSiteName ?? linkedQuote?.site ?? item.portalAddress) || "No location"}</small></td>
          <td data-label="Job name"><strong title={item.portalJobName || item.project}>{item.portalJobName || item.project}</strong>{item.portalJobName && item.project !== item.portalJobName && <small>{item.project}</small>}</td>
          <td data-label="Project manager" className="job-manager-column"><abbr title={managerForJob(item).label}>{managerForJob(item).label.split(/\s+/).filter(Boolean).map((part) => part.length <= 2 ? part.toUpperCase() : part[0].toUpperCase()).join("")}</abbr></td>
          <td data-label="Type" className="job-type-column">{item.jobType || "Not set"}</td>
          <td data-label="Customer PO/WO #">{jobCustomerReference(item, linkedQuote) || "—"}</td>
          {currentEstimator.isAdmin && <td data-label="Quoted price" className="job-quoted-cost-cell">{quotedJobCost(item, linkedQuote) === null ? <span aria-label="No quoted price">—</span> : <strong>{money(item.acceptedRevenue)}</strong>}</td>}
          <td data-label="Status"><span className={`job-status-dot ${item.status === "Active" ? "is-active" : "is-inactive"}`} role="img" aria-label={quoteStatusLabel(jobDisplayStatus(item))} title={quoteStatusLabel(jobDisplayStatus(item))} /></td>
          <td data-label="Change status">{renderJobStatusAction(item)}</td>
        </tr>;
      })}</tbody></table></div>
      {!items.length && <div className="empty-state"><span>⌕</span><h3>No {filteredStatusLabel} jobs found</h3><p>{searchingAllJobStatuses ? "Clear the search or change the project manager filter to see more jobs." : managerFilter ? "Change the manager/status filters to see more jobs." : "Refresh the shared job list or use New job."}</p>{(searchingAllJobStatuses || managerFilter) && <button className="button secondary" onClick={() => { setJobSearch(""); setManagerFilter(""); }}>Clear filters</button>}</div>}
    </section>
  );
  const renderJobResults = (items: Job[], yearLabel?: string) => jobLayout === "list" || !items.length
    ? renderJobTable(items, yearLabel)
    : <section className="panel job-tiles-panel" aria-label={yearLabel ? `${yearLabel} inactive jobs` : undefined}>
      {!yearLabel && <div className="table-summary"><strong>{items.length} {filteredStatusLabel} job{items.length === 1 ? "" : "s"}</strong><span id="job-search-scope">{searchingAllJobStatuses ? "Searching active and inactive jobs" : "Select a job to open its dashboard."}</span></div>}
      <div className="job-tiles">{items.map((item) => {
        const linkedQuote = state.quotes.find((quote) => quote.id === item.quoteId);
        return <article className={`job-tile${jobDisplayStatus(item) === "Discuss invoice" ? " job-invoice-review" : ""}`} key={item.id}><button type="button" className="job-tile-open" onClick={() => onOpen(item.id)}>
          <span className="job-tile-heading"><strong>{item.jobNumber}</strong><StatusPill status={jobDisplayStatus(item)} /></span>
          <strong className="job-tile-name">{item.portalJobName || item.project}</strong>
          <span>{item.portalCustomer || clientName(state, item.clientId)}</span>
          <small>{(item.portalSiteName ?? linkedQuote?.site ?? item.portalAddress) || "No location"}</small>
          <span className="job-tile-meta"><span>{managerForJob(item).label}</span><span>{item.jobType || "Type not set"}</span></span>
          {jobCustomerReference(item, linkedQuote) && <small>Customer PO/WO # {jobCustomerReference(item, linkedQuote)}</small>}{linkedQuote && <small>{linkedQuote.number}</small>}
          {currentEstimator.isAdmin && quotedJobCost(item, linkedQuote) !== null && <span className="job-tile-quoted-cost">Quoted price <strong>{money(item.acceptedRevenue)}</strong></span>}
        </button><div className="job-tile-actions">{renderJobStatusAction(item)}</div></article>;
      })}</div>
    </section>;

  return (
    <div className={`page-stack job-directory-page job-view-${jobLayout}`}>
      <PageHeading title="Jobs" description="Won work with its purchase orders, changes, RFIs and shop drawings." actions={currentEstimator.isAdmin && <button type="button" className="button secondary job-preview-launch" onClick={onNewJob}>＋ New job</button>} />
      {directoryActionTarget && createPortal(<button className="button secondary compact job-directory-refresh-button" disabled={directoryRefreshing || statusSaving} aria-busy={directoryRefreshing} onClick={() => void refreshDirectory().catch(() => {})}><span aria-hidden="true">↻</span>{directoryRefreshing ? "Refreshing…" : "Refresh jobs"}</button>, directoryActionTarget)}
      <div className="job-directory-controls">
      {directoryMessage && <p role="status">{directoryMessage}</p>}
      {statusMessage && <div className="estimating-boundary-note" role="status">{statusMessage}</div>}
      <div className="job-directory-file-tools">
      {EXCEL_JOB_IMPORT_ENABLED && <details className="job-import-disclosure"><summary>Excel job-list upload</summary>
        <p className="job-last-import" data-testid="job-last-import"><strong>Last import date:</strong> {(() => { const latest = Math.max(0, ...state.jobs.map((item) => Date.parse(item.lastImportedAt || "") || 0)); return latest ? new Date(latest).toLocaleString("en-CA") : "Not recorded — shown after the next Excel import"; })()}</p>
        {!workspaceSaved && <p className="statistics-empty-line" role="status">Save the current workspace changes before importing so newly linked quotes are protected. If saving failed, use Retry saving estimate at the top.</p>}<fieldset className="job-import-fieldset" disabled={!workspaceSaved}><JobImportPanel onImported={refreshDirectory} /></fieldset></details>}

      </div>
      <section className="job-kpi-grid overview">
        <div><span>Active jobs</span><strong>{state.jobs.filter((item) => item.status === "Active").length}</strong><small>Official + linked estimating jobs</small></div>
        <div><span>Inactive jobs</span><strong>{state.jobs.filter((item) => item.status === "Archived").length}</strong><small>Retained history</small></div>
      </section>
      <section className="panel toolbar-panel job-directory-toolbar">
        <div className="search-field"><span>⌕</span><input value={jobSearch} onChange={(event) => setJobSearch(event.target.value)} placeholder={isPhone ? "Search job #, name or client" : "Search job #, name, client, manager or location"} aria-label="Search jobs" aria-describedby="job-search-scope" />{jobSearch && <button type="button" className="search-field-clear" aria-label="Clear search" onClick={() => setJobSearch("")}>{"×"}</button>}</div>
        <label className="compact-select"><span>Project manager</span><select value={managerFilter} onChange={(event) => setManagerFilter(event.target.value)} aria-label="Filter jobs by project manager"><option value="">All managers</option>{managerOptions.map((manager) => <option key={manager.key} value={manager.key}>{manager.label}</option>)}</select></label>
        <div className="filter-tabs" role="group" aria-label="Filter jobs by status">
          {(["Active", "Archived"] as const).map((status) => <button key={status} className={!searchingAllJobStatuses && statusFilter === status ? "active" : ""} aria-pressed={!searchingAllJobStatuses && statusFilter === status} disabled={searchingAllJobStatuses} title={searchingAllJobStatuses ? "Search includes both statuses. Clear the search to use status tabs." : undefined} onClick={() => setStatusFilter(status)}>{quoteStatusLabel(status)}</button>)}
        </div>
        <WorkLayoutSwitch layout={jobLayout} onChange={setJobLayout} label="Job layout" />
      </section>
      </div>
      {groupInactiveByYear ? <section className="job-year-groups" aria-label="Inactive jobs by year">
        <div className="table-summary"><strong>{visibleJobs.length} inactive job{visibleJobs.length === 1 ? "" : "s"}</strong><span id="job-search-scope">Grouped by job-number year · Newest year first.</span></div>
        {inactiveYears.map(([year, items], index) => {
          const label = year === null ? "Year not set" : String(year);
          return <details className="panel job-year-group" key={label} open={index === 0}>
            <summary><strong>{label}</strong><span>{items.length} inactive job{items.length === 1 ? "" : "s"}</span></summary>
            {renderJobResults(items, label)}
          </details>;
        })}
      </section> : renderJobResults(visibleJobs)}
      <details className="job-accounting-disclosure"><summary>Excel job-list download</summary><JobAccountingPanel workspaceSaved={workspaceSaved} /></details>
    </div>
  );
}

function OperationalRecordLink({ href, children }: { href?: string; children: React.ReactNode }) {
  // Only existing same-portal record viewers are allowed, never a URL from a saved description.
  if (!href || !/^\.\.\/(?:purchase-orders-admin|work-orders|daily-site-report)\.html\?/.test(href)) return null;
  return <a className="button secondary compact" href={href} target="_blank" rel="noopener noreferrer">{children} ↗</a>;
}

function JobOperationalPurchases({ statistics, status, message, onRefresh, collapseDigital = false }: {
  statistics: PortalJobStatistics | null; status: "idle" | "loading" | "ready" | "error"; message: string; onRefresh: () => void;
  collapseDigital?: boolean;
}) {
  const ready = status === "ready" && statistics !== null;
  const digitalOrders = ready && (statistics.digitalPurchaseOrders.length
    ? <div className="compact-record-list">{statistics.digitalPurchaseOrders.map((record) => <div key={record.id}><span>{record.number}</span><strong>{record.supplier || "Supplier not entered"}</strong><small>{record.date ? shortDate(record.date) : "No date"} · {record.status || "Status unavailable"}</small><OperationalRecordLink href={record.url}>Open PO</OperationalRecordLink></div>)}</div>
    : <p className="statistics-empty-line">No Digital POs for this job.</p>);

  return <section className="panel statistics-card job-operational-purchases">
    <div className="panel-heading"><div><span className="eyebrow">PORTAL PURCHASING</span><h3>Digital and Work Order purchase orders</h3><p>Existing Portal records stay in their original workflow. PO references do not add costs a second time.</p></div><button className="button secondary compact" onClick={onRefresh} disabled={status === "loading"}>Refresh POs</button></div>
    {status === "loading" || status === "idle" ? <p className="statistics-empty-line">Loading purchase orders…</p> : !ready && <p className="statistics-empty-line" role="alert">{message || "Purchase orders could not be loaded."}</p>}
    {collapseDigital ? <details className="job-digital-po-disclosure" hidden={!ready}>
      <summary>Digital Staff PO&apos;s</summary>
      {digitalOrders}
    </details> : ready && <>
      <h4 className="statistics-section-label">Digital purchase orders</h4>
      {digitalOrders}
    </>}
    {ready && <>
      <h4 className="statistics-section-label">Work Order / paper POs</h4>
      {(statistics.manualPurchaseOrders ?? []).length ? <div className="compact-record-list">{statistics.manualPurchaseOrders.map((record) => <div key={record.id}><span>{record.number}</span><strong>{record.supplier || "Supplier not entered"}</strong><small>WO {record.workOrderNumber} · {record.date ? shortDate(record.date) : "No date"}</small>{record.notes && <p>{record.notes}</p>}<OperationalRecordLink href={record.url}>Open Work Order</OperationalRecordLink></div>)}</div> : <p className="statistics-empty-line">No paper PO references recorded on Work Orders.</p>}
    </>}
  </section>;
}

function JobStatisticsBars({ items, emptyText }: { items: { label: string; hours: number }[]; emptyText: string }) {
  const maximum = Math.max(0, ...items.map((item) => item.hours));
  if (!items.length) return <p className="statistics-empty-line">{emptyText}</p>;
  return <div className="statistics-bars">{items.map((item) => <div className="statistics-bar" key={item.label}>
    <div><span>{item.label}</span><strong>{numberFormatter.format(item.hours)} h</strong></div>
    <span aria-hidden="true"><i style={{ width: `${maximum > 0 ? Math.max(3, item.hours / maximum * 100) : 0}%` }} /></span>
  </div>)}</div>;
}

function JobStatisticsPanel({ statistics, status, message, onRefresh }: {
  statistics: PortalJobStatistics | null;
  status: "idle" | "loading" | "ready" | "error";
  message: string;
  onRefresh: () => void;
}) {
  if (status === "loading" || status === "idle") return <section className="panel statistics-state-panel"><div className="loading-mark">JG</div><h2>Loading job statistics</h2><p>Collecting the operational records for this job only.</p></section>;
  if (status === "error" || !statistics) return <section className="panel statistics-state-panel is-error"><span className="future-feature-mark">!</span><h2>Statistics are unavailable</h2><p>{message || "The Portal records could not be loaded."}</p><button className="button secondary" type="button" onClick={onRefresh}>Try again</button></section>;

  return <div className="job-statistics-stack">
    <section className="panel statistics-heading-panel">
      <div><span className="eyebrow">PORTAL JOB RECORDS</span><h2>Statistics and operational history</h2><p>Hours, people onsite, purchase orders, reports, inspections, equipment and Work Orders matched to this official job.</p></div>
      <button className="button secondary compact" type="button" onClick={onRefresh}>↻ Refresh statistics</button>
    </section>
    <section className="statistics-kpi-grid" aria-label="Job statistic totals">
      <div><span>Total hours</span><strong>{numberFormatter.format(statistics.totalHours)}</strong><small>Submitted + current</small></div>
      <div><span>Employees</span><strong>{statistics.employeeCount}</strong><small>People recorded</small></div>
      <div><span>Digital POs</span><strong>{statistics.digitalPoCount}</strong><small>Portal purchase orders</small></div>
      <div><span>Work Order / paper POs</span><strong>{statistics.manualPoCount ?? 0}</strong><small>Recorded PO references</small></div>
      <div><span>Daily reports</span><strong>{statistics.dailyReportCount}</strong><small>Submitted reports</small></div>
      <div><span>Inspections</span><strong>{statistics.inspectionCount}</strong><small>Job-matched records</small></div>
      <div><span>Equipment used</span><strong>{statistics.equipmentCount}</strong><small>Equipment and vehicles</small></div>
      <div><span>Work Orders</span><strong>{statistics.workOrderCount}</strong><small>WO records</small></div>
    </section>
    <div className="statistics-chart-grid">
      <section className="panel statistics-card"><div className="panel-heading"><div><span className="eyebrow">LABOUR TREND</span><h3>Hours by week</h3></div></div><JobStatisticsBars items={statistics.hoursByWeek} emptyText="No weekly hours recorded yet." /></section>
      <section className="panel statistics-card"><div className="panel-heading"><div><span className="eyebrow">CREW TOTALS</span><h3>Hours by employee</h3></div></div><JobStatisticsBars items={statistics.hoursByEmployee} emptyText="No employee hours recorded yet." /></section>
      <section className="panel statistics-card"><div className="panel-heading"><div><span className="eyebrow">ACTIVITY BREAKDOWN</span><h3>Hours by job type</h3></div></div><JobStatisticsBars items={statistics.hoursByJobType ?? []} emptyText="No job-type hours recorded yet." /></section>
      <section className="panel statistics-card"><div className="panel-heading"><div><span className="eyebrow">{statistics.monthLabel || "CURRENT MONTH"}</span><h3>Top employees this month</h3></div></div><JobStatisticsBars items={statistics.topEmployeesThisMonth ?? []} emptyText="No hours recorded this month." /></section>
    </div>
    <section className="panel statistics-card">
      <div className="panel-heading"><div><span className="eyebrow">DAILY SITE ACTIVITY</span><h3>Employees onsite by day</h3><p>Distinct employees and total recorded hours for each work date.</p></div></div>
      {statistics.onsiteByDay.length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Employees onsite</th><th>Total hours</th></tr></thead><tbody>{statistics.onsiteByDay.map((day) => <tr key={day.date}><td data-label="Date"><strong>{shortDate(day.date)}</strong></td><td data-label="Employees onsite">{day.employees}</td><td data-label="Total hours"><strong>{numberFormatter.format(day.hours)}</strong></td></tr>)}</tbody></table></div> : <p className="statistics-empty-line">No daily labour activity recorded yet.</p>}
    </section>
    <div className="statistics-record-grid">
      <JobOperationalPurchases statistics={statistics} status={status} message={message} onRefresh={onRefresh} />
      <section className="panel statistics-card"><div className="panel-heading"><div><span className="eyebrow">FIELD DOCUMENTATION</span><h3>Daily reports</h3></div></div>{statistics.dailyReports.length ? <div className="compact-record-list">{statistics.dailyReports.map((record) => <div key={record.id}><span>{record.date ? shortDate(record.date) : "No date"}</span><strong>Daily site report</strong><small>{record.worker || "Submitter not recorded"}</small><OperationalRecordLink href={record.url}>Open daily report</OperationalRecordLink></div>)}</div> : <p className="statistics-empty-line">No Daily Reports for this job.</p>}</section>
      <section className="panel statistics-card"><div className="panel-heading"><div><span className="eyebrow">QUALITY AND SAFETY</span><h3>Inspections</h3></div></div>{statistics.inspections.length ? <div className="compact-record-list">{statistics.inspections.map((record) => <div key={record.id}><span>{record.type || "Inspection"}</span><strong>{record.title || "Inspection record"}</strong><small>{record.date ? shortDate(record.date) : "No date"} · {record.worker || "Inspector not recorded"}</small></div>)}</div> : <p className="statistics-empty-line">No Inspections for this job.</p>}</section>
      <section className="panel statistics-card statistics-work-orders-card"><div className="panel-heading"><div><span className="eyebrow">WORK AUTHORIZATION</span><h3>Work Orders</h3></div></div>{statistics.workOrders.length ? <div className="data-table-wrap statistics-work-orders-table"><table className="data-table"><thead><tr><th>WO #</th><th>Date</th><th>Status</th><th>Record</th></tr></thead><tbody>{statistics.workOrders.map((record) => <tr key={record.id}><td data-label="WO #"><strong>{record.number}</strong></td><td data-label="Date">{record.date ? shortDate(record.date) : "No date"}</td><td data-label="Status">{record.status || "Status unavailable"}</td><td data-label="Record"><OperationalRecordLink href={record.url}>Open WO</OperationalRecordLink></td></tr>)}</tbody></table></div> : <p className="statistics-empty-line">No Work Orders for this job.</p>}</section>
      <section className="panel statistics-card statistics-equipment-card"><div className="panel-heading"><div><span className="eyebrow">RESOURCES</span><h3>Equipment and vehicles used</h3></div></div>{statistics.equipment.length ? <div className="compact-record-list">{statistics.equipment.map((record) => <div key={record.id}><span>{record.kind}</span><strong>{record.name}</strong><small>{record.identifier || "No identifier"}{record.workOrderNumber ? ` · WO ${record.workOrderNumber}` : ""}</small></div>)}</div> : <p className="statistics-empty-line">No equipment or vehicles recorded for this job.</p>}</section>
    </div>
    <section className="panel statistics-card statistics-wo-labour">
      <div className="panel-heading"><div><span className="eyebrow">SEPARATE WORK ORDER RECORDS</span><h3>Work Order-only labour</h3><p>{numberFormatter.format(statistics.workOrderOnlyHours ?? 0)} hours entered directly on Work Orders. These are not added to the timesheet totals, payroll or loaded job cost above. Reconcile them with timesheets before treating them as additional hours.</p><p>For T&amp;M work, handwritten Work Orders may explain differences. Paper WOs only appear here after being recorded in the Portal; a difference does not automatically mean timesheet hours are missing.</p></div></div>
      {(statistics.workOrderOnlyLabour ?? []).length ? <div className="data-table-wrap"><table className="data-table"><thead><tr><th>WO #</th><th>Employee</th><th>Date</th><th>Hours</th><th>Record</th></tr></thead><tbody>{statistics.workOrderOnlyLabour.map((entry) => <tr key={entry.id}><td data-label="WO #">{entry.workOrderNumber}</td><td data-label="Employee">{entry.worker}</td><td data-label="Date">{entry.date ? shortDate(entry.date) : "No date"}</td><td data-label="Hours">{numberFormatter.format(entry.hours)}</td><td data-label="Record"><OperationalRecordLink href={entry.url}>Open WO</OperationalRecordLink></td></tr>)}</tbody></table></div> : <p className="statistics-empty-line">No separate Work Order labour recorded.</p>}
    </section>
  </div>;
}

function SettingsPage({ state, setState }: { state: AppState; setState: React.Dispatch<React.SetStateAction<AppState>> }) {
  const numberingYear = today().slice(0, 4);
  const update = <K extends keyof AppState["settings"]>(key: K, value: AppState["settings"][K]) => setState((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  return (
    <div className="page-stack settings-page">
      <PageHeading title="Settings" description="Company defaults for new quotes. Existing quotes keep their own pricing snapshot." />
      <div className="settings-grid">
        <section className="panel form-panel"><div className="panel-heading"><div><span className="eyebrow">COMPANY</span><h2>Proposal identity</h2></div></div><div className="form-grid two-column"><label className="field full"><span>Company name</span><input value={state.settings.companyName} onChange={(event) => update("companyName", event.target.value)} /></label><label className="field full"><span>Application name</span><input value={state.settings.appName} onChange={(event) => update("appName", event.target.value)} /></label><label className="field"><span>Phone</span><input value={formatPhoneNumber(state.settings.companyPhone ?? "(613) 932-1293")} inputMode="numeric" autoComplete="tel" maxLength={14} onChange={(event) => update("companyPhone", formatPhoneNumber(event.target.value))} /></label><label className="field"><span>Fax</span><input value={state.settings.companyFax ?? "(613) 937-3656"} onChange={(event) => update("companyFax", event.target.value)} /></label><label className="field full"><span>Street address</span><input value={state.settings.companyAddress ?? "830 Campbell St. Unit 3"} onChange={(event) => update("companyAddress", event.target.value)} /></label><label className="field"><span>City</span><input value={state.settings.companyCity ?? "Cornwall, Ontario"} onChange={(event) => update("companyCity", event.target.value)} /></label><label className="field"><span>Postal code</span><input value={state.settings.companyPostalCode ?? "K6H 6L7"} onChange={(event) => update("companyPostalCode", event.target.value)} /></label><label className="field full"><span>Fallback proposal signatory</span><input value={state.settings.signatoryName ?? "Zeth Hummel"} onChange={(event) => update("signatoryName", event.target.value)} /><small>Used only when an older quote has no saved preparer.</small></label><label className="field full"><span>Proposal introduction</span><textarea rows={4} value={state.settings.proposalIntro} onChange={(event) => update("proposalIntro", event.target.value)} /></label><label className="field full"><span>Default proposal terms</span><textarea rows={5} value={state.settings.proposalTerms} onChange={(event) => update("proposalTerms", event.target.value)} /></label></div></section>
        <section className="panel form-panel"><div className="panel-heading"><div><span className="eyebrow">NEW QUOTE DEFAULTS</span><h2>Pricing and numbering</h2></div></div><div className="form-grid two-column"><label className="field"><span>Quote prefix</span><input value={state.settings.quotePrefix} onChange={(event) => update("quotePrefix", event.target.value)} /></label><label className="field"><span>Next number ({numberingYear})</span><ClearableNumberInput min="1" value={quoteCounter(state.settings, numberingYear)} emptyValue={1} normalizeValue={(value) => Math.max(1, Math.round(value))} onValueChange={(value) => setState(current => ({ ...current, settings: withQuoteCounter(current.settings, numberingYear, value ?? 1) }))} /></label><label className="field"><span>Default markup</span><div className="input-suffix"><ClearableNumberInput value={state.settings.defaultMarkup * 100} onValueChange={(value) => update("defaultMarkup", (value ?? 0) / 100)} /><span>%</span></div></label><label className="field"><span>Target margin</span><div className="input-suffix"><ClearableNumberInput value={state.settings.targetMargin * 100} onValueChange={(value) => update("targetMargin", (value ?? 0) / 100)} /><span>%</span></div></label><label className="field"><span>Tax name</span><input value={state.settings.taxName} onChange={(event) => update("taxName", event.target.value)} /></label><label className="field"><span>Tax rate</span><div className="input-suffix"><ClearableNumberInput value={state.settings.taxRate * 100} onValueChange={(value) => update("taxRate", (value ?? 0) / 100)} /><span>%</span></div></label><label className="field"><span>Default validity</span><div className="input-suffix"><ClearableNumberInput min="1" value={state.settings.defaultValidityDays} emptyValue={1} normalizeValue={(value) => Math.max(1, Math.round(value))} onValueChange={(value) => update("defaultValidityDays", value ?? 1)} /><span>days</span></div></label></div><div className="settings-note"><strong>Customer proposals always use JGC Classic lump-sum pricing with HST extra.</strong><p>These defaults apply only to newly created quotes. Finished and accepted pricing does not change when workspace defaults are updated.</p></div></section>
        <section className="panel full-span architecture-card"><div><span className="architecture-icon">↗</span><div><span className="eyebrow">PORTAL CONNECTION</span><h2>Shared job list, separate estimating workspace</h2><p>Quotes and estimate costs stay here. Official job numbers and active/archive status come from the JGC Portal.</p></div></div><div className="architecture-status"><span>Current connection</span><strong>Connected</strong></div></section>
      </div>
    </div>
  );
}

function QuickModal({ modal, state, onClose, onSubmit }: { modal: Exclude<ModalState, null>; state: AppState; onClose: () => void; onSubmit: (state: AppState) => void }) {
  const titles = { client: "Add client", vendor: "Add subcontractor", pricebook: "Add service or installed rate", jobCost: "Add actual cost or hours" };
  const [priceBookCostType, setPriceBookCostType] = useState<CostType>("Labour");
  const [priceBookUnitChoice, setPriceBookUnitChoice] = useState("LS");
  const [priceBookVendorName, setPriceBookVendorName] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError("");
    const form = new FormData(event.currentTarget);
    if (modal.kind === "client") {
      const contactName = String(form.get("contact") || "").trim();
      const contactEmail = String(form.get("email") || "").trim();
      const contactPhone = formatPhoneNumber(String(form.get("phone") || ""));
      const contactExtension = formatPhoneExtension(String(form.get("extension") || ""));
      const client: Client = { id: uid("client"), name: String(form.get("name") || "").trim(), contact: contactName, email: contactEmail, phone: contactPhone, contacts: contactName ? [{ id: uid("client-contact"), name: contactName, role: String(form.get("contactRole") || "").trim(), email: contactEmail, phone: contactPhone, extension: contactExtension }] : [], sites: String(form.get("siteLabel") || "").trim() ? [{ id: uid("site"), label: String(form.get("siteLabel") || "").trim(), address: String(form.get("address") || "").trim() }] : [], notes: "" };
      if (!client.name) return;
      onSubmit({ ...state, clients: [client, ...state.clients] });
      return;
    }
    if (modal.kind === "vendor") {
      const vendor: Vendor = { id: uid("vendor"), name: String(form.get("name") || "").trim(), trade: String(form.get("trade") || "").trim(), category: "Subcontractor", portalRecordId: null, portalActive: null, portalLastSyncedAt: "", contact: String(form.get("contact") || "").trim(), email: String(form.get("email") || "").trim(), phone: formatPhoneNumber(String(form.get("phone") || "")), status: "Active", notes: String(form.get("notes") || "").trim() };
      if (!vendor.name) return;
      setSubmitting(true);
      try {
        const response = await fetch("/api/vendors", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(vendor) });
        const result = await response.json() as { vendors?: Vendor[]; error?: string };
        if (!response.ok || !result.vendors) throw new Error(result.error || "The subcontractor could not be added to the Portal.");
        onSubmit({ ...state, vendors: result.vendors });
      } catch (error) {
        setSubmitError(error instanceof Error ? error.message : "The subcontractor could not be added to the Portal.");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (modal.kind === "pricebook") {
      const typicalValue = String(form.get("typical") || "");
      const name = String(form.get("name") || "").trim();
      const unitPreset = String(form.get("unitPreset") || "LS");
      const unit = unitPreset === "__custom__" ? String(form.get("customUnit") || "").trim() : unitPreset;
      const typedVendorName = String(form.get("defaultVendor") || "").trim();
      const matchedVendor = activeSubcontractors(state.vendors).find((vendor) => vendor.name.trim().toLocaleLowerCase() === typedVendorName.toLocaleLowerCase());
      const item: PriceBookItem = { id: uid("pb"), code: internalPriceBookCode(name, state.priceBook), name, category: String(form.get("division") || "Div 01 – General Requirements"), costType: priceBookCostType, unit: unit || "LS", low: null, typical: typicalValue === "" ? null : Number(typicalValue), high: null, markup: state.settings.defaultMarkup, defaultClass: String(form.get("classification") || "Required") as QuoteClass, liveQuote: form.get("liveQuote") === "on", confidence: "Project-specific", pricingBasis: String(form.get("basis") || "Project-specific price"), recommendedUse: String(form.get("use") || "Verify for each project."), includedComponents: "", adjustExclude: "", note: "Added in Estimate Desk; verify against completed-job costs.", pricingYear: Number(today().slice(0, 4)), actualVerified: "No", active: true, defaultVendorId: matchedVendor?.id ?? null, defaultVendorName: matchedVendor ? "" : typedVendorName };
      if (!item.name) return;
      onSubmit({ ...state, priceBook: [item, ...state.priceBook] });
      return;
    }
    const job = state.jobs.find((item) => item.id === modal.jobId);
    if (!job) return;
    const entry: JobCostEntry = { id: uid("cost"), date: String(form.get("date") || today()), type: String(form.get("type") || "Expense") as JobCostEntry["type"], section: String(form.get("section") || "General"), vendor: String(form.get("vendor") || ""), reference: String(form.get("reference") || ""), hours: Number(form.get("hours") || 0), preTaxAmount: Number(form.get("preTaxAmount") || 0), hstAmount: 0, paid: true, notes: String(form.get("notes") || "") };
    if (!(entry.preTaxAmount > 0) && !(entry.hours && entry.hours > 0)) return;
    onSubmit({ ...state, jobs: state.jobs.map((item) => item.id === job.id ? { ...item, costs: [entry, ...item.costs] } : item) });
  };
  return (
    <div className="modal-layer" role="presentation" onMouseDown={onClose}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <header><div><span className="eyebrow">QUICK ADD</span><h2 id="modal-title">{titles[modal.kind]}</h2></div><button aria-label="Close" onClick={onClose}>×</button></header>
        <form onSubmit={handleSubmit}>
          {modal.kind === "client" && <div className="form-grid two-column">
            <label className="field full"><span>Client name <b>*</b></span><input name="name" autoFocus required autoComplete="off" /></label>
            <label className="field"><span>First attention contact</span><input name="contact" autoComplete="off" /></label>
            <label className="field"><span>Role / department</span><input name="contactRole" autoComplete="off" /></label>
            <label className="field"><span>Phone</span><input name="phone" inputMode="numeric" autoComplete="tel" maxLength={14} onInput={(event) => { event.currentTarget.value = formatPhoneNumber(event.currentTarget.value); }} /></label>
            <label className="field"><span>Extension</span><input name="extension" inputMode="numeric" autoComplete="off" placeholder="Ext." onInput={(event) => { event.currentTarget.value = formatPhoneExtension(event.currentTarget.value); }} /></label>
            <label className="field"><span>Email</span><input name="email" type="email" autoComplete="off" /></label>
            <label className="field"><span>First site label</span><input name="siteLabel" autoComplete="off" placeholder="e.g. Cornwall Armouries" /></label>
            <label className="field"><span>Address</span><input name="address" autoComplete="off" /></label>
          </div>}
          {modal.kind === "vendor" && <div className="form-grid two-column"><div className="field full actual-entry-note"><strong>Subcontractor record</strong><small>When the portal is connected, this list will come from Subs/Suppliers records categorized as Subcontractor.</small></div><label className="field full"><span>Subcontractor company <b>*</b></span><input name="name" autoFocus required /></label><label className="field"><span>Trade / service type</span><input name="trade" placeholder="Painting, electrical…" /></label><label className="field"><span>Contact</span><input name="contact" /></label><label className="field"><span>Email</span><input name="email" type="email" /></label><label className="field"><span>Phone</span><input name="phone" inputMode="numeric" autoComplete="tel" maxLength={14} onInput={(event) => { event.currentTarget.value = formatPhoneNumber(event.currentTarget.value); }} /></label><label className="field full"><span>Notes</span><textarea name="notes" rows={3} /></label></div>}
          {modal.kind === "pricebook" && <div className="form-grid two-column">
            <label className="field full"><span>Product / service name <b>*</b></span><input name="name" autoFocus required placeholder="e.g. Interior painting" /></label>
            <label className="field"><span>Division</span><select name="division" defaultValue="Div 01 – General Requirements">{constructionDivisions.map((division) => <option key={division}>{division}</option>)}</select></label>
            <label className="field"><span>Cost type</span><select name="costType" value={priceBookCostType} onChange={(event) => setPriceBookCostType(event.target.value as CostType)}>{costTypeOptions.map((type) => <option key={type}>{type}</option>)}</select></label>
            {priceBookCostType === "Sub / Vendor" && <label className="field full"><span>Subcontractor name</span><input type="hidden" name="defaultVendor" value={priceBookVendorName} /><SearchablePicker value={priceBookVendorName} options={activeSubcontractors(state.vendors).map((vendor) => ({ id: vendor.id, label: vendor.name, detail: vendor.trade }))} placeholder="Search or type a subcontractor" ariaLabel="Default subcontractor" allowCustom onChange={setPriceBookVendorName} onSelect={(option) => setPriceBookVendorName(option.label)} /></label>}
            <label className="field"><span>Unit pricing</span><select name="unitPreset" value={priceBookUnitChoice} onChange={(event) => setPriceBookUnitChoice(event.target.value)}>{unitPricingOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}<option value="__custom__">Custom — Type your own unit</option></select></label>
            {priceBookUnitChoice === "__custom__" && <label className="field"><span>Custom unit</span><input name="customUnit" required placeholder="e.g. /hole, m³, /fixture" /></label>}
            <label className="field"><span>Cost</span><div className="input-prefix"><span>$</span><input name="typical" type="number" min="0" step="0.01" /></div></label>
            <label className="field"><span>Default class</span><select name="classification"><option>Required</option><option>Allowance</option><option>Optional</option></select></label>
            <label className="check-field full"><input name="liveQuote" type="checkbox" /><span><strong>Require a current vendor quote</strong><small>Leave the reusable cost blank for this package.</small></span></label>
            <label className="field full"><span>Pricing basis</span><input name="basis" placeholder="How this item should be priced" /></label>
            <label className="field full"><span>Recommended use</span><textarea name="use" rows={3} /></label>
          </div>}
          {modal.kind === "jobCost" && <div className="form-grid two-column"><div className="field full actual-entry-note"><strong>Other cost or adjustment</strong><small>Portal timesheet labour loads automatically. Use Labour here only for a deliberate adjustment that is not already on an employee timesheet. Add materials, subcontractor invoices, equipment and expenses normally.</small></div><label className="field"><span>Date</span><input name="date" type="date" defaultValue={today()} /></label><label className="field"><span>Actual type</span><select name="type"><option>Subcontractor</option><option>Material</option><option>Labour</option><option>Equipment</option><option>Expense</option></select></label><label className="field"><span>Division / section</span><input name="section" defaultValue="General" /></label><label className="field"><span>Vendor / person</span><input name="vendor" /></label><label className="field full"><span>Invoice, receipt or timesheet reference</span><input name="reference" /></label><label className="field"><span>Pre-tax cost</span><div className="input-prefix"><span>$</span><input name="preTaxAmount" type="number" min="0" step="0.01" defaultValue="0" /></div></label><label className="field"><span>Labour hours</span><input name="hours" type="number" min="0" step="0.25" defaultValue="0" /></label><label className="field full"><span>Notes</span><textarea name="notes" rows={3} /></label></div>}
          {submitError && <p className="modal-error">{submitError}</p>}
          <footer><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button type="submit" className="button primary" disabled={submitting}>{submitting ? "Saving…" : "Save"}</button></footer>
        </form>
      </section>
    </div>
  );
}
